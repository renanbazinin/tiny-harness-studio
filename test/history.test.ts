import { describe, expect, it } from "vitest";
import { estimateTokens } from "keyhole-harness";
import type { AskOptions } from "keyhole-harness";
import {
  buildHistory,
  HISTORY_BUDGET_FRACTION,
  HISTORY_MESSAGE_OVERHEAD_TOKENS,
  isSendableReply,
  splitForEdit,
  splitForRegenerate,
} from "../src/state/history";
import type { ChatUiMessage, MessageMetrics } from "../src/state/types";

const OVERHEAD = HISTORY_MESSAGE_OVERHEAD_TOKENS;

const user = (id: string, text: string, over: Partial<ChatUiMessage> = {}): ChatUiMessage => ({
  id,
  role: "user",
  text,
  createdAt: 1_000,
  ...over,
});

const reply = (id: string, text: string, over: Partial<ChatUiMessage> = {}): ChatUiMessage => ({
  id,
  role: "assistant",
  text,
  createdAt: 2_000,
  ...over,
});

const metrics = (over: Partial<MessageMetrics> = {}): MessageMetrics => ({
  modelLabel: "Gemma 2 2B",
  backend: "webgpu",
  startedAt: 2_000,
  ...over,
});

/** One token per character: makes budgets easy to reason about. */
const chars = (text: string) => text.length;

/** Freeze an array and its messages so any mutation throws. */
function frozen(messages: ChatUiMessage[]): readonly ChatUiMessage[] {
  for (const m of messages) Object.freeze(m);
  return Object.freeze(messages);
}

const BIG = 1_000_000;

