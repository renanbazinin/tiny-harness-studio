/**
 * The scripted demo's code. The app loads it on demand through `./demo-loader.ts` (its own chunk in
 * the build); import `createDemoHarnessAdapter` from `src/adapters` for an adapter usable at once.
 */
import { estimateTokens } from "../harness/tokens.js";
import type {
  GenerateText,
  ModelAdapter,
  ModelReply,
  ModelRequest,
  ModelTextMessage,
  SendHooks,
  ToolCall,
  ToolResult,
} from "../harness/types.js";
import { LOCALE_INFO, type Locale } from "../i18n/locales.js";
import { createTranslator } from "../i18n/translate.js";
import { truncateAtWord } from "../lib/graphemes.js";
import { DEMO_ADAPTER_ID, DEMO_ADAPTER_NAME, demoCapabilities, type DemoAdapterOptions } from "./demo-loader.js";

export type { DemoAdapterOptions };

type ParsedDoc = {
  id?: string;
  name: string;
  kind: "card" | "inline";
  format?: string;
  lines?: number;
  body: string;
};

type RecordedToolAnswer = {
  call: ToolCall;
  result: ToolResult;
};

type ExtractedRequest = {
  docs: ParsedDoc[];
  question: string;
  isRawBypass: boolean;
};

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

async function streamText(
  text: string,
  hooks: SendHooks | undefined,
  delayMs: number,
): Promise<void> {
  if (!hooks?.onText || !text) return;
  if (delayMs <= 0) {
    hooks.onText(text);
    return;
  }
  const chunkSize = 18;
  for (let i = 0; i < text.length; i += chunkSize) {
    if (hooks.signal?.aborted) {
      throw hooks.signal.reason ?? new DOMException("Aborted", "AbortError");
    }
    hooks.onText(text.slice(i, i + chunkSize));
    if (i + chunkSize < text.length) {
      await sleep(delayMs, hooks.signal);
    }
  }
}

async function streamThinking(
  text: string,
  hooks: SendHooks | undefined,
  delayMs: number,
): Promise<void> {
  if (!hooks?.onThinking || !text) return;
  if (delayMs <= 0) {
    hooks.onThinking(text);
    return;
  }
  const chunkSize = 7;
  for (let i = 0; i < text.length; i += chunkSize) {
    if (hooks.signal?.aborted) {
      throw hooks.signal.reason ?? new DOMException("Aborted", "AbortError");
    }
    hooks.onThinking(text.slice(i, i + chunkSize));
    if (i + chunkSize < text.length) {
      await sleep(delayMs, hooks.signal);
    }
  }
}

// ---------------------------------------------------------------------------
// Scripted copy per language. Document facts (file names, quoted lines, identifiers such as
// `pg-prod-eu-01`) stay as they are; citations keep the "(file L123)" form in every language
// so the harness verifies them the same way.
// ---------------------------------------------------------------------------

type NumberText = (value: unknown) => string;

function numberFormatter(tag: string): NumberText {
  const whole = new Intl.NumberFormat(tag);
  const fraction = new Intl.NumberFormat(tag, { maximumFractionDigits: 2 });
  return (value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return String(value ?? "—");
    return Number.isInteger(value) ? whole.format(value) : fraction.format(value);
  };
}

