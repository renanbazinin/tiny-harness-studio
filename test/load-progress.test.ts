import type { InitProgressReport } from "@mlc-ai/web-llm";
import { describe, expect, it } from "vitest";
import {
  advanceLoadProgress,
  completeLoadProgress,
  createLoadProgress,
  LOAD_PROGRESS_BANDS,
  loadProgressDisplay,
  parseLoadReportText,
  type LoadProgressCode,
  type LoadProgressReport,
  type LoadProgressState,
} from "../src/state/loadProgress";

const MiB = 1024 * 1024;

// ---------------------------------------------------------------------------
// Reports built with the same string concatenation as @mlc-ai/web-llm lib/index.js:
// fetchTensorCacheInternal's reportCallback ("Fetching param cache" / "Loading model from cache"),
// the GPU shader-module loop, and reload's "Finish loading". WebLLM's "MB" is MiB rounded up; its
// percent is rounded down.
// ---------------------------------------------------------------------------

const START: LoadProgressReport = { progress: 0, timeElapsed: 0, text: "Start to fetch params" };
const FINISH: LoadProgressReport = { progress: 1, timeElapsed: 38.412, text: "Finish loading on WebGPU - apple" };
/** What the hook shows itself before WebLLM reports anything. */
const WORKER_STARTING: LoadProgressReport = { progress: 0, timeElapsed: 0, text: "Starting the WebGPU worker…" };

function fetching(iter: number, shards: number, fetchedBytes: number, totalBytes: number, secs: number): LoadProgressReport {
  let text = "Fetching param cache[" + iter + "/" + shards + "]: ";
  text += Math.ceil(fetchedBytes / (1024 * 1024)).toString() + "MB fetched. ";
  text += Math.floor((fetchedBytes * 100) / totalBytes).toString() + "% completed, ";
  text += secs + " secs elapsed.";
  text += " It can take a while when we first visit this page to populate the cache.";
  text += " Later refreshes will become faster.";
  return { progress: fetchedBytes / totalBytes, timeElapsed: secs, text };
}

function fromCache(iter: number, shards: number, loadedBytes: number, totalBytes: number, secs: number): LoadProgressReport {
  let text = "Loading model from cache[" + iter + "/" + shards + "]: ";
  text += Math.ceil(loadedBytes / (1024 * 1024)).toString() + "MB loaded. ";
  text += Math.floor((loadedBytes * 100) / totalBytes).toString() + "% completed, ";
  text += secs + " secs elapsed.";
  return { progress: loadedBytes / totalBytes, timeElapsed: secs, text };
}

function shaderModules(done: number, total: number, secs: number): LoadProgressReport {
  const progress = done / total;
  let text = "Loading GPU shader modules[" + done + "/" + total + "]: ";
  text += Math.floor(progress * 100).toString() + "% completed, ";
  text += secs + " secs elapsed.";
  return { progress, timeElapsed: secs, text };
}

// A Gemma-2-2B-sized model: 42 shards, 1,346 MiB (its preset says ~1,400 MB).
const SHARD_BYTES = Array.from({ length: 42 }, (_, i) => (i === 41 ? 34 : 32) * MiB);
const TOTAL_BYTES = SHARD_BYTES.reduce((sum, bytes) => sum + bytes, 0);
const TOTAL_MIB = TOTAL_BYTES / MiB;
const PRESET_MB = 1400;

/** MiB fetched after `count` shards. */
const fetchedAfter = (count: number) => SHARD_BYTES.slice(0, count).reduce((sum, bytes) => sum + bytes, 0) / MiB;

type Step = { at: number; report: LoadProgressReport };

