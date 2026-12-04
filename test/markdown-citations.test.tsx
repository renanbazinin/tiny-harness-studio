/**
 * Citation chips (spec §7, critique render#5): the grammar (mirroring src/harness/citations.ts),
 * where citations are never looked for, the private-use markers that carry them through the
 * Markdown parser, how a chip reads its status from the harness's citation report, and agreement
 * with the harness on Instant Demo replies in every UI language.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createDemoHarnessAdapter } from "../src/adapters/index.js";
import {
  citationStatus,
  decodeMarkerPayload,
  encodeMarker,
  findCitations,
  markCitations,
  MARKER_CLOSE,
  MARKER_OPEN,
  MARKER_PATTERN,
  restoreMarkers,
  type CitationMarkerData,
  type CitationRef,
} from "../src/components/markdown/citations";
import { Markdown } from "../src/components/markdown/Markdown";
import { askWithHarness, checkCitations, ingestDocument, MemoryDocumentStore } from "../src/harness/index.js";
import type { CitationReport, Evidence, LineCitation } from "../src/harness/types";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { Locale } from "../src/i18n/locales.js";
import { buildSampleFiles } from "../src/samples/index.js";
import { FIXTURE_FILE_NAMES, MARKDOWN_FIXTURES } from "./fixtures/markdown";

const KNOWN = ["app.log", "data.csv", "Q3 report.csv", "__init__.py", "logs/server.log", "דוח-רבעוני.csv"];

function refsOf(text: string, known: readonly string[] = KNOWN): CitationRef[] {
  return findCitations(text, { knownFileNames: known }).flatMap((group) => group.refs);
}

const line = (name: string | null, from: number, to: number, label: string): CitationRef => ({ name, from, to, form: "line", label });
const row = (name: string | null, from: number, to: number, label: string): CitationRef => ({ name, from, to, form: "row", label });

describe("citation grammar", () => {
  it.each<[string, CitationRef[]]>([
    ["The pool ran dry (app.log L12).", [line("app.log", 12, 12, "app.log L12")]],
    ["(app.log L 12)", [line("app.log", 12, 12, "app.log L 12")]],
    ["(app.log L10–L25)", [line("app.log", 10, 25, "app.log L10–L25")]],
    ["(app.log L10-25)", [line("app.log", 10, 25, "app.log L10-25")]],
    ["(app.log L10 — L25)", [line("app.log", 10, 25, "app.log L10 — L25")]],
    ["(app.log L25-L10)", [line("app.log", 10, 25, "app.log L25-L10")]],
    ["(app.log L1,234)", [line("app.log", 1234, 1234, "app.log L1,234")]],
    ["(app.log L1,234–1,240)", [line("app.log", 1234, 1240, "app.log L1,234–1,240")]],
    ["(app.log line 7)", [line("app.log", 7, 7, "app.log line 7")]],
    ["(app.log lines 3-5)", [line("app.log", 3, 5, "app.log lines 3-5")]],
    ["(app.log lines 3 to 5)", [line("app.log", 3, 5, "app.log lines 3 to 5")]],
    ["(data.csv row 4)", [row("data.csv", 4, 4, "data.csv row 4")]],
    ["(data.csv rows 4 to 9)", [row("data.csv", 4, 9, "data.csv rows 4 to 9")]],
    ["(דוח-רבעוני.csv שורה 4)", [row("דוח-רבעוני.csv", 4, 4, "דוח-רבעוני.csv שורה 4")]],
    ["(דוח-רבעוני.csv שורות 3 עד 5)", [row("דוח-רבעוני.csv", 3, 5, "דוח-רבעוני.csv שורות 3 עד 5")]],
    ["(דוח-רבעוני.csv בשורה 7)", [row("דוח-רבעוני.csv", 7, 7, "דוח-רבעוני.csv בשורה 7")]],
    ["(דוח-רבעוני.csv שורה מס' 8)", [row("דוח-רבעוני.csv", 8, 8, "דוח-רבעוני.csv שורה מס' 8")]],
    ["(app.log: L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(app.log, L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(`app.log` L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(**app.log** L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(*app.log* L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(_app.log_ L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(__init__.py L3)", [line("__init__.py", 3, 3, "__init__.py L3")]],
    ["(Q3 report.csv row 2)", [row("Q3 report.csv", 2, 2, "Q3 report.csv row 2")]],
    ["(Q3 report row 2)", [row("Q3 report.csv", 2, 2, "Q3 report row 2")]],
    ["(server.log L9)", [line("logs/server.log", 9, 9, "server.log L9")]],
    ["(APP.LOG L3)", [line("app.log", 3, 3, "APP.LOG L3")]],
    ["(notes.txt L3)", [line("notes.txt", 3, 3, "notes.txt L3")]],
    ["(\u200fapp.log\u200f L3)", [line("app.log", 3, 3, "app.log L3")]],
    ["הבעיה (\u200fapp.log L12\u200f).", [line("app.log", 12, 12, "app.log L12")]],
    ["[app.log L3]", [line("app.log", 3, 3, "app.log L3")]],
  ])("%s", (text, expected) => {
    expect(refsOf(text)).toEqual(expected);
  });

  it.each<[string, CitationRef[]]>([
    [
      "(app.log L1, L2; data.csv row 3)",
      [line("app.log", 1, 1, "app.log L1"), line("app.log", 2, 2, "L2"), row("data.csv", 3, 3, "data.csv row 3")],
    ],
    ["(app.log L1 and L5)", [line("app.log", 1, 1, "app.log L1"), line("app.log", 5, 5, "L5")]],
    ["(app.log L1 & data.csv row 2)", [line("app.log", 1, 1, "app.log L1"), row("data.csv", 2, 2, "data.csv row 2")]],
    ["(app.log L1; lines 4-6)", [line("app.log", 1, 1, "app.log L1"), line("app.log", 4, 6, "lines 4-6")]],
  ])("lists: %s", (text, expected) => {
    const groups = findCitations(text, { knownFileNames: KNOWN });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.refs).toEqual(expected);
  });

  it("reports each group's source range", () => {
    const text = "A (app.log L1) and B [data.csv row 2].";
    const groups = findCitations(text, { knownFileNames: KNOWN });
    expect(groups.map((group) => text.slice(group.start, group.end))).toEqual(["(app.log L1)", "[data.csv row 2]"]);
  });

  // Forms small models write instead of "(file L12)" (review finding: the harness verified them, no chip showed).
  it.each<[string, CitationRef[]]>([
    ["(see app.log L3)", [line("app.log", 3, 3, "app.log L3")]],
    ["(See also app.log L3)", [line("app.log", 3, 3, "app.log L3")]],
    ["(source: app.log L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(from data.csv row 4)", [row("data.csv", 4, 4, "data.csv row 4")]],
    ["(בקובץ דוח-רבעוני.csv שורה 4)", [row("דוח-רבעוני.csv", 4, 4, "דוח-רבעוני.csv שורה 4")]],
    ["(בדוח-רבעוני.csv שורה 4)", [row("דוח-רבעוני.csv", 4, 4, "דוח-רבעוני.csv שורה 4")]],
    ["(ב-report.csv row 4)", [row("report.csv", 4, 4, "report.csv row 4")]],
    ["(في app.log L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(см. app.log L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(app.log#L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(app.log #L12-L14)", [line("app.log", 12, 14, "app.log L12-L14")]],
    ['("app.log" L12)', [line("app.log", 12, 12, "app.log L12")]],
    ["('app.log', L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(«app.log» L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(“app.log” L12)", [line("app.log", 12, 12, "app.log L12")]],
    ["(L12 in app.log)", [line("app.log", 12, 12, "L12 in app.log")]],
    ["(lines 12-14 of app.log)", [line("app.log", 12, 14, "lines 12-14 of app.log")]],
    ["(L12 from `app.log`)", [line("app.log", 12, 12, "L12 from app.log")]],
    ["(שורה 4 בקובץ דוח-רבעוני.csv)", [row("דוח-רבעוני.csv", 4, 4, "שורה 4 בקובץ דוח-רבעוני.csv")]],
    ["(שורה 4 בדוח-רבעוני.csv)", [row("דוח-רבעוני.csv", 4, 4, "שורה 4 בדוח-רבעוני.csv")]],
    ["(L12 في app.log)", [line("app.log", 12, 12, "L12 في app.log")]],
    ["(L12 and L15 in app.log)", [line("app.log", 12, 12, "L12"), line("app.log", 15, 15, "L15 in app.log")]],
    ["(app.log lines 12, 15)", [line("app.log", 12, 12, "app.log lines 12"), line("app.log", 15, 15, "15")]],
    ["(app.log lines 12 and 15)", [line("app.log", 12, 12, "app.log lines 12"), line("app.log", 15, 15, "15")]],
    ["(app.log L12,15)", [line("app.log", 12, 12, "app.log L12"), line("app.log", 15, 15, "15")]],
    ["(app.log L12 / L15)", [line("app.log", 12, 12, "app.log L12"), line("app.log", 15, 15, "L15")]],
    ["(app.log L12/15-17)", [line("app.log", 12, 12, "app.log L12"), line("app.log", 15, 17, "15-17")]],
    ["(data.csv rows 3, 5 and 7)", [row("data.csv", 3, 3, "data.csv rows 3"), row("data.csv", 5, 5, "5"), row("data.csv", 7, 7, "7")]],
    ["(דוח-רבעוני.csv שורות 3 ו-5)", [row("דוח-רבעוני.csv", 3, 3, "דוח-רבעוני.csv שורות 3"), row("דוח-רבעוני.csv", 5, 5, "5")]],
    ["(דוח-רבעוני.csv שורה 4 ושורה 6)", [row("דוח-רבעוני.csv", 4, 4, "דוח-רבעוני.csv שורה 4"), row("דוח-רבעוני.csv", 6, 6, "שורה 6")]],
    ["(app.log L12 и L15)", [line("app.log", 12, 12, "app.log L12"), line("app.log", 15, 15, "L15")]],
    ["(app.log L12 و L15)", [line("app.log", 12, 12, "app.log L12"), line("app.log", 15, 15, "L15")]],
  ])("variant: %s", (text, expected) => {
    expect(refsOf(text)).toEqual(expected);
  });

  it("takes a known file name written right before the group", () => {
    const groupOf = (text: string) => findCitations(text, { knownFileNames: KNOWN }).map((g) => text.slice(g.start, g.end));
    expect(refsOf("The pool ran dry in app.log (L12).")).toEqual([line("app.log", 12, 12, "L12")]);
    expect(groupOf("The pool ran dry in app.log (L12).")).toEqual(["(L12)"]);
    expect(refsOf("See app.log (lines 12 and 15) for details")).toEqual([line("app.log", 12, 12, "lines 12"), line("app.log", 15, 15, "15")]);
    expect(refsOf("in `app.log` (lines 12-14)")).toEqual([line("app.log", 12, 14, "lines 12-14")]);
    expect(refsOf("in **data.csv** [row 4]")).toEqual([row("data.csv", 4, 4, "row 4")]);
    expect(refsOf("בדוח-רבעוני.csv (שורה 4)")).toEqual([row("דוח-רבעוני.csv", 4, 4, "שורה 4")]);
    expect(refsOf("logs/server.log (L9)")).toEqual([line("logs/server.log", 9, 9, "L9")]);
    // Not a known name, not the whole name, a stem, or not right before the group: no chip.
    expect(refsOf("my-app.log (L12)")).toEqual([]);
    expect(refsOf("notes.txt (L12)")).toEqual([]);
    expect(refsOf("Restart the app (L12)", ["app.log", "data.csv"])).toEqual([]);
    expect(refsOf("app.log, then (L12)")).toEqual([]);
    expect(refsOf("app.log(L12)")).toEqual([]);
  });

  it.each([
    "(app.log)",
    "(app.log L0)",
    "(app.log L12x)",
    "(app.log L12.5)",
    "(app.log L12 is where it fails)",
    "(L12 is where app.log fails)",
    "(app.log L12, 3 errors)",
    "(app.log L12",
    "(L12)",
    "(lines 3-5)",
    "(see L12)",
    "(L12 in the log)",
    "(L0 in app.log)",
    "(app.log, 15)",
    "[app.log L3](https://x.example/a)",
    "[app.log L3][ref]",
    "[app.log L3]: https://x.example/a",
    "![app.log L3](https://x.example/a.png)",
  ])("not a citation: %s", (text) => {
    expect(findCitations(text, { knownFileNames: KNOWN })).toEqual([]);
  });

  it("bounds a group: at most 32 references and 300 characters", () => {
    const refs = (n: number) => Array.from({ length: n }, (_, i) => `L${i + 1}`).join(", ");
    expect(refsOf(`(app.log ${refs(32)})`)).toHaveLength(32);
    expect(refsOf(`(app.log ${refs(33)})`)).toEqual([]);
    expect(refsOf(`(app.log L1${", L2".repeat(80)})`)).toEqual([]);
  });

  it("gives a nameless reference the only known file, and nothing otherwise", () => {
    expect(refsOf("(L12)", ["app.log"])).toEqual([line("app.log", 12, 12, "L12")]);
    expect(refsOf("(lines 3-5)", ["app.log", "APP.LOG"])).toEqual([line("app.log", 3, 5, "lines 3-5")]);
    expect(refsOf("(rows 2 to 4)", ["data.csv"])).toEqual([row("data.csv", 2, 4, "rows 2 to 4")]);
    expect(refsOf("(L12)", ["app.log", "data.csv"])).toEqual([]);
    expect(refsOf("(L12)", [])).toEqual([]);
    expect(findCitations("(L12)")).toEqual([]);
  });

  it("never looks inside code, math, link destinations or bare URLs", () => {
    for (const text of [
      "Run `grep (app.log L1)` first.",
      "``a `(app.log L1)` b``",
      "```\n(app.log L1)\n```",
      "~~~text\n(app.log L1)\n~~~",
      "```\nstill open (app.log L1)",
      "Formula $$x (app.log L1)$$ here",
      "[the log](app.log L1)",
      "See https://x.example/[app.log L1] for details",
    ]) {
      expect(findCitations(text, { knownFileNames: KNOWN }), text).toEqual([]);
    }
    // Link text is prose: the citation is found (the renderer puts its text back inside the link).
    expect(refsOf("[see (app.log L1)](https://x.example)")).toEqual([line("app.log", 1, 1, "app.log L1")]);
    // Code earlier on the line does not hide a later citation.
    expect(refsOf("`x` (app.log L1)")).toEqual([line("app.log", 1, 1, "app.log L1")]);
  });
});

/** Encode ASCII JSON the way `encodeMarker` does (to test payload validation). */
function rawPayload(json: string): string {
  return String.fromCharCode(...[...json].map((ch) => 0xe100 + ch.charCodeAt(0)));
}