function percentFormatter(tag: string): (ratio: number) => string {
  const format = new Intl.NumberFormat(tag, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (ratio) => `${format.format(ratio * 100)}%`;
}

/**
 * The real controls the scripted replies point people to, read from the UI catalogs so a reply
 * never names a switch that does not exist. Both switches live in Settings → Chat → Advanced
 * (the same Settings window opens from Nerd Mode).
 */
type DemoControls = {
  /** The "File harness" switch. */
  readonly harness: string;
  /** The "Calculation tool" switch (`run_js_sandbox`). */
  readonly sandbox: string;
  /** Where both switches are, as a breadcrumb whose arrows follow the reading direction. */
  readonly where: string;
  /** What Nerd Mode calls a reply sent without the harness ("Raw truncation"). */
  readonly rawTruncation: string;
};

function demoControls(locale: Locale): DemoControls {
  const t = createTranslator(locale);
  const arrow = LOCALE_INFO[locale].dir === "rtl" ? " ← " : " → ";
  return {
    harness: t("settings.advanced.harness"),
    sandbox: t("settings.advanced.sandbox"),
    where: [t("common.settings"), t("settings.chat"), t("settings.advanced")].join(arrow),
    rawTruncation: t("nerd.chat.harnessOff"),
  };
}

const RU_PLURAL = new Intl.PluralRules("ru");

/** Russian noun form for `n`: one (1, 21 строка), few (2–4 строки), many (5–20 строк). */
function ruPlural(n: number, one: string, few: string, many: string): string {
  const category = RU_PLURAL.select(n);
  if (category === "one") return one;
  if (category === "many") return many;
  return few;
}

type DemoCopy = {
  num: NumberText;
  pct: (ratio: number) => string;
  ms: (value: unknown) => string;

  // Conversational reply
  greetingStatus: string;
  greeting: string;
  scripted: string;
  loadRealModel: string;
  filesAttached: (count: number) => string;

  // Streamed reasoning
  reasoningHaveResults: (tools: string) => string;
  reasoningNext: string;
  reasoningBypass: string;
  reasoningToolsOff: string;
  reasoningChat: (question: string) => string;
  reasoningChatPlan: string;
  reasoningAboutFile: (name: string, lines: number | undefined) => string;
  reasoningTooLarge: string;
  reasoningPlan: readonly string[];
  reasoningInline: (question: string) => string;
  reasoningSandbox: (question: string) => string;
  reasoningSandboxOff: (question: string) => string;

  // Harness-bypass (raw truncation) replies
  bypassTitle: string;
  bypassSurvived: (kept: string, total: string) => string;
  bypassHead: string;
  bypassCsv: (headInfo: string) => readonly string[];
  bypassLog: (headInfo: string) => readonly string[];
  bypassGeneric: (headInfo: string) => readonly string[];

  // Answers from an inline file
  inlineFit: (name: string) => string;
  inlineSent: (name: string) => string;
  release: string;
  owner: string;
  rollbackFlag: string;
  inlineThreshold: string;
  sandbox: string;

  // Answers built from tool results
  wholeTitle: (doc: string) => string;
  wholeScanned: (parts: string, relevant: string) => string;
  groupedFound: (found: { total: string; query: string; doc: string; groups: string; groupBy: string }) => string;
  groupedReadNote: (doc: string, line: string) => string;
  groupedHeader: (groupBy: string) => readonly [string, string, string, string];
  sandboxVerification: string;
  aggIntro: (rows: string, doc: string) => string;
  grandTotal: (orders: string) => string;
  colOrders: string;
  colSampleRow: string;
  sampleRow: string;
  sandboxCalc: string;
  logs: string;
  outageTitle: (doc: string) => string;
  precursor: string;
  rootCause: string;
  rootCauseText: string;
  failover: string;
  failoverText: string;
  recovery: string;
  recoveryText: string;
  finalTail: string;
  finalTailText: string;
  matchesFound: (count: string, query: string, doc: string) => string;
  line: (n: number) => string;
  groundedTitle: (doc: string) => string;
  lines: (from: number, to: number) => string;
  inspected: (doc: string, lines?: string, tokens?: string) => string;
  format: string;
  tailLine: string;
  overviewExcerpt: string;
  sandboxResultTitle: string;
  output: string;
  consoleLogs: string;
  duration: string;
  sandboxIsolation: string;
  sandboxReported: (error: string) => string;
  noMatches: string;
  noToolResults: string;
  sandboxDisabled: string;
  noAnomalies: string;
};

const EN_NUM = numberFormatter("en-US");
const EN_UI = demoControls("en");

const EN: DemoCopy = {
  num: EN_NUM,
  pct: (ratio) => `${(ratio * 100).toFixed(1)}%`,
  ms: (value) => `${EN_NUM(value)}ms`,

  greetingStatus: "Yes, everything is working!",
  greeting: "Hi! TinyHarness Studio is up and running.",
  scripted: "This is the **Instant Demo**: a scripted simulator, not a real AI model.",
  loadRealModel: "To chat with a real model, load one with the model button at the top.",
  filesAttached: (n) =>
    n === 1
      ? "You have **1** file attached. Ask about it to see the file tools in action."
      : `You have **${EN_NUM(n)}** files attached. Ask about them to see the file tools in action.`,

  reasoningHaveResults: (tools) => `I have results from ${tools}.`,
  reasoningNext:
    "Next: keep only the exact numbers and line numbers those results support, then write a short grounded answer with (file L#) citations.",
  reasoningBypass: `${EN_UI.harness} is off, so I only see the truncated head of each file. I'll answer from what is visible and say what is missing.`,
  reasoningToolsOff: "Tools are off for this turn — I'll answer directly from the context I already have.",
  reasoningChat: (q) => `The user wrote: "${q}". This is a general chat message, not a question about a file.`,
  reasoningChatPlan:
    "I'm the scripted Instant Demo, so the honest reply is to explain what I can do here and how to load a real model.",
  reasoningAboutFile: (name, lines) => `The question is about **${name}**${lines ? ` (${EN_NUM(lines)} lines)` : ""}.`,
  reasoningTooLarge: "It's too large to sit inline, so I only see its compact card — I need tools to read the real data.",
  reasoningPlan: ["Plan:", "1. Search or aggregate the exact lines/rows.", "2. Answer only from the tool results, citing line numbers."],
  reasoningInline: (q) =>
    `Reading the question: "${q}". The relevant text is already inline in my context, so I can answer directly.`,
  reasoningSandbox: (q) =>
    `The user asked for a calculation: "${q}". I'll run it in the isolated JavaScript sandbox and report the exact result.`,
  reasoningSandboxOff: (q) =>
    `The user asked for a calculation: "${q}", but the "${EN_UI.sandbox}" setting is off, so I'll explain how to turn it on.`,

  bypassTitle: `**[${EN_UI.rawTruncation} — ${EN_UI.harness} is off]**`,
  bypassSurvived: (kept, total) => `Only ${kept} of ${total} tokens/lines survived raw truncation.`,
  bypassHead: "Large files were truncated to a raw head excerpt to fit the 8,192-token context window.",
  bypassCsv: (head) => [
    `I cannot compute exact 2026 revenue or unit totals. ${head}`,
    "",
    "- Without `aggregate_table`, the CSV rows past the first ~100 lines were cut off before reaching the model.",
    "- Any sum computed from the visible head excerpt alone would severely undercount all 1,220 rows and miss Q2–Q4 data.",
    "",
    `Turn on **${EN_UI.harness}** (${EN_UI.where}) to run exact, code-verified aggregation over the full CSV without overflowing the context window.`,
  ],
  bypassLog: (head) => [
    "I cannot verify the outage root cause or exact error counts from `prod-outage.log`.",
    "",
    `${head} Only routine \`INFO\` traffic and early startup lines appear in the truncated head window — the buried \`FATAL\` incident and later \`ERROR\` spikes further down the file were dropped before reaching the prompt.`,
    "",
    `Turn on **${EN_UI.harness}** (${EN_UI.where}) so the model can search the full log with \`search_document\` and cite exact \`(prod-outage.log Lnnn)\` evidence.`,
  ],
  bypassGeneric: (head) => [
    `${head} Because file cards and document tools are off, sections beyond the truncated head excerpt are invisible to the model and cannot be verified or cited.`,
    "",
    `Turn on **${EN_UI.harness}** (${EN_UI.where}) to inspect large files through compact cards and exact search, read and aggregation tools.`,
  ],

  inlineFit: (name) =>
    `\`${name}\` fit completely **INLINE** (below the 5,000-token threshold), so no tool calls were required:`,
  inlineSent: (name) => `\`${name}\` was sent **INLINE** in context:`,
  release: "Release",
  owner: "Owner",
  rollbackFlag: "Rollback Flag",
  inlineThreshold: "Inline Threshold",
  sandbox: "Sandbox",

  wholeTitle: (doc) => `### Whole-Document Analysis — \`${doc}\``,
  wholeScanned: (parts, relevant) => `*(Scanned ${parts} part(s); ${relevant} relevant.)*`,
  groupedFound: ({ total, query, doc, groups, groupBy }) =>
    `Found **${total}** matching \`${query}\` lines in \`${doc}\` across **${groups}** ${groupBy} group(s).`,
  groupedReadNote: (doc, line) => ` Verified sample occurrence at (${doc} L${line}).`,
  groupedHeader: (groupBy) => [groupBy === "hour" ? "Hour" : "Normalized Shape", "Count", "Share", "Line Span"],
  sandboxVerification: "JavaScript Sandbox Verification",
  aggIntro: (rows, doc) => `Exact \`aggregate_table\` result over **${rows}** rows of \`${doc}\`:`,
  grandTotal: (orders) => `**Grand Total** (${orders} orders)`,
  colOrders: "Orders",
  colSampleRow: "Sample Row",
  sampleRow: "Sample verified row",
  sandboxCalc: "JavaScript Sandbox Calculation",
  logs: "Logs",
  outageTitle: (doc) => `### Outage Root Cause & Failover Timeline — \`${doc}\``,
  precursor: "Precursor",
  rootCause: "Root Cause",
  rootCauseText:
    "Primary PostgreSQL node `pg-prod-eu-01` lost quorum after an NVMe controller firmware stall on `/dev/nvme0n1` caused an `fsync` stall (replication lag reached 48,200ms)",
  failover: "Failover",
  failoverText: "Patroni fenced `pg-prod-eu-01` and promoted standby `pg-prod-eu-02` to primary",
  recovery: "Recovery",
  recoveryText: "Full service recovery confirmed on `pg-prod-eu-02` with circuit breaker closed and p99 latency back to 41ms",
  finalTail: "Final Log Tail",
  finalTailText: "Cluster steady-state verified as `RECOVERED`",
  matchesFound: (count, query, doc) => `Found **${count}** match(es) for \`${query}\` in \`${doc}\`:`,
  line: (n) => `Line ${n}`,
  groundedTitle: (doc) => `### Grounded Findings from \`${doc}\``,
  lines: (from, to) => `Lines ${from}–${to}`,
  inspected: (doc, lines, tokens) =>
    lines === undefined ? `Inspected \`${doc}\`:` : `Inspected \`${doc}\` (${lines} lines, ~${tokens} tokens):`,
  format: "Format",
  tailLine: "Tail line",
  overviewExcerpt: "Overview excerpt",
  sandboxResultTitle: "JavaScript Sandbox Result",
  output: "Output",
  consoleLogs: "Console Logs",
  duration: "Duration",
  sandboxIsolation: "isolated Web Worker, no DOM/network",
  sandboxReported: (error) => `The JavaScript sandbox reported: ${error}`,
  noMatches: "Completed document inspection, though no matching lines were returned for that query.",
  noToolResults: "No tool results were available to cite.",
  sandboxDisabled: `The **${EN_UI.sandbox}** setting (\`run_js_sandbox\`) is off. Turn it on in ${EN_UI.where} to run JavaScript in an isolated Web Worker.`,
  noAnomalies: "No critical anomalies in this part.",
};

const RU_NUM = numberFormatter(LOCALE_INFO.ru.intl);
const RU_UI = demoControls("ru");

const RU: DemoCopy = {
  num: RU_NUM,
  pct: percentFormatter(LOCALE_INFO.ru.intl),
  ms: (value) => `${RU_NUM(value)}\u00a0мс`,

  greetingStatus: "Да, всё работает!",
  greeting: "Привет! TinyHarness Studio запущен и работает.",
  scripted: "Это **демо по сценарию**: симулятор с заготовленными ответами, а не настоящая модель ИИ.",
  loadRealModel: "Чтобы поговорить с настоящей моделью, загрузите её кнопкой модели вверху экрана.",
  filesAttached: (n) =>
    n === 1
      ? "Прикреплён **1** файл. Задайте по нему вопрос, чтобы увидеть инструменты для работы с файлами в действии."
      : `Прикреплено файлов: **${RU_NUM(n)}**. Задайте по ним вопрос, чтобы увидеть инструменты для работы с файлами в действии.`,

  reasoningHaveResults: (tools) => `Есть результаты от ${tools}.`,
  reasoningNext:
    "Дальше: оставить только точные числа и номера строк, которые подтверждаются этими результатами, и написать короткий обоснованный ответ со ссылками вида (file L#).",
  reasoningBypass: `Параметр «${RU_UI.harness}» выключен, поэтому я вижу только обрезанное начало каждого файла. Отвечу по видимой части и скажу, чего не хватает.`,
  reasoningToolsOff: "На этом шаге инструменты выключены — отвечу сразу по контексту, который у меня уже есть.",
  reasoningChat: (q) => `Пользователь написал: «${q}». Это обычное сообщение, а не вопрос о файле.`,
  reasoningChatPlan:
    "Я — демо по сценарию, поэтому честный ответ — объяснить, что я здесь умею и как загрузить настоящую модель.",
  reasoningAboutFile: (name, lines) =>
    `Вопрос о файле **${name}**${lines ? ` (${RU_NUM(lines)} ${ruPlural(lines, "строка", "строки", "строк")})` : ""}.`,
  reasoningTooLarge:
    "Он слишком большой, чтобы целиком поместиться в контекст, поэтому я вижу только его краткую карточку — чтобы прочитать реальные данные, нужны инструменты.",
  reasoningPlan: ["План:", "1. Найти или агрегировать нужные строки.", "2. Отвечать только по результатам инструментов, указывая номера строк."],
  reasoningInline: (q) => `Читаю вопрос: «${q}». Нужный текст уже есть в моём контексте, так что могу ответить сразу.`,
  reasoningSandbox: (q) =>
    `Пользователь просит вычисление: «${q}». Выполню его в изолированной песочнице JavaScript и сообщу точный результат.`,
  reasoningSandboxOff: (q) =>
    `Пользователь просит вычисление: «${q}», но параметр «${RU_UI.sandbox}» выключен, поэтому объясню, как его включить.`,

  bypassTitle: `**[${RU_UI.rawTruncation} — параметр «${RU_UI.harness}» выключен]**`,
  bypassSurvived: (kept, total) => `После простой обрезки осталось только ${kept} из ${total} токенов/строк.`,
  bypassHead: `Большие файлы обрезаны до начального фрагмента, чтобы уместиться в контекстное окно на ${RU_NUM(8192)} токена.`,
  bypassCsv: (head) => [
    `Я не могу точно посчитать выручку или число проданных единиц за 2026 год. ${head}`,
    "",
    "- Без `aggregate_table` строки CSV после первых ~100 были отрезаны ещё до того, как попали к модели.",
    `- Любая сумма по видимому фрагменту сильно занизит итог по всем ${RU_NUM(1220)} строкам и пропустит данные за Q2–Q4.`,
    "",
    `Включите параметр **«${RU_UI.harness}»** (${RU_UI.where}), чтобы точно агрегировать весь CSV кодом без переполнения контекста.`,
  ],
  bypassLog: (head) => [
    "Я не могу проверить первопричину сбоя или точное число ошибок в `prod-outage.log`.",
    "",
    `${head} В обрезанном начале видны только обычные записи \`INFO\` и строки запуска — скрытый дальше инцидент \`FATAL\` и более поздние всплески \`ERROR\` были отброшены ещё до того, как попали в запрос.`,
    "",
    `Включите параметр **«${RU_UI.harness}»** (${RU_UI.where}), чтобы модель могла искать по всему логу через \`search_document\` и ссылаться на точные строки \`(prod-outage.log Lnnn)\`.`,
  ],
  bypassGeneric: (head) => [
    `${head} Карточки файлов и инструменты для документов отключены, поэтому всё, что идёт после обрезанного начала, модели не видно — это нельзя ни проверить, ни процитировать.`,
    "",
    `Включите параметр **«${RU_UI.harness}»** (${RU_UI.where}), чтобы просматривать большие файлы через компактные карточки и точные инструменты поиска, чтения и агрегации.`,
  ],

  inlineFit: (name) =>
    `\`${name}\` целиком поместился **в контекст** (меньше порога в ${RU_NUM(5000)} токенов), поэтому вызывать инструменты не понадобилось:`,
  inlineSent: (name) => `\`${name}\` передан **целиком** в контексте:`,
  release: "Релиз",
  owner: "Дежурный",
  rollbackFlag: "Флаг отката",
  inlineThreshold: "Порог отправки целиком",
  sandbox: "Песочница",

  wholeTitle: (doc) => `### Анализ всего документа — \`${doc}\``,
  wholeScanned: (parts, relevant) => `*(Просмотрено частей: ${parts}; релевантных: ${relevant}.)*`,
  groupedFound: ({ total, query, doc, groups, groupBy }) =>
    `Строк с \`${query}\` в \`${doc}\`: **${total}**; групп по ${
      groupBy === "hour" ? "часам" : groupBy === "shape" ? "шаблону" : `«${groupBy}»`
    }: **${groups}**.`,
  groupedReadNote: (doc, line) => ` Пример проверен: (${doc} L${line}).`,
  groupedHeader: (groupBy) => [groupBy === "hour" ? "Час" : "Нормализованный шаблон", "Кол-во", "Доля", "Диапазон строк"],
  sandboxVerification: "Проверка в песочнице JavaScript",
  aggIntro: (rows, doc) => `Точный результат \`aggregate_table\` по \`${doc}\` (строк: **${rows}**):`,
  grandTotal: (orders) => `**Итого** (заказов: ${orders})`,
  colOrders: "Заказы",
  colSampleRow: "Пример строки",
  sampleRow: "Проверенная строка-пример",
  sandboxCalc: "Расчёт в песочнице JavaScript",
  logs: "Логи",
  outageTitle: (doc) => `### Первопричина сбоя и ход переключения — \`${doc}\``,
  precursor: "Предвестник",
  rootCause: "Первопричина",
  rootCauseText: `основной узел PostgreSQL \`pg-prod-eu-01\` потерял кворум: зависание прошивки контроллера NVMe на \`/dev/nvme0n1\` вызвало зависание \`fsync\` (задержка репликации достигла ${RU_NUM(48200)} мс)`,
  failover: "Переключение",
  failoverText: "Patroni изолировал `pg-prod-eu-01` и назначил резервный узел `pg-prod-eu-02` основным",
  recovery: "Восстановление",
  recoveryText: "полное восстановление сервиса подтверждено на `pg-prod-eu-02`: circuit breaker закрыт, задержка p99 снова 41 мс",
  finalTail: "Конец лога",
  finalTailText: "стабильное состояние кластера подтверждено: `RECOVERED`",
  matchesFound: (count, query, doc) => `Совпадения с \`${query}\` в \`${doc}\` (всего **${count}**):`,
  line: (n) => `Строка ${n}`,
  groundedTitle: (doc) => `### Что нашлось в \`${doc}\``,
  lines: (from, to) => `Строки ${from}–${to}`,
  inspected: (doc, lines, tokens) =>
    lines === undefined ? `Просмотрен \`${doc}\`:` : `Просмотрен \`${doc}\` (строк: ${lines}, токенов: ~${tokens}):`,
  format: "Формат",
  tailLine: "Последняя строка",
  overviewExcerpt: "Фрагмент обзора",
  sandboxResultTitle: "Результат выполнения в песочнице JavaScript",
  output: "Результат",
  consoleLogs: "Логи консоли",
  duration: "Время",
  sandboxIsolation: "изолированный Web Worker, без DOM и сети",
  sandboxReported: (error) => `Песочница JavaScript сообщила: ${error}`,
  noMatches: "Документ просмотрен, но совпадающих строк по этому запросу не нашлось.",
  noToolResults: "Нет результатов инструментов, на которые можно сослаться.",
  sandboxDisabled: `Параметр **«${RU_UI.sandbox}»** (\`run_js_sandbox\`) выключен. Включите его (${RU_UI.where}), чтобы выполнять JavaScript в изолированном Web Worker.`,
  noAnomalies: "В этой части критических аномалий нет.",
};

const HE_NUM = numberFormatter(LOCALE_INFO.he.intl);
const HE_UI = demoControls("he");

const HE: DemoCopy = {
  num: HE_NUM,
  pct: percentFormatter(LOCALE_INFO.he.intl),
  // No space: "12ms" stays one left-to-right run, while "12 ms" in Hebrew text shows as "ms 12".
  ms: (value) => `${HE_NUM(value)}ms`,

  greetingStatus: "כן, הכל עובד!",
  greeting: "היי! TinyHarness Studio פעיל ועובד.",
  scripted: "זו **הדגמה מתוסרטת**: סימולטור עם תשובות מוכנות מראש, לא מודל AI אמיתי.",
  loadRealModel: "כדי לשוחח עם מודל אמיתי, טענו מודל בכפתור המודל שבראש המסך.",
  filesAttached: (n) =>
    n === 1
      ? "מצורף **קובץ אחד**. אפשר לשאול עליו כדי לראות את כלי הקבצים בפעולה."
      : `מצורפים **${HE_NUM(n)}** קבצים. אפשר לשאול עליהם כדי לראות את כלי הקבצים בפעולה.`,

  reasoningHaveResults: (tools) => `יש לי תוצאות מ־${tools}.`,
  reasoningNext:
    "השלב הבא: להשאיר רק את המספרים ומספרי השורות שהתוצאות האלה מאשרות, ואז לכתוב תשובה קצרה ומבוססת עם הפניות בסגנון (file L#).",
  reasoningBypass: `האפשרות „${HE_UI.harness}” כבויה, ולכן אני רואה רק את ההתחלה הקטועה של כל קובץ. אענה לפי מה שגלוי ואציין מה חסר.`,
  reasoningToolsOff: "הכלים כבויים בשלב הזה — אענה ישירות מההקשר שכבר יש לי.",
  reasoningChat: (q) => `המשתמש כתב: "${q}". זו הודעת שיחה כללית, לא שאלה על קובץ.`,
  reasoningChatPlan: "אני ההדגמה המתוסרטת, אז התשובה הכנה היא להסביר מה אפשר לעשות כאן ואיך טוענים מודל אמיתי.",
  reasoningAboutFile: (name, lines) =>
    `השאלה עוסקת בקובץ **${name}**${lines ? ` (${lines === 1 ? "שורה אחת" : `${HE_NUM(lines)} שורות`})` : ""}.`,
  reasoningTooLarge:
    "הוא גדול מכדי להיכנס להקשר במלואו, ולכן אני רואה רק את הכרטיס המקוצר שלו — צריך כלים כדי לקרוא את הנתונים האמיתיים.",
  reasoningPlan: ["תוכנית:", "1. לחפש או לצבור את השורות המדויקות.", "2. לענות רק לפי תוצאות הכלים, עם מספרי שורות."],
  reasoningInline: (q) => `קורא את השאלה: "${q}". הטקסט הרלוונטי כבר נמצא בהקשר שלי, אז אפשר לענות ישירות.`,
  reasoningSandbox: (q) => `המשתמש ביקש חישוב: "${q}". אריץ אותו בארגז החול המבודד ל־JavaScript ואדווח על התוצאה המדויקת.`,
  reasoningSandboxOff: (q) =>
    `המשתמש ביקש חישוב: "${q}", אבל האפשרות „${HE_UI.sandbox}” כבויה, אז אסביר איך מפעילים אותה.`,

  bypassTitle: `**[${HE_UI.rawTruncation} — האפשרות „${HE_UI.harness}” כבויה]**`,
  bypassSurvived: (kept, total) => `רק ${kept} מתוך ${total} טוקנים/שורות שרדו את החיתוך הגולמי.`,
  bypassHead: `קבצים גדולים נקטעו לקטע הפתיחה שלהם כדי להיכנס לחלון הקשר של ${HE_NUM(8192)} טוקנים.`,
  bypassCsv: (head) => [
    `אין לי אפשרות לחשב במדויק את ההכנסות או את סך היחידות של 2026. ${head}`,
    "",
    "- בלי `aggregate_table`, שורות ה־CSV שאחרי ~100 השורות הראשונות נחתכו עוד לפני שהגיעו למודל.",
    `- כל סכום שיחושב רק מהקטע הגלוי יפספס חלק גדול מ־${HE_NUM(1220)} השורות ואת הנתונים של Q2–Q4.`,
    "",
    `אפשר להפעיל את **„${HE_UI.harness}”** (${HE_UI.where}) כדי לבצע צבירה מדויקת, מאומתת בקוד, על כל קובץ ה־CSV — בלי לחרוג מחלון ההקשר.`,
  ],
  bypassLog: (head) => [
    "אין לי אפשרות לאמת את גורם השורש של התקלה או את מספר השגיאות המדויק ב־`prod-outage.log`.",
    "",
    `${head} בקטע הפתיחה הקטוע מופיעות רק רשומות \`INFO\` שגרתיות ושורות אתחול — אירוע ה־\`FATAL\` שקבור בהמשך וקפיצות ה־\`ERROR\` המאוחרות יותר נשמטו עוד לפני שהגיעו לבקשה.`,
    "",
    `אפשר להפעיל את **„${HE_UI.harness}”** (${HE_UI.where}) כדי שהמודל יוכל לחפש בכל הלוג עם \`search_document\` ולצטט ראיות מדויקות \`(prod-outage.log Lnnn)\`.`,
  ],
  bypassGeneric: (head) => [
    `${head} מכיוון שכרטיסי הקבצים וכלי המסמכים כבויים, כל מה שמופיע אחרי קטע הפתיחה הקטוע אינו גלוי למודל, ואי אפשר לאמת או לצטט אותו.`,
    "",
    `אפשר להפעיל את **„${HE_UI.harness}”** (${HE_UI.where}) כדי לעיין בקבצים גדולים דרך כרטיסים מקוצרים וכלי חיפוש, קריאה וצבירה מדויקים.`,
  ],

  inlineFit: (name) =>
    `\`${name}\` נכנס במלואו **להקשר** (מתחת לסף של ${HE_NUM(5000)} טוקנים), כך שלא היה צורך לקרוא לכלים:`,
  inlineSent: (name) => `\`${name}\` נשלח **במלואו** בתוך ההקשר:`,
  release: "גרסה",
  owner: "אחראי כוננות",
  rollbackFlag: "דגל חזרה לאחור",
  inlineThreshold: "סף לשליחה מלאה",
  sandbox: "ארגז חול",

  wholeTitle: (doc) => `### ניתוח המסמך כולו — \`${doc}\``,
  wholeScanned: (parts, relevant) => `*(נסרקו ${parts} חלקים; ${relevant} מהם רלוונטיים.)*`,
  groupedFound: ({ total, query, doc, groups, groupBy }) =>
    `נמצאו **${total}** שורות עם \`${query}\` ב־\`${doc}\`, ב־**${groups}** קבוצות לפי ${
      groupBy === "hour" ? "שעה" : groupBy === "shape" ? "תבנית" : `"${groupBy}"`
    }.`,
  groupedReadNote: (doc, line) => ` מופע לדוגמה אומת: (${doc} L${line}).`,
  groupedHeader: (groupBy) => [groupBy === "hour" ? "שעה" : "תבנית מנורמלת", "כמות", "נתח", "טווח שורות"],
  sandboxVerification: "אימות בארגז החול ל־JavaScript",
  aggIntro: (rows, doc) => `תוצאה מדויקת של \`aggregate_table\` על **${rows}** שורות של \`${doc}\`:`,
  grandTotal: (orders) => `**סה״כ** (${orders} הזמנות)`,
  colOrders: "הזמנות",
  colSampleRow: "שורה לדוגמה",
  sampleRow: "שורה לדוגמה שאומתה",
  sandboxCalc: "חישוב בארגז החול ל־JavaScript",
  logs: "לוגים",
  outageTitle: (doc) => `### גורם השורש לתקלה וציר הזמן של המעבר — \`${doc}\``,
  precursor: "סימן מקדים",
  rootCause: "גורם השורש",
  rootCauseText: `צומת ה־PostgreSQL הראשי \`pg-prod-eu-01\` איבד קוורום אחרי שתקיעת קושחה בבקר ה־NVMe ב־\`/dev/nvme0n1\` גרמה לתקיעת \`fsync\` (השהיית השכפול הגיעה ל־${HE_NUM(48200)}ms)`,
  failover: "מעבר (failover)",
  failoverText: "Patroni בודד את `pg-prod-eu-01` וקידם את צומת הגיבוי `pg-prod-eu-02` לראשי",
  recovery: "התאוששות",
  recoveryText: "התאוששות מלאה של השירות אושרה ב־`pg-prod-eu-02`: ה־circuit breaker נסגר והשהיית p99 חזרה ל־41ms",
  finalTail: "סוף הלוג",
  finalTailText: "מצב יציב של האשכול אומת כ־`RECOVERED`",
  matchesFound: (count, query, doc) => `נמצאו **${count}** התאמות ל־\`${query}\` ב־\`${doc}\`:`,
  line: (n) => `שורה ${n}`,
  groundedTitle: (doc) => `### ממצאים מבוססים מתוך \`${doc}\``,
  lines: (from, to) => `שורות ${from}–${to}`,
  inspected: (doc, lines, tokens) =>
    lines === undefined ? `נבדק \`${doc}\`:` : `נבדק \`${doc}\` (${lines} שורות, ~${tokens} טוקנים):`,
  format: "פורמט",
  tailLine: "השורה האחרונה",
  overviewExcerpt: "קטע מהסקירה",
  sandboxResultTitle: "תוצאת ההרצה בארגז החול ל־JavaScript",
  output: "פלט",
  consoleLogs: "לוגים מהקונסולה",
  duration: "משך",
  sandboxIsolation: "Web Worker מבודד, בלי DOM ובלי רשת",
  sandboxReported: (error) => `ארגז החול ל־JavaScript דיווח: ${error}`,
  noMatches: "בדיקת המסמך הושלמה, אבל לא נמצאו שורות שתואמות לשאילתה הזו.",
  noToolResults: "אין תוצאות כלים שאפשר לצטט.",
  sandboxDisabled: `האפשרות **„${HE_UI.sandbox}”** (\`run_js_sandbox\`) כבויה כרגע. אפשר להפעיל אותה (${HE_UI.where}) כדי להריץ JavaScript ב־Web Worker מבודד.`,
  noAnomalies: "אין חריגות קריטיות בחלק הזה.",
};

const AR_NUM = numberFormatter(LOCALE_INFO.ar.intl);
const AR_UI = demoControls("ar");

const AR: DemoCopy = {
  num: AR_NUM,
  pct: percentFormatter(LOCALE_INFO.ar.intl),
  // No space: "12ms" stays one left-to-right run, while "12 ms" in Arabic text shows as "ms 12".
  ms: (value) => `${AR_NUM(value)}ms`,

  greetingStatus: "نعم، كل شيء يعمل!",
  greeting: "مرحبًا! TinyHarness Studio يعمل الآن.",
  scripted: "هذا **عرض تجريبي مُعدّ مسبقًا**: محاكٍ بردود جاهزة، وليس نموذج ذكاء اصطناعي حقيقيًا.",
  loadRealModel: "للدردشة مع نموذج حقيقي، حمِّل نموذجًا من زر النموذج في أعلى الشاشة.",
  filesAttached: (n) =>
    n === 1
      ? "هناك ملف واحد مرفق. اطرح سؤالًا عنه لترى أدوات الملفات وهي تعمل."
      : `عدد الملفات المرفقة: **${AR_NUM(n)}**. اطرح سؤالًا عنها لترى أدوات الملفات وهي تعمل.`,

  reasoningHaveResults: (tools) => `لديّ نتائج من ${tools}.`,
  reasoningNext:
    "الخطوة التالية: أُبقي فقط على الأرقام وأرقام الأسطر التي تدعمها هذه النتائج، ثم أكتب إجابة قصيرة موثّقة مع إشارات بصيغة (file L#).",
  reasoningBypass: `خيار «${AR_UI.harness}» معطّل، لذلك لا أرى إلا بداية مقتطعة من كل ملف. سأجيب مما هو ظاهر وأوضح ما ينقص.`,
  reasoningToolsOff: "الأدوات متوقفة في هذه الخطوة — سأجيب مباشرة من السياق المتوفر لديّ.",
  reasoningChat: (q) => `كتب المستخدم: «${q}». هذه رسالة دردشة عامة، وليست سؤالًا عن ملف.`,
  reasoningChatPlan:
    "أنا العرض التجريبي المُعدّ مسبقًا، لذا فالرد الصادق هو أن أشرح ما يمكنني فعله هنا وكيف يُحمَّل نموذج حقيقي.",
  reasoningAboutFile: (name, lines) => `السؤال عن الملف **${name}**${lines ? ` (عدد الأسطر: ${AR_NUM(lines)})` : ""}.`,
  reasoningTooLarge:
    "إنه أكبر من أن يُدرج كاملًا في السياق، لذلك لا أرى إلا بطاقته المختصرة — أحتاج إلى الأدوات لقراءة البيانات الفعلية.",
  reasoningPlan: ["الخطة:", "1. البحث عن الأسطر أو الصفوف المطلوبة بدقة أو تجميعها.", "2. الإجابة من نتائج الأدوات فقط، مع ذكر أرقام الأسطر."],
  reasoningInline: (q) => `أقرأ السؤال: «${q}». النص المطلوب موجود بالفعل في سياقي، لذا يمكنني الإجابة مباشرة.`,
  reasoningSandbox: (q) => `طلب المستخدم عملية حسابية: «${q}». سأنفّذها في بيئة JavaScript المعزولة وأعرض النتيجة الدقيقة.`,
  reasoningSandboxOff: (q) =>
    `طلب المستخدم عملية حسابية: «${q}»، لكن خيار «${AR_UI.sandbox}» معطّل، لذا سأشرح كيفية تفعيله.`,

  bypassTitle: `**[${AR_UI.rawTruncation} — خيار «${AR_UI.harness}» معطّل]**`,
  bypassSurvived: (kept, total) => `لم يتبقَّ بعد القصّ المباشر سوى ${kept} من أصل ${total} من الرموز/الأسطر.`,
  bypassHead: `اقتُطعت الملفات الكبيرة إلى مقتطف من بدايتها لتتسع لنافذة سياق بحجم ${AR_NUM(8192)} رمزًا.`,
  bypassCsv: (head) => [
    `لا أستطيع حساب إجمالي الإيرادات أو الوحدات لعام 2026 بدقة. ${head}`,
    "",
    "- بدون `aggregate_table`، قُطعت صفوف ملف CSV التي تلي أول ~100 سطر قبل أن تصل إلى النموذج.",
    `- أي مجموع يُحسب من المقتطف الظاهر وحده سيقلّ كثيرًا عن الإجمالي الحقيقي لـ ${AR_NUM(1220)} صفًا وسيُغفل بيانات Q2–Q4.`,
    "",
    `فعّل **«${AR_UI.harness}»** (${AR_UI.where}) لإجراء تجميع دقيق يتحقق منه الكود على ملف CSV كاملًا دون تجاوز نافذة السياق.`,
  ],
  bypassLog: (head) => [
    "لا أستطيع التحقق من السبب الجذري للعطل أو من العدد الدقيق للأخطاء في `prod-outage.log`.",
    "",
    `${head} لا يظهر في المقتطف الأول سوى حركة \`INFO\` الاعتيادية وأسطر بدء التشغيل — أما حادثة \`FATAL\` المدفونة لاحقًا وقفزات \`ERROR\` التالية في الملف فقد حُذفت قبل وصولها إلى الطلب.`,
    "",
    `فعّل **«${AR_UI.harness}»** (${AR_UI.where}) ليتمكن النموذج من البحث في السجل كاملًا عبر \`search_document\` والاستشهاد بأدلة دقيقة \`(prod-outage.log Lnnn)\`.`,
  ],
  bypassGeneric: (head) => [
    `${head} بما أن بطاقات الملفات وأدوات المستندات معطّلة، فإن كل ما يلي المقتطف الأول غير مرئي للنموذج ولا يمكن التحقق منه أو الاستشهاد به.`,
    "",
    `فعّل **«${AR_UI.harness}»** (${AR_UI.where}) لفحص الملفات الكبيرة عبر بطاقات مختصرة وأدوات دقيقة للبحث والقراءة والتجميع.`,
  ],

  inlineFit: (name) =>
    `\`${name}\` دخل بالكامل **في السياق** (أقل من حد ${AR_NUM(5000)} رمز)، لذلك لم تكن هناك حاجة لاستدعاء أي أداة:`,
  inlineSent: (name) => `\`${name}\` أُرسل **كاملًا** ضمن السياق:`,
  release: "الإصدار",
  owner: "المسؤول المناوب",
  rollbackFlag: "علم التراجع",
  inlineThreshold: "حد الإرسال الكامل",
  sandbox: "بيئة التشغيل المعزولة",

  wholeTitle: (doc) => `### تحليل المستند كاملًا — \`${doc}\``,
  wholeScanned: (parts, relevant) => `*(الأجزاء المفحوصة: ${parts}؛ ذات الصلة: ${relevant}.)*`,
  groupedFound: ({ total, query, doc, groups, groupBy }) =>
    `الأسطر المطابقة لـ \`${query}\` في \`${doc}\`: **${total}**؛ عدد المجموعات حسب ${
      groupBy === "hour" ? "الساعة" : groupBy === "shape" ? "النمط" : `«${groupBy}»`
    }: **${groups}**.`,
  groupedReadNote: (doc, line) => ` تم التحقق من مثال: (${doc} L${line}).`,
  groupedHeader: (groupBy) => [groupBy === "hour" ? "الساعة" : "النمط الموحّد", "العدد", "النسبة", "نطاق الأسطر"],
  sandboxVerification: "التحقق في بيئة JavaScript المعزولة",
  aggIntro: (rows, doc) => `نتيجة \`aggregate_table\` الدقيقة لملف \`${doc}\` (عدد الصفوف: **${rows}**):`,
  grandTotal: (orders) => `**الإجمالي** (عدد الطلبات: ${orders})`,
  colOrders: "الطلبات",
  colSampleRow: "صف نموذجي",
  sampleRow: "صف نموذجي تم التحقق منه",
  sandboxCalc: "الحساب في بيئة JavaScript المعزولة",
  logs: "السجلات",
  outageTitle: (doc) => `### السبب الجذري للعطل والتسلسل الزمني للتحويل — \`${doc}\``,
  precursor: "مؤشر مسبق",
  rootCause: "السبب الجذري",
  rootCauseText: `فقدت عقدة PostgreSQL الرئيسية \`pg-prod-eu-01\` النصاب (quorum) بعد أن تسبب تعطّل في البرنامج الثابت لوحدة تحكم NVMe على \`/dev/nvme0n1\` في توقف \`fsync\` (بلغ تأخر النسخ المتماثل ${AR_NUM(48200)}ms)`,
  failover: "التحويل (failover)",
  failoverText: "عزل Patroni العقدة `pg-prod-eu-01` ورقّى العقدة الاحتياطية `pg-prod-eu-02` لتصبح الرئيسية",
  recovery: "التعافي",
  recoveryText:
    "تأكّد التعافي الكامل للخدمة على `pg-prod-eu-02` مع إغلاق قاطع الدائرة (circuit breaker) وعودة زمن الاستجابة p99 إلى 41ms",
  finalTail: "نهاية السجل",
  finalTailText: "تم التحقق من استقرار حالة العنقود: `RECOVERED`",
  matchesFound: (count, query, doc) => `التطابقات مع \`${query}\` في \`${doc}\` (الإجمالي **${count}**):`,
  line: (n) => `السطر ${n}`,
  groundedTitle: (doc) => `### نتائج موثّقة من \`${doc}\``,
  lines: (from, to) => `الأسطر ${from}–${to}`,
  inspected: (doc, lines, tokens) =>
    lines === undefined ? `تم فحص \`${doc}\`:` : `تم فحص \`${doc}\` (الأسطر: ${lines}، الرموز: ~${tokens}):`,
  format: "الصيغة",
  tailLine: "السطر الأخير",
  overviewExcerpt: "مقتطف من النظرة العامة",
  sandboxResultTitle: "نتيجة التنفيذ في بيئة JavaScript المعزولة",
  output: "المخرجات",
  consoleLogs: "سجلات وحدة التحكم",
  duration: "المدة",
  sandboxIsolation: "Web Worker معزول، بلا DOM أو شبكة",
  sandboxReported: (error) => `أبلغت بيئة JavaScript المعزولة: ${error}`,
  noMatches: "اكتمل فحص المستند، لكن لم تُرجَع أي أسطر مطابقة لهذا الاستعلام.",
  noToolResults: "لا توجد نتائج من الأدوات يمكن الاستشهاد بها.",
  sandboxDisabled: `خيار **«${AR_UI.sandbox}»** (\`run_js_sandbox\`) معطّل حاليًا. فعّله (${AR_UI.where}) لتشغيل JavaScript في Web Worker معزول.`,
  noAnomalies: "لا توجد حالات شاذة حرجة في هذا الجزء.",
};

const DEMO_COPY: Record<Locale, DemoCopy> = { en: EN, ru: RU, he: HE, ar: AR };

/** The demo's reply language: a Hebrew, Arabic or Cyrillic question wins (Hebrew first, as before), else `fallback`. */
function demoReplyLocale(question: string, fallback: Locale): Locale {
  if (/[\u0590-\u05FF]/.test(question)) return "he";
  if (/[\u0600-\u06FF]/.test(question)) return "ar";
  if (/[\u0400-\u04FF]/.test(question)) return "ru";
  return fallback;
}

// ---------------------------------------------------------------------------
// Intent words. The English (and earlier Hebrew) alternatives are unchanged; Russian, Hebrew and
// Arabic stems follow so questions typed in the UI languages reach the same scripted scenarios.
// ---------------------------------------------------------------------------

const FILE_OR_CODE_INTENT_RE =
  /\b(log|logs|csv|table|row|rows|column|columns|sum|avg|average|total|count|aggregate|group|outage|fatal|error|errors|warn|failover|quorum|postgres|pg|nvme|incident|tail|line|lines|slo|rate.?limit|retry|retries|backoff|idempotency|circuit|handbook|architecture|p99|chapter|section|summarize|summary|search|find|read|inspect|analyze|whole|document|file|files|release\s*note|tiny|maya|rollback|flag|on-call|sandbox|run_js|javascript|fibonacci|prime|factorial|calculate|compute|script|code)\b|לוג|קובץ|קבצים|תקלה|שגיאה|שגיאות|שורה|שורות|טבלה|הכנסות|מכירות|סיכום|לסכם|קוד|סקריפט|חפש|לחפש|חיפוש|נתונים|דוח|מדריך|סכום|ממוצע|תבדוק|לבדוק|файл|документ|(?:^|[^а-яё])лог(?:и|а|ов|е|ах)?(?![а-яё])|ошибк|сбо[йяеюи]|авари|инцидент|строк|таблиц|столбц|выручк|продаж|сумм|средн|регион|квартал|скрипт|найди|найти|поиск|анализ|справочник|отч[её]т|посчитай|вычисли|рассчитай|ملف|ملفات|مستند|وثيقة|سجل|خطأ|أخطاء|عطل(?!ة)|انقطاع|سطر|أسطر|جدول|عمود|إيرادات|مبيعات|مجموع|متوسط|منطقة|ملخص|لخص|تلخيص|ابحث|بحث|تحليل|حلل|دليل|تقرير|احسب/i;

const CSV_TOPIC_RE =
  /csv|sales|revenue|units|region|quarter|product|channel|sum|avg|average|aggregate|продаж|выручк|регион|квартал|сумм|средн|товар|канал|מכירות|הכנסות|אזור|רבעון|סכום|ממוצע|מוצר|ערוץ|مبيعات|إيرادات|منطقة|مناطق|الربع|الأرباع|مجموع|متوسط|منتج|قناة/i;
const LOG_TOPIC_RE =
  /outage|error|fatal|warn|log|failover|quorum|pg|db|postgres|incident|tail|сбо[йяеюи]|ошибк|авари|инцидент|отказ|תקלה|תקלות|שגיא|לוג|קריסה|השבתה|عطل(?!ة)|أعطال|انقطاع|خطأ|أخطاء|سجل|حادث/i;
const DOCS_TOPIC_RE =
  /slo|rate.?limit|retry|retries|backoff|idempotency|handbook|architecture|p99|chapter|section|справочник|архитектур|повтор|лимит|раздел|מדריך|ארכיטקטורה|ניסיונות חוזרים|פרק|סעיף|دليل|معمارية|إعادة المحاولة|فصل/i;

const SANDBOX_INTENT_RE =
  /sandbox|run_js|javascript|fibonacci|prime|factorial|calculate|compute|песочниц|фибоначч|простые числа|простых чисел|факториал|посчитай|вычисли|рассчитай|ארגז חול|פיבונא|מספרים ראשוניים|עצרת|לחשב|תחשב|فيبونا|أعداد أولية|الأعداد الأولية|مضروب|احسب/i;
const SANDBOX_EXCLUDE_RE =
  /sales|csv|revenue|outage|error|slo|продаж|выручк|сбо[йяеюи]|ошибк|מכירות|הכנסות|תקלה|שגיא|مبيعات|إيرادات|عطل(?!ة)|خطأ|أخطاء/i;
const FIBONACCI_RE = /fibonacci|фибоначч|פיבונא|فيبونا/i;

const STATUS_CHECK_RE =
  /work|worked|working|test|alive|работа|сработа|тест|провер|עבד|עובד|תקין|בדיקה|يعمل|تعمل|يشتغل|اشتغل|نجح|اختبار|تجربة/i;

const TINY_NOTE_TOPIC_RE =
  /release\s*note|maya|rollback|flag|on-call|заметк|релиз|откат|флаг|дежурн|הערת שחרור|גרסה|חזרה לאחור|דגל|כונן|ملاحظة الإصدار|الإصدار|التراجع|المناوب/i;
const NOT_TINY_NOTE_RE =
  /outage|csv|sales|revenue|handbook|slo|error|fatal|сбо[йяеюи]|выручк|продаж|справочник|ошибк|תקלה|הכנסות|מכירות|מדריך|שגיא|عطل(?!ة)|إيرادات|مبيعات|دليل|خطأ|أخطاء/i;
const BYPASS_TINY_RE =
  /tiny|note|release|maya|rollback|flag|on-call|заметк|релиз|откат|флаг|дежурн|הערת|גרסה|חזרה לאחור|דגל|כונן|ملاحظة|الإصدار|التراجع|المناوب/i;
const BYPASS_CSV_RE =
  /sales|csv|revenue|units|sum|total|region|quarter|продаж|выручк|сумм|итог|регион|квартал|מכירות|הכנסות|סכום|סה״כ|אזור|רבעון|مبيعات|إيرادات|مجموع|إجمالي|منطقة|الربع/i;
const BYPASS_LOG_RE =
  /outage|root\s*cause|fatal|failover|error|count|shape|сбо[йяеюи]|первопричин|авари|ошибк|сколько|תקלה|גורם השורש|גורם שורש|קריסה|שגיא|כמה|عطل(?!ة)|انقطاع|السبب الجذري|خطأ|أخطاء|عدد/i;
const INLINE_FACTS_RE =
  /tiny-note|release|v2\.14|maya|rollback|flag|threshold|on-call|заметк|релиз|откат|флаг|порог|дежурн|הערת שחרור|גרסה|חזרה לאחור|דגל|סף|כונן|ملاحظة الإصدار|الإصدار|التراجع|الحد|المناوب/i;

const WHOLE_DOC_RE =
  /analyze_whole|whole\s+document|full\s+timeline|весь документ|весь файл|целиком|полн\S* хронолог|כל המסמך|המסמך כולו|כל הקובץ|הקובץ כולו|المستند كامل|كامل المستند|الملف كامل|كامل الملف|المستند بالكامل/i;
const REGION_RE = /region|регион|אזור|منطق/i;
const QUARTER_RE = /quarter|q1|q2|q3|q4|квартал|רבעון|الربع|الأرباع/i;
const PRODUCT_RE = /product|продукт|товар|מוצר|منتج/i;
const CHANNEL_RE = /channel|канал|ערוץ|قناة/i;
const ERROR_GROUPING_RE =
  /count.*error|error.*shape|error.*count|group|how many.*error|errors by|by hour|сколько[^?]*ошиб|ошибк[^?]*(?:по |групп)|по час|группир|כמה שגיאות|שגיאות לפי|לפי שעה|קבוצ|عدد الأخطاء|كم خطأ|الأخطاء حسب|حسب الساعة|مجموعات/i;
const HOUR_RE = /hour|по час|שעה|ساعة/i;
const TAIL_RE =
  /\btail\b|last\s+\d*\s*lines|end of|final status|последн\S* строк|конец лога|в конце|финальн\S* статус|итогов\S* статус|שורות אחרונות|השורות האחרונות|סוף הקובץ|סוף הלוג|סטטוס סופי|הסטטוס הסופי|آخر الأسطر|آخر سطر|نهاية السجل|نهاية الملف|الحالة النهائية/i;
const OUTAGE_RE =
  /outage|root\s*cause|fatal|failover|incident|quorum|postgres|crash|recovery|what happened|сбо[йяеюи]|первопричин|причин|авари|отказ|что случилось|что произошло|восстановлен|תקלה|גורם השורש|גורם שורש|סיבת|קריסה|מה קרה|השבתה|התאוששות|عطل(?!ة)|انقطاع|السبب الجذري|سبب|ماذا حدث|التعافي/i;
const HANDBOOK_RE =
  /slo|rate.?limit|retry|retries|backoff|idempotency|circuit|handbook|latency|availability|p99|справочник|лимит|повтор|задержк|доступност|идемпотент|מדריך|הגבלת קצב|זמינות|השהיה|ניסיונות חוזרים|دليل|حد المعدل|إعادة المحاولة|التوفر|زمن الاستجابة/i;
const SHARE_RE = /sandbox|js|percent|share|ratio|calculate|процент|доля|долю|доли|песочниц|אחוז|נתח|نسبة|حصة|احسب/i;

function extractDocumentsAndQuestion(request: ModelRequest): ExtractedRequest {
  const docs: ParsedDoc[] = [];
  const userTexts: string[] = [];
  let sawRawMarker = false;

  for (const msg of request.messages) {
    if (msg.role !== "user") continue;
    const combined = msg.parts.map((p) => p.text).join("\n");
    if (!combined) continue;

    if (/RAW TRUNCATION|BYPASS|\[TRUNCATED:/i.test(combined) || /^--- Raw file:/m.test(combined)) {
      sawRawMarker = true;
    }

    // Extract large file cards
    const cardRegex =
      /--- Large file: (.+?) \(document_id: ([^)]+)\) ---\n([\s\S]*?)--- End file card: \1 ---/g;
    for (const match of combined.matchAll(cardRegex)) {
      const name = match[1]!.trim();
      const id = match[2]!.trim();
      const body = match[3]!.trim();
      const formatMatch = /^([a-z]+)\s+·/m.exec(body);
      const linesMatch = /([\d,]+)\s+lines/i.exec(body);
      docs.push({
        id,
        name,
        kind: "card",
        format: formatMatch?.[1],
        lines: linesMatch ? Number(linesMatch[1]!.replace(/,/g, "")) : undefined,
        body,
      });
    }

    // Extract inline attached files
    const inlineRegex =
      /--- Attached file \[mark ([^\]]+)\]: "([^"]+)" \(([^)]+)\) ---\n([\s\S]*?)\n--- End attached file \[mark \1\] ---/g;
    for (const match of combined.matchAll(inlineRegex)) {
      const name = match[2]!.trim();
      const metaDesc = match[3] ?? "";
      const idMatch = /document_id\s+([^\s;)]+)/.exec(metaDesc);
      const formatMatch = /^([a-z]+),/i.exec(metaDesc);
      const linesMatch = /([\d,]+)\s+lines?/i.exec(metaDesc);
      docs.push({
        id: idMatch?.[1],
        name,
        kind: "inline",
        format: formatMatch?.[1],
        lines: linesMatch ? Number(linesMatch[1]!.replace(/,/g, "")) : undefined,
        body: match[4] ?? "",
      });
    }

    for (const part of msg.parts) {
      if (/^--- Raw file:/m.test(part.text.trimStart())) continue;
      const stripped = part.text
        .replace(/--- Large file: [\s\S]*?--- End file card: [^\n]+ ---/g, "")
        .replace(/--- Attached file \[mark [^\]]+\]: [\s\S]*?--- End attached file \[mark [^\]]+\] ---/g, "")
        .trim();

      if (
        stripped &&
        !/^Do not call any tools|^Now answer the user|^Provide your final answer|^Stop calling tools/i.test(stripped)
      ) {
        userTexts.push(stripped);
      }
    }
  }

  const noToolsForCards =
    docs.length > 0 &&
    (!request.tools || request.tools.length === 0) &&
    !docs.every((d) => d.kind === "inline");

  return {
    docs,
    question: userTexts[userTexts.length - 1] ?? "",
    isRawBypass: sawRawMarker || noToolsForCards,
  };
}