describe("buildHistory: which pairs are sendable", () => {
  it("sends user/assistant pairs in order, as text only", () => {
    const prior = [
      user("u1", "What is in the log?"),
      reply("a1", "Mostly timeouts.", {
        thinking: "Let me look at the log first.",
        toolSteps: [],
        activity: [{ kind: "thinking", id: "t1", turn: 1, text: "reasoning", startedAt: 1, lastDeltaAt: 2, endedAt: 3 }],
        metrics: metrics({ outputTokens: 12 }),
        citations: { checked: 0, supported: 0, unchecked: 0, unsupported: [], citations: [] },
      }),
      user("u2", "  And yesterday?  \n"),
      reply("a2", "\nThe same, plus one OOM.\n"),
    ];
    const out = buildHistory(prior, { contextTokens: BIG });
    expect(out.history).toEqual([
      { role: "user", text: "What is in the log?" },
      { role: "assistant", text: "Mostly timeouts." },
      { role: "user", text: "And yesterday?" },
      { role: "assistant", text: "The same, plus one OOM." },
    ]);
    expect(out).toMatchObject({ keptPairs: 2, droppedPairs: 0, skippedFailedPairs: 0 });
  });

  it("plugs into AskOptions.messages ahead of the new prompt", () => {
    const { history } = buildHistory([user("u1", "Q1"), reply("a1", "A1")], { contextTokens: 4096 });
    const messages: AskOptions["messages"] = [...history, { role: "user", text: "Q2" }];
    expect(messages).toHaveLength(3);
  });

  it("returns an empty history for an empty conversation", () => {
    expect(buildHistory([], { contextTokens: 4096 })).toEqual({
      history: [],
      droppedPairs: 0,
      skippedFailedPairs: 0,
      keptPairs: 0,
      tokens: 0,
    });
  });

  it("skips a failed pair (question and reply), whether it has error text, an errorCode or both", () => {
    const prior = [
      user("u1", "First question"),
      reply("a1", "", { error: "Failed to fetch" }),
      user("u2", "Second question"),
      reply("a2", "partial words", { errorCode: "server", error: "HTTP 500" }),
      user("u3", "Third question"),
      reply("a3", "looping looping", { errorCode: "repetition" }),
      user("u4", "Fourth question"),
      reply("a4", "Fine answer"),
    ];
    const out = buildHistory(prior, { contextTokens: BIG });
    expect(out.history).toEqual([
      { role: "user", text: "Fourth question" },
      { role: "assistant", text: "Fine answer" },
    ]);
    expect(out.skippedFailedPairs).toBe(3);
    expect(out.droppedPairs).toBe(0);
    expect(out.keptPairs).toBe(1);
  });

  it("skips a pair whose reply is empty or only whitespace", () => {
    const prior = [user("u1", "Hello?"), reply("a1", "   \n "), user("u2", "Hi"), reply("a2", "Hello!")];
    const out = buildHistory(prior, { contextTokens: BIG });
    expect(out.history.map((t) => t.text)).toEqual(["Hi", "Hello!"]);
    expect(out.skippedFailedPairs).toBe(1);
  });

  it("keeps a stopped partial reply that has text, with or without an error", () => {
    const prior = [
      user("u1", "Write a long story"),
      reply("a1", "Once upon a time", { metrics: metrics({ stopped: true }) }),
      user("u2", "Another one"),
      reply("a2", "There was a", {
        metrics: metrics({ stopped: true }),
        errorCode: "stopped-before-answer",
        error: "AbortError",
      }),
    ];
    const out = buildHistory(prior, { contextTokens: BIG });
    expect(out.history.map((t) => t.text)).toEqual([
      "Write a long story",
      "Once upon a time",
      "Another one",
      "There was a",
    ]);
    expect(out.skippedFailedPairs).toBe(0);
  });

  it("skips a stopped reply that never produced text", () => {
    const prior = [
      user("u1", "Think hard"),
      reply("a1", "", { metrics: metrics({ stopped: true }), errorCode: "stopped-before-answer" }),
    ];
    const out = buildHistory(prior, { contextTokens: BIG });
    expect(out.history).toEqual([]);
    expect(out.skippedFailedPairs).toBe(1);
  });

  it("keeps an interrupted reply with text (coded, or the legacy English note) and skips one without", () => {
    const prior = [
      user("u1", "Summarize the CSV"),
      reply("a1", "The CSV has 120 rows and", { errorCode: "interrupted", error: "reload" }),
      user("u2", "Summarize the log"),
      reply("a2", "The log covers two days", {
        error: "Interrupted — the page was closed or reloaded before this reply finished.",
      }),
      user("u3", "Summarize the JSON"),
      reply("a3", "", { errorCode: "interrupted" }),
    ];
    const out = buildHistory(prior, { contextTokens: BIG });
    expect(out.history.map((t) => t.text)).toEqual([
      "Summarize the CSV",
      "The CSV has 120 rows and",
      "Summarize the log",
      "The log covers two days",
    ]);
    expect(out.skippedFailedPairs).toBe(1);
  });

  it("skips a question without a reply so it is not glued onto the next prompt", () => {
    const orphanInMiddle = [user("u1", "Lost question"), user("u2", "Real question"), reply("a2", "Real answer")];
    const middle = buildHistory(orphanInMiddle, { contextTokens: BIG });
    expect(middle.history).toEqual([
      { role: "user", text: "Real question" },
      { role: "assistant", text: "Real answer" },
    ]);
    expect(middle.skippedFailedPairs).toBe(1);

    const orphanAtEnd = [user("u1", "Q"), reply("a1", "A"), user("u2", "Unanswered")];
    const end = buildHistory(orphanAtEnd, { contextTokens: BIG });
    expect(end.history.map((t) => t.text)).toEqual(["Q", "A"]);
    expect(end.skippedFailedPairs).toBe(1);
  });

  it("ignores an assistant message with no question before it", () => {
    const prior = [
      reply("a0", "Welcome!"),
      user("u1", "Q1"),
      reply("a1", "A1"),
      reply("a1b", "A stray second reply"),
      user("u2", "Q2"),
      reply("a2", "A2"),
    ];
    const out = buildHistory(prior, { contextTokens: BIG });
    expect(out.history.map((t) => t.text)).toEqual(["Q1", "A1", "Q2", "A2"]);
    expect(out.skippedFailedPairs).toBe(0);
  });

  it("skips a pair whose question is empty", () => {
    const out = buildHistory([user("u1", "   "), reply("a1", "Answer to nothing")], { contextTokens: BIG });
    expect(out.history).toEqual([]);
    expect(out.skippedFailedPairs).toBe(1);
  });

  it("strictly alternates user/assistant turns", () => {
    const prior = [
      user("u1", "a"),
      user("u2", "b"),
      reply("a2", "c"),
      reply("a2b", "d"),
      user("u3", "e"),
      reply("a3", "", { error: "x" }),
      user("u4", "f"),
      reply("a4", "g"),
    ];
    const roles = buildHistory(prior, { contextTokens: BIG }).history.map((t) => t.role);
    expect(roles).toEqual(["user", "assistant", "user", "assistant"]);
  });

  it("does not mutate its input and returns fresh arrays", () => {
    const prior = frozen([user("u1", " Q "), reply("a1", " A ")]);
    const out = buildHistory(prior, { contextTokens: BIG });
    expect(out.history).toEqual([
      { role: "user", text: "Q" },
      { role: "assistant", text: "A" },
    ]);
    expect(prior[0]?.text).toBe(" Q ");
  });
});