/** Shards finishing one after another at a steady speed; the first `cachedShards` are cache hits 5 ms apart. */
function downloadSteps(fetchAt: number, mibPerSec: number, cachedShards = 0): Step[] {
  let fetched = 0;
  let networkAt = fetchAt + cachedShards * 5;
  return SHARD_BYTES.map((bytes, i) => {
    fetched += bytes;
    let at: number;
    if (i < cachedShards) {
      at = fetchAt + (i + 1) * 5;
    } else {
      networkAt += (bytes / MiB / mibPerSec) * 1000;
      at = networkAt;
    }
    const secs = Math.ceil((at - fetchAt) / 1000);
    return { at, report: fetching(i + 1, SHARD_BYTES.length, fetched, TOTAL_BYTES, secs) };
  });
}

function loadSteps(startAt: number, stepMs = 80): Step[] {
  let loaded = 0;
  return SHARD_BYTES.map((bytes, i) => {
    loaded += bytes;
    const at = startAt + (i + 1) * stepMs;
    return { at, report: fromCache(i + 1, SHARD_BYTES.length, loaded, TOTAL_BYTES, Math.ceil((at - startAt) / 1000)) };
  });
}

/** WebLLM reports shader modules at most once a second, plus the final one. */
function shaderSteps(startAt: number): Step[] {
  return [20, 45, 67].map((done, i) => ({ at: startAt + (i + 1) * 1000, report: shaderModules(done, 67, i + 1) }));
}

function last<T>(items: readonly T[]): T {
  const item = items[items.length - 1];
  if (item === undefined) throw new Error("empty list");
  return item;
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`no item ${index}`);
  return item;
}

/** Feed the steps in order, keeping every intermediate state. */
function feed(state: LoadProgressState, steps: readonly Step[]): LoadProgressState[] {
  const out: LoadProgressState[] = [];
  let current = state;
  for (const step of steps) {
    current = advanceLoadProgress(current, step.report, step.at);
    out.push(current);
  }
  return out;
}

function expectNeverBackwards(states: readonly LoadProgressState[]) {
  for (let i = 1; i < states.length; i++) {
    const before = at(states, i - 1);
    const after = at(states, i);
    expect(after.overall).toBeGreaterThanOrEqual(before.overall);
    expect(loadProgressDisplay(after).percent).toBeGreaterThanOrEqual(loadProgressDisplay(before).percent);
  }
}