describe("citation markers", () => {
  const SAMPLES: CitationMarkerData[] = [
    { name: "app.log", from: 12, to: 12, form: "line", label: "app.log L12", literal: "(app.log L12)" },
    {
      name: "דוח-רבעוני.csv",
      from: 3,
      to: 5,
      form: "row",
      label: "דוח-רבעוני.csv שורות 3 עד 5",
      literal: "(\u200fדוח-רבעוני.csv שורות 3 עד 5)",
    },
    { name: null, from: 1, to: 1, form: "line", label: "L1", literal: "" },
    { name: "📊 sales.csv", from: 7, to: 9, form: "row", label: "📊 sales.csv rows 7-9", literal: "[📊 sales.csv rows 7-9]" },
  ];

  it("round-trips through private-use characters only", () => {
    for (const data of SAMPLES) {
      const marker = encodeMarker(data);
      expect(marker.startsWith(MARKER_OPEN) && marker.endsWith(MARKER_CLOSE)).toBe(true);
      const payload = marker.slice(1, -1);
      expect([...payload].every((ch) => ch >= "\ue100" && ch <= "\ue17f"), data.label).toBe(true);
      expect([...`a ${marker} b`.matchAll(MARKER_PATTERN)]).toHaveLength(1);
      expect(decodeMarkerPayload(payload)).toEqual(data);
    }
  });

  it("rejects payloads that are not its own", () => {
    expect(decodeMarkerPayload("")).toBeNull();
    expect(decodeMarkerPayload("\ue100")).toBeNull();
    expect(decodeMarkerPayload("\ue300\ue200")).toBeNull();
    expect(decodeMarkerPayload(`${rawPayload("[")}\ue180`)).toBeNull();
    expect(decodeMarkerPayload(rawPayload("{"))).toBeNull();
    expect(decodeMarkerPayload(rawPayload("[1,2]"))).toBeNull();
    expect(decodeMarkerPayload(rawPayload('["a",1,2,0,"L1"]'))).toBeNull();
    expect(decodeMarkerPayload(rawPayload('["a","1",2,0,"L1",""]'))).toBeNull();
    expect(decodeMarkerPayload(rawPayload('[1,1,2,0,"L1",""]'))).toBeNull();
    expect(decodeMarkerPayload(rawPayload('["a",1,2,0,"L1",""]'))).toEqual({ name: "a", from: 1, to: 2, form: "line", label: "L1", literal: "" });
  });

  it("puts each group's literal text back and keeps private-use text that is not a marker", () => {
    const plain = "no markers here";
    expect(restoreMarkers(plain)).toBe(plain);
    const stray = `a ${MARKER_OPEN}${rawPayload("[1,2]")}${MARKER_CLOSE} b ${MARKER_OPEN}${MARKER_CLOSE}`;
    expect(restoreMarkers(stray)).toBe(stray);
    expect(restoreMarkers(`a ${encodeMarker(SAMPLES[1]!)} b`)).toBe(`a ${SAMPLES[1]!.literal} b`);
  });
});

