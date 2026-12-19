/**
 * The instant file report (src/state/fileReport.ts): what the empty chat's card says about a log or
 * a CSV, computed in code. Checked against the sample files (prod-outage.log, sales-2026.csv), against
 * the library's own numbers (`logProfile`, `aggregateTable`), and on small crafted files for each
 * finding and its line numbers. Also: every finding code has a message in every language.
 */
import { describe, expect, it } from "vitest";
import { aggregateTable, ingestDocument, splitLines, type StoredDocument } from "keyhole-harness";
import { SUPPORTED_LOCALES } from "../src/i18n/locales";
import { createTranslator } from "../src/i18n/translate";
import { buildSampleFiles } from "../src/samples";
import {
  buildCsvReport,
  buildFileReport,
  buildLogReport,
  FINDING_CODES,
  lineStamp,
  MAX_BARS,
  MAX_FINDINGS,
  needsAnalyzeButton,
  parseMinuteKey,
  REPORT_AUTO_BYTES,
  reportKindOf,
  robustSpikes,
  slashedDateOrder,
  stampMs,
  type CsvReport,
  type Finding,
  type FindingCode,
} from "../src/state/fileReport";

const SAMPLES = buildSampleFiles();

async function sample(name: string): Promise<StoredDocument> {
  const spec = SAMPLES.find((file) => file.name === name);
  if (!spec) throw new Error(`no sample ${name}`);
  return ingestDocument({ id: spec.id, name: spec.name, mimeType: spec.mimeType, text: spec.text });
}

function ingest(name: string, text: string): Promise<StoredDocument> {
  return ingestDocument({ name, text });
}

function findingsOf<C extends FindingCode>(report: { findings: readonly Finding[] }, code: C): Array<Extract<Finding, { code: C }>> {
  return report.findings.filter((finding): finding is Extract<Finding, { code: C }> => finding.code === code);
}

async function csvReport(text: string, name = "data.csv"): Promise<CsvReport> {
  const report = await buildCsvReport(await ingest(name, text));
  if (report.kind !== "csv") throw new Error("not a CSV report");
  return report;
}

/** A number of two digits ("07"). */
const pad = (value: number): string => String(value).padStart(2, "0");