function collectToolAnswers(request: ModelRequest): RecordedToolAnswer[] {
  const out: RecordedToolAnswer[] = [];
  for (const msg of request.messages) {
    if (msg.role === "tools") {
      for (const ans of msg.answers) {
        out.push({ call: ans.call, result: ans.result });
      }
    }
  }
  return out;
}

function pickTargetCard(docs: ParsedDoc[], question: string): ParsedDoc | undefined {
  const cards = docs.filter((d) => d.kind === "card" && d.id);
  if (cards.length === 0) return undefined;
  const qLower = question.toLowerCase();
  const byName = cards.find((d) => qLower.includes(d.name.toLowerCase()));
  if (byName) return byName;

  if (CSV_TOPIC_RE.test(question)) {
    return cards.find((d) => d.format === "csv" || /\.csv$/i.test(d.name)) ?? cards[0];
  }
  if (LOG_TOPIC_RE.test(question)) {
    return cards.find((d) => d.format === "log" || /\.log$/i.test(d.name)) ?? cards[0];
  }
  if (DOCS_TOPIC_RE.test(question)) {
    return cards.find((d) => d.format === "markdown" || /\.md$/i.test(d.name)) ?? cards[0];
  }
  return cards[0];
}

function extractKeywords(question: string): string {
  const stop = new Set([
    "what", "where", "when", "which", "who", "whom", "whose", "why", "how",
    "the", "and", "for", "with", "from", "that", "this", "these", "those",
    "into", "about", "does", "did", "have", "has", "had", "can", "could",
    "would", "should", "will", "are", "was", "were", "been", "being", "say",
    "says", "tell", "show", "find", "list", "give", "file", "document",
  ]);
  const words = question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w) && !/\.(log|csv|md|txt|json)$/i.test(w));
  return words.slice(0, 6).join(" ") || question.slice(0, 60);
}