describe("markCitations", () => {
  it("replaces each group with one marker per reference and restores the exact text", () => {
    const text = "Pool (app.log L1, L2; data.csv row 3) and [app.log L9].";
    const marked = markCitations(text, { knownFileNames: KNOWN });
    expect(marked.count).toBe(4);
    const data = [...marked.text.matchAll(MARKER_PATTERN)].map((m) => decodeMarkerPayload(m[1]!));
    expect(data.map((d) => d?.label)).toEqual(["app.log L1", "L2", "data.csv row 3", "app.log L9"]);
    expect(data.map((d) => d?.literal)).toEqual(["(app.log L1, L2; data.csv row 3)", "", "", "[app.log L9]"]);
    expect(marked.text.startsWith(`Pool ${MARKER_OPEN}`)).toBe(true);
    expect(marked.text.endsWith(`${MARKER_CLOSE}.`)).toBe(true);
    expect(restoreMarkers(marked.text)).toBe(text);
  });

  it("returns the same string when there is nothing to mark", () => {
    const text = "No citations here (see the log).";
    const marked = markCitations(text, { knownFileNames: KNOWN });
    expect(marked.text).toBe(text);
    expect(marked.count).toBe(0);
  });

  it("round-trips every fixture", () => {
    expect(MARKDOWN_FIXTURES.length).toBeGreaterThanOrEqual(10);
    for (const { file, text } of MARKDOWN_FIXTURES) {
      const marked = markCitations(text, { knownFileNames: FIXTURE_FILE_NAMES });
      expect(restoreMarkers(marked.text), file).toBe(text);
      if (file === "citations.md") expect(marked.count).toBe(21);
    }
  });
});