/** Display codes in order, without repeats. */
function codeSequence(states: readonly LoadProgressState[]): LoadProgressCode[] {
  const codes: LoadProgressCode[] = [];
  for (const state of states) {
    const code = loadProgressDisplay(state).code;
    if (codes[codes.length - 1] !== code) codes.push(code);
  }
  return codes;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

describe("parseLoadReportText", () => {
  it("reads WebLLM's report texts", () => {
    expect(
      parseLoadReportText(
        "Fetching param cache[1/42]: 32MB fetched. 2% completed, 4 secs elapsed. It can take a while when we first visit this page to populate the cache. Later refreshes will become faster.",
      ),
    ).toEqual({ kind: "download", mb: 32, percent: 2, shardIndex: 1, shardTotal: 42 });
    expect(parseLoadReportText("Loading model from cache[3/42]: 96MB loaded. 7% completed, 1 secs elapsed.")).toEqual({
      kind: "load-cache",
      mb: 96,
      percent: 7,
      shardIndex: 3,
      shardTotal: 42,
    });
    expect(parseLoadReportText("Loading GPU shader modules[40/67]: 59% completed, 3 secs elapsed.")).toEqual({
      kind: "shaders",
      percent: 59,
      shardIndex: 40,
      shardTotal: 67,
    });
    expect(parseLoadReportText("Start to fetch params")).toEqual({ kind: "fetch-start" });
    expect(parseLoadReportText("Finish loading on WebGPU - apple")).toEqual({ kind: "finish" });
    expect(parseLoadReportText("Finish loading on WebGPU - NVIDIA GeForce RTX 3060 Laptop GPU")).toEqual({
      kind: "finish",
    });
  });

  it("calls anything else unknown, without throwing", () => {
    expect(parseLoadReportText("Starting the WebGPU worker…")).toEqual({ kind: "unknown" });
    expect(parseLoadReportText("")).toEqual({ kind: "unknown" });
    expect(parseLoadReportText(42)).toEqual({ kind: "unknown" });
    expect(parseLoadReportText(null)).toEqual({ kind: "unknown" });
    expect(parseLoadReportText("Fetching param cache[3/0]: NaNMB fetched.")).toEqual({ kind: "download" });
  });
});

describe("load progress: one bar that only goes up", () => {
  it("accepts WebLLM's InitProgressReport as is", () => {
    const report: InitProgressReport = { progress: 0, timeElapsed: 0, text: "Start to fetch params" };
    const state = advanceLoadProgress(createLoadProgress({ startedAt: 0 }), report, 10);
    expect(state.phase).toBe("download");
  });

  it("defines the bands", () => {
    expect(LOAD_PROGRESS_BANDS).toEqual({
      uncached: { download: [0, 0.85], load: [0.85, 0.97], shaders: [0.97, 1] },
      cached: { load: [0, 0.9], shaders: [0.9, 1] },
    });
  });

  it("not cached: download 0–85 %, loading 85–97 %, shaders 97–100 %", () => {
    const t0 = 1_700_000_000_000;
    const fetchAt = t0 + 2_500;
    const download = downloadSteps(fetchAt, 8);
    const load = loadSteps(last(download).at + 200);
    const shaders = shaderSteps(last(load).at + 100);
    const finishAt = last(shaders).at + 300;

    const initial = createLoadProgress({ startedAt: t0, totalMB: PRESET_MB });
    const head = feed(initial, [
      { at: t0 + 40, report: WORKER_STARTING },
      { at: fetchAt, report: START },
    ]);
    const downloading = feed(last(head), download);
    const loading = feed(last(downloading), load);
    const preparing = feed(last(loading), shaders);
    const finished = advanceLoadProgress(last(preparing), FINISH, finishAt);
    const done = completeLoadProgress(finished, finishAt + 20);
    const all = [initial, ...head, ...downloading, ...loading, ...preparing, finished, done];

    expectNeverBackwards(all);
    expect(at(head, 0)).toMatchObject({ phase: "checking", overall: 0 });
    expect(at(head, 1)).toMatchObject({ phase: "download", overall: 0, downloadedMB: 0 });
    for (const state of downloading) {
      expect(state.phase).toBe("download");
      expect(state.overall).toBeLessThanOrEqual(0.85 + 1e-12);
    }
    expect(last(downloading).overall).toBeCloseTo(0.85, 12);
    for (const state of loading) {
      expect(state.phase).toBe("load-cache");
      expect(state.overall).toBeGreaterThanOrEqual(0.85);
      expect(state.overall).toBeLessThanOrEqual(0.97 + 1e-12);
    }
    expect(last(loading).overall).toBeCloseTo(0.97, 12);
    for (const state of preparing) {
      expect(state.phase).toBe("shaders");
      expect(state.overall).toBeGreaterThanOrEqual(0.97);
      expect(state.overall).toBeLessThanOrEqual(1);
    }
    expect(codeSequence(all)).toEqual(["checking", "downloading", "loading", "preparing", "ready"]);
    for (const state of all.slice(0, -1)) expect(loadProgressDisplay(state).percent).toBeLessThanOrEqual(99);
    expect(loadProgressDisplay(done)).toEqual({
      code: "ready",
      percent: 100,
      params: { elapsedSec: Math.floor((finishAt + 20 - t0) / 1000) },
    });
    expect(done).toMatchObject({ phase: "done", overall: 1, cached: false, downloadSeen: true, downloadedMB: 1346 });
    expect(done.totalMB).toBeCloseTo(TOTAL_MIB, 6);
    expect(done.etaSec).toBeUndefined();
  });

  it("not cached: MB of the exact size, and an ETA from the average speed", () => {
    const fetchAt = 10_000;
    const started = advanceLoadProgress(createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }), START, fetchAt);
    expect(loadProgressDisplay(started)).toEqual({
      code: "downloading",
      percent: 0,
      params: { doneMB: 0, totalMB: 1400, elapsedSec: 10 },
    });

    const states = feed(started, downloadSteps(fetchAt, 8));
    // Under 5 % fetched: the preset's size stays; no speed yet.
    expect(at(states, 0)).toMatchObject({ downloadedMB: 32, totalMB: 1400, shardIndex: 1, shardTotal: 42 });
    expect(at(states, 1)).toMatchObject({ downloadedMB: 64, totalMB: 1400 });
    expect(at(states, 0).etaSec).toBeUndefined();
    expect(at(states, 1).etaSec).toBeUndefined();
    // 7 %: the exact size implied by WebLLM's counter; the speed is measured over the first 8 s.
    expect(at(states, 2).totalMB).toBeCloseTo(TOTAL_MIB, 6);
    expect(at(states, 2).mbPerSec).toBeCloseTo(8, 6);
    for (let i = 2; i < states.length; i++) {
      const ideal = (TOTAL_MIB - fetchedAfter(i + 1)) / 8;
      const eta = at(states, i).etaSec;
      expect(eta).toBeDefined();
      expect(Math.abs((eta ?? -1) - ideal)).toBeLessThanOrEqual(1);
    }
    expect(loadProgressDisplay(at(states, 9))).toEqual({
      code: "downloading",
      percent: 20,
      params: { doneMB: 320, totalMB: 1346, etaSec: 129, elapsedSec: 50 },
    });
    expect(last(states).etaSec).toBe(0);
  });

  it("cached (hint): loading 0–90 %, shaders 90–100 %, no download numbers", () => {
    const initial = createLoadProgress({ startedAt: 0, totalMB: PRESET_MB, cachedHint: true });
    const head = feed(initial, [
      { at: 30, report: WORKER_STARTING },
      { at: 1_200, report: START },
    ]);
    // No "downloading" flash for a model that is on this device.
    expect(last(head)).toMatchObject({ phase: "checking", overall: 0, cached: true });
    const loading = feed(last(head), loadSteps(1_300));
    const preparing = feed(last(loading), shaderSteps(last(loading).lastAt + 50));
    const finished = advanceLoadProgress(last(preparing), FINISH, last(preparing).lastAt + 200);
    const done = completeLoadProgress(finished, finished.lastAt + 10);
    const all = [initial, ...head, ...loading, ...preparing, finished, done];

    expectNeverBackwards(all);
    for (const state of loading) {
      expect(state).toMatchObject({ phase: "load-cache", cached: true });
      expect(state.overall).toBeLessThanOrEqual(0.9 + 1e-12);
    }
    expect(at(loading, 0).overall).toBeCloseTo(0.9 * (32 / TOTAL_MIB), 12);
    expect(last(loading).overall).toBeCloseTo(0.9, 12);
    for (const state of preparing) {
      expect(state.overall).toBeGreaterThanOrEqual(0.9);
      expect(state.overall).toBeLessThanOrEqual(1);
    }
    expect(codeSequence(all)).toEqual(["checking", "loading", "preparing", "ready"]);
    for (const state of all) {
      expect(state.etaSec).toBeUndefined();
      expect(state.downloadedMB).toBeUndefined();
      expect(Object.keys(loadProgressDisplay(state).params)).toEqual(["elapsedSec"]);
    }
    expect(done).toMatchObject({ phase: "done", cached: true, downloadSeen: false });
  });

  it("cached without a hint: the first 'Loading model from cache' switches to the two-band mapping", () => {
    let state = advanceLoadProgress(createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }), START, 1_000);
    expect(state).toMatchObject({ phase: "download", cached: false });
    const first = at(loadSteps(1_100), 0);
    state = advanceLoadProgress(state, first.report, first.at);
    expect(state).toMatchObject({ phase: "load-cache", cached: true, downloadSeen: false });
    expect(state.overall).toBeCloseTo(0.9 * (32 / TOTAL_MIB), 12);
    expect(loadProgressDisplay(state)).toMatchObject({ code: "loading", percent: 2 });
  });

  it("a wrong cache hint is corrected by the first download report", () => {
    const hinted = advanceLoadProgress(
      createLoadProgress({ startedAt: 0, totalMB: PRESET_MB, cachedHint: true }),
      START,
      1_000,
    );
    const states = feed(hinted, downloadSteps(1_000, 8).slice(0, 5));
    expect(at(states, 0)).toMatchObject({ phase: "download", cached: false, downloadSeen: true });
    expect(last(states).overall).toBeCloseTo(0.85 * (160 / TOTAL_MIB), 12);
    expect(loadProgressDisplay(last(states)).code).toBe("downloading");
  });

  it("resumed download: cached shards fill the bar at once but do not count as network speed", () => {
    const fetchAt = 5_000;
    const started = advanceLoadProgress(createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }), START, fetchAt);
    const steps = downloadSteps(fetchAt, 8, 12);
    const states = feed(started, steps);
    expectNeverBackwards([started, ...states]);

    const burstEnd = at(states, 11);
    expect(burstEnd.downloadedMB).toBe(384);
    expect(burstEnd.overall).toBeCloseTo(0.85 * (384 / TOTAL_MIB), 12);
    expect(loadProgressDisplay(burstEnd).percent).toBe(24);
    expect(burstEnd.etaSec).toBeUndefined();

    // Measured from the end of the burst once two network shards (8 s) are in.
    expect(at(states, 12).etaSec).toBeUndefined();
    expect(at(states, 13).etaSec).toBeUndefined();
    expect(at(states, 14).mbPerSec).toBeCloseTo(8, 6);
    expect(at(states, 14).etaSec).toBe(Math.ceil((TOTAL_MIB - 480) / 8));
    // Averaging from the fetch start would have claimed about 40 MB/s.
    expect(480 / ((at(steps, 14).at - fetchAt) / 1000)).toBeGreaterThan(35);
  });

  it("bursts from WebLLM's four parallel fetches still give a steady ETA", () => {
    // Four loops in lockstep: four shards finish within 15 ms every 16 s (8 MiB/s overall).
    const fetchAt = 2_000;
    const times: number[] = [];
    for (let burst = 1; burst <= 10; burst++) for (let j = 0; j < 4; j++) times.push(fetchAt + burst * 16_000 + j * 5);
    times.push(fetchAt + 164_000, fetchAt + 168_250);
    let fetched = 0;
    const steps = times.map((time, i) => {
      fetched += at(SHARD_BYTES, i);
      return { at: time, report: fetching(i + 1, 42, fetched, TOTAL_BYTES, Math.ceil((time - fetchAt) / 1000)) };
    });
    const started = advanceLoadProgress(createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }), START, fetchAt);
    const states = feed(started, steps);

    // A burst seen halfway would understate the speed (and overstate the ETA): wait for its end.
    for (const state of states.slice(0, 4)) expect(state.etaSec).toBeUndefined();
    for (let i = 4; i < states.length; i++) {
      const ideal = (TOTAL_MIB - fetchedAfter(i + 1)) / 8;
      const eta = at(states, i).etaSec ?? -1;
      expect(eta).toBeGreaterThanOrEqual(Math.floor(ideal));
      expect(eta).toBeLessThanOrEqual(Math.ceil(ideal) + 1);
    }
  });

  it("the ETA waits for two reports spanning three seconds", () => {
    const fetchAt = 1_000;
    const started = advanceLoadProgress(createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }), START, fetchAt);
    const quick = [1, 2, 3, 4].map((k) => ({
      at: fetchAt + k * 1_000,
      report: fetching(k, 42, k * 32 * MiB, TOTAL_BYTES, k),
    }));
    const states = feed(started, quick);
    // Report 3 is measured at report 2: two samples, but only two seconds.
    expect(states.map((s) => s.etaSec === undefined)).toEqual([true, true, true, false]);
    expect(at(states, 3).mbPerSec).toBeCloseTo(32, 6);
    expect(at(states, 3).etaSec).toBe(Math.ceil((TOTAL_MIB - 128) / 32));

    // Slow shards: one sample is not enough however long it took.
    let slow = advanceLoadProgress(createLoadProgress({ startedAt: 0 }), START, 0);
    slow = advanceLoadProgress(slow, fetching(1, 42, 32 * MiB, TOTAL_BYTES, 20), 20_000);
    expect(slow.etaSec).toBeUndefined();
    // Without a size from the caller, the size implied by the first report is used at once.
    expect(slow.totalMB).toBeCloseTo(TOTAL_MIB, 6);
    slow = advanceLoadProgress(slow, fetching(2, 42, 64 * MiB, TOTAL_BYTES, 40), 40_000);
    expect(slow.etaSec).toBeUndefined();
    slow = advanceLoadProgress(slow, fetching(3, 42, 96 * MiB, TOTAL_BYTES, 60), 60_000);
    expect(slow.mbPerSec).toBeCloseTo(1.6, 6);
    expect(slow.etaSec).toBe(Math.ceil((TOTAL_MIB - 96) / 1.6));

    // Without "Start to fetch params" the first download report is the base.
    const noStart = feed(
      createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }),
      [5_000, 9_000, 13_000, 17_000].map((time, i) => ({
        at: time,
        report: fetching(i + 1, 42, (i + 1) * 32 * MiB, TOTAL_BYTES, time / 1000),
      })),
    );
    expect(noStart.slice(0, 3).every((s) => s.etaSec === undefined)).toBe(true);
    expect(at(noStart, 3).mbPerSec).toBeCloseTo(8, 6);
  });

  it("has no ETA outside the download phase", () => {
    const fetchAt = 1_000;
    const started = advanceLoadProgress(createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }), START, fetchAt);
    const downloaded = feed(started, downloadSteps(fetchAt, 8));
    expect(at(downloaded, 40).etaSec).toBeDefined();

    const firstLoad = at(loadSteps(last(downloaded).lastAt + 100), 0);
    const loading = advanceLoadProgress(last(downloaded), firstLoad.report, firstLoad.at);
    expect(loading.etaSec).toBeUndefined();
    expect(loading.mbPerSec).toBeCloseTo(8, 6);
    expect(loadProgressDisplay(loading).params).toEqual({ elapsedSec: Math.floor(firstLoad.at / 1000) });

    const preparing = advanceLoadProgress(loading, shaderModules(20, 67, 1), firstLoad.at + 1_000);
    expect(preparing.etaSec).toBeUndefined();
    expect(Object.keys(loadProgressDisplay(preparing).params)).toEqual(["elapsedSec"]);
  });

  it("uses progress × size for MB when the text has none, and omits unknown MB", () => {
    let withSize = createLoadProgress({ startedAt: 0, totalMB: PRESET_MB });
    withSize = advanceLoadProgress(withSize, { progress: 0.5, text: "Fetching param cache[21/42]" }, 1_000);
    expect(withSize).toMatchObject({ downloadedMB: 700, totalMB: 1400 });
    expect(withSize.overall).toBeCloseTo(0.425, 12);
    expect(loadProgressDisplay(withSize).params).toEqual({ doneMB: 700, totalMB: 1400, elapsedSec: 1 });

    let noSize = createLoadProgress({ startedAt: 0 });
    noSize = advanceLoadProgress(noSize, { progress: 0.5, text: "Fetching param cache[21/42]" }, 1_000);
    expect(noSize.downloadedMB).toBeUndefined();
    expect(noSize.overall).toBeCloseTo(0.425, 12);
    expect(loadProgressDisplay(noSize).params).toEqual({ elapsedSec: 1 });
  });

  it("ignores reports from a phase that is already over", () => {
    const fetchAt = 1_000;
    const started = advanceLoadProgress(createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }), START, fetchAt);
    const downloaded = last(feed(started, downloadSteps(fetchAt, 8)));
    const firstLoad = at(loadSteps(downloaded.lastAt + 100), 0);
    const loading = advanceLoadProgress(downloaded, firstLoad.report, firstLoad.at);

    const lateDownload = advanceLoadProgress(loading, fetching(42, 42, TOTAL_BYTES, TOTAL_BYTES, 99), firstLoad.at + 50);
    expect(lateDownload).toMatchObject({ phase: "load-cache", overall: loading.overall, downloadedMB: 1346 });
    const lateStart = advanceLoadProgress(loading, START, firstLoad.at + 60);
    expect(lateStart).toMatchObject({ phase: "load-cache", overall: loading.overall });

    const preparing = advanceLoadProgress(loading, shaderModules(20, 67, 1), firstLoad.at + 1_000);
    const lateLoad = advanceLoadProgress(preparing, fromCache(42, 42, TOTAL_BYTES, TOTAL_BYTES, 3), firstLoad.at + 1_100);
    expect(lateLoad).toMatchObject({ phase: "shaders", overall: preparing.overall });
  });

  it("never throws and never moves back on unknown or malformed reports", () => {
    const garbage: unknown[] = [
      { progress: 1, text: "" },
      { progress: 0.75, text: "Something new in a future web-llm[3/4]: 75% completed" },
      { progress: Number.NaN, text: "???" },
      { progress: 7, text: undefined },
      { progress: "0.5", text: 42 },
      { text: "Fetching param cache[3/0]: NaNMB fetched." },
      { progress: Number.POSITIVE_INFINITY, text: "Loading model from cache[abc/def]" },
      { progress: Number.NaN, text: "Loading GPU shader modules" },
      { progress: -3, text: "Fetching param cache" },
      null,
      undefined,
      {},
    ];

    // Before WebLLM says anything, unknown texts keep "checking" at 0 % whatever their progress.
    let state = createLoadProgress({ startedAt: 0, totalMB: PRESET_MB });
    garbage.slice(0, 8).forEach((report, i) => {
      state = advanceLoadProgress(state, report as LoadProgressReport, 100 + i);
      expect(state).toMatchObject({ phase: "checking", overall: 0 });
    });

    // Mixed into a real uncached load, the bar never goes back.
    const real: Step[] = [
      { at: 1_000, report: START },
      ...downloadSteps(1_000, 8),
      ...loadSteps(200_000),
      ...shaderSteps(210_000),
    ];
    const states: LoadProgressState[] = [];
    let current = createLoadProgress({ startedAt: 0, totalMB: PRESET_MB });
    real.forEach((step, i) => {
      current = advanceLoadProgress(current, step.report, step.at);
      states.push(current);
      const report = garbage[i % garbage.length] as LoadProgressReport;
      current = advanceLoadProgress(current, report, step.at + 1);
      states.push(current);
    });
    expectNeverBackwards(states);
    expect(last(states)).toMatchObject({ phase: "shaders", overall: 1 });
  });

  it("is pure: the previous state is never modified", () => {
    const started = deepFreeze(
      advanceLoadProgress(createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }), START, 1_000),
    );
    const steps = [...downloadSteps(1_000, 8).slice(0, 4), ...loadSteps(60_000).slice(0, 2)];
    let state: LoadProgressState = started;
    for (const step of steps) state = deepFreeze(advanceLoadProgress(state, step.report, step.at));
    expect(started).toMatchObject({ phase: "download", overall: 0, downloadedMB: 0 });
    expect(deepFreeze(completeLoadProgress(state, 99_000)).phase).toBe("done");
  });
});