/** A log of `minutes` minutes from 2026-03-14 10:00, one INFO line a minute plus `errors(minute)` ERROR lines. */
function minuteLog(minutes: number, errors: (minute: number) => number): string {
  const lines: string[] = [];
  for (let minute = 0; minute < minutes; minute++) {
    const stamp = `2026-03-14T10:${String(minute).padStart(2, "0")}`;
    lines.push(`${stamp}:00Z INFO worker heartbeat ok`);
    for (let n = 0; n < errors(minute); n++) lines.push(`${stamp}:${String(10 + n).padStart(2, "0")}Z ERROR worker job ${n} failed`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Which files
// ---------------------------------------------------------------------------

describe("which files get a report", () => {
  it("reports on logs (also JSON-lines logs) and CSVs only", async () => {
    expect(reportKindOf({ format: "log" })).toBe("log");
    expect(reportKindOf({ format: "csv" })).toBe("csv");
    expect(reportKindOf({ format: "markdown" })).toBe("none");
    expect(reportKindOf({ format: "jsonl", logProfile: { levels: {}, topIssues: [] } })).toBe("log");
    const note = await sample("tiny-note.txt");
    expect((await buildFileReport(note)).kind).toBe("none");
    expect((await buildFileReport(await sample("architecture-handbook.md"))).findings).toEqual([]);
  });

  it("waits for Analyze file above 10 MB of log or 2 MB of CSV", () => {
    expect(needsAnalyzeButton({ format: "log", textBytes: REPORT_AUTO_BYTES.log })).toBe(false);
    expect(needsAnalyzeButton({ format: "log", textBytes: REPORT_AUTO_BYTES.log + 1 })).toBe(true);
    expect(REPORT_AUTO_BYTES.log).toBe(10 * 1024 * 1024);
    expect(needsAnalyzeButton({ format: "csv", textBytes: REPORT_AUTO_BYTES.csv + 1 })).toBe(true);
    expect(needsAnalyzeButton({ format: "csv", textBytes: REPORT_AUTO_BYTES.csv })).toBe(false);
    expect(needsAnalyzeButton({ format: "text", textBytes: 50 * 1024 * 1024 })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

describe("timestamps", () => {
  it("reads the minute keys of timeKey (with a year, without one, slashed)", () => {
    expect(parseMinuteKey("2026-11-18 02:16")).toBe(Date.UTC(2026, 10, 18, 2, 16) / 60_000);
    expect(parseMinuteKey("11-18 02:16")).toBe(Date.UTC(2000, 10, 18, 2, 16) / 60_000);
    expect(parseMinuteKey("11-18 02:16", { year: 2001 })).toBe(Date.UTC(2001, 10, 18, 2, 16) / 60_000);
    expect(parseMinuteKey("18/11/2026 02:16")).toBe(Date.UTC(2026, 10, 18, 2, 16) / 60_000);
    // On its own, month first when day first is not a date.
    expect(parseMinuteKey("11/18/2026 02:16")).toBe(Date.UTC(2026, 10, 18, 2, 16) / 60_000);
    // In the file's order: that order only.
    expect(parseMinuteKey("11/05/2026 02:16", { order: "mdy" })).toBe(Date.UTC(2026, 10, 5, 2, 16) / 60_000);
    expect(parseMinuteKey("11/05/2026 02:16", { order: "dmy" })).toBe(Date.UTC(2026, 4, 11, 2, 16) / 60_000);
    expect(parseMinuteKey("11/18/2026 02:16", { order: "dmy" })).toBeUndefined();
    expect(parseMinuteKey("2026-13-01 00:00")).toBeUndefined();
    expect(parseMinuteKey("soon")).toBeUndefined();
  });

  it("reads all the slashed dates of a file in one order", () => {
    // A first part over 12: day first; a second part over 12: month first.
    expect(slashedDateOrder(["11/05/2026 23:00", "18/05/2026 00:00"])).toBe("dmy");
    expect(slashedDateOrder(["11/05/2026 23:00", undefined, "11/18/2026 00:00"])).toBe("mdy");
    // Ambiguous: the part that changes from one date to the next is the day.
    expect(slashedDateOrder(["11/05/2026 23:58", "11/05/2026 23:59", "11/06/2026 00:00"])).toBe("mdy");
    expect(slashedDateOrder(["05/11/2026 23:59", "06/11/2026 00:00"])).toBe("dmy");
    // One date, or none: day first, as timeKey labels them.
    expect(slashedDateOrder(["11/05/2026 23:58", "11/05/2026 23:59"])).toBe("dmy");
    expect(slashedDateOrder(["2026-11-05 23:58", undefined])).toBe("dmy");
  });

  it("reads the timestamp families of extractTimestamp to the millisecond, zones included", () => {
    const base = Date.UTC(2026, 10, 18, 2, 0, 1);
    expect(stampMs("2026-11-18T02:00:01.238Z")).toBe(base + 238);
    expect(stampMs("2026-11-18 02:00:01")).toBe(base);
    expect(stampMs("2026-11-18T04:00:01+02:00")).toBe(base);
    expect(stampMs("2026/11/18 02:00:01")).toBe(base);
    expect(stampMs("18/Nov/2026:03:00:01 +0100")).toBe(base);
    expect(stampMs("Nov 18 02:00:01")).toBe(Date.UTC(2000, 10, 18, 2, 0, 1));
    expect(stampMs("Nov 18 02:00:01", 2001)).toBe(Date.UTC(2001, 10, 18, 2, 0, 1));
    expect(stampMs("Foo 18 02:00:01")).toBeUndefined();
    expect(stampMs("not a time")).toBeUndefined();
  });

  it("takes a line's minute and its seconds from one stamp: the first", () => {
    // Syslog, then the app's own ISO stamp (or dockerd's time="…"): the syslog stamp, as on the daemons' lines.
    expect(lineStamp("Nov 18 02:20:10 host app[2]: 2026-11-18T02:21:59Z ERROR write failed")).toEqual({
      key: "11-18 02:20",
      raw: "Nov 18 02:20:10",
    });
    expect(lineStamp('Nov 18 02:20:11 host dockerd[812]: time="2026-11-18T02:20:11.123456789Z" level=error msg="write failed"')).toEqual({
      key: "11-18 02:20",
      raw: "Nov 18 02:20:11",
    });
    // An access-log line with an ISO date in its URL: the request's stamp.
    expect(lineStamp('10.0.0.1 - - [18/Nov/2026:10:00:02 +0000] "GET /report?from=2026-01-01T00:00 HTTP/1.1" 200 512')).toEqual({
      key: "2026-11-18 10:00",
      raw: "18/Nov/2026:10:00:02 +0000",
    });
    // A first stamp only timeKey reads (glog, a slashed date) is the line's: its minute, no seconds.
    expect(lineStamp("E1118 02:20:10.123456 1 cert.go:12] certificate expires 2027-01-01T00:00:00Z")).toEqual({ key: "11-18 02:20" });
    expect(lineStamp("11/05/2026 23:00:00 ERROR token from 2026-11-01T00:00:00Z expired")).toEqual({ key: "11/05/2026 23:00" });
    expect(lineStamp('{"ts":1794968410,"level":"error","msg":"retry at 2026-11-18T03:00:00Z"}')).toEqual({ key: "2026-11-18 02:20" });
    // One stamp, or none.
    expect(lineStamp("2026-11-18T02:20:10.238Z INFO ok")).toEqual({ key: "2026-11-18 02:20", raw: "2026-11-18T02:20:10.238Z" });
    expect(lineStamp("11/05/2026 23:00:00 INFO tick")).toEqual({ key: "11/05/2026 23:00" });
    expect(lineStamp("ERROR no stamp here")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Unusual minutes
// ---------------------------------------------------------------------------

describe("robust spikes", () => {
  it("flags nothing in a flat series, a short one or below the minimum count", () => {
    expect(robustSpikes(Array(30).fill(3)).indexes).toEqual([]);
    expect(robustSpikes(Array(30).fill(0)).indexes).toEqual([]);
    expect(robustSpikes([0, 0, 0, 40]).indexes).toEqual([]);
    expect(robustSpikes([...Array(29).fill(0), 4]).indexes).toEqual([]);
  });

  it("uses the median and MAD", () => {
    const series = [1, 2, 0, 1, 0, 1, 2, 2, 2, 1, 2, 1, 1, 1, 1, 4, 8, 11, 5, 5, 1, 0, 2, 2, 1, 3, 1, 1, 0];
    const { indexes, median } = robustSpikes(series);
    expect(median).toBe(1);
    // z(8) = 7 / 1.4826 ≈ 4.7 and z(11) ≈ 6.7 pass; z(5) ≈ 2.7 does not.
    expect(indexes).toEqual([16, 17]);
  });

  it("falls back to the mean absolute deviation when MAD is 0 and flags a lone burst once", () => {
    const series = [...Array(20).fill(0), 12, ...Array(9).fill(0)];
    expect(robustSpikes(series)).toEqual({ indexes: [20], median: 0 });
  });
});

// ---------------------------------------------------------------------------
// Logs
// ---------------------------------------------------------------------------

describe("log report: prod-outage.log", () => {
  it("spans the profile's first and last timestamps and counts its levels", async () => {
    const doc = await sample("prod-outage.log");
    const report = buildLogReport(doc);
    const profile = doc.meta.logProfile!;
    expect(report.kind).toBe("log");
    expect(report.facts.firstTimestamp).toBe(profile.firstTimestamp);
    expect(report.facts.lastTimestamp).toBe(profile.lastTimestamp);
    expect(report.facts.spanMs).toBe(Date.parse(profile.lastTimestamp!) - Date.parse(profile.firstTimestamp!));
    expect(report.facts.lines).toBe(doc.meta.lines);
    expect(report.facts.levels.map((level) => level.level)).toEqual(["FATAL", "ERROR", "WARN", "INFO"]);
    for (const { level, count } of report.facts.levels) expect(count).toBe(profile.levels[level]);
    expect(report.facts.errorLines).toBe((profile.levels.ERROR ?? 0) + (profile.levels.FATAL ?? 0));
    expect(findingsOf(report, "no-timeline")).toEqual([]);
    expect(report.findings.length).toBeLessThanOrEqual(MAX_FINDINGS);
  });

  it("shows ERROR / FATAL templates with the real text of their first line", async () => {
    const doc = await sample("prod-outage.log");
    const lines = splitLines(doc.text);
    const templates = findingsOf(buildLogReport(doc), "template");
    const serious = templates.filter((finding) => finding.params.level === "ERROR" || finding.params.level === "FATAL");
    expect(serious.length).toBeGreaterThan(0);
    for (const finding of serious) {
      const real = lines[finding.line! - 1]!;
      // The example is that line (clipped), not the template with its placeholders.
      expect(real.startsWith(finding.params.example.replace(/…$/, ""))).toBe(true);
      expect(finding.params.example).not.toMatch(/<n>|<s>|<hex>|<ip>|<id>/);
      for (const literal of finding.params.template.split(/<(?:n|s|hex|ip|id)>/)) {
        for (const word of literal.split(/\s+/).filter((piece) => piece.length >= 3)) expect(real, word).toContain(word);
      }
      expect(finding.severity).toBe("warn");
    }
    // The buried FATAL comes first.
    expect(templates[0]?.params.level).toBe("FATAL");
    expect(lines[templates[0]!.line! - 1]).toContain("lost quorum");
  });

  it("marks the outage minutes as unusual spikes, pointing at their error lines", async () => {
    const doc = await sample("prod-outage.log");
    const lines = splitLines(doc.text);
    const report = buildLogReport(doc);
    const spikes = findingsOf(report, "spike");
    expect(spikes.length).toBeGreaterThan(0);
    for (const spike of spikes) {
      // The incident window of the generator: its lines 316–386.
      expect(spike.line).toBeGreaterThanOrEqual(316);
      expect(spike.line).toBeLessThanOrEqual(386);
      expect(spike.params.count).toBeGreaterThanOrEqual(5);
      expect(spike.params.count).toBeGreaterThan(spike.params.median);
      expect(lines[spike.line! - 1]).toMatch(/\bERROR\b|\bFATAL\b/);
      expect(lines[spike.line! - 1]).toContain(spike.params.minute.replace(" ", "T"));
    }
    const timeline = report.facts.timeline!;
    expect(timeline.continuous).toBe(true);
    expect(timeline.bars).toHaveLength(29);
    expect(timeline.start).toBe("02:00");
    expect(timeline.end).toBe("02:28");
    expect(timeline.peak.count).toBe(Math.max(...timeline.bars));
    expect(timeline.spikeBars.length).toBeGreaterThan(0);
    for (const bar of timeline.spikeBars) expect(timeline.bars[bar]).toBeGreaterThanOrEqual(5);
    // Busy but steady: no silence to report.
    expect(findingsOf(report, "gap")).toEqual([]);
  });
});

describe("log report: crafted logs", () => {
  it("says there is no timeline when no timestamp is recognised", async () => {
    const text = ["ERROR something broke", "INFO all good", "WARN slow call", "ERROR something broke"].join("\n");
    const report = buildLogReport(await ingest("plain.log", text));
    expect(report.findings[0]).toEqual({ code: "no-timeline", severity: "info", params: {} });
    expect(report.facts.timeline).toBeUndefined();
    expect(report.facts.spanMs).toBeUndefined();
    expect(findingsOf(report, "template")[0]).toMatchObject({ params: { level: "ERROR", count: 2 }, line: 1 });
  });

  it("finds no spike in a flat series", async () => {
    const report = buildLogReport(await ingest("flat.log", minuteLog(30, () => 6)));
    expect(findingsOf(report, "spike")).toEqual([]);
    expect(report.facts.timeline?.spikeBars).toEqual([]);
    expect(report.facts.timeline?.bars).toEqual(Array(30).fill(6));
  });

  it("flags a lone burst in a quiet log exactly once (MAD = 0)", async () => {
    const doc = await ingest("burst.log", minuteLog(30, (minute) => (minute === 17 ? 8 : 0)));
    const report = buildLogReport(doc);
    const spikes = findingsOf(report, "spike");
    expect(spikes).toHaveLength(1);
    expect(spikes[0]!.params).toEqual({ time: "10:17", minute: "2026-03-14 10:17", count: 8, median: 0 });
    const lines = splitLines(doc.text);
    expect(lines[spikes[0]!.line! - 1]).toBe("2026-03-14T10:17:10Z ERROR worker job 0 failed");
    expect(lines[spikes[0]!.endLine! - 1]).toBe("2026-03-14T10:17:17Z ERROR worker job 7 failed");
    expect(report.facts.timeline?.spikeBars).toEqual([17]);
  });

  it("reports the longest silence between stamped lines", async () => {
    const lines: string[] = [];
    for (let at = 0; at < 30; at++) lines.push(`2026-03-14 10:${String(at).padStart(2, "0")}:00 INFO tick ${at}`);
    lines.push("2026-03-14 10:52:30 INFO back after a pause");
    for (let at = 53; at < 60; at++) lines.push(`2026-03-14 10:${at}:00 INFO tick ${at}`);
    const report = buildLogReport(await ingest("quiet.log", lines.join("\n")));
    const gaps = findingsOf(report, "gap");
    expect(gaps).toEqual([
      { code: "gap", severity: "info", params: { durationMs: (23 * 60 + 30) * 1000, from: "10:29", to: "10:52" }, line: 30, endLine: 31 },
    ]);
    // No ERROR line at all: said so, and no sparkline.
    expect(findingsOf(report, "no-errors")).toHaveLength(1);
    expect(report.facts.timeline).toBeUndefined();
  });

  it("finds no silence where a line was written out of order", async () => {
    // A line every 30 s from 10:00 to 10:59:30, and one replayed line stamped 09:20 written at 10:30.
    const replayed: string[] = [];
    for (let at = 0; at < 120; at++) {
      replayed.push(`2026-11-18T10:${pad(Math.floor(at / 2))}:${at % 2 ? "30" : "00"}Z INFO worker tick`);
      if (at === 60) replayed.push("2026-11-18T09:20:00Z WARN replayed event from queue");
    }
    const report = buildLogReport(await ingest("replayed.log", replayed.join("\n")));
    expect(findingsOf(report, "gap")).toEqual([]);
    // The span runs from the earliest time (the replayed 09:20) to the latest (10:59:30).
    expect(report.facts.spanMs).toBe(99.5 * 60_000);

    // An access log stamps a request when it comes in and writes it when it ends: a two-hour /ws
    // request among requests every 2 s for an hour.
    const access: string[] = [];
    for (let second = 0; second < 3600; second += 2) {
      access.push(`10.0.0.1 - - [18/Nov/2026:10:${pad(Math.floor(second / 60))}:${pad(second % 60)} +0000] "GET /api/x HTTP/1.1" 200 512 "-" "curl"`);
      if (second === 1800) access.push('10.0.0.2 - - [18/Nov/2026:08:30:00 +0000] "GET /ws HTTP/1.1" 101 0 "-" "Mozilla"');
    }
    const accessReport = buildLogReport(await ingest("access.log", access.join("\n")));
    expect(findingsOf(accessReport, "gap")).toEqual([]);
    // From the /ws request's 08:30:00 to the last request's 10:59:58.
    expect(accessReport.facts.spanMs).toBe((2 * 3600 + 29 * 60 + 58) * 1000);
  });

  it("measures a silence from the latest time seen, and spans at least as long", async () => {
    // A late line (10:05) written after 10:29: the silence still runs from 10:29 (line 30).
    const late: string[] = [];
    for (let at = 0; at < 30; at++) late.push(`2026-03-14 10:${pad(at)}:00 INFO tick ${at}`);
    late.push("2026-03-14 10:05:00 INFO late flush");
    late.push("2026-03-14 10:52:30 INFO back after a pause");
    for (let at = 53; at < 60; at++) late.push(`2026-03-14 10:${at}:00 INFO tick ${at}`);
    const report = buildLogReport(await ingest("late.log", late.join("\n")));
    expect(findingsOf(report, "gap")).toEqual([
      { code: "gap", severity: "info", params: { durationMs: (23 * 60 + 30) * 1000, from: "10:29", to: "10:52" }, line: 30, endLine: 32 },
    ]);
    expect(report.facts.spanMs).toBe(59 * 60_000);

    // The last line is a late one (10:01): the span still runs to 10:59, longer than the silence.
    const flushed: string[] = [];
    for (let at = 0; at <= 20; at++) flushed.push(`2026-03-14 10:${pad(at)}:00 INFO tick ${at}`);
    for (let at = 50; at < 60; at++) flushed.push(`2026-03-14 10:${at}:00 INFO tick ${at}`);
    flushed.push("2026-03-14 10:01:00 INFO flushed at shutdown");
    const flushedReport = buildLogReport(await ingest("flushed.log", flushed.join("\n")));
    expect(findingsOf(flushedReport, "gap")).toEqual([
      { code: "gap", severity: "info", params: { durationMs: 30 * 60_000, from: "10:20", to: "10:50" }, line: 21, endLine: 22 },
    ]);
    expect(flushedReport.facts.spanMs).toBe(59 * 60_000);
    expect(flushedReport.facts.lastTimestamp).toBe("2026-03-14 10:01:00");
  });

  it("spans a log written newest first, or with a late line first, from its earliest time to its latest", async () => {
    // One line every 30 s from 10:59:30 down to 10:00:00 (journalctl -r, an export sorted newest
    // first), stamped in ISO and in syslog, an ERROR line every 7th.
    const formats = [
      (clock: string, at: number) => `2026-11-18T${clock}Z ${at % 7 === 0 ? "ERROR" : "INFO"} worker tick ${at}`,
      (clock: string, at: number) => `Nov 18 ${clock} host app[1]: ${at % 7 === 0 ? "ERROR" : "INFO"} tick ${at}`,
    ];
    for (const format of formats) {
      const lines: string[] = [];
      for (let at = 119; at >= 0; at--) lines.push(format(`10:${pad(Math.floor(at / 2))}:${at % 2 ? "30" : "00"}`, at));
      const report = buildLogReport(await ingest("newest-first.log", lines.join("\n")));
      expect(report.facts.spanMs, lines[0]).toBe(59.5 * 60_000);
      expect(report.facts.timeline, lines[0]).toMatchObject({ start: "10:00", end: "10:59", continuous: true });
      expect(findingsOf(report, "gap"), lines[0]).toEqual([]);
    }

    // A late line first (10:59), then 10:00 to 10:58 in order: 59 minutes, and no silence.
    const late = ["2026-03-14 10:59:00 INFO summary written first"];
    for (let at = 0; at < 59; at++) late.push(`2026-03-14 10:${pad(at)}:00 INFO tick ${at}`);
    const lateReport = buildLogReport(await ingest("late-first.log", late.join("\n")));
    expect(lateReport.facts.spanMs).toBe(59 * 60_000);
    expect(findingsOf(lateReport, "gap")).toEqual([]);
  });

  it("says when a log has no levels", async () => {
    const text = Array.from({ length: 8 }, (_, at) => `2026-03-14 10:0${at}:00 tick ${at}`).join("\n");
    const report = buildLogReport(await ingestDocument({ name: "ticks.log", text }));
    expect(findingsOf(report, "no-levels")).toHaveLength(1);
    expect(report.facts.levels).toEqual([]);
  });

  it("labels times with their date when the log spans several days, and keeps at most 120 bars", async () => {
    const lines: string[] = [];
    for (let hour = 0; hour < 48; hour++) {
      const day = 14 + Math.floor(hour / 24);
      lines.push(`2026-03-${day}T${String(hour % 24).padStart(2, "0")}:00:00Z ERROR disk almost full`);
    }
    const report = buildLogReport(await ingest("days.log", lines.join("\n")));
    const timeline = report.facts.timeline!;
    expect(timeline.start).toBe("2026-03-14 00:00");
    expect(timeline.end).toBe("2026-03-15 23:00");
    expect(timeline.bars.length).toBeLessThanOrEqual(MAX_BARS);
    expect(timeline.bucketMinutes).toBe(Math.ceil((47 * 60 + 1) / MAX_BARS));
    expect(report.facts.spanMs).toBe(47 * 3_600_000);
  });

  it("reads a US-dated log that crosses midnight as two hours, not a month", async () => {
    // 11/05/2026 23:00 to 11/06/2026 00:59 (month first), an error every ten minutes.
    const lines: string[] = [];
    for (let at = 0; at < 120; at++) {
      const day = at < 60 ? "05" : "06";
      const stamp = `11/${day}/2026 ${at < 60 ? "23" : "00"}:${String(at % 60).padStart(2, "0")}:00`;
      lines.push(`${stamp} ${at % 10 === 0 ? "ERROR job failed" : "INFO tick"}`);
    }
    const report = buildLogReport(await ingest("us.log", lines.join("\n")));
    expect(report.facts.spanMs).toBe(119 * 60_000);
    expect(findingsOf(report, "gap")).toEqual([]);
    const timeline = report.facts.timeline!;
    expect(timeline.continuous).toBe(true);
    expect(timeline.bucketMinutes).toBe(1);
    expect(timeline.bars).toHaveLength(120);
    expect(timeline.start).toBe("11/05/2026 23:00");
    expect(timeline.end).toBe("11/06/2026 00:59");
  });

  it("counts a syslog that runs past New Year into the next year", async () => {
    // Dec 31 23:35 to Jan  1 00:24, one line a minute; then the same with the app's own ISO stamp
    // after the syslog prefix (read by the syslog stamp, so it counts on past New Year too).
    for (const ownStamp of [false, true]) {
      const lines: string[] = [];
      for (let at = 0; at < 50; at++) {
        const minutes = 23 * 60 + 35 + at;
        const day = minutes < 24 * 60 ? "Dec 31" : "Jan  1";
        const clock = `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}:00`;
        const own = ownStamp ? `${minutes < 24 * 60 ? "2026-12-31" : "2027-01-01"}T${clock}Z ` : "";
        lines.push(`${day} ${clock} web01 app[42]: ${own}${at === 30 ? "ERROR upstream timed out" : "INFO ok"}`);
      }
      const report = buildLogReport(await ingest("syslog.log", lines.join("\n")));
      expect(report.facts.spanMs, `own stamp: ${ownStamp}`).toBe(49 * 60_000);
      const timeline = report.facts.timeline!;
      expect(timeline.start).toBe("12-31 23:35");
      expect(timeline.end).toBe("01-01 00:24");
      expect(timeline.bars).toHaveLength(50);
      expect(timeline.continuous).toBe(true);
      expect(findingsOf(report, "gap")).toEqual([]);
    }
  });

  it("counts a syslog line that carries the app's own ISO stamp in its syslog minute", async () => {
    // 30 minutes of a kernel line and an app line a minute, six of each at 02:20. The app writes its
    // own ISO stamp after the syslog prefix (or dockerd its time="…").
    const apps = [
      (clock: string) => `host app[2]: 2026-11-18T${clock}Z ERROR write failed`,
      (clock: string) => `host dockerd[812]: time="2026-11-18T${clock}.123456789Z" level=error msg="write failed"`,
    ];
    for (const app of apps) {
      const lines: string[] = [];
      for (let minute = 0; minute < 30; minute++) {
        for (let n = 0; n < (minute === 20 ? 6 : 1); n++) {
          lines.push(`Nov 18 02:${pad(minute)}:0${n} host kernel: ERROR nvme0: I/O timeout ${n}`);
          lines.push(`Nov 18 02:${pad(minute)}:1${n} ${app(`02:${pad(minute)}:1${n}`)}`);
        }
      }
      const report = buildLogReport(await ingest("syslog", lines.join("\n")));
      const timeline = report.facts.timeline!;
      expect(timeline).toMatchObject({ continuous: true, start: "02:00", end: "02:29", peak: { count: 12, time: "02:20" } });
      expect(timeline.bars).toHaveLength(30);
      // One minute, one spike: its 12 error lines, 41 to 52.
      expect(findingsOf(report, "spike")).toEqual([
        { code: "spike", severity: "warn", params: { time: "02:20", minute: "11-18 02:20", count: 12, median: 2 }, line: 41, endLine: 52 },
      ]);
      expect(report.facts.spanMs).toBe((29 * 60 + 10) * 1000);
      expect(findingsOf(report, "gap")).toEqual([]);
    }
  });

  it("draws no timeline when no ERROR line has a timestamp", async () => {
    const lines = Array.from({ length: 30 }, (_, at) => `2026-03-14T10:${String(at).padStart(2, "0")}:00Z INFO ok`);
    lines.push("ERROR no stamp here", "ERROR no stamp here");
    const report = buildLogReport(await ingest("unstamped-errors.log", lines.join("\n")));
    expect(report.facts.errorLines).toBe(2);
    expect(report.facts.timeline).toBeUndefined();
    expect(findingsOf(report, "no-errors")).toEqual([]);
    expect(findingsOf(report, "template")).toHaveLength(1);
  });

  it("keeps at most six findings", async () => {
    const lines: string[] = [];
    for (let minute = 0; minute < 50; minute++) {
      const stamp = `2026-03-14T10:${String(minute).padStart(2, "0")}`;
      lines.push(`${stamp}:00Z INFO ok`);
      const services = ["auth", "cart", "pay", "ship"];
      if (minute === 10 || minute === 30) for (let n = 0; n < 9; n++) lines.push(`${stamp}:2${n}Z ERROR [${services[n % 4]}] call ${n} "boom"`);
    }
    const report = buildLogReport(await ingest("many.log", lines.join("\n")));
    expect(findingsOf(report, "spike")).toHaveLength(2);
    expect(findingsOf(report, "template")).toHaveLength(3);
    expect(report.findings.length).toBeLessThanOrEqual(MAX_FINDINGS);
  });
});

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

describe("CSV report: sales-2026.csv", () => {
  it("counts rows as aggregateTable does (1,220, not the 1,240 of the description)", async () => {
    const doc = await sample("sales-2026.csv");
    const report = await buildCsvReport(doc);
    const exact = await aggregateTable(doc, { metrics: ["count", "min:revenue", "max:revenue", "min:units", "max:units"] });
    expect(report.kind).toBe("csv");
    const facts = (report as CsvReport).facts;
    expect(exact.rowsRead).toBe(1220);
    expect(facts.rows).toBe(exact.rowsRead);
    const revenue = facts.columns.find((column) => column.name === "revenue")!;
    expect(revenue.type).toBe("number");
    expect(revenue.min).toBe(exact.groups[0]!.values["min:revenue"]);
    expect(revenue.max).toBe(exact.groups[0]!.values["max:revenue"]);
    const units = facts.columns.find((column) => column.name === "units")!;
    expect([units.min, units.max]).toEqual([exact.groups[0]!.values["min:units"], exact.groups[0]!.values["max:units"]]);
    expect(facts.columns.map((column) => column.name)).toEqual(["order_id", "region", "quarter", "product", "units", "revenue", "channel"]);
    expect(facts.columns.every((column) => column.empty === 0)).toBe(true);
  });

  it("finds no duplicate, irregular or repeated rows", async () => {
    const report = await buildCsvReport(await sample("sales-2026.csv"));
    expect(report.findings).toEqual([{ code: "clean", severity: "info", params: {} }]);
  });
});

describe("CSV report: crafted tables", () => {
  /** 22 rows: line 1 header, lines 2–21 data, then the odd rows. */
  function table(extra: string[]): string {
    const rows = ["id,city,amount"];
    for (let at = 1; at <= 20; at++) rows.push(`${at},${at % 2 ? "Haifa" : "Lyon"},${100 + at}`);
    return [...rows, ...extra].join("\n");
  }

  it("finds a repeated header, a duplicate row, a number written another way and an empty cell, each at its line", async () => {
    const report = await csvReport(
      table([
        "id,city,amount", // line 22: the header again
        "5,Haifa,105", // line 23: a copy of line 6
        "21,Haifa,1 234", // line 24: "1 234" next to "1234"
        "22,,140", // line 25: an empty city
      ]),
    );
    expect(report.findings).toEqual([
      { code: "repeated-headers", severity: "warn", params: { count: 1 }, line: 22 },
      { code: "duplicates", severity: "info", params: { count: 1, of: 6 }, line: 23 },
      { code: "mixed-format", severity: "info", params: { column: "amount", position: 3, count: 1, example: "1 234" }, line: 24 },
      { code: "empty-cells", severity: "info", params: { column: "city", position: 2, count: 1 }, line: 25 },
    ]);
    // Rows as aggregateTable counts them: the repeated header is not a row.
    expect(report.facts.rows).toBe(23);
    const amount = report.facts.columns.find((column) => column.name === "amount")!;
    expect(amount).toMatchObject({ type: "number", position: 3, min: 101, max: 1234, empty: 0 });
    expect(report.facts.columns.find((column) => column.name === "city")).toMatchObject({ type: "string", empty: 1 });
  });

  it("finds no number written another way in a column written one way, as parseNumber reads it", async () => {
    // A European export: ";" between fields and a decimal comma in every amount.
    const euro = await csvReport(["name;amount", "Anna;12,50", "Ben;3,75", "Chris;140,00", "Dana;9,99"].join("\n"));
    expect(euro.facts.columns.find((column) => column.name === "amount")).toMatchObject({ type: "number", min: 3.75, max: 140 });
    expect(euro.findings).toEqual([{ code: "clean", severity: "info", params: {} }]);
    const oneWay = [
      // A currency code, accounting negatives, and "." groups with a decimal comma next to short numbers.
      ["item,price", "a,USD 12.50", "b,USD 3.75", "c,USD 140.00", "d,USD 9.99"],
      ["item,delta", "a,(12)", "b,(3)", "c,(140)", "d,(9)"],
      ["name;amount", "Anna;1.234,50", "Ben;12,50", "Chris;9.999,99", "Dana;140,00"],
      // Short amounts show no grouping: the one long enough to show it tells the column's.
      ["item;price", "a;$12.50", "b;$1,234.50", "c;$3.75", "d;$9.99"],
      // Mostly whole numbers: the few with a decimal mark tell the column's, in either order on a tie.
      ["Produkt;Preis", "A;12", "B;15", "C;9,50", "D;20", "E;7,99", "F;30"],
      ["Product,Price", "A,12", "B,15", "C,9.50", "D,20", "E,7.99", "F,30"],
      ["name;amount", "A;9,50", "B;12"],
      ["name;amount", "A;12", "B;9,50"],
      // Numbers grouped in thousands never start with 0: "0,250" has a decimal comma, as "12,50" has.
      ["item;kg", "a;0,250", "b;0,125", "c;0,750", "d;12,50"],
    ];
    for (const lines of oneWay) {
      const report = await csvReport(lines.join("\n"));
      expect(report.facts.columns[1]?.type, lines.join(" ")).toBe("number");
      expect(report.findings, lines.join(" ")).toEqual([{ code: "clean", severity: "info", params: {} }]);
    }
  });

  it("finds the numbers of a really mixed column: another decimal mark, unit, grouping or negative than most of it", async () => {
    const decimal = await csvReport(["name;amount", "Anna;12,50", "Ben;3.75", "Chris;140,00", "Dana;9,99"].join("\n"));
    expect(decimal.findings).toEqual([
      { code: "mixed-format", severity: "info", params: { column: "amount", position: 2, count: 1, example: "3.75" }, line: 3 },
    ]);
    const unit = await csvReport(["item,price", "a,$12.50", "b,$3.75", "c,140.00", "d,$9.99", "e,7"].join("\n"));
    expect(findingsOf(unit, "mixed-format")).toEqual([
      { code: "mixed-format", severity: "info", params: { column: "price", position: 2, count: 2, example: "140.00" }, line: 4 },
    ]);
    // Numbers of four digits or more, most with a group mark: one without is written another way,
    // however many shorter numbers (which show no grouping) the column has.
    const grouped = [
      ["item;amount", "a;1,234.50", "b;12.50", "c;2,345.10", "d;3.75", "e;5678.90"],
      ["item;amount", "a;1.234,50", "b;12,50", "c;2.345,10", "d;3,75", "e;5678,90"],
    ];
    for (const lines of grouped) {
      expect((await csvReport(lines.join("\n"))).findings, lines.join(" ")).toEqual([
        { code: "mixed-format", severity: "info", params: { column: "amount", position: 2, count: 1, example: lines[5]!.slice(2) }, line: 6 },
      ]);
    }
    // A "," group shows a "." decimal mark: next to two of them, "9,50" is the one written another way.
    const commaGroups = await csvReport(["item;amount", "a;1,234", "b;5,678", "c;9,50", "d;12"].join("\n"));
    expect(commaGroups.findings).toEqual([
      { code: "mixed-format", severity: "info", params: { column: "amount", position: 2, count: 1, example: "9,50" }, line: 4 },
    ]);
    const negative = await csvReport(["item,delta", "a,-12", "b,-3", "c,(140)", "d,9"].join("\n"));
    expect(negative.findings).toEqual([
      { code: "mixed-format", severity: "info", params: { column: "delta", position: 2, count: 1, example: "(140)" }, line: 4 },
    ]);
  });

  it("finds irregular rows and cells that are not numbers, with aggregateTable's counts", async () => {
    const text = table(["21,Haifa", "22,Lyon,n/a", "23,Haifa,unknown", "24,Lyon,130,extra"]);
    const report = await csvReport(text);
    const exact = await aggregateTable(await ingest("data.csv", text), { metrics: ["count", "sum:amount"] });
    expect(report.findings).toEqual([
      { code: "irregular-rows", severity: "warn", params: { count: exact.irregularRows, expected: 3, found: 2 }, line: 22 },
      {
        code: "not-numbers",
        severity: "warn",
        params: { column: "amount", position: 3, count: exact.notNumbers["sum:amount"]!, example: "n/a" },
        line: 23,
      },
    ]);
    expect(exact.irregularRows).toBe(2);
    expect(exact.notNumbers["sum:amount"]).toBe(2);
    // Min and max over the numbers only (aggregateTable's would compare "unknown" as text).
    expect(report.facts.columns.find((column) => column.name === "amount")).toMatchObject({ min: 101, max: 130 });
  });

  it("numbers a record that spans several lines by its first line", async () => {
    const text = ['id,note,amount', '1,"first',' line",10', "2,plain,20", '1,"first',' line",10'].join("\n");
    const report = await csvReport(text);
    expect(report.facts.rows).toBe(3);
    expect(report.findings).toEqual([{ code: "duplicates", severity: "info", params: { count: 1, of: 2 }, line: 5 }]);
  });

  it("keeps a column without a name nameless (the card names it by its number) and measures it exactly", async () => {
    const rows = ["a,b,c,"];
    for (let at = 1; at <= 20; at++) rows.push(`${at},x,y,${at * 10}`);
    rows.push("21,x,y,");
    const report = await csvReport(rows.join("\n"));
    const unnamed = report.facts.columns[3]!;
    expect(unnamed).toMatchObject({ name: "", position: 4, type: "number", min: 10, max: 200, empty: 1 });
    expect(findingsOf(report, "empty-cells")).toEqual([
      { code: "empty-cells", severity: "info", params: { column: "", position: 4, count: 1 }, line: 22 },
    ]);
    // aggregateTable's own name for it ("Column 4") never reaches the report.
    expect(JSON.stringify(report)).not.toContain("Column 4");
  });

  it("pauses between the scan and aggregateTable when asked to", async () => {
    const events: string[] = [];
    const doc = await sample("sales-2026.csv");
    const report = await buildFileReport(doc, {
      pause: async () => {
        events.push("pause");
      },
    });
    expect(report.kind).toBe("csv");
    expect(events).toEqual(["pause"]);
  });

  it("gives exact date ranges and copes with a header-only file", async () => {
    const dated = await csvReport(["day,count", "2026-03-02,4", "2026-01-15,2", "2026-02-01,9"].join("\n"));
    expect(dated.facts.columns[0]).toMatchObject({ name: "day", type: "date", min: "2026-01-15", max: "2026-03-02" });
    const empty = await buildCsvReport(await ingest("header.csv", "a,b,c"));
    expect(empty.kind).toBe("csv");
    expect((empty as CsvReport).facts.rows).toBe(0);
    expect(empty.findings).toEqual([{ code: "clean", severity: "info", params: {} }]);
  });
});

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

describe("finding messages", () => {
  const params: Record<string, string | number> = {
    time: "02:17",
    minute: "2026-11-18 02:17",
    count: 3,
    median: 1,
    level: "ERROR",
    duration: "7m 00s",
    from: "15:40",
    to: "15:47",
    expected: 7,
    found: 6,
    column: "amount",
    example: "n/a",
    of: 12,
    line: 40,
  };

  it("words every finding code in every language, with every placeholder filled", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = createTranslator(locale);
      for (const code of FINDING_CODES) {
        const key = `report.finding.${code}` as const;
        expect(t.has(key), `${locale} ${key}`).toBe(true);
        for (const count of [1, 2, 5, 21, 112]) {
          const text = t(key, { ...params, count });
          expect(text, `${locale} ${key} ${count}`).not.toMatch(/\{[a-zA-Z]+\}/);
          expect(text).not.toMatch(/^report\./);
        }
      }
    }
  });

  it("labels spikes as unusual, never as incidents", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(createTranslator(locale)("report.finding.spike", params).toLowerCase(), locale).not.toMatch(/incident|инцидент|תקרית|حادث/);
    }
    expect(createTranslator("en")("report.finding.spike", { ...params, count: 11 })).toBe(
      "Unusual spike at 02:17: 11 errors in one minute (usually 1)",
    );
  });

  it("agrees Russian counts and uses the Hebrew and Arabic plural forms", () => {
    const ru = createTranslator("ru");
    expect(ru("report.finding.template", { level: "ERROR", count: 21 })).toBe("ERROR встречается 21 раз");
    expect(ru("report.finding.template", { level: "ERROR", count: 24 })).toBe("ERROR встречается 24 раза");
    expect(ru("report.rows", { count: 1220 })).toBe("1 220 строк");
    expect(createTranslator("he")("report.columns", { count: 2 })).toBe("שתי עמודות");
    expect(createTranslator("ar")("report.rows", { count: 1200 })).toBe("1,200 صف");
    expect(createTranslator("ar")("report.rows", { count: 1220 })).toBe("1,220 صفًا");
    expect(createTranslator("ar")("report.lines", { count: 11 })).toBe("11 سطرًا");
  });
});