function report(citations: LineCitation[], unsupported: CitationReport["unsupported"] = []): CitationReport {
  return {
    checked: citations.filter((c) => c.status !== "unchecked").length,
    supported: citations.filter((c) => c.status === "supported").length,
    unchecked: citations.filter((c) => c.status === "unchecked").length,
    unsupported,
    citations,
  };
}

const cited = (document: string, from: number, to: number, status: LineCitation["status"]): LineCitation => ({
  document,
  from,
  to,
  form: "line",
  status,
});

describe("citationStatus", () => {
  it("is neutral without a report or with a malformed one", () => {
    expect(citationStatus(undefined, "app.log", 1, 1)).toBe("neutral");
    expect(citationStatus({ ...report([]), citations: undefined as unknown as LineCitation[] }, "app.log", 1, 1)).toBe("neutral");
    expect(citationStatus(report([]), "app.log", 1, 1)).toBe("neutral");
  });

  it("follows an exact match", () => {
    expect(citationStatus(report([cited("app.log", 10, 20, "supported")]), "app.log", 10, 20)).toBe("verified");
    expect(citationStatus(report([cited("app.log", 10, 20, "unsupported")]), "app.log", 10, 20)).toBe("unverified");
    expect(citationStatus(report([cited("app.log", 10, 20, "unchecked")]), "app.log", 10, 20)).toBe("neutral");
    expect(citationStatus(report([cited("app.log", 20, 10, "supported")]), "app.log", 10, 20)).toBe("verified");
    expect(citationStatus(report([cited("app.log", 10, 20, "supported")]), "app.log", 20, 10)).toBe("verified");
    // An exact match decides, whatever overlapping citations say.
    const mixed = report([cited("app.log", 10, 20, "supported"), cited("app.log", 15, 15, "unsupported")], [{ document: "app.log", line: 15 }]);
    expect(citationStatus(mixed, "app.log", 10, 20)).toBe("verified");
    expect(citationStatus(mixed, "app.log", 15, 15)).toBe("unverified");
  });

  it("compares names without case, bidi marks, folders or extension", () => {
    const r = report([cited("app.log", 3, 3, "supported")]);
    for (const name of ["app.log", "APP.LOG", "\u200fapp.log\u200f", "logs/app.log", "logs\\app.log", "app"]) {
      expect(citationStatus(r, name, 3, 3), name).toBe("verified");
    }
    expect(citationStatus(report([cited("Q3 report.csv", 2, 2, "supported")]), "Q3 report", 2, 2)).toBe("verified");
    expect(citationStatus(r, "data.csv", 3, 3)).toBe("neutral");
    expect(citationStatus(r, "app.txt", 3, 3)).toBe("neutral");
    expect(citationStatus(r, null, 3, 3)).toBe("neutral");
  });

  it("marks a chip unverified when any of its lines was unsupported", () => {
    expect(citationStatus(report([], [{ document: "app.log", line: 15 }]), "app.log", 10, 20)).toBe("unverified");
    expect(citationStatus(report([], [{ document: "app.log", line: 25 }]), "app.log", 10, 20)).toBe("neutral");
    expect(citationStatus(report([cited("app.log", 18, 30, "unsupported")]), "app.log", 10, 20)).toBe("unverified");
  });

  it("counts a supported citation only when it covers every cited line", () => {
    expect(citationStatus(report([cited("app.log", 1, 50, "supported")]), "app.log", 10, 20)).toBe("verified");
    expect(citationStatus(report([cited("app.log", 15, 30, "supported")]), "app.log", 10, 20)).toBe("neutral");
    expect(citationStatus(report([cited("app.log", 1, 50, "supported"), cited("app.log", 18, 19, "unsupported")]), "app.log", 10, 20)).toBe(
      "unverified",
    );
  });
});