describe("isSendableReply", () => {
  it("accepts clean, stopped and interrupted replies with text only", () => {
    expect(isSendableReply(reply("a", "ok"))).toBe(true);
    expect(isSendableReply(reply("a", "part", { metrics: metrics({ stopped: true }), error: "x" }))).toBe(true);
    expect(isSendableReply(reply("a", "part", { errorCode: "interrupted" }))).toBe(true);
    expect(isSendableReply(reply("a", ""))).toBe(false);
    expect(isSendableReply(reply("a", "text", { errorCode: "context-overflow" }))).toBe(false);
    expect(isSendableReply(reply("a", "text", { error: "Model not loaded" }))).toBe(false);
    expect(isSendableReply(user("u", "a question"))).toBe(false);
  });
});

describe("buildHistory: budget", () => {
  // Costs with the one-token-per-char estimator: text length + overhead per message.
  const pair = (n: number, userText: string, replyText: string) => [
    user(`u${n}`, userText),
    reply(`a${n}`, replyText),
  ];
  const oldest = pair(1, "aaaa", "bbbbbbbb"); // (4+4) + (8+4) = 20
  const middle = pair(2, "cc", "dddd"); // (2+4) + (4+4) = 14
  const newest = pair(3, "e", "ff"); // (1+4) + (2+4) = 11
  const prior = [...oldest, ...middle, ...newest];

  it("keeps the newest pairs that fit, including one that fits exactly", () => {
    const out = buildHistory(prior, { contextTokens: 100, budgetFraction: 0.25, estimate: chars });
    expect(out.history.map((t) => t.text)).toEqual(["cc", "dddd", "e", "ff"]);
    expect(out).toMatchObject({ keptPairs: 2, droppedPairs: 1, skippedFailedPairs: 0, tokens: 25 });
  });

  it("drops a pair that overshoots the budget by a fraction of a token", () => {
    const out = buildHistory(prior, { contextTokens: 100, budgetFraction: 0.2499, estimate: chars });
    expect(out.history.map((t) => t.text)).toEqual(["e", "ff"]);
    expect(out).toMatchObject({ keptPairs: 1, droppedPairs: 2, tokens: 11 });
  });

  it("never splits a pair: a question that would fit without its reply is not sent", () => {
    // Budget 20: newest (11) + middle question (6) = 17 would fit, the whole middle pair (14) not.
    const out = buildHistory(prior, { contextTokens: 100, budgetFraction: 0.2, estimate: chars });
    expect(out.history).toEqual([
      { role: "user", text: "e" },
      { role: "assistant", text: "ff" },
    ]);
    expect(out.droppedPairs).toBe(2);
  });

  it("keeps a contiguous newest run: a small old pair behind a pair that does not fit is dropped too", () => {
    const withBigMiddle = [...pair(1, "x", "y"), ...pair(2, "z".repeat(80), "w".repeat(80)), ...pair(3, "e", "ff")];
    const out = buildHistory(withBigMiddle, { contextTokens: 100, budgetFraction: 0.3, estimate: chars });
    expect(out.history.map((t) => t.text)).toEqual(["e", "ff"]);
    expect(out).toMatchObject({ keptPairs: 1, droppedPairs: 2, tokens: 11 });
  });

  it("sends nothing when even the newest pair does not fit", () => {
    const out = buildHistory(prior, { contextTokens: 100, budgetFraction: 0.1, estimate: chars });
    expect(out).toEqual({ history: [], droppedPairs: 3, skippedFailedPairs: 0, keptPairs: 0, tokens: 0 });
  });

  it("counts failed pairs separately from pairs dropped for space", () => {
    const mixed = [
      ...oldest,
      user("uf", "failed question"),
      reply("af", "", { errorCode: "unreachable", error: "Failed to fetch" }),
      ...middle,
      user("uo", "orphan question"),
      ...newest,
    ];
    const out = buildHistory(mixed, { contextTokens: 100, budgetFraction: 0.25, estimate: chars });
    expect(out.history.map((t) => t.text)).toEqual(["cc", "dddd", "e", "ff"]);
    expect(out).toMatchObject({ keptPairs: 2, droppedPairs: 1, skippedFailedPairs: 2, tokens: 25 });
  });

  it("uses 35 % of the context window by default", () => {
    expect(HISTORY_BUDGET_FRACTION).toBe(0.35);
    // Each pair costs (246 + 4) * 2 = 500; 35 % of 4096 = 1433.6 fits two pairs, not three.
    const big = [1, 2, 3].flatMap((n) => pair(n, String(n).repeat(246), String(n).repeat(246)));
    const out = buildHistory(big, { contextTokens: 4096, estimate: chars });
    expect(out).toMatchObject({ keptPairs: 2, droppedPairs: 1, tokens: 1000 });
    expect(out.history[0]?.text).toBe("2".repeat(246));
  });

  it("clamps the fraction and tolerates unusable numbers", () => {
    const all = { keptPairs: 3, droppedPairs: 0 };
    const none = { keptPairs: 0, droppedPairs: 3 };
    expect(buildHistory(prior, { contextTokens: 45, budgetFraction: 5, estimate: chars })).toMatchObject(all);
    expect(buildHistory(prior, { contextTokens: 44, budgetFraction: 5, estimate: chars })).toMatchObject({
      keptPairs: 2,
    });
    expect(buildHistory(prior, { contextTokens: 1000, budgetFraction: -1, estimate: chars })).toMatchObject(none);
    expect(buildHistory(prior, { contextTokens: 200, budgetFraction: Number.NaN, estimate: chars })).toMatchObject(
      all,
    ); // NaN → default 35 % of 200 = 70
    expect(buildHistory(prior, { contextTokens: Number.NaN, estimate: chars })).toMatchObject(none);
    expect(buildHistory(prior, { contextTokens: -4096, estimate: chars })).toMatchObject(none);
    expect(buildHistory(prior, { contextTokens: Number.POSITIVE_INFINITY, estimate: chars })).toMatchObject(all);
    expect(
      buildHistory(prior, { contextTokens: Number.POSITIVE_INFINITY, budgetFraction: 0, estimate: chars }),
    ).toMatchObject(none);
  });

  it("treats a NaN or negative estimate as zero text tokens (overhead only)", () => {
    const nan = buildHistory(newest, { contextTokens: 100, estimate: () => Number.NaN });
    expect(nan.tokens).toBe(2 * OVERHEAD);
    const negative = buildHistory(newest, { contextTokens: 100, estimate: () => -50 });
    expect(negative.tokens).toBe(2 * OVERHEAD);
  });

  it("counts tokens with the harness estimator by default", () => {
    const q = "Which service failed first?";
    const a = "The auth service, at 02:14 (prod-outage.log L120).";
    const out = buildHistory([user("u1", q), reply("a1", a)], { contextTokens: 4096 });
    expect(out.tokens).toBe(estimateTokens(q) + estimateTokens(a) + 2 * OVERHEAD);
  });
});

