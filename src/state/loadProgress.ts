/**
 * One overall, never-decreasing progress figure for loading an in-browser (WebLLM) model.
 *
 * WebLLM's init callback reports separate phases, each restarting at 0 with its own counter:
 *
 *   "Start to fetch params"                         (progress 0; sent whether or not the weights are cached)
 *   "Fetching param cache[12/42]: 384MB fetched. 28% completed, 31 secs elapsed. It can take a while …"
 *   "Loading model from cache[3/42]: 96MB loaded. 7% completed, 2 secs elapsed."
 *   "Loading GPU shader modules[40/67]: 59% completed, 3 secs elapsed."
 *   "Finish loading on WebGPU - <adapter>"
 *
 * Shown directly, the bar would jump back to 0 twice. This module maps the reports onto fixed bands
 * of one bar ({@link LOAD_PROGRESS_BANDS}):
 *
 *   not cached: download 0–85 %, loading from cache 85–97 %, shader compile 97–100 %
 *   cached:     loading 0–90 %, shader compile 90–100 %
 *
 * and returns codes, never English text, for the UI to translate. Pure: the caller passes the time
 * (one clock, e.g. `Date.now()`, for `startedAt` and every `now`). Unknown or malformed reports never
 * move the bar backwards and never throw.
 */

/** Where the load is. "checking" covers worker start-up, the GPU check and config/tokenizer fetches. */
export type LoadPhase = "checking" | "download" | "load-cache" | "shaders" | "done";

/** One WebLLM init-progress report. WebLLM's `InitProgressReport` is assignable to it. */
export type LoadProgressReport = {
  progress: number;
  text: string;
  /** WebLLM's own per-phase seconds counter. Ignored: elapsed time comes from the caller's clock. */
  timeElapsed?: number;
};

/**
 * Download-speed bookkeeping, kept in the state so updates stay pure. Internal: do not render.
 *
 * WebLLM fetches four shards at once, so completions arrive in bursts a few milliseconds apart.
 * A burst seen halfway makes the speed look too low, so the average is measured only at the last
 * report of a burst (known once the next report arrives after a gap).
 */
export type DownloadSpeedTracker = {
  /** Time and downloaded MB of the sample the average speed is measured from. */
  baseAt: number;
  baseMB: number;
  /** Download reports received after the base sample (up to `lastAt`). */
  samples: number;
  /** Time and downloaded MB of the most recent download report (or of the fetch start). */
  lastAt: number;
  lastMB: number;
  /**
   * Still inside the opening run of back-to-back reports. When a cancelled download is resumed,
   * the shards already in the browser cache report within milliseconds; each such report moves the
   * base forward so cached megabytes are not counted as network speed.
   */
  opening: boolean;
};

export type LoadProgressState = {
  phase: LoadPhase;
  /** Overall progress 0..1. Never decreases. */
  overall: number;
  /** Megabytes of weights fetched so far (WebLLM counts MiB). Never decreases. */
  downloadedMB?: number;
  /**
   * Size of the weights in MB: the caller's estimate at first, replaced by the exact size implied by
   * WebLLM's own counter (fetched MB ÷ progress) once at least 5 % has been fetched.
   */
  totalMB?: number;
  /** Smoothed average download speed in MB/s. Kept (for stats) after the download ends. */
  mbPerSec?: number;
  /** Seconds left in the download, whole and never negative. Only set while downloading. */
  etaSec?: number;
  startedAt: number;
  /** Time of the latest update; never earlier than a previous one. */
  lastAt: number;
  /** `lastAt − startedAt` in ms (≥ 0). */
  elapsedMs: number;
  /** The weights load from the browser cache without a download (two-band mapping). */
  cached: boolean;
  /** `[k/N]` counter of the latest report: shards while downloading or loading, shader modules while preparing. */
  shardIndex?: number;
  shardTotal?: number;
  /** A "Fetching param cache" report has been seen: the weights are (or were) downloading. */
  downloadSeen: boolean;
  /** Internal speed bookkeeping (see {@link DownloadSpeedTracker}). */
  speed?: DownloadSpeedTracker;
};

/** A `[from, to]` slice of the overall bar (0..1). */
export type LoadProgressBand = readonly [from: number, to: number];