function isSandboxIntent(question: string): boolean {
  return SANDBOX_INTENT_RE.test(question) && !SANDBOX_EXCLUDE_RE.test(question);
}

function isConversationalMessage(question: string, docs: ParsedDoc[]): boolean {
  const q = question.trim();
  if (!q) return true;
  if (isSandboxIntent(q)) return false;

  const qLower = q.toLowerCase();
  const mentionsDoc = docs.some((d) => {
    const full = d.name.toLowerCase();
    const stem = full.replace(/\.[^.]+$/, "");
    return qLower.includes(full) || (stem.length >= 4 && qLower.includes(stem));
  });
  if (mentionsDoc) return false;
  if (docs.length === 0) return true;
  if (FILE_OR_CODE_INTENT_RE.test(q)) return false;
  return true;
}

/** The inline file the question asks about directly (named, or the release-note topics); answered without tools. */
function inlineDocAskedAbout(question: string, docs: ParsedDoc[]): ParsedDoc | undefined {
  const inline = docs.find((d) => d.kind === "inline");
  if (!inline) return undefined;
  const named = question.toLowerCase().includes(inline.name.toLowerCase());
  return named || (TINY_NOTE_TOPIC_RE.test(question) && !NOT_TINY_NOTE_RE.test(question)) ? inline : undefined;
}