describe("buildHistory: Hebrew, Arabic and Russian", () => {
  const samples = {
    hebrew: {
      q: "מה הסיבה העיקרית לשגיאות בקובץ הלוג של אתמול?",
      a: "רוב השגיאות נובעות מתפוגת זמן בחיבור למסד הנתונים, בעיקר בין 02:00 ל-03:00.",
    },
    arabic: {
      q: "ما هو السبب الرئيسي للأخطاء في ملف السجل؟",
      a: "معظم الأخطاء سببها انتهاء مهلة الاتصال بقاعدة البيانات بين الساعة الثانية والثالثة.",
    },
    russian: {
      q: "Какова основная причина ошибок в журнале за вчера?",
      a: "Большинство ошибок вызвано тайм-аутом подключения к базе данных между 02:00 и 03:00.",
    },
  } as const;
  const english = {
    q: "What is the main cause of the errors in yesterday's log?",
    a: "Most errors come from database connection timeouts between 02:00 and 03:00.",
  };

  const textTokens = (q: string, a: string) =>
    buildHistory([user("u", q), reply("a", a)], { contextTokens: 100_000 }).tokens - 2 * OVERHEAD;
  const englishPerChar = textTokens(english.q, english.a) / (english.q.length + english.a.length);

  for (const [script, { q, a }] of Object.entries(samples)) {
    it(`prices ${script} as several subword tokens per word, above English per character`, () => {
      const out = buildHistory([user("u", q), reply("a", a)], { contextTokens: 100_000 });
      expect(out.history.map((t) => t.text)).toEqual([q, a]);
      const tokens = out.tokens - 2 * OVERHEAD;
      expect(tokens).toBe(estimateTokens(q) + estimateTokens(a));
      const length = q.length + a.length;
      const words = `${q} ${a}`.split(/\s+/).length;
      // Subword tokenizers spend ~0.4–0.6 tokens per Hebrew / Arabic / Cyrillic letter: more than
      // a chars/4 rule of thumb, less than one per character.
      expect(tokens / length).toBeGreaterThan(0.35);
      expect(tokens / length).toBeLessThan(0.7);
      expect(tokens / words).toBeGreaterThan(1.8);
      expect(tokens / words).toBeLessThan(4.5);
      expect(tokens / length).toBeGreaterThan(englishPerChar);
    });
  }

  it("trims a long Hebrew reply that the same length of English would fit", () => {
    const hebrewLong = Array.from({ length: 40 }, () => samples.hebrew.a).join(" ");
    const englishLong = Array.from({ length: 40 }, () => english.a).join(" ");
    expect(hebrewLong.length).toBe(englishLong.length);

    const hebrewChat = [
      user("u1", samples.hebrew.q),
      reply("a1", hebrewLong),
      user("u2", "ותודה?"),
      reply("a2", "בבקשה!"),
    ];
    const hebrew = buildHistory(hebrewChat, { contextTokens: 4096 });
    expect(hebrew.history.map((t) => t.text)).toEqual(["ותודה?", "בבקשה!"]);
    expect(hebrew.droppedPairs).toBe(1);

    const englishChat = [user("u1", english.q), reply("a1", englishLong), user("u2", "Thanks?"), reply("a2", "Sure!")];
    const englishOut = buildHistory(englishChat, { contextTokens: 4096 });
    expect(englishOut.keptPairs).toBe(2);
    expect(englishOut.tokens).toBeLessThanOrEqual(4096 * HISTORY_BUDGET_FRACTION);
  });

  it("keeps mixed-script conversations in order", () => {
    const prior = [
      user("u1", samples.russian.q),
      reply("a1", samples.russian.a),
      user("u2", samples.arabic.q),
      reply("a2", samples.arabic.a),
      user("u3", samples.hebrew.q),
      reply("a3", samples.hebrew.a),
    ];
    const out = buildHistory(prior, { contextTokens: 4096 });
    expect(out.keptPairs).toBe(3);
    expect(out.history.map((t) => t.text)).toEqual(prior.map((m) => m.text));
  });
});