/** The slices of the overall bar each WebLLM phase fills. */
export const LOAD_PROGRESS_BANDS: {
  readonly uncached: { readonly download: LoadProgressBand; readonly load: LoadProgressBand; readonly shaders: LoadProgressBand };
  readonly cached: { readonly load: LoadProgressBand; readonly shaders: LoadProgressBand };
} = {
  uncached: { download: [0, 0.85], load: [0.85, 0.97], shaders: [0.97, 1] },
  cached: { load: [0, 0.9], shaders: [0.9, 1] },
};

/** The speed (and so the ETA) is measured only after this many download reports past the base… */
const ETA_MIN_SAMPLES = 2;
/** …spanning at least this much time since the base sample. */
const ETA_MIN_MS = 3_000;
/** Weight of the newest average when smoothing the speed (exponential moving average). */
const SPEED_SMOOTHING = 0.5;
/**
 * Reports closer together than this belong to one burst: cache hits at the start of a resumed
 * download, or shards of the four parallel fetches finishing together.
 */
const BURST_GAP_MS = 250;
/** Fetched share after which the size implied by WebLLM's counter replaces the caller's estimate. */
const TOTAL_FROM_REPORT_MIN_FRACTION = 0.05;

const PHASE_ORDER: Record<LoadPhase, number> = {
  checking: 0,
  download: 1,
  "load-cache": 2,
  shaders: 3,
  done: 4,
};

/** What a report says, by its text. */
export type LoadReportKind = "fetch-start" | "download" | "load-cache" | "shaders" | "finish" | "unknown";

export type ParsedLoadReport = {
  kind: LoadReportKind;
  /** "384MB fetched" / "96MB loaded" → 384 / 96 (WebLLM rounds MiB up). */
  mb?: number;
  /** "28% completed" → 28 (WebLLM rounds down). */
  percent?: number;
  /** "[12/42]" → 12 and 42. */
  shardIndex?: number;
  shardTotal?: number;
};

const KIND_PATTERNS: ReadonlyArray<readonly [LoadReportKind, RegExp]> = [
  ["fetch-start", /^\s*start to fetch params/i],
  ["download", /fetching param cache/i],
  ["load-cache", /loading model from cache/i],
  ["shaders", /loading gpu shader modules/i],
  ["finish", /^\s*finish loading/i],
];

/**
 * Classify a WebLLM init-progress text and pull out its numbers. Never throws; anything it does
 * not recognise (including non-strings) is `kind: "unknown"`.
 */
export function parseLoadReportText(text: unknown): ParsedLoadReport {
  const raw = typeof text === "string" ? text : "";
  const kind = KIND_PATTERNS.find(([, pattern]) => pattern.test(raw))?.[0] ?? "unknown";
  const parsed: ParsedLoadReport = { kind };
  const mb = Number(/(\d+(?:\.\d+)?)\s*MB\s+(?:fetched|loaded)/i.exec(raw)?.[1] ?? Number.NaN);
  if (Number.isFinite(mb)) parsed.mb = mb;
  const percent = Number(/(\d+(?:\.\d+)?)\s*%\s*completed/i.exec(raw)?.[1] ?? Number.NaN);
  if (Number.isFinite(percent)) parsed.percent = percent;
  const shard = /\[\s*(\d+)\s*\/\s*(\d+)\s*\]/.exec(raw);
  const shardIndex = Number(shard?.[1] ?? Number.NaN);
  const shardTotal = Number(shard?.[2] ?? Number.NaN);
  if (Number.isFinite(shardIndex) && Number.isFinite(shardTotal) && shardTotal > 0 && shardIndex <= shardTotal) {
    parsed.shardIndex = shardIndex;
    parsed.shardTotal = shardTotal;
  }
  return parsed;
}

/**
 * Start tracking a model load.
 *
 * @param opts.startedAt When the load started (the clock every later `now` uses).
 * @param opts.totalMB Approximate download size (e.g. the preset's `downloadMB`), used for
 *   "512 MB of 1.4 GB" and the ETA until WebLLM's own counter gives the exact size.
 * @param opts.cachedHint The weights are believed to be in the browser cache (e.g. from
 *   `probeModelCache`). Selects the two-band mapping until a download report proves otherwise.
 */