/** Small talk: say it is a scripted demo and point at the model button. */
function formatConversationalDemoReply(question: string, docs: ParsedDoc[], copy: DemoCopy): string {
  const lines = [
    STATUS_CHECK_RE.test(question) ? copy.greetingStatus : copy.greeting,
    "",
    `${copy.scripted} ${copy.loadRealModel}`,
  ];
  if (docs.length > 0) lines.push("", copy.filesAttached(docs.length));
  return lines.join("\n");
}

function hasTool(request: ModelRequest, name: string): boolean {
  return Boolean(request.tools?.some((t) => t.name === name));
}

function formatBypassResponse(question: string, docs: ParsedDoc[], request: ModelRequest, copy: DemoCopy): string {
  // Check if tiny-note or small inline text happens to be fully visible
  const inlineTiny = docs.find((d) => d.kind === "inline" && /tiny|note/i.test(d.name));
  if (inlineTiny && BYPASS_TINY_RE.test(question)) {
    return formatInlineAnswer(inlineTiny, question, copy);
  }

  // Raw truncation mode: explain what went missing because large files were sliced to head-only
  const rawText = request.messages
    .filter((m): m is ModelTextMessage => m.role === "user")
    .flatMap((m) => m.parts.map((p) => p.text))
    .join("\n");

  const truncatedMatch = /truncated[^\n]*(\d[\d,]*)\s*(?:of|\/)\s*(\d[\d,]*)/i.exec(rawText);
  const headInfo = truncatedMatch
    ? copy.bypassSurvived(truncatedMatch[1]!, truncatedMatch[2]!)
    : copy.bypassHead;

  if (BYPASS_CSV_RE.test(question)) {
    return [copy.bypassTitle, "", ...copy.bypassCsv(headInfo)].join("\n");
  }
  if (BYPASS_LOG_RE.test(question)) {
    return [copy.bypassTitle, "", ...copy.bypassLog(headInfo)].join("\n");
  }
  return [copy.bypassTitle, "", ...copy.bypassGeneric(headInfo)].join("\n");
}