describe("load progress: time", () => {
  it("measures elapsed time on the caller's clock, never WebLLM's counter, and never backwards", () => {
    let state = createLoadProgress({ startedAt: 50_000, totalMB: PRESET_MB });
    state = advanceLoadProgress(state, { ...START, timeElapsed: 999 }, 53_500);
    expect(state).toMatchObject({ elapsedMs: 3_500, lastAt: 53_500 });

    const earlier = advanceLoadProgress(state, fetching(1, 42, 32 * MiB, TOTAL_BYTES, 999), 52_000);
    expect(earlier).toMatchObject({ elapsedMs: 3_500, lastAt: 53_500, downloadedMB: 32 });
    const notANumber = advanceLoadProgress(earlier, fetching(2, 42, 64 * MiB, TOTAL_BYTES, 999), Number.NaN);
    expect(notANumber).toMatchObject({ elapsedMs: 3_500, lastAt: 53_500, downloadedMB: 64 });

    // A ticking UI can show elapsed time between reports, never less than the last update.
    expect(loadProgressDisplay(notANumber).params.elapsedSec).toBe(3);
    expect(loadProgressDisplay(notANumber, 61_900).params.elapsedSec).toBe(11);
    expect(loadProgressDisplay(notANumber, 10).params.elapsedSec).toBe(3);

    // Once done, elapsed is the load time.
    const done = completeLoadProgress(notANumber, 70_000);
    expect(done.elapsedMs).toBe(20_000);
    expect(loadProgressDisplay(done, 99_000).params.elapsedSec).toBe(20);
  });

  it("treats a start time that is not a number as 0", () => {
    const state = createLoadProgress({ startedAt: Number.NaN, totalMB: Number.NaN });
    expect(state).toEqual({
      phase: "checking",
      overall: 0,
      startedAt: 0,
      lastAt: 0,
      elapsedMs: 0,
      cached: false,
      downloadSeen: false,
    });
  });
});