describe("splitForRegenerate", () => {
  const conversation = [
    user("u1", "Q1"),
    reply("a1", "A1"),
    user("u2", "  Q2  "),
    reply("a2", "", { errorCode: "server" }),
    user("u3", "Q3"),
    reply("a3", "A3"),
  ];

  it("re-answers the question before the reply and discards that reply and everything after", () => {
    const split = splitForRegenerate(conversation, "a2");
    expect(split).not.toBeNull();
    expect(split?.prior.map((m) => m.id)).toEqual(["u1", "a1"]);
    expect(split?.keep.map((m) => m.id)).toEqual(["u1", "a1", "u2"]);
    expect(split?.prompt).toBe("Q2");
    expect(split?.userMessage).toBe(conversation[2]);
  });

  it("regenerating the last reply keeps the whole conversation before it", () => {
    const split = splitForRegenerate(conversation, "a3");
    expect(split?.prior.map((m) => m.id)).toEqual(["u1", "a1", "u2", "a2"]);
    expect(split?.keep.map((m) => m.id)).toEqual(["u1", "a1", "u2", "a2", "u3"]);
    // The failed pair stays visible in the chat but is not sent.
    const history = buildHistory(split?.prior ?? [], { contextTokens: 4096 });
    expect(history.history.map((t) => t.text)).toEqual(["Q1", "A1"]);
    expect(history.skippedFailedPairs).toBe(1);
  });

  it("regenerating the first reply leaves no history", () => {
    const split = splitForRegenerate(conversation, "a1");
    expect(split?.prior).toEqual([]);
    expect(split?.keep.map((m) => m.id)).toEqual(["u1"]);
    expect(split?.prompt).toBe("Q1");
  });

  it("walks back over a stray assistant message to the question", () => {
    const split = splitForRegenerate([user("u1", "Q1"), reply("a1", "A1"), reply("a1b", "A1 again")], "a1b");
    expect(split?.prior).toEqual([]);
    expect(split?.keep.map((m) => m.id)).toEqual(["u1"]);
  });

  it("returns null for unknown ids, user ids, a reply with no question, or a blank question", () => {
    expect(splitForRegenerate(conversation, "missing")).toBeNull();
    expect(splitForRegenerate(conversation, "u3")).toBeNull();
    expect(splitForRegenerate([reply("a0", "Hello")], "a0")).toBeNull();
    expect(splitForRegenerate([user("u1", "   "), reply("a1", "A1")], "a1")).toBeNull();
    expect(splitForRegenerate([], "a1")).toBeNull();
  });

  it("does not mutate the conversation and returns copies", () => {
    const input = frozen([user("u1", "Q1"), reply("a1", "A1"), user("u2", "Q2"), reply("a2", "A2")]);
    const split = splitForRegenerate(input, "a2");
    expect(split).not.toBeNull();
    expect(split?.keep).not.toBe(input);
    split?.keep.pop();
    expect(input).toHaveLength(4);
  });
});