function formatInlineAnswer(doc: ParsedDoc, question: string, copy: DemoCopy): string {
  const lines = doc.body.split("\n");
  const firstLine = lines[0]?.match(/^(\d+)\|\s*(.*)$/);
  const l1 = firstLine ? Number(firstLine[1]) : 1;

  const findLine = (rx: RegExp): { line: number; text: string } | undefined => {
    for (const raw of lines) {
      const m = /^(\d+)\|\s*(.*)$/.exec(raw);
      const lineNum = m ? Number(m[1]) : 0;
      const content = m ? m[2]! : raw;
      if (rx.test(content)) return { line: lineNum || l1, text: content.trim() };
    }
    return undefined;
  };

  if (INLINE_FACTS_RE.test(question) || /tiny-note/i.test(doc.name)) {
    const ver = findLine(/Release Note/i);
    const owner = findLine(/On-Call Owner/i);
    const flag = findLine(/Rollback Flag/i);
    const thresh = findLine(/5,000|inline/i);
    const sandbox = findLine(/run_js_sandbox|Sandbox/i);

    const bullets: string[] = [];
    if (ver) bullets.push(`- **${copy.release}**: ${ver.text} (${doc.name} L${ver.line})`);
    if (owner) {
      bullets.push(`- **${copy.owner}**: ${owner.text.replace(/^On-Call Owner:\s*/i, "")} (${doc.name} L${owner.line})`);
    }
    if (flag) {
      bullets.push(`- **${copy.rollbackFlag}**: ${flag.text.replace(/^Rollback Flag:\s*/i, "")} (${doc.name} L${flag.line})`);
    }
    if (thresh) bullets.push(`- **${copy.inlineThreshold}**: ${thresh.text} (${doc.name} L${thresh.line})`);
    if (sandbox) bullets.push(`- **${copy.sandbox}**: ${sandbox.text} (${doc.name} L${sandbox.line})`);

    if (bullets.length > 0) {
      return [copy.inlineFit(doc.name), "", ...bullets].join("\n");
    }
  }

  const sample = lines.slice(0, 6).map((l) => {
    const m = /^(\d+)\|\s*(.*)$/.exec(l);
    return m ? `- ${m[2]} (${doc.name} L${m[1]})` : `- ${l}`;
  });
  return [copy.inlineSent(doc.name), "", ...sample].join("\n");
}

function synthesizeFromToolAnswers(
  question: string,
  docs: ParsedDoc[],
  answers: RecordedToolAnswer[],
  copy: DemoCopy,
): string {
  const byTool = (name: string) => answers.filter((a) => a.call.name === name);
  const num = copy.num;

  // 1. JS Sandbox answer if run_js_sandbox ran
  const sandboxRuns = byTool("run_js_sandbox");
  const aggRuns = byTool("aggregate_table");
  const searchRuns = byTool("search_document");
  const readRuns = byTool("read_document");
  const overviewRuns = byTool("get_document_overview");
  const wholeRuns = byTool("analyze_whole_document");

  // Whole-document map-reduce result
  if (wholeRuns.length > 0) {
    const ans = wholeRuns[wholeRuns.length - 1]!;
    const docName = String(ans.result.document ?? "document");
    if (typeof ans.result.answer === "string") {
      return [
        copy.wholeTitle(docName),
        "",
        ans.result.answer,
        "",
        copy.wholeScanned(num(ans.result.parts_read), num(ans.result.relevant_parts)),
      ].join("\n");
    }
  }

  // Grouped search count answer (e.g., errors by shape or hour)
  const groupedSearch = searchRuns.find((a) => Array.isArray(a.result.groups));
  if (groupedSearch) {
    const res = groupedSearch.result;
    const docName = String(res.document ?? "prod-outage.log");
    const total = Number(res.total_matching_lines ?? 0);
    const totalGroups = Number(res.total_groups ?? 0);
    const groupBy = String(res.group_by ?? "shape");
    const groups = (res.groups as Array<{ key: string; count: number; first_line: number; last_line: number }>) ?? [];

    // Check if we also read sample/exact lines for citations
    const sampleRead = readRuns[0];
    const readNote =
      sampleRead && typeof sampleRead.result.lines === "string"
        ? copy.groupedReadNote(docName, sampleRead.result.lines.split("-")[0] ?? "")
        : "";

    const rows = groups.slice(0, 12).map((g) => {
      const share = copy.pct(total > 0 ? g.count / total : 0);
      return `| \`${g.key.replace(/\|/g, "\\|")}\` | **${num(g.count)}** | ${share} | #${g.first_line}..#${g.last_line} |`;
    });

    const linesOut = [
      `${copy.groupedFound({
        total: num(total),
        query: String(res.query ?? "ERROR"),
        doc: docName,
        groups: num(totalGroups),
        groupBy,
      })}${readNote}`,
      "",
      `| ${copy.groupedHeader(groupBy).join(" | ")} |`,
      "| --- | ---: | ---: | --- |",
      ...rows,
    ];

    const sb = sandboxRuns[0];
    if (sb && sb.result.ok && sb.result.result !== undefined) {
      linesOut.push("", `**${copy.sandboxVerification}:** \`${JSON.stringify(sb.result.result)}\``);
    }

    return linesOut.join("\n");
  }

  // CSV aggregation answer
  if (aggRuns.length > 0) {
    const groupedAgg = aggRuns.find((a) => {
      const groups = a.result.groups as Array<{ key?: Record<string, string> }> | undefined;
      return Array.isArray(groups) && groups.length > 0 && Object.keys(groups[0]?.key ?? {}).length > 0;
    });
    const totalAgg = aggRuns.find((a) => {
      const groups = a.result.groups as Array<{ key?: Record<string, string> }> | undefined;
      return Array.isArray(groups) && groups.length === 1 && Object.keys(groups[0]?.key ?? {}).length === 0;
    });
    const primary = groupedAgg ?? aggRuns[0]!;
    const res = primary.result;
    const docName = String(res.document ?? "sales-2026.csv");
    const rowsMatched = Number(res.rows_matched ?? 0);
    const groups =
      (res.groups as Array<{
        key: Record<string, string>;
        count: number;
        values: Record<string, number | string | null>;
        lines?: number[];
      }>) ?? [];

    const keyCols = groups[0] ? Object.keys(groups[0].key) : [];
    const metricCols = groups[0] ? Object.keys(groups[0].values) : [];

    const out: string[] = [copy.aggIntro(num(rowsMatched), docName), ""];

    if (totalAgg) {
      const tg = (totalAgg.result.groups as Array<{ count: number; values: Record<string, unknown>; lines?: number[] }>)[0];
      if (tg) {
        const summaryParts = Object.entries(tg.values).map(([k, v]) => `**${k}**: ${num(v)}`);
        const cite = tg.lines?.[0] ? ` (${docName} L${tg.lines[0]})` : "";
        out.push(`- ${copy.grandTotal(num(tg.count))}: ${summaryParts.join(" · ")}${cite}`, "");
      }
    }

    if (groups.length > 0 && keyCols.length > 0) {
      const headers = [...keyCols, copy.colOrders, ...metricCols, copy.colSampleRow];
      out.push(`| ${headers.join(" | ")} |`);
      out.push(`| ${headers.map(() => "---").join(" | ")} |`);
      for (const g of groups.slice(0, 16)) {
        const keyVals = keyCols.map((k) => g.key[k] ?? "—");
        const metVals = metricCols.map((m) => num(g.values[m]));
        const cite = g.lines?.[0] ? `(${docName} L${g.lines[0]})` : "—";
        out.push(`| ${[...keyVals, num(g.count), ...metVals, cite].join(" | ")} |`);
      }
    } else if (groups[0]) {
      const tg = groups[0];
      for (const [k, v] of Object.entries(tg.values)) {
        out.push(`- **${k}**: ${num(v)}`);
      }
      if (tg.lines?.[0]) out.push(`- ${copy.sampleRow}: (${docName} L${tg.lines[0]})`);
    }

    const sb = sandboxRuns[0];
    if (sb && sb.result.ok) {
      out.push(
        "",
        `**${copy.sandboxCalc}** (\`${copy.ms(sb.result.durationMs ?? 0)}\`): \`${JSON.stringify(sb.result.result)}\`${
          Array.isArray(sb.result.logs) && sb.result.logs.length > 0
            ? ` · ${copy.logs}: ${(sb.result.logs as string[]).join("; ")}`
            : ""
        }`,
      );
    }

    return out.join("\n");
  }

  // Exact/regex match search OR focused read around FATAL/incident lines + optional tail read
  const incidentRead = readRuns.find(
    (r) => typeof r.result.content === "string" && /FATAL|INC-4921|pg-prod-eu-01/i.test(r.result.content),
  );
  if (incidentRead && typeof incidentRead.result.content === "string") {
    const docName = String(incidentRead.result.document ?? "prod-outage.log");
    const parsedLines = incidentRead.result.content
      .split("\n")
      .map((raw) => /^(\d+)\|\s*(.*)$/.exec(raw))
      .filter((m): m is RegExpExecArray => Boolean(m));
    const fatalLine = parsedLines.find((m) => /FATAL/i.test(m[2]!));
    const errPrecursor = parsedLines.find((m) => /ERROR.*db-health|WARN.*db-router/i.test(m[2]!));
    const promoteLine = parsedLines.find((m) => /promote_standby|pg-prod-eu-02/i.test(m[2]!));
    const mitigatedLine = parsedLines.find((m) => /MITIGATED|recovery_seconds/i.test(m[2]!));
    const tailRead = readRuns.find((r) => r.result.tailed === true || Number(r.call.args.start_line) < 0);

    const out: string[] = [copy.outageTitle(docName), ""];
    if (errPrecursor) {
      out.push(`- **${copy.precursor}**: ${quoteLine(errPrecursor[2]!)} (${docName} L${errPrecursor[1]})`);
    }
    if (fatalLine) {
      out.push(`- **${copy.rootCause}**: ${copy.rootCauseText} (${docName} L${fatalLine[1]}).`);
    }
    if (promoteLine) {
      out.push(`- **${copy.failover}**: ${copy.failoverText} (${docName} L${promoteLine[1]}).`);
    }
    if (mitigatedLine) {
      out.push(`- **${copy.recovery}**: ${copy.recoveryText} (${docName} L${mitigatedLine[1]}).`);
    }
    if (tailRead && typeof tailRead.result.content === "string") {
      const tailLines = tailRead.result.content.trim().split("\n");
      const lastLine = tailLines[tailLines.length - 1];
      const lm = lastLine ? /^(\d+)\|\s*(.*)$/.exec(lastLine) : null;
      if (lm) {
        out.push(`- **${copy.finalTail}**: ${copy.finalTailText} (${docName} L${lm[1]}).`);
      }
    }
    return out.join("\n");
  }

  const exactSearch = searchRuns.find((a) => Array.isArray(a.result.matches));
  if (exactSearch && (exactSearch.result.matches as unknown[]).length > 0) {
    const res = exactSearch.result;
    const docName = String(res.document ?? "prod-outage.log");
    const matches = res.matches as Array<{
      line: number;
      text: string;
      before?: string[];
      after?: string[];
    }>;
    const first = matches[0]!;
    const tailRead = readRuns.find((r) => r.result.tailed === true || Number(r.call.args.start_line) < 0);

    const out: string[] = [];
    if (/FATAL|INC-4921|quorum|nvme/i.test(first.text) || (first.after ?? []).some((l) => /pg-prod-eu-02/i.test(l))) {
      out.push(copy.outageTitle(docName), "");
      out.push(`- **${copy.rootCause}**: ${copy.rootCauseText} (${docName} L${first.line}).`);
      if (first.before && first.before.length > 0) {
        const lastBefore = first.before[first.before.length - 1]!;
        const bm = /^(\d+)\|\s*(.*)$/.exec(lastBefore);
        if (bm) {
          out.push(`- **${copy.precursor}**: ${quoteLine(bm[2]!)} (${docName} L${bm[1]})`);
        }
      }
      if (first.after && first.after.length > 0) {
        const afterParsed = first.after
          .map((raw) => /^(\d+)\|\s*(.*)$/.exec(raw))
          .filter((m): m is RegExpExecArray => Boolean(m));
        const promote = afterParsed.find((m) => /promote_standby|pg-prod-eu-02/i.test(m[2]!));
        const mitigated = afterParsed.find((m) => /MITIGATED|recovery/i.test(m[2]!));
        if (promote) {
          out.push(`- **${copy.failover}**: ${copy.failoverText} (${docName} L${promote[1]}).`);
        }
        if (mitigated) {
          out.push(`- **${copy.recovery}**: ${copy.recoveryText} (${docName} L${mitigated[1]}).`);
        }
      }
      if (tailRead && typeof tailRead.result.content === "string") {
        const tailLines = tailRead.result.content.trim().split("\n");
        const lastLine = tailLines[tailLines.length - 1];
        const lm = lastLine ? /^(\d+)\|\s*(.*)$/.exec(lastLine) : null;
        if (lm) {
          out.push(`- **${copy.finalTail}**: ${copy.finalTailText} (${docName} L${lm[1]}).`);
        }
      }
      return out.join("\n");
    }

    out.push(copy.matchesFound(num(res.total_matching_lines ?? matches.length), String(res.query ?? ""), docName), "");
    for (const m of matches.slice(0, 8)) {
      out.push(`- **${copy.line(m.line)}**: ${quoteLine(m.text, 180)} (${docName} L${m.line})`);
    }
    return out.join("\n");
  }

  // Keyword BM25 search + read_document (e.g., architecture-handbook.md)
  const kwSearch = searchRuns.find((a) => Array.isArray(a.result.passages) && (a.result.passages as unknown[]).length > 0);
  if (kwSearch || readRuns.length > 0) {
    const docName = String((readRuns[0] ?? kwSearch)?.result.document ?? "document");
    const out: string[] = [copy.groundedTitle(docName), ""];

    // Prefer exact read_document lines if we read a focused section
    const sectionRead = readRuns.find((r) => typeof r.result.content === "string");
    if (sectionRead && typeof sectionRead.result.content === "string") {
      const rawLines = sectionRead.result.content.split("\n");
      const numbered = rawLines
        .map((line) => /^(\d+)\|\s*(.*)$/.exec(line))
        .filter((m): m is RegExpExecArray => Boolean(m));

      // Extract informative bullet/table lines (up to 12; use trailing lines when tailed)
      const informative = numbered.filter((m) => {
        const txt = m[2]!.trim();
        return txt.length > 10 && !/^[-| ]+$/.test(txt);
      });
      const isTailed = sectionRead.result.tailed === true || Number(sectionRead.call.args.start_line) < 0;
      const picked = isTailed ? informative.slice(-12) : informative.slice(0, 12);
      for (const m of picked) {
        const clean = m[2]!.trim().replace(/^-\s+/, "");
        out.push(`- ${truncateAtWord(clean, 220)} (${docName} L${m[1]})`);
      }
      if (picked.length > 0) return out.join("\n");
    }

    if (kwSearch) {
      const passages = kwSearch.result.passages as Array<{ from: number; to: number; score: number; text: string }>;
      for (const p of passages.slice(0, 3)) {
        const firstNonEmpty = p.text
          .split("\n")
          .map((l) => /^(\d+)\|\s*(.*)$/.exec(l))
          .find((m) => m && m[2]!.trim().length > 0);
        const citeLine = firstNonEmpty ? Number(firstNonEmpty[1]) : p.from;
        const snippet = truncateAtWord(
          p.text
            .split("\n")
            .slice(0, 4)
            .map((l) => l.replace(/^\d+\|\s*/, ""))
            .join(" ")
            .trim(),
          220,
        );
        out.push(`- **${copy.lines(p.from, p.to)}**: ${snippet} (${docName} L${citeLine})`);
      }
      return out.join("\n");
    }
  }

  // Overview-only fallback
  if (overviewRuns.length > 0) {
    const ov = overviewRuns[0]!;
    const docName = String(ov.result.document ?? docs.find((d) => d.kind === "card")?.name ?? "document");
    const hasMeta = typeof ov.result.lines === "number";
    const tail = Array.isArray(ov.result.tail) ? (ov.result.tail as string[]) : [];
    const lastTail = tail[tail.length - 1];
    const tm = lastTail ? /^(\d+)\|\s*(.*)$/.exec(lastTail) : null;
    const header = hasMeta
      ? copy.inspected(docName, num(ov.result.lines), num(ov.result.estimated_tokens))
      : copy.inspected(docName);
    const extras: string[] = [];
    if (typeof ov.result.format === "string") {
      extras.push(
        `- ${copy.format}: \`${ov.result.format}\`${typeof ov.result.size === "string" ? ` (${ov.result.size})` : ""}`,
      );
    }
    if (tm) {
      extras.push(`- ${copy.tailLine}: \`${tm[2]}\` (${docName} L${tm[1]})`);
    }
    if (extras.length === 0 && typeof ov.result.partial === "string") {
      extras.push(`- ${copy.overviewExcerpt}: ${quoteLine(ov.result.partial, 220)}`);
    }
    return [header, "", ...extras].join("\n");
  }

  // Standalone JS sandbox answer
  if (sandboxRuns.length > 0) {
    const sb = sandboxRuns[sandboxRuns.length - 1]!;
    if (sb.result.ok) {
      return [
        `**${copy.sandboxResultTitle}**`,
        "",
        `- **${copy.output}**: \`${JSON.stringify(sb.result.result)}\``,
        ...(Array.isArray(sb.result.logs) && sb.result.logs.length > 0
          ? [`- **${copy.consoleLogs}**: ${(sb.result.logs as string[]).join(" | ")}`]
          : []),
        `- **${copy.duration}**: ${copy.ms(sb.result.durationMs ?? 0)} (${copy.sandboxIsolation})`,
      ].join("\n");
    }
    return copy.sandboxReported(String(sb.result.error ?? "execution failed"));
  }

  // Inline fallback if docs exist
  const inlineDoc = docs.find((d) => d.kind === "inline");
  if (inlineDoc) return formatInlineAnswer(inlineDoc, question, copy);

  return copy.noMatches;
}

