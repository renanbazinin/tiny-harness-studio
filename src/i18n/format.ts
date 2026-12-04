/**
 * Locale-aware number, size, duration and date formatting (pure, no React, no clock reads).
 *
 * English output is fixed and matches the compact style used across the app
 * (245 · 1.2K · 12K · 1.3M, 0.4s · 1m 05s, 640 MB · 1.4 GB). Other locales go through `Intl`
 * with the same thresholds. Arabic uses Latin digits (see `LOCALE_INFO.ar.intl`).
 *
 * Every formatter accepts `undefined`, `null`, `NaN` and out-of-range input without throwing; what
 * each returns is documented on {@link Formatters}. Numeric formatters return
 * {@link MISSING_VALUE} ("—") for unknown values, date formatters return "".
 *
 * Right-to-left locales: a numeric result that contains Latin letters (Hebrew keeps "MB", "GB", "kB"
 * and the compact "K" in Latin script) comes wrapped in U+2066 LEFT-TO-RIGHT ISOLATE … U+2069 POP
 * DIRECTIONAL ISOLATE. Without it, the space between the number and its unit resolves to the
 * paragraph's right-to-left direction and the two swap ("GB 1.4"). Results in Arabic script (Arabic
 * units) and every left-to-right locale stay as `Intl` writes them.
 */
import { DEFAULT_LOCALE, LOCALE_INFO, isLocale, type Locale } from "./locales";

/** Placeholder shown for a number that is missing or not finite. */
export const MISSING_VALUE = "—";

/** U+2066 LEFT-TO-RIGHT ISOLATE: opens a run that keeps its own left-to-right order. */
export const LTR_ISOLATE = "\u2066";
/** U+2069 POP DIRECTIONAL ISOLATE: closes {@link LTR_ISOLATE}. */
export const POP_ISOLATE = "\u2069";

const LATIN_LETTER = /[A-Za-z]/;

type MaybeNumber = number | null | undefined;