export function createLoadProgress(opts: { startedAt: number; totalMB?: number; cachedHint?: boolean }): LoadProgressState {
  const startedAt = Number.isFinite(opts.startedAt) ? opts.startedAt : 0;
  const totalMB = typeof opts.totalMB === "number" && Number.isFinite(opts.totalMB) && opts.totalMB > 0 ? opts.totalMB : undefined;
  return {
    phase: "checking",
    overall: 0,
    ...(totalMB !== undefined ? { totalMB } : {}),
    startedAt,
    lastAt: startedAt,
    elapsedMs: 0,
    cached: opts.cachedHint === true,
    downloadSeen: false,
  };
}

/**
 * Fold one WebLLM report into the state. `overall` and `downloadedMB` never decrease. Unknown
 * texts, phase texts without a usable number, and reports from a phase that is already over only
 * advance the clock; once done, nothing changes (the same object is returned).
 *
 * Phases only move forward. A download report overrides a wrong `cachedHint` (three-band mapping).
 *
 * @param now Current time on the same clock as `startedAt`. A time earlier than the previous update
 *   is treated as the previous update's time.
 */
export function advanceLoadProgress(
  state: LoadProgressState,
  report: LoadProgressReport,
  now: number,
): LoadProgressState {
  if (state.phase === "done") return state;
  const at = clockAt(state, now);
  const parsed = parseLoadReportText(report?.text);
  const timed: LoadProgressState = { ...state, lastAt: at, elapsedMs: elapsedBetween(state.startedAt, at) };
  const exact = exactProgress(report);
  const fraction = exact ?? fallbackFraction(parsed);

  switch (parsed.kind) {
    case "fetch-start": {
      if (PHASE_ORDER[state.phase] > PHASE_ORDER.download) return timed;
      // Sent before WebLLM knows whether it will download; a cached load goes straight on to
      // "Loading model from cache", so only an uncached load shows "downloading" from here.
      if (state.cached) return { ...withoutLiveFields(timed), speed: state.speed ?? freshTracker(at, 0) };
      return {
        ...withoutLiveFields(timed),
        phase: "download",
        downloadedMB: state.downloadedMB ?? 0,
        speed: state.speed ?? freshTracker(at, 0),
      };
    }

    case "download": {
      if (PHASE_ORDER[state.phase] > PHASE_ORDER.download) return timed;
      // A phase text without a single usable number is malformed: treat it as unknown.
      if (fraction === undefined && parsed.mb === undefined) return timed;
      const totalMB = impliedTotal(state.totalMB, parsed.mb, exact);
      const reportedMB = parsed.mb ?? (fraction !== undefined && totalMB !== undefined ? fraction * totalMB : undefined);
      const downloadedMB = reportedMB !== undefined ? Math.max(state.downloadedMB ?? 0, reportedMB) : state.downloadedMB;
      const share = fraction ?? (downloadedMB !== undefined && totalMB !== undefined ? downloadedMB / totalMB : undefined);

      let speed = state.speed;
      let mbPerSec = state.mbPerSec;
      if (downloadedMB !== undefined) {
        ({ speed, mbPerSec } = trackDownload(state.speed, state.mbPerSec, at, downloadedMB));
      }
      const etaSec =
        mbPerSec !== undefined && totalMB !== undefined && downloadedMB !== undefined
          ? Math.max(0, Math.ceil((totalMB - downloadedMB) / mbPerSec))
          : undefined;

      return {
        ...withoutLiveFields(timed),
        phase: "download",
        cached: false,
        downloadSeen: true,
        overall: raise(state.overall, LOAD_PROGRESS_BANDS.uncached.download, share),
        ...(downloadedMB !== undefined ? { downloadedMB } : {}),
        ...(totalMB !== undefined ? { totalMB } : {}),
        ...(mbPerSec !== undefined ? { mbPerSec } : {}),
        ...(etaSec !== undefined ? { etaSec } : {}),
        ...(speed ? { speed } : {}),
        ...shardFields(parsed),
      };
    }

    case "load-cache": {
      if (PHASE_ORDER[state.phase] > PHASE_ORDER["load-cache"] || fraction === undefined) return timed;
      const cached = !state.downloadSeen;
      const band = cached ? LOAD_PROGRESS_BANDS.cached.load : LOAD_PROGRESS_BANDS.uncached.load;
      return {
        ...withoutLiveFields(timed),
        phase: "load-cache",
        cached,
        overall: raise(state.overall, band, fraction),
        ...shardFields(parsed),
      };
    }

    case "shaders": {
      if (fraction === undefined) return timed;
      const band = state.cached ? LOAD_PROGRESS_BANDS.cached.shaders : LOAD_PROGRESS_BANDS.uncached.shaders;
      return {
        ...withoutLiveFields(timed),
        phase: "shaders",
        overall: raise(state.overall, band, fraction),
        ...shardFields(parsed),
      };
    }

    case "finish":
      // WebLLM can still fail right after this report (device lost during reload), so the load is
      // only "done" when the caller confirms with completeLoadProgress.
      return { ...withoutLiveFields(timed), phase: "shaders", overall: 1 };

    default:
      return timed;
  }
}