/** Longest line the demo quotes whole; a longer one is cut between words, with "…". */
const QUOTE_MAX = 240;

/**
 * A document line quoted as inline code, on one line (inline code also keeps a Latin log line
 * left-to-right inside Hebrew and Arabic replies). Cut between words, never mid-word, when longer
 * than `max` graphemes.
 */
function quoteLine(text: string, max = QUOTE_MAX): string {
  const line = truncateAtWord(text.replace(/\s*\n\s*/g, " ").trim(), max);
  const longestTicks = Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longestTicks + 1);
  return longestTicks > 0 ? `${fence} ${line} ${fence}` : `${fence}${line}${fence}`;
}

/** Truncate by code points so emoji and other astral characters are never split. */
function shortQuestion(question: string, max = 120): string {
  const chars = Array.from(question.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max - 3).join("")}…` : chars.join("");
}

/**
 * Short, deterministic "reasoning" trace so the Instant Demo can showcase the live thinking
 * panel (real thinking models such as Qwen 3.5 stream genuine <think> traces instead).
 */
function buildDemoReasoning(request: ModelRequest, extracted: ExtractedRequest, copy: DemoCopy): string {
  const { docs, question, isRawBypass } = extracted;
  const priorAnswers = collectToolAnswers(request);
  const shortQ = shortQuestion(question);

  if (priorAnswers.length > 0) {
    const tools = [...new Set(priorAnswers.map((a) => a.call.name))];
    return [copy.reasoningHaveResults(tools.map((t) => `\`${t}\``).join(", ")), "", copy.reasoningNext].join("\n");
  }
  if (isRawBypass) return copy.reasoningBypass;
  if (request.toolChoice === "none") return copy.reasoningToolsOff;
  if (isConversationalMessage(question, docs)) {
    return [copy.reasoningChat(shortQ), "", copy.reasoningChatPlan].join("\n");
  }
  // Same order as sendInner: inline file, then sandbox, then a large file's card.
  if (inlineDocAskedAbout(question, docs)) return copy.reasoningInline(shortQ);
  if (isSandboxIntent(question)) {
    return hasTool(request, "run_js_sandbox") ? copy.reasoningSandbox(shortQ) : copy.reasoningSandboxOff(shortQ);
  }
  const target = pickTargetCard(docs, question);
  if (target) {
    return [copy.reasoningAboutFile(target.name, target.lines), copy.reasoningTooLarge, "", ...copy.reasoningPlan].join("\n");
  }
  return copy.reasoningInline(shortQ);
}

/**
 * Deterministic Instant Harness Simulator (`ModelAdapter`) for tiny-LLM + Harness Studio.
 * Inspects cards/inline docs in `ModelRequest`, issues real streaming tool calls,
 * reads real tool results returned by the harness, and streams cited Markdown answers in the
 * question's language (Hebrew / Arabic / Russian script) or `options.locale`.
 */