describe("load progress: completion", () => {
  it("'Finish loading' tops the bar, but 100 % and 'ready' wait for completeLoadProgress", () => {
    // E.g. the worker already had this model: WebLLM reports "Finish loading" straight away.
    let state = advanceLoadProgress(createLoadProgress({ startedAt: 0, cachedHint: true }), START, 100);
    state = advanceLoadProgress(state, FINISH, 500);
    expect(state).toMatchObject({ phase: "shaders", overall: 1 });
    expect(loadProgressDisplay(state)).toMatchObject({ code: "preparing", percent: 99 });

    const done = completeLoadProgress(state, 600);
    expect(done).toMatchObject({ phase: "done", overall: 1, elapsedMs: 600 });
    expect(loadProgressDisplay(done)).toEqual({ code: "ready", percent: 100, params: { elapsedSec: 0 } });
    expect(completeLoadProgress(done, 9_999)).toBe(done);
    expect(advanceLoadProgress(done, fetching(1, 42, 32 * MiB, TOTAL_BYTES, 1), 10_000)).toBe(done);
  });

  it("completes from any phase, dropping the ETA", () => {
    expect(loadProgressDisplay(completeLoadProgress(createLoadProgress({ startedAt: 0 }), 1_000))).toEqual({
      code: "ready",
      percent: 100,
      params: { elapsedSec: 1 },
    });
    const fetchAt = 1_000;
    const started = advanceLoadProgress(createLoadProgress({ startedAt: 0, totalMB: PRESET_MB }), START, fetchAt);
    const midDownload = at(feed(started, downloadSteps(fetchAt, 8)), 10);
    expect(midDownload.etaSec).toBeDefined();
    const done = completeLoadProgress(midDownload, midDownload.lastAt + 5);
    expect(done.etaSec).toBeUndefined();
    expect(done.speed).toBeUndefined();
    expect(loadProgressDisplay(done).percent).toBe(100);
  });

  it("rounds the percent without floating-point slips and caps it at 99 before done", () => {
    const base = createLoadProgress({ startedAt: 0 });
    expect(loadProgressDisplay({ ...base, phase: "download", overall: 0.29 }).percent).toBe(29);
    expect(loadProgressDisplay({ ...base, phase: "download", overall: 0.57 }).percent).toBe(57);
    expect(loadProgressDisplay({ ...base, phase: "shaders", overall: 0.999 }).percent).toBe(99);
    expect(loadProgressDisplay({ ...base, phase: "shaders", overall: 1 }).percent).toBe(99);
  });
});