describe("chips agree with the harness on the forms small models write", () => {
  const names = { d1: "app.log", d2: "data.csv", d3: "דוח.csv" };
  // Lines 1-13 of app.log and rows 1-10 of the Hebrew report were read: L12 is verified, L15 is not.
  const evidence: Evidence[] = [
    { tool: "read_lines", documentId: "d1", document: "app.log", lines: [[1, 13]] },
    { tool: "read_lines", documentId: "d3", document: "דוח.csv", lines: [[1, 10]] },
  ];
  it.each([
    "(app.log lines 12, 15)",
    "(app.log lines 12 and 15)",
    "(app.log L12,15)",
    "(app.log#L12)",
    "(see app.log L12)",
    "(source: app.log L12)",
    "(L12 in app.log)",
    "app.log (L12)",
    "in app.log (lines 12-14)",
    '("app.log" L12)',
    "('app.log', L12)",
    "(app.log L12 / L15)",
    "(בקובץ דוח.csv שורה 4)",
  ])("%s", (form) => {
    const text = `The pool ran dry ${form}.`;
    const harness = checkCitations(text, evidence, names);
    const chips = findCitations(text, { knownFileNames: Object.values(names) }).flatMap((group) => group.refs);
    expect(harness.citations.length).toBeGreaterThan(0);
    for (const c of harness.citations) {
      const chip = chips.find((ref) => ref.name === c.document && ref.from === c.from && ref.to === c.to && ref.form === c.form);
      expect(chip, `${c.document} ${c.from}-${c.to}`).toBeDefined();
      expect(citationStatus(harness, chip!.name, chip!.from, chip!.to)).toBe(c.status === "supported" ? "verified" : "unverified");
    }
    // A bare number the harness does not read ("15" in "lines 12, 15") is a chip without a verdict.
    for (const chip of chips) {
      if (harness.citations.some((c) => c.from === chip.from && c.to === chip.to)) continue;
      expect(citationStatus(harness, chip.name, chip.from, chip.to), chip.label).toBe("neutral");
    }
  });
});