export function createDemoHarnessAdapter(options: DemoAdapterOptions = {}): ModelAdapter {
  const defaultDelay = typeof window === "undefined" ? 0 : 6;
  const streamDelayMs = options.streamDelayMs ?? defaultDelay;
  const locale: Locale = options.locale ?? "en";
  const capabilities = demoCapabilities(options);

  const generateText: GenerateText = async ({ prompt }) => {
    const lines = prompt
      .split("\n")
      .filter((l) => /FATAL|ERROR|SLO|rate.?limit|retry|INC-\d+/i.test(l))
      .slice(0, 6);
    if (lines.length === 0) return DEMO_COPY[locale].noAnomalies;
    return lines.map((l) => `- ${truncateAtWord(l.trim(), 180)}`).join("\n");
  };

  return {
    id: options.id ?? DEMO_ADAPTER_ID,
    name: options.name ?? DEMO_ADAPTER_NAME,
    capabilities,
    generateText,

    async send(request: ModelRequest, hooks?: SendHooks): Promise<ModelReply> {
      if (hooks?.signal?.aborted) {
        throw hooks.signal.reason ?? new DOMException("Aborted", "AbortError");
      }
      const extracted = extractDocumentsAndQuestion(request);
      const copy = DEMO_COPY[demoReplyLocale(extracted.question, locale)];
      const reasoning = buildDemoReasoning(request, extracted, copy);
      if (reasoning && hooks?.onThinking) {
        await streamThinking(reasoning, hooks, streamDelayMs > 0 ? streamDelayMs * 3 : 0);
      }
      const reply = await sendInner(request, hooks, extracted, copy);
      return reasoning ? { ...reply, thinking: reasoning } : reply;
    },
  };

  async function sendInner(
    request: ModelRequest,
    hooks: SendHooks | undefined,
    extracted: ExtractedRequest,
    copy: DemoCopy,
  ): Promise<ModelReply> {
    if (hooks?.signal?.aborted) {
      throw hooks.signal.reason ?? new DOMException("Aborted", "AbortError");
    }

    const { docs, question, isRawBypass } = extracted;
    const priorAnswers = collectToolAnswers(request);

    // Mode 1: Raw truncation / bypass mode (or forced final answer with no tools)
    if (isRawBypass && priorAnswers.length === 0) {
      const text = formatBypassResponse(question, docs, request, copy);
      await streamText(text, hooks, streamDelayMs);
      return {
        text,
        calls: [],
        finishReason: "stop",
        finish: "complete",
        usage: {
          inputTokens: estimateTokens(request.system) + estimateTokens(question) + 256,
          outputTokens: estimateTokens(text),
        },
      };
    }

    // If caller asked for forced closing answer (`toolChoice: "none"`), answer immediately
    if (request.toolChoice === "none") {
      const inlineDoc = docs.find((d) => d.kind === "inline");
      const text =
        priorAnswers.length > 0
          ? synthesizeFromToolAnswers(question, docs, priorAnswers, copy)
          : inlineDoc
            ? formatInlineAnswer(inlineDoc, question, copy)
            : copy.noToolResults;
      await streamText(text, hooks, streamDelayMs);
      return {
        text,
        calls: [],
        finishReason: "stop",
        finish: "complete",
        usage: {
          inputTokens: estimateTokens(request.system) + 420,
          outputTokens: estimateTokens(text),
        },
      };
    }

    // Mode 2: Round 0 (no tool answers yet) — decide whether conversational, inline, or tool-assisted
    if (priorAnswers.length === 0) {
      if (isConversationalMessage(question, docs)) {
        const text = formatConversationalDemoReply(question, docs, copy);
        await streamText(text, hooks, streamDelayMs);
        return {
          text,
          calls: [],
          finishReason: "stop",
          finish: "complete",
          usage: { inputTokens: estimateTokens(request.system) + estimateTokens(question), outputTokens: estimateTokens(text) },
        };
      }

      const inlineTiny = inlineDocAskedAbout(question, docs);
      if (inlineTiny) {
        const text = formatInlineAnswer(inlineTiny, question, copy);
        await streamText(text, hooks, streamDelayMs);
        return {
          text,
          calls: [],
          finishReason: "stop",
          finish: "complete",
          usage: { inputTokens: 650, outputTokens: estimateTokens(text) },
        };
      }

      // Explicit JS sandbox request without needing a file
      if (isSandboxIntent(question)) {
        if (hasTool(request, "run_js_sandbox")) {
          const code = FIBONACCI_RE.test(question)
            ? "const a=[0,1]; for(let i=2;i<15;i++) a.push(a[i-1]+a[i-2]); console.log('Computed 15 Fibonacci numbers'); return a;"
            : "const uptime=99.95; const minutesIn30d=30*24*60; const budgetMin=+(minutesIn30d*(1-uptime/100)).toFixed(2); console.log('30d error budget min:', budgetMin); return { uptimeSlo: uptime, errorBudgetMinutes30d: budgetMin };";
          return {
            text: "",
            calls: [{ id: "demo_sb_1", name: "run_js_sandbox", args: { code }, source: "native" }],
            finishReason: "tool_calls",
            finish: "complete",
          };
        }
        await streamText(copy.sandboxDisabled, hooks, streamDelayMs);
        return { text: copy.sandboxDisabled, calls: [], finishReason: "stop", finish: "complete" };
      }

      const target = pickTargetCard(docs, question);
      if (target?.id) {
        const plannedCalls: ToolCall[] = [];

        // A. Whole-document map-reduce request
        if (WHOLE_DOC_RE.test(question) && hasTool(request, "analyze_whole_document")) {
          plannedCalls.push({
            id: "demo_whole_1",
            name: "analyze_whole_document",
            args: { document_id: target.id, task: question },
            source: "native",
          });
          return { text: "", calls: plannedCalls, finishReason: "tool_calls", finish: "complete" };
        }

        // B. CSV / Table aggregation
        if (
          (target.format === "csv" || /\.csv$/i.test(target.name)) &&
          hasTool(request, "aggregate_table")
        ) {
          const groupBy: string[] = [];
          if (REGION_RE.test(question)) groupBy.push("region");
          if (QUARTER_RE.test(question)) groupBy.push("quarter");
          if (PRODUCT_RE.test(question)) groupBy.push("product");
          if (CHANNEL_RE.test(question)) groupBy.push("channel");
          if (groupBy.length === 0) groupBy.push("region");

          plannedCalls.push({
            id: "demo_agg_1",
            name: "aggregate_table",
            args: {
              document_id: target.id,
              metrics: ["count", "sum:revenue", "sum:units", "avg:revenue"],
              group_by: groupBy.slice(0, 2),
              order_by: "metric",
            },
            source: "native",
          });
          plannedCalls.push({
            id: "demo_agg_total",
            name: "aggregate_table",
            args: {
              document_id: target.id,
              metrics: ["count", "sum:revenue", "sum:units"],
            },
            source: "native",
          });
          return { text: "", calls: plannedCalls, finishReason: "tool_calls", finish: "complete" };
        }

        // C. Error count / shape / hour grouping
        if (ERROR_GROUPING_RE.test(question)) {
          plannedCalls.push({
            id: "demo_grp_1",
            name: "search_document",
            args: {
              document_id: target.id,
              query: "ERROR",
              mode: "exact",
              group_by: HOUR_RE.test(question) ? "hour" : "shape",
            },
            source: "native",
          });
          plannedCalls.push({
            id: "demo_ov_1",
            name: "get_document_overview",
            args: { document_id: target.id },
            source: "native",
          });
          return { text: "", calls: plannedCalls, finishReason: "tool_calls", finish: "complete" };
        }

        // D. Tail / last lines request
        if (TAIL_RE.test(question)) {
          plannedCalls.push({
            id: "demo_tail_1",
            name: "read_document",
            args: { document_id: target.id, start_line: -15 },
            source: "native",
          });
          return { text: "", calls: plannedCalls, finishReason: "tool_calls", finish: "complete" };
        }

        // E. Outage / Root Cause / Fatal / Failover
        if (OUTAGE_RE.test(question)) {
          plannedCalls.push({
            id: "demo_fatal_1",
            name: "search_document",
            args: {
              document_id: target.id,
              query: "FATAL",
              mode: "exact",
              context_lines: 6,
            },
            source: "native",
          });
          plannedCalls.push({
            id: "demo_tail_2",
            name: "read_document",
            args: { document_id: target.id, start_line: -8 },
            source: "native",
          });
          return { text: "", calls: plannedCalls, finishReason: "tool_calls", finish: "complete" };
        }

        // F. Architecture handbook / SLO / Rate Limit / Retry
        if (HANDBOOK_RE.test(question)) {
          plannedCalls.push({
            id: "demo_md_ov",
            name: "get_document_overview",
            args: { document_id: target.id },
            source: "native",
          });
          plannedCalls.push({
            id: "demo_md_kw",
            name: "search_document",
            args: {
              document_id: target.id,
              query: "SLO availability p99 rate limit retry backoff idempotency",
              mode: "keywords",
              max_results: 4,
            },
            source: "native",
          });
          return { text: "", calls: plannedCalls, finishReason: "tool_calls", finish: "complete" };
        }

        // G. Generic card search + overview for any uploaded file
        plannedCalls.push({
          id: "demo_gen_kw",
          name: "search_document",
          args: {
            document_id: target.id,
            query: extractKeywords(question),
            mode: "keywords",
            max_results: 4,
          },
          source: "native",
        });
        plannedCalls.push({
          id: "demo_gen_ov",
          name: "get_document_overview",
          args: { document_id: target.id },
          source: "native",
        });
        return { text: "", calls: plannedCalls, finishReason: "tool_calls", finish: "complete" };
      }
    }

    // Mode 3: Round 1 follow-up (e.g., expand truncated FATAL search, read passage lines, read top grouped match, or run JS sandbox)
    if (priorAnswers.length > 0 && request.messages.filter((m) => m.role === "tools").length === 1) {
      const truncatedSearch = priorAnswers.find(
        (a) =>
          a.call.name === "search_document" &&
          a.result.truncated === true &&
          typeof a.result.partial === "string",
      );
      if (truncatedSearch) {
        const partial = String(truncatedSearch.result.partial);
        const lineMatch = /"line":(\d+)/.exec(partial);
        const docId = String(truncatedSearch.call.args.document_id ?? "");
        if (lineMatch && docId) {
          const center = Number(lineMatch[1]);
          return {
            text: "",
            calls: [
              {
                id: "demo_read_fatal",
                name: "read_document",
                args: {
                  document_id: docId,
                  start_line: Math.max(1, center - 2),
                  end_line: center + 6,
                },
                source: "native",
              },
            ],
            finishReason: "tool_calls",
            finish: "complete",
          };
        }
      }

      const groupedAns = priorAnswers.find((a) => a.call.name === "search_document" && Array.isArray(a.result.groups));
      const readAlready = priorAnswers.some((a) => a.call.name === "read_document");
      if (groupedAns && !readAlready) {
        const groups = groupedAns.result.groups as Array<{ first_line?: number }>;
        const firstLine = groups[0]?.first_line;
        const docId = String(groupedAns.call.args.document_id ?? "");
        if (typeof firstLine === "number" && firstLine > 0 && docId) {
          return {
            text: "",
            calls: [
              {
                id: "demo_read_grp",
                name: "read_document",
                args: {
                  document_id: docId,
                  start_line: firstLine,
                  end_line: firstLine + 2,
                },
                source: "native",
              },
            ],
            finishReason: "tool_calls",
            finish: "complete",
          };
        }
      }

      const kwAns = priorAnswers.find((a) => a.call.name === "search_document" && Array.isArray(a.result.passages));
      if (kwAns && !readAlready) {
        const passages = kwAns.result.passages as Array<{ from: number; to: number }>;
        const first = passages[0];
        const docId = String(kwAns.call.args.document_id ?? "");
        if (first && docId) {
          return {
            text: "",
            calls: [
              {
                id: "demo_read_sec",
                name: "read_document",
                args: {
                  document_id: docId,
                  start_line: first.from,
                  end_line: Math.min(first.to + 12, first.from + 60),
                },
                source: "native",
              },
            ],
            finishReason: "tool_calls",
            finish: "complete",
          };
        }
      }

      // If user asked for JS sandbox verification on top of CSV or error counts
      if (
        hasTool(request, "run_js_sandbox") &&
        SHARE_RE.test(question) &&
        !priorAnswers.some((a) => a.call.name === "run_js_sandbox")
      ) {
        const agg = priorAnswers.find((a) => a.call.name === "aggregate_table");
        if (agg && Array.isArray(agg.result.groups)) {
          const groups = agg.result.groups as Array<{ key: Record<string, string>; values: Record<string, number> }>;
          const dataLiteral = JSON.stringify(
            groups.slice(0, 8).map((g) => ({
              key: Object.values(g.key).join("/"),
              revenue: g.values["sum:revenue"] ?? 0,
            })),
          );
          const code = `const rows=${dataLiteral}; const total=rows.reduce((s,r)=>s+r.revenue,0); const shares=rows.map(r=>({name:r.key, pct: +(r.revenue/total*100).toFixed(2)})); console.log('Total revenue checked:', total); return { total, shares };`;
          return {
            text: "",
            calls: [{ id: "demo_sb_verify", name: "run_js_sandbox", args: { code }, source: "native" }],
            finishReason: "tool_calls",
            finish: "complete",
          };
        }
      }
    }

    // Mode 4: Synthesize grounded cited answer from real tool outputs
    const text = synthesizeFromToolAnswers(question, docs, priorAnswers, copy);
    await streamText(text, hooks, streamDelayMs);
    return {
      text,
      calls: [],
      finishReason: "stop",
      finish: "complete",
      usage: {
        inputTokens: estimateTokens(request.system) + 620,
        outputTokens: estimateTokens(text),
      },
    };
  }
}