/**
 * Mark the load as finished: phase "done", 100 %. Call once the adapter's load has resolved.
 * Idempotent: a state that is already done is returned unchanged (its elapsed time stays the
 * time it took to load).
 */
export function completeLoadProgress(state: LoadProgressState, now: number): LoadProgressState {
  if (state.phase === "done") return state;
  const at = clockAt(state, now);
  const { speed: _speed, ...rest } = withoutLiveFields(state);
  return { ...rest, phase: "done", overall: 1, lastAt: at, elapsedMs: elapsedBetween(state.startedAt, at) };
}

/** Message code for the UI to translate. */
export type LoadProgressCode = "checking" | "downloading" | "loading" | "preparing" | "ready";

export type LoadProgressDisplay = {
  code: LoadProgressCode;
  /** Whole percent 0..100 of the overall bar. 100 only once done (capped at 99 before). */
  percent: number;
  params: {
    /** Whole MB fetched so far. Only while downloading. */
    doneMB?: number;
    /** Whole MB to fetch. Only while downloading, when known. */
    totalMB?: number;
    /** Whole seconds left. Only while downloading, once the speed is known. */
    etaSec?: number;
    /** Whole seconds since the load started. */
    elapsedSec: number;
  };
};

const CODE_BY_PHASE: Record<LoadPhase, LoadProgressCode> = {
  checking: "checking",
  download: "downloading",
  "load-cache": "loading",
  shaders: "preparing",
  done: "ready",
};

/**
 * What to show for a load: a code to translate (e.g. downloading → "Downloading · {doneMB} of
 * {totalMB} · ~{etaSec} left"), the bar percent and the numbers for the message.
 *
 * @param now Optional current time, so a ticking UI can show elapsed time between reports
 *   (reports can be many seconds apart). Ignored once done.
 */