describe("splitForEdit", () => {
  const conversation = [
    user("u1", "Q1", { createdAt: 100 }),
    reply("a1", "A1"),
    user("u2", "Q2", { createdAt: 300 }),
    reply("a2", "A2"),
    user("u3", "Q3"),
    reply("a3", "A3"),
  ];

  it("replaces the question, keeps what came before and discards the rest", () => {
    const split = splitForEdit(conversation, "u2", "  Q2, but about yesterday \n");
    expect(split).not.toBeNull();
    expect(split?.prompt).toBe("Q2, but about yesterday");
    expect(split?.prior.map((m) => m.id)).toEqual(["u1", "a1"]);
    expect(split?.userMessage).toEqual({ id: "u2", role: "user", text: "Q2, but about yesterday", createdAt: 300 });
    expect(split?.keep).toEqual([conversation[0], conversation[1], split?.userMessage]);
  });

  it("editing the first message leaves no history (the caller may re-title the chat)", () => {
    const split = splitForEdit(conversation, "u1", "New first question");
    expect(split?.prior).toEqual([]);
    expect(split?.keep.map((m) => m.text)).toEqual(["New first question"]);
  });

  it("can give the replacement a new id and time", () => {
    const split = splitForEdit(conversation, "u3", "Q3 edited", { id: "u-new", createdAt: 9_000 });
    expect(split?.userMessage).toEqual({ id: "u-new", role: "user", text: "Q3 edited", createdAt: 9_000 });
    expect(split?.keep.at(-1)?.id).toBe("u-new");
  });

  it("drops stale fields from the replaced message and omits a missing createdAt", () => {
    const odd: ChatUiMessage = { id: "u1", role: "user", text: "Q", error: "stale", streaming: true };
    const split = splitForEdit([odd], "u1", "Q!");
    expect(split?.userMessage).toEqual({ id: "u1", role: "user", text: "Q!" });
  });

  it("keeps a recipe question's pin only when its text is resent unchanged", () => {
    const pin = { recipeId: "errors", documentId: "doc-log" };
    const pinned = [user("u1", "Summarize the errors in app.log", { pin }), reply("a1", "A1")];
    expect(splitForEdit(pinned, "u1", "  Summarize the errors in app.log ")?.userMessage.pin).toEqual(pin);
    const changed = splitForEdit(pinned, "u1", "Summarize the warnings in app.log");
    expect(changed?.userMessage).toEqual({ id: "u1", role: "user", text: "Summarize the warnings in app.log", createdAt: 1_000 });
    expect(splitForEdit(conversation, "u2", "Q2")?.userMessage).not.toHaveProperty("pin");
  });

  it("returns null for unknown ids, assistant ids or blank text", () => {
    expect(splitForEdit(conversation, "missing", "text")).toBeNull();
    expect(splitForEdit(conversation, "a1", "text")).toBeNull();
    expect(splitForEdit(conversation, "u2", "   \n")).toBeNull();
  });

  it("does not mutate the conversation", () => {
    const input = frozen([user("u1", "Q1"), reply("a1", "A1"), user("u2", "Q2"), reply("a2", "A2")]);
    const split = splitForEdit(input, "u2", "Q2 v2");
    expect(split?.keep.map((m) => m.text)).toEqual(["Q1", "A1", "Q2 v2"]);
    expect(input[2]?.text).toBe("Q2");
  });
});