async function loadSampleStore(): Promise<{ store: MemoryDocumentStore; ids: string[] }> {
  const store = new MemoryDocumentStore();
  const ids: string[] = [];
  for (const spec of buildSampleFiles()) {
    const doc = await ingestDocument({ id: spec.id, name: spec.name, mimeType: spec.mimeType, text: spec.text });
    await store.put(doc);
    ids.push(doc.meta.id);
  }
  return { store, ids };
}

const SAMPLE_NAMES = buildSampleFiles().map((spec) => spec.name);

describe("chips agree with the harness on Instant Demo replies", () => {
  it.each<[Locale, string]>([
    ["en", "What was the root cause and failover timeline of the outage in prod-outage.log?"],
    ["en", "Sum revenue and units by region in sales-2026.csv"],
    ["en", "Check SLO limits and rate limits in architecture-handbook.md"],
    ["en", "Count ERROR shapes in prod-outage.log"],
    ["ru", "Какова первопричина сбоя в prod-outage.log и как прошло переключение?"],
    ["ru", "Сумма выручки и units по регионам в sales-2026.csv"],
    ["he", "מה גורם השורש לתקלה ב-prod-outage.log?"],
    ["he", "Check SLO limits and rate limits in architecture-handbook.md"],
    ["ar", "ما السبب الجذري للعطل في prod-outage.log؟"],
    ["ar", "كم عدد الأخطاء حسب الساعة في prod-outage.log؟"],
  ])("%s: %s", async (locale, question) => {
    const { store, ids } = await loadSampleStore();
    const res = await askWithHarness({
      store,
      model: createDemoHarnessAdapter({ streamDelayMs: 0, locale }),
      documentIds: ids,
      messages: [{ role: "user", text: question }],
    });
    const html = renderToStaticMarkup(
      <I18nProvider initialLocale={locale}>
        <Markdown text={res.text} citations={res.citations} knownFileNames={SAMPLE_NAMES} onJumpToCitation={() => undefined} idPrefix="demo-" />
      </I18nProvider>,
    );
    const statuses = [...html.matchAll(/class="md-cite md-cite--(\w+)"/g)].map((m) => m[1]);
    expect(statuses.length, res.text).toBeGreaterThan(0);
    expect(statuses.filter((status) => status !== "verified"), res.text).toEqual([]);
    // Every chip names a file, so every chip is a button that opens its lines.
    expect(html.match(/<button type="button" class="md-cite /g) ?? []).toHaveLength(statuses.length);
    // Every line the harness verified shows as a chip.
    const chips = findCitations(res.text, { knownFileNames: SAMPLE_NAMES }).flatMap((group) => group.refs);
    for (const c of res.citations.citations.filter((x) => x.status === "supported")) {
      expect(
        chips.some((chip) => chip.name === c.document && chip.from === c.from && chip.to === c.to),
        `${c.document} ${c.from}-${c.to} in ${res.text}`,
      ).toBe(true);
    }
  });
});