export function loadProgressDisplay(state: LoadProgressState, now?: number): LoadProgressDisplay {
  const done = state.phase === "done";
  const percent = done ? 100 : Math.min(99, Math.max(0, Math.floor(state.overall * 100 + 1e-6)));
  const liveMs =
    !done && typeof now === "number" && Number.isFinite(now)
      ? Math.max(state.elapsedMs, now - state.startedAt)
      : state.elapsedMs;
  const params: LoadProgressDisplay["params"] = {
    elapsedSec: Number.isFinite(liveMs) ? Math.max(0, Math.floor(liveMs / 1000)) : 0,
  };
  if (state.phase === "download") {
    const totalMB = state.totalMB !== undefined ? Math.round(state.totalMB) : undefined;
    if (state.downloadedMB !== undefined) {
      const doneMB = Math.round(state.downloadedMB);
      params.doneMB = totalMB !== undefined ? Math.min(doneMB, totalMB) : doneMB;
    }
    if (totalMB !== undefined) params.totalMB = totalMB;
    if (state.etaSec !== undefined) params.etaSec = state.etaSec;
  }
  return { code: CODE_BY_PHASE[state.phase], percent, params };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** The caller's time, never earlier than the previous update; the previous time if unusable. */
function clockAt(state: LoadProgressState, now: number): number {
  return typeof now === "number" && Number.isFinite(now) ? Math.max(now, state.lastAt) : state.lastAt;
}

function elapsedBetween(startedAt: number, at: number): number {
  const ms = at - startedAt;
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/** WebLLM's exact `progress` (bytes done ÷ bytes total), when it is a usable number. */
function exactProgress(report: LoadProgressReport | undefined): number | undefined {
  const progress = report?.progress;
  return typeof progress === "number" && Number.isFinite(progress) ? clamp01(progress) : undefined;
}

/** Share of the phase from the text when `progress` is unusable: "34% completed", else "[k/N]". */
function fallbackFraction(parsed: ParsedLoadReport): number | undefined {
  if (parsed.percent !== undefined) return clamp01(parsed.percent / 100);
  if (parsed.shardIndex !== undefined && parsed.shardTotal !== undefined) {
    return clamp01(parsed.shardIndex / parsed.shardTotal);
  }
  return undefined;
}

/** `overall` raised to `share` of `band`; the band's start when the share is unknown. Never lower. */
function raise(overall: number, band: LoadProgressBand, share: number | undefined): number {
  const [from, to] = band;
  const target = from + (to - from) * clamp01(share ?? 0);
  return Math.max(overall, target);
}

/** Drop the fields that only describe the latest report (ETA, `[k/N]` counter). */
function withoutLiveFields(state: LoadProgressState): LoadProgressState {
  const { etaSec: _eta, shardIndex: _index, shardTotal: _total, ...rest } = state;
  return rest;
}

function shardFields(parsed: ParsedLoadReport): Pick<LoadProgressState, "shardIndex" | "shardTotal"> {
  return parsed.shardIndex !== undefined && parsed.shardTotal !== undefined
    ? { shardIndex: parsed.shardIndex, shardTotal: parsed.shardTotal }
    : {};
}

/**
 * Exact weights size implied by a report (fetched MB ÷ exact progress). Replaces the caller's
 * estimate once enough has been fetched for the rounding in WebLLM's MB figure to be small.
 */
function impliedTotal(current: number | undefined, mb: number | undefined, exact: number | undefined): number | undefined {
  if (mb === undefined || exact === undefined || mb <= 0 || exact <= 0) return current;
  if (current !== undefined && exact < TOTAL_FROM_REPORT_MIN_FRACTION) return current;
  return mb / exact;
}

function freshTracker(at: number, mb: number): DownloadSpeedTracker {
  return { baseAt: at, baseMB: mb, samples: 0, lastAt: at, lastMB: mb, opening: true };
}

/**
 * Record a download report at `at` with `mb` fetched. When it starts a new burst, the previous
 * report closed one: measure the average speed up to that report.
 */
function trackDownload(
  tracker: DownloadSpeedTracker | undefined,
  mbPerSec: number | undefined,
  at: number,
  mb: number,
): { speed: DownloadSpeedTracker; mbPerSec: number | undefined } {
  if (!tracker) return { speed: freshTracker(at, mb), mbPerSec };
  const gap = at - tracker.lastAt;
  if (tracker.opening && gap < BURST_GAP_MS) return { speed: freshTracker(at, mb), mbPerSec };
  return {
    speed: { ...tracker, samples: tracker.samples + 1, lastAt: at, lastMB: mb, opening: false },
    mbPerSec: gap >= BURST_GAP_MS ? smoothedSpeed(mbPerSec, tracker) : mbPerSec,
  };
}

/**
 * Average MB/s from the base sample to the tracker's latest report, smoothed with the previous
 * figure. Unchanged until {@link ETA_MIN_SAMPLES} reports spanning {@link ETA_MIN_MS} are in.
 */
function smoothedSpeed(previous: number | undefined, tracker: DownloadSpeedTracker): number | undefined {
  const spanMs = tracker.lastAt - tracker.baseAt;
  if (tracker.samples < ETA_MIN_SAMPLES || spanMs < ETA_MIN_MS) return previous;
  const average = (tracker.lastMB - tracker.baseMB) / (spanMs / 1000);
  if (!Number.isFinite(average) || average <= 0) return previous;
  return previous === undefined ? average : previous + SPEED_SMOOTHING * (average - previous);
}