/** Formatters bound to one locale; see {@link createFormatters}. */
export type Formatters = {
  readonly locale: Locale;
  /**
   * `Intl.NumberFormat` with the given options: en 1,234.5 · ru 1 234,5 · ar 1,234.5.
   * Negative numbers keep their sign. Missing / NaN / ±Infinity → "—". Invalid options fall back
   * to the default format instead of throwing.
   */
  number(n: MaybeNumber, options?: Intl.NumberFormatOptions): string;
  /**
   * Short count, for tokens and similar: en 245 · 1.2K · 12K · 1.3M; ru 1,2 тыс.; ar 1.2 ألف.
   * Rounded to an integer first. Negative → "0". Missing / NaN → "—".
   */
  compact(n: MaybeNumber): string;
  /**
   * `fraction` 0.5 → "50%" (en). `digits` = maximum fraction digits (0–4, default 0).
   * Negative fractions keep their sign. Missing / NaN / ±Infinity → "—".
   */
  percent(fraction: MaybeNumber, digits?: number): string;
  /**
   * Elapsed time. en (exact): 0.4s · 4.2s · 42s · 1m 05s · 1h 02m. Other locales use narrow
   * `Intl` units with the same thresholds and the locale's own unit-list joiner, without zero
   * padding and without a trailing zero part (ru 1 мин 5 с · 2 мин; ar 1 د و5 ث).
   * Missing / NaN / negative → "—".
   */
  duration(ms: MaybeNumber): string;
  /**
   * Model / download sizes given in megabytes: en 640 MB · 1.4 GB (GB = MB / 1024, from 1000 MB).
   * Missing / NaN / negative → "—".
   */
  megabytes(mb: MaybeNumber): string;
  /**
   * Raw byte counts (1024-based): en 512 B · 3.4 KB · 625 KB · 1.4 MB, then as
   * {@link Formatters.megabytes} from 10 MB. Missing / NaN / negative → "—".
   */
  bytes(n: MaybeNumber): string;
  /**
   * Message / list timestamps: time of day when `ts` is on the same local day as `now`
   * (en 3:04 PM · ru 15:04), a short date in the same year (Dec 3), else a date with the year.
   * Missing / NaN / out-of-range `ts` → "". An invalid `now` gives the full date. Negative
   * timestamps are ordinary dates before 1970.
   */
  clock(ts: MaybeNumber, now: number): string;
  /** Date with year: en Dec 3, 2026 · ru 3 дек. 2026 г. · ar 3 ديسمبر 2026. Missing / invalid → "". */
  date(ts: MaybeNumber): string;
  /** Date and time: en Dec 3, 2026, 3:04 PM. Missing / invalid → "". */
  dateTime(ts: MaybeNumber): string;
  /**
   * Relative time via `Intl.RelativeTimeFormat` (numeric "auto"): "now" under 45 s, then
   * minutes, hours, days, weeks, months, years ("3 hours ago", "yesterday", "in 2 days").
   * Future timestamps read "in …". Missing / invalid `ts` or `now` → "".
   */
  relative(ts: MaybeNumber, now: number): string;
  /** "a, b, and c" (en) · "a, b и c" (ru) · "a وb وc" (ar). Empty list → "". Non-strings are skipped. */
  list(items: readonly string[]): string;
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const cache = new Map<Locale, Formatters>();

/**
 * Formatters for `locale`, created once per locale and reused (all `Intl` objects inside are
 * cached too). An unsupported value falls back to English.
 */
export function createFormatters(locale: Locale): Formatters {
  const id: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  let formatters = cache.get(id);
  if (!formatters) {
    formatters = buildFormatters(id);
    cache.set(id, formatters);
  }
  return formatters;
}

function isFiniteNumber(n: MaybeNumber): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** "1.0" → "1", "1.4" → "1.4". */
function trimZero(fixed: string): string {
  return fixed.replace(/\.0$/, "");
}

function validDate(ts: MaybeNumber): Date | null {
  if (!isFiniteNumber(ts)) return null;
  const d = new Date(ts);
  return Number.isFinite(d.getTime()) ? d : null;
}

function buildFormatters(locale: Locale): Formatters {
  const tag = LOCALE_INFO[locale].intl;
  const english = locale === "en";

  const numberFormats = new Map<string, Intl.NumberFormat>();
  const nf = (options?: Intl.NumberFormatOptions): Intl.NumberFormat => {
    const key = options ? JSON.stringify(options) : "";
    let f = numberFormats.get(key);
    if (!f) {
      try {
        f = new Intl.NumberFormat(tag, options);
      } catch {
        f = new Intl.NumberFormat(tag);
      }
      numberFormats.set(key, f);
    }
    return f;
  };

  const dateFormats = new Map<string, Intl.DateTimeFormat>();
  const dtf = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
    const key = JSON.stringify(options);
    let f = dateFormats.get(key);
    if (!f) {
      f = new Intl.DateTimeFormat(tag, options);
      dateFormats.set(key, f);
    }
    return f;
  };

  let unitList: Intl.ListFormat | null | undefined;
  const joinUnits = (parts: string[]): string => {
    if (unitList === undefined) {
      unitList = typeof Intl.ListFormat === "function" ? new Intl.ListFormat(tag, { type: "unit", style: "narrow" }) : null;
    }
    return unitList ? unitList.format(parts) : parts.join(" ");
  };

  let conjunction: Intl.ListFormat | null | undefined;
  let relativeFormat: Intl.RelativeTimeFormat | null | undefined;

  /** Time units use the narrow style (4,2 с · 4.2 שנ׳), sizes the short one (1,4 ГБ · 1.4 غ.ب). */
  const unit = (
    name: "second" | "minute" | "hour" | "byte" | "kilobyte" | "megabyte" | "gigabyte",
    value: number,
    maxFractionDigits = 0,
    minFractionDigits = maxFractionDigits,
  ): string =>
    nf({
      style: "unit",
      unit: name,
      unitDisplay: name === "second" || name === "minute" || name === "hour" ? "narrow" : "short",
      minimumFractionDigits: minFractionDigits,
      maximumFractionDigits: maxFractionDigits,
    }).format(value);

  const number: Formatters["number"] = (n, options) => {
    if (!isFiniteNumber(n)) return MISSING_VALUE;
    return nf(options).format(n);
  };

  const compact: Formatters["compact"] = (n) => {
    if (!isFiniteNumber(n)) return MISSING_VALUE;
    const v = Math.max(0, Math.round(n));
    if (english) {
      if (v < 1000) return String(v);
      if (v < 9_950) return `${trimZero((v / 1000).toFixed(1))}K`;
      if (v < 999_500) return `${Math.round(v / 1000)}K`;
      if (v < 999_950_000) return `${trimZero((v / 1_000_000).toFixed(1))}M`;
      return `${trimZero((v / 1_000_000_000).toFixed(1))}B`;
    }
    // One decimal below 10K and from 1M on, whole thousands in between (12K, not 12.4K).
    const fractionDigits = v < 9_950 || v >= 999_500 ? 1 : 0;
    return nf({ notation: "compact", maximumFractionDigits: fractionDigits }).format(v);
  };

  const percent: Formatters["percent"] = (fraction, digits = 0) => {
    if (!isFiniteNumber(fraction)) return MISSING_VALUE;
    const d = Number.isFinite(digits) ? Math.min(4, Math.max(0, Math.round(digits))) : 0;
    return nf({ style: "percent", minimumFractionDigits: 0, maximumFractionDigits: d }).format(fraction);
  };

  const duration: Formatters["duration"] = (ms) => {
    if (!isFiniteNumber(ms) || ms < 0) return MISSING_VALUE;
    const tenths = Math.round(ms / 100);
    if (tenths < 100) return english ? `${(tenths / 10).toFixed(1)}s` : unit("second", tenths / 10, 1);
    const totalSeconds = Math.round(ms / SECOND);
    if (totalSeconds < 60) return english ? `${totalSeconds}s` : unit("second", totalSeconds);
    const totalMinutes = Math.floor(totalSeconds / 60);
    if (totalMinutes < 60) {
      const seconds = totalSeconds % 60;
      if (english) return `${totalMinutes}m ${String(seconds).padStart(2, "0")}s`;
      return seconds === 0 ? unit("minute", totalMinutes) : joinUnits([unit("minute", totalMinutes), unit("second", seconds)]);
    }
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (english) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
    return minutes === 0 ? unit("hour", hours) : joinUnits([unit("hour", hours), unit("minute", minutes)]);
  };

  const megabytes: Formatters["megabytes"] = (mb) => {
    if (!isFiniteNumber(mb) || mb < 0) return MISSING_VALUE;
    const roundedMb = Math.round(mb);
    if (roundedMb < 1000) return english ? `${roundedMb} MB` : unit("megabyte", roundedMb);
    const gb = mb / 1024;
    return english ? `${trimZero(gb.toFixed(1))} GB` : unit("gigabyte", gb, 1, 0);
  };

  const bytes: Formatters["bytes"] = (n) => {
    if (!isFiniteNumber(n) || n < 0) return MISSING_VALUE;
    if (Math.round(n) < 1000) return english ? `${Math.round(n)} B` : unit("byte", Math.round(n));
    const kb = n / 1024;
    if (Math.round(kb) < 1000) {
      const oneDecimal = kb < 9.95;
      if (english) return `${oneDecimal ? trimZero(kb.toFixed(1)) : Math.round(kb)} KB`;
      return unit("kilobyte", oneDecimal ? kb : Math.round(kb), oneDecimal ? 1 : 0, 0);
    }
    const mb = kb / 1024;
    if (mb < 9.95) return english ? `${trimZero(mb.toFixed(1))} MB` : unit("megabyte", mb, 1, 0);
    return megabytes(mb);
  };

  const clock: Formatters["clock"] = (ts, now) => {
    const d = validDate(ts);
    if (!d) return "";
    const n = validDate(now);
    if (n && d.getFullYear() === n.getFullYear()) {
      if (d.getMonth() === n.getMonth() && d.getDate() === n.getDate()) {
        return dtf({ hour: "numeric", minute: "2-digit" }).format(d);
      }
      return dtf({ month: "short", day: "numeric" }).format(d);
    }
    return dtf({ year: "numeric", month: "short", day: "numeric" }).format(d);
  };

  const date: Formatters["date"] = (ts) => {
    const d = validDate(ts);
    return d ? dtf({ year: "numeric", month: "short", day: "numeric" }).format(d) : "";
  };

  const dateTime: Formatters["dateTime"] = (ts) => {
    const d = validDate(ts);
    return d ? dtf({ year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d) : "";
  };

  const relative: Formatters["relative"] = (ts, now) => {
    const d = validDate(ts);
    const n = validDate(now);
    if (!d || !n) return "";
    if (relativeFormat === undefined) {
      relativeFormat =
        typeof Intl.RelativeTimeFormat === "function" ? new Intl.RelativeTimeFormat(tag, { numeric: "auto" }) : null;
    }
    const rtf = relativeFormat;
    const diff = d.getTime() - n.getTime();
    const abs = Math.abs(diff);
    const pick = (): [number, Intl.RelativeTimeFormatUnit] => {
      if (abs < 45 * SECOND) return [0, "second"];
      if (abs < 45 * MINUTE) return [Math.round(diff / MINUTE) || Math.sign(diff), "minute"];
      if (abs < 22 * HOUR) return [Math.round(diff / HOUR) || Math.sign(diff), "hour"];
      if (abs < 6.5 * DAY) return [Math.round(diff / DAY) || Math.sign(diff), "day"];
      if (abs < 26 * DAY) return [Math.round(diff / (7 * DAY)) || Math.sign(diff), "week"];
      if (abs < 320 * DAY) return [Math.round(diff / (30.4375 * DAY)) || Math.sign(diff), "month"];
      return [Math.round(diff / (365.25 * DAY)) || Math.sign(diff), "year"];
    };
    const [value, unitName] = pick();
    if (rtf) return rtf.format(value, unitName);
    return value === 0 ? "now" : `${value} ${unitName}`;
  };

  const list: Formatters["list"] = (items) => {
    const source: readonly unknown[] = Array.isArray(items) ? items : [];
    const strings = source.filter((item): item is string => typeof item === "string");
    if (strings.length === 0) return "";
    if (conjunction === undefined) {
      conjunction = typeof Intl.ListFormat === "function" ? new Intl.ListFormat(tag, { type: "conjunction", style: "long" }) : null;
    }
    return conjunction ? conjunction.format(strings) : strings.join(", ");
  };

  // Right-to-left locales: numeric results with Latin letters keep their own order (module note).
  // Wrapped here, at the public boundary, so `bytes` reusing `megabytes` never nests isolates.
  const rtl = LOCALE_INFO[locale].dir === "rtl";
  const keepLtr = <A extends unknown[]>(format: (...args: A) => string): ((...args: A) => string) =>
    rtl ? isolateLatin(format) : format;

  return Object.freeze({
    locale,
    number: keepLtr(number),
    compact: keepLtr(compact),
    percent: keepLtr(percent),
    duration: keepLtr(duration),
    megabytes: keepLtr(megabytes),
    bytes: keepLtr(bytes),
    clock,
    date,
    dateTime,
    relative,
    list,
  });
}

/** `format`, with every result that contains a Latin letter wrapped in a left-to-right isolate. */
function isolateLatin<A extends unknown[]>(format: (...args: A) => string): (...args: A) => string {
  return (...args: A): string => {
    const text = format(...args);
    return LATIN_LETTER.test(text) ? `${LTR_ISOLATE}${text}${POP_ISOLATE}` : text;
  };
}
