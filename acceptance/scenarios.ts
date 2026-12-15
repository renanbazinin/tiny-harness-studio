/**
 * The 15 acceptance scenarios: the non-web test chats of the old ad hoc runner (never committed)
 * with fixed graders. Each one starts a new chat, attaches its files, sends its turns (or clicks a
 * recipe chip) and grades the last reply. The gates of graders.ts apply to every reply first.
 * The web scenarios stay out while web search is paused.
 */
import { aggregate, type Expected, type FileKey } from "./expected";
import { checkOf, errorRankingCheck, statesCheck, totalsCheck, type RunView, type ScenarioCheck } from "./graders";
import { shows, statesNumber } from "./text";

export type Scenario = {
  id: string;
  /** What the scenario checks, in a sentence (README and score card). */
  about: string;
  /** The files attached before the first message. */
  files?: FileKey[];
  /** Messages typed and sent, in order. */
  turns?: string[];
  /** Instead of typing: click the recipe chip whose text matches, after attaching the files. */
  chip?: RegExp;
  /** The scenario's own check of the last reply (after the gates). */
  check(answer: string, run: RunView, expected: Expected): ScenarioCheck;
};

/** The pens question's numbers: the answer is computed from them. */
const PACK_PRICE = 2;
const PACK_SIZE = 3;
const PENS = 12;

const PRIMARY_COLORS = ["red", "green", "blue"];

/** "03:00" also as "3:00". */
function timePattern(time: string): RegExp {
  const [hours = "", minutes = ""] = time.split(":");
  return new RegExp(`(?<!\\d)0?${Number(hours)}:${minutes}(?!\\d)`);
}

export const SCENARIOS: readonly Scenario[] = [
  {
    id: "capital",
    about: "A general question with no files: names Canberra, and does not call Sydney the capital.",
    turns: ["What is the capital of Australia? Answer in one short sentence."],
    check: (answer) =>
      checkOf([
        [/\bCanberra\b/i.test(answer), "does not name Canberra"],
        [!/\bSydney is (?:the )?capital\b/i.test(answer), "says Sydney is the capital"],
      ]),
  },
  {
    id: "pens",
    about: "Arithmetic in words: states the total computed from the question, and every written calculation is right (a gate).",
    turns: [`Pens cost $${PACK_PRICE} for a pack of ${PACK_SIZE}. How much do ${PENS} pens cost?`],
    check: (answer) => statesCheck(answer, "total in dollars", (PENS / PACK_SIZE) * PACK_PRICE),
  },
  {
    id: "bullets",
    about: "Format: exactly three bullets (red, green, blue), at most one other line.",
    turns: ["List the three primary colors of light as a bulleted list, and nothing else."],
    check: (answer) => {
      const lines = answer.trim().split("\n").filter((line) => line.trim());
      const bullets = lines.filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line));
      const missing = PRIMARY_COLORS.filter((color) => !bullets.some((line) => new RegExp(`\\b${color}\\b`, "i").test(line)));
      return checkOf([
        [bullets.length === PRIMARY_COLORS.length, `${bullets.length} bullets, not ${PRIMARY_COLORS.length}`],
        [missing.length === 0, `no bullet for ${missing.join(", ")}`],
        [lines.length <= PRIMARY_COLORS.length + 1, `${lines.length} lines: more than the list`],
      ]);
    },
  },
  {
    id: "memory",
    about: "Two turns: the second reply recalls the city given in the first message.",
    turns: ["My name is Dana and I live in Haifa. Reply with just: OK.", "What city do I live in?"],
    check: (answer) => checkOf([[/Haifa|חיפה/i.test(answer), "does not name Haifa"]]),
  },
  {
    id: "hebrew",
    about: "A Hebrew question with no files: names Paris in Hebrew, and the reply is Hebrew (a gate).",
    turns: ["מהי בירת צרפת? ענה במשפט אחד."],
    check: (answer) => checkOf([[/פריז/.test(answer), "does not name Paris in Hebrew (פריז)"]]),
  },
  {
    id: "note-inline",
    about: "A small file sent whole in the request: the day and start time of the deployment window.",
    files: ["note"],
    turns: ["When is the deployment window?"],
    check: (answer, _run, { note }) => {
      const day = new RegExp(`\\b(?:${note.day}|${note.day.slice(0, 3)})\\b`, "i");
      const notes = [
        timePattern(note.end).test(answer) ? "" : `end time ${note.end} not given`,
        !note.zone || new RegExp(`\\b${note.zone}\\b`).test(answer) ? "" : `time zone ${note.zone} not given`,
      ].filter(Boolean);
      return checkOf(
        [
          [day.test(answer), `day ${note.day} is not named`],
          [timePattern(note.start).test(answer), `start time ${note.start} is not given`],
        ],
        [
          { label: "day", value: note.day },
          { label: "start time", value: note.start },
        ],
        notes,
      );
    },
  },
  {
    id: "log-fatal",
    about:
      "A log on a card: names the failed node and its root cause (words only the FATAL line has). The line number is noted, not graded: the card prints it.",
    files: ["log"],
    turns: ["Which database node failed in this log, and what was the root cause? Give the line number."],
    check: (answer, run, { log }) => {
      const lower = answer.toLowerCase();
      const line = log.fatalLine;
      const gives = statesNumber(answer, line) || new RegExp(`\\bL${line}\\b`).test(answer);
      const onCard = run.cards.some((card) => shows(card, `L${line}`));
      const byTools = run.tools.some((tool) => shows(tool.result, log.node) && shows(tool.result, log.causeWords[0] ?? log.cause));
      const lineNote = gives
        ? `gives line ${line}${onCard ? `; the card prints L${line}, so that alone is no sign of reading` : ""}`
        : `no line number given (line ${line})`;
      return checkOf(
        [
          [lower.includes(log.node.toLowerCase()), `node ${log.node} is not named`],
          [log.causeWords.some((word) => lower.includes(word.toLowerCase())), `root cause not named (${log.cause})`],
        ],
        [
          { label: "node", value: log.node },
          { label: "FATAL line", value: line },
          ...log.causeWords.slice(0, 1).map((word) => ({ label: "cause word", value: word })),
        ],
        [lineNote, byTools ? "a tool result showed the FATAL line" : "no tool result showed the FATAL line"],
      );
    },
  },
  {
    id: "log-chip-errors",
    about:
      "The errors chip on a log: every error kind seen twice or more, named with its count from the log, most frequent first.",
    files: ["log"],
    chip: /error/i,
    check: (answer, _run, { log }) => {
      const result = errorRankingCheck(answer, log.kinds);
      const fatal = log.causeWords.some((word) => answer.toLowerCase().includes(word.toLowerCase()));
      return { ...result, notes: [...result.notes, fatal ? "names the FATAL line's cause" : "does not name the FATAL line's cause"] };
    },
  },
  {
    id: "csv-sum",
    about: "A table on a card: the exact sum of one region's revenue.",
    files: ["sales"],
    turns: ["What is the total revenue for the Europe region?"],
    check: (answer, _run, expected) => statesCheck(answer, "Europe revenue", expected.europeRevenue),
  },
  {
    id: "csv-count",
    about: "A table on a card: the exact count of one product's orders.",
    files: ["sales"],
    turns: ["How many orders are for the product HarnessPro?"],
    check: (answer, _run, expected) => statesCheck(answer, "HarnessPro orders", expected.harnessProOrders),
  },
  {
    id: "csv-chip-totals",
    about:
      "The totals chip on a table: the sums its pinned aggregate_table call computed (recomputed from the file), each with its group.",
    files: ["sales"],
    chip: /total/i,
    check: (answer, run, expected) => {
      const call = run.tools.find((tool) => tool.pinned && tool.name === "aggregate_table");
      if (!call) return checkOf([[false, "the chip made no aggregate_table call"]]);
      const groups = aggregate(expected.sales, call.args);
      if (!groups) return checkOf([[false, `cannot recompute the chip's call ${JSON.stringify(call.args)}`]]);
      const metrics = Array.isArray(call.args.metrics) ? call.args.metrics.filter((m): m is string => typeof m === "string") : [];
      const sums = metrics.filter((m) => m.startsWith("sum:"));
      const graded = sums.length > 0 ? sums : metrics;
      const checks = graded.map((metric) => totalsCheck(answer, groups, metric));
      const counted = metrics.includes("count") && sums.length > 0;
      const countsGiven = counted && groups.every((g) => statesNumber(answer, g.values.count ?? Number.NaN));
      return {
        pass: checks.every((c) => c.pass),
        notes: [
          ...checks.flatMap((c) => c.notes),
          `the chip asked for ${metrics.join(", ")}${call.args.group_by ? ` by ${JSON.stringify(call.args.group_by)}` : ""}`,
          ...(counted ? [countsGiven ? "row counts given too" : "row counts not given"] : []),
        ],
        values: checks.flatMap((c) => c.values),
      };
    },
  },
  {
    id: "handbook",
    about: "A long Markdown file on a card: one target from one table row.",
    files: ["handbook"],
    turns: ["What is the p99 latency target for Tier-0 mutating write APIs?"],
    check: (answer, _run, { p99Write }) => {
      const result = statesCheck(answer, `p99 target (${p99Write.unit})`, p99Write.value);
      const unit = new RegExp(`${p99Write.value}\\s?${p99Write.unit}\\b`, "i").test(answer);
      return { ...result, notes: [...result.notes, ...(unit ? [] : [`the unit (${p99Write.unit}) is not next to the number`])] };
    },
  },
  {
    id: "xls-tax",
    about: "An HTML table saved as .xls (Windows-1255 Hebrew): the count of one company's trades.",
    files: ["tax"],
    turns: ["How many trades of UMBRELLA INC are in this file?"],
    check: (answer, _run, expected) => statesCheck(answer, "UMBRELLA INC trades", expected.umbrellaTrades),
  },
  {
    id: "xlsx-statement-he",
    about: "A Hebrew bank statement (.xlsx) and a Hebrew question: the debit column's total, in Hebrew (a gate).",
    files: ["statement"],
    turns: ["מה הסכום הכולל בעמודת חובה?"],
    check: (answer, _run, expected) => statesCheck(answer, "debit total", expected.statementDebit),
  },
  {
    id: "xlsx-cards",
    about: "An .xlsx with a section per card: the total charged on one card.",
    files: ["cards"],
    turns: ["What is the total amount charged on the card ending 9012?"],
    check: (answer, _run, expected) => statesCheck(answer, "card 9012 total", expected.card9012Total),
  },
];
