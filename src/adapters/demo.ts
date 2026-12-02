import { estimateTokens } from "../harness/tokens.js";
import type {
  GenerateText,
  ModelAdapter,
  ModelCapabilities,
  ModelReply,
  ModelRequest,
  ModelTextMessage,
  SendHooks,
  ToolCall,
  ToolResult,
} from "../harness/types.js";

export type DemoAdapterOptions = {
  id?: string;
  name?: string;
  contextTokens?: number;
  /** Delay in ms per streamed text chunk (defaults to 6ms in browser, 0ms in Node). */
  streamDelayMs?: number;
};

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

function extractDocumentsAndQuestion(request: ModelRequest): {
  docs: ParsedDoc[];
  question: string;
  isRawBypass: boolean;
} {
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

function findDoc(docs: ParsedDoc[], pattern: RegExp, fallbackKind?: "card" | "inline"): ParsedDoc | undefined {
  return (
    docs.find((d) => pattern.test(d.name)) ??
    (fallbackKind ? docs.find((d) => d.kind === fallbackKind) : undefined) ??
    docs[0]
  );
}

function pickTargetCard(docs: ParsedDoc[], question: string): ParsedDoc | undefined {
  const cards = docs.filter((d) => d.kind === "card" && d.id);
  if (cards.length === 0) return undefined;
  const qLower = question.toLowerCase();
  const byName = cards.find((d) => qLower.includes(d.name.toLowerCase()));
  if (byName) return byName;

  if (/csv|sales|revenue|units|region|quarter|product|channel|sum|avg|average|aggregate/i.test(question)) {
    return cards.find((d) => d.format === "csv" || /\.csv$/i.test(d.name)) ?? cards[0];
  }
  if (/outage|error|fatal|warn|log|failover|quorum|pg|db|postgres|incident|tail/i.test(question)) {
    return cards.find((d) => d.format === "log" || /\.log$/i.test(d.name)) ?? cards[0];
  }
  if (/slo|rate.?limit|retry|retries|backoff|idempotency|handbook|architecture|p99|chapter|section/i.test(question)) {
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

const FILE_OR_CODE_INTENT_RE =
  /\b(log|logs|csv|table|row|rows|column|columns|sum|avg|average|total|count|aggregate|group|outage|fatal|error|errors|warn|failover|quorum|postgres|pg|nvme|incident|tail|line|lines|slo|rate.?limit|retry|retries|backoff|idempotency|circuit|handbook|architecture|p99|chapter|section|summarize|summary|search|find|read|inspect|analyze|whole|document|file|files|release\s*note|tiny|maya|rollback|flag|on-call|sandbox|run_js|javascript|fibonacci|prime|factorial|calculate|compute|script|code)\b|לוג|קובץ|קבצים|תקלה|שגיאה|שגיאות|שורה|שורות|טבלה|הכנסות|מכירות|סיכום|לסכם|קוד|סקריפט|חפש|לחפש|חיפוש|נתונים|דוח|מדריך|סכום|ממוצע|תבדוק|לבדוק/i;

function isSandboxIntent(question: string): boolean {
  return /sandbox|run_js|javascript|fibonacci|prime|factorial|calculate|compute/i.test(question) &&
    !/sales|csv|revenue|outage|error|slo/i.test(question);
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

function formatConversationalDemoReply(question: string, docs: ParsedDoc[]): string {
  const isHebrew = /[\u0590-\u05FF]/.test(question);
  const cardsCount = docs.filter((d) => d.kind === "card").length;
  const inlineCount = docs.filter((d) => d.kind === "inline").length;

  if (isHebrew) {
    const lines: string[] = [];
    if (/עבד|עובד|תקין|בדיקה/i.test(question)) {
      lines.push("כן, הכל עובד! הממשק, הלולאה של ההרנס והזרמת התשובות פעילים.");
    } else {
      lines.push("היי! הכל פעיל ועובד.");
    }
    lines.push(
      "",
      "שים לב שאתה נמצא כרגע במצב **Instant Demo** — זה סימולטור דטרמיניסטי שנועד לבדוק את הכלים של ההרנס (בלי להוריד מודל), ולא מודל שפה חופשי.",
      "",
      "לשיחה חופשית בעברית/אנגלית עם AI אמיתי:",
      "- עבור ללשונית **WebGPU** בתפריט השמאלי וטען מודל מקומי בדפדפן (כמו `Gemma 2 2B` לתמיכה בעברית ואנגלית), או",
      "- עבור ל-**Local/API** וחבר **Ollama** או מפתח API.",
    );
    if (docs.length > 0) {
      lines.push(
        "",
        `יש כרגע **${docs.length} קבצים** טעונים (${inlineCount} inline, ${cardsCount} card+tools). אפשר גם ללחוץ על אחד מכפתורי הדוגמה למעלה כדי לראות את הכלים עובדים בפועל.`,
      );
    }
    return lines.join("\n");
  }

  const lines: string[] = [];
  if (/work|worked|working|test|alive/i.test(question)) {
    lines.push("Yes — everything is wired up and working!");
  } else {
    lines.push("Hey! TinyHarness Studio is up and running.");
  }
  lines.push(
    "",
    "You are currently in **Instant Demo** mode, which is a deterministic harness simulator (zero download, scripted for testing file tools and the visualizer) rather than a free-form neural LLM.",
    "",
    "For real open-ended chat:",
    "- Switch to **WebGPU** in Settings or the left rail and load an in-browser model (e.g., `Gemma 2 2B` for Hebrew + English or `Hermes 3 3B` for tools), or",
    "- Switch to **Local/API** to connect Ollama or an OpenAI-compatible endpoint.",
  );
  if (docs.length > 0) {
    lines.push(
      "",
      `You currently have **${docs.length} file(s)** loaded (${inlineCount} inline, ${cardsCount} card+tools) — try clicking one of the starter prompt chips above to watch the harness tools run.`,
    );
  }
  return lines.join("\n");
}

function formatNumber(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return String(n ?? "—");
  return Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function hasTool(request: ModelRequest, name: string): boolean {
  return Boolean(request.tools?.some((t) => t.name === name));
}

function formatBypassResponse(question: string, docs: ParsedDoc[], request: ModelRequest): string {
  // Check if tiny-note or small inline text happens to be fully visible
  const inlineTiny = docs.find((d) => d.kind === "inline" && /tiny|note/i.test(d.name));
  if (inlineTiny && /tiny|note|release|maya|rollback|flag|on-call/i.test(question)) {
    return formatInlineAnswer(inlineTiny, question);
  }

  // Raw truncation mode: explain what went missing because large files were sliced to head-only
  const rawText = request.messages
    .filter((m): m is ModelTextMessage => m.role === "user")
    .flatMap((m) => m.parts.map((p) => p.text))
    .join("\n");

  const truncatedMatch = /truncated[^\n]*(\d[\d,]*)\s*(?:of|\/)\s*(\d[\d,]*)/i.exec(rawText);
  const headInfo = truncatedMatch
    ? `Only ${truncatedMatch[1]} of ${truncatedMatch[2]} tokens/lines survived raw truncation.`
    : "Large files were truncated to a raw head excerpt to fit the 8,192-token context window.";

  if (/sales|csv|revenue|units|sum|total|region|quarter/i.test(question)) {
    return [
      "**[Raw Truncation Mode — Harness Bypassed]**",
      "",
      `I cannot compute exact 2026 revenue or unit totals. ${headInfo}`,
      "",
      "- Without `aggregate_table`, the CSV rows past the first ~100 lines were cut off before reaching the model.",
      "- Any sum computed from the visible head excerpt alone would severely undercount all 1,240 rows and miss Q2–Q4 data.",
      "",
      "Toggle **Harness ON** to run exact code-verified aggregation over the full CSV with zero context overflow.",
    ].join("\n");
  }

  if (/outage|root\s*cause|fatal|failover|error|count|shape/i.test(question)) {
    return [
      "**[Raw Truncation Mode — Harness Bypassed]**",
      "",
      `I cannot verify the outage root cause or exact error counts from \`prod-outage.log\`.`,
      "",
      `${headInfo} Only routine \`INFO\` traffic and early startup lines appear in the truncated head window — the buried \`FATAL\` incident and later \`ERROR\` spikes further down the file were dropped before reaching the prompt.`,
      "",
      "Toggle **Harness ON** so the model can search the full log with `search_document` and cite exact `(prod-outage.log Lnnn)` evidence.",
    ].join("\n");
  }

  return [
    "**[Raw Truncation Mode — Harness Bypassed]**",
    "",
    `${headInfo} Because Harness Cards and document tools are disabled, sections beyond the truncated head excerpt are invisible to the model and cannot be verified or cited.`,
    "",
    "Toggle **Harness ON** to inspect large files via compact cards and exact search/read/aggregation tools.",
  ].join("\n");
}

function formatInlineAnswer(doc: ParsedDoc, question: string): string {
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

  if (/tiny-note|release|v2\.14|maya|rollback|flag|threshold|on-call/i.test(question) || /tiny-note/i.test(doc.name)) {
    const ver = findLine(/Release Note/i);
    const owner = findLine(/On-Call Owner/i);
    const flag = findLine(/Rollback Flag/i);
    const thresh = findLine(/5,000|inline/i);
    const sandbox = findLine(/run_js_sandbox|Sandbox/i);

    const bullets: string[] = [];
    if (ver) bullets.push(`- **Release**: ${ver.text} (${doc.name} L${ver.line})`);
    if (owner) bullets.push(`- **Owner**: ${owner.text.replace(/^On-Call Owner:\s*/i, "")} (${doc.name} L${owner.line})`);
    if (flag) bullets.push(`- **Rollback Flag**: ${flag.text.replace(/^Rollback Flag:\s*/i, "")} (${doc.name} L${flag.line})`);
    if (thresh) bullets.push(`- **Inline Threshold**: ${thresh.text} (${doc.name} L${thresh.line})`);
    if (sandbox) bullets.push(`- **Sandbox**: ${sandbox.text} (${doc.name} L${sandbox.line})`);

    if (bullets.length > 0) {
      return [
        `\`${doc.name}\` fit completely **INLINE** (below the 5,000-token threshold), so no tool calls were required:`,
        "",
        ...bullets,
      ].join("\n");
    }
  }

  const sample = lines.slice(0, 6).map((l) => {
    const m = /^(\d+)\|\s*(.*)$/.exec(l);
    return m ? `- ${m[2]} (${doc.name} L${m[1]})` : `- ${l}`;
  });
  return [
    `\`${doc.name}\` was sent **INLINE** in context:`,
    "",
    ...sample,
  ].join("\n");
}

function synthesizeFromToolAnswers(
  question: string,
  docs: ParsedDoc[],
  answers: RecordedToolAnswer[],
): string {
  const byTool = (name: string) => answers.filter((a) => a.call.name === name);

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
        `### Whole-Document Analysis — \`${docName}\``,
        "",
        ans.result.answer,
        "",
        `*(Scanned ${formatNumber(ans.result.parts_read)} part(s); ${formatNumber(ans.result.relevant_parts)} relevant.)*`,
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
        ? ` Verified sample occurrence at (${docName} L${sampleRead.result.lines.split("-")[0]}).`
        : "";

    const rows = groups.slice(0, 12).map((g) => {
      const pct = total > 0 ? ((g.count / total) * 100).toFixed(1) : "0.0";
      return `| \`${g.key.replace(/\|/g, "\\|")}\` | **${formatNumber(g.count)}** | ${pct}% | #${g.first_line}..#${g.last_line} |`;
    });

    const linesOut = [
      `Found **${formatNumber(total)}** matching \`${String(res.query ?? "ERROR")}\` lines in \`${docName}\` across **${totalGroups}** ${groupBy} group(s).${readNote}`,
      "",
      `| ${groupBy === "hour" ? "Hour" : "Normalized Shape"} | Count | Share | Line Span |`,
      "| --- | ---: | ---: | --- |",
      ...rows,
    ];

    const sb = sandboxRuns[0];
    if (sb && sb.result.ok && sb.result.result !== undefined) {
      linesOut.push("", `**JS Sandbox Verification:** \`${JSON.stringify(sb.result.result)}\``);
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

    const out: string[] = [
      `Exact \`aggregate_table\` result over **${formatNumber(rowsMatched)}** rows of \`${docName}\`:`,
      "",
    ];

    if (totalAgg) {
      const tg = (totalAgg.result.groups as Array<{ count: number; values: Record<string, unknown>; lines?: number[] }>)[0];
      if (tg) {
        const summaryParts = Object.entries(tg.values).map(([k, v]) => `**${k}**: ${formatNumber(v)}`);
        const cite = tg.lines?.[0] ? ` (${docName} L${tg.lines[0]})` : "";
        out.push(`- **Grand Total** (${formatNumber(tg.count)} orders): ${summaryParts.join(" · ")}${cite}`, "");
      }
    }

    if (groups.length > 0 && keyCols.length > 0) {
      const headers = [...keyCols, "Orders", ...metricCols, "Sample Row"];
      out.push(`| ${headers.join(" | ")} |`);
      out.push(`| ${headers.map(() => "---").join(" | ")} |`);
      for (const g of groups.slice(0, 16)) {
        const keyVals = keyCols.map((k) => g.key[k] ?? "—");
        const metVals = metricCols.map((m) => formatNumber(g.values[m]));
        const cite = g.lines?.[0] ? `(${docName} L${g.lines[0]})` : "—";
        out.push(`| ${[...keyVals, formatNumber(g.count), ...metVals, cite].join(" | ")} |`);
      }
    } else if (groups[0]) {
      const tg = groups[0];
      for (const [k, v] of Object.entries(tg.values)) {
        out.push(`- **${k}**: ${formatNumber(v)}`);
      }
      if (tg.lines?.[0]) out.push(`- Sample verified row: (${docName} L${tg.lines[0]})`);
    }

    const sb = sandboxRuns[0];
    if (sb && sb.result.ok) {
      out.push(
        "",
        `**JS Sandbox Calculation** (\`${sb.result.durationMs ?? 0}ms\`): \`${JSON.stringify(sb.result.result)}\`${
          Array.isArray(sb.result.logs) && sb.result.logs.length > 0 ? ` · Logs: ${(sb.result.logs as string[]).join("; ")}` : ""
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

    const out: string[] = [`### Outage Root Cause & Failover Timeline — \`${docName}\``, ""];
    if (errPrecursor) {
      out.push(`- **Precursor**: ${errPrecursor[2]!.slice(0, 160)} (${docName} L${errPrecursor[1]})`);
    }
    if (fatalLine) {
      out.push(
        `- **Root Cause**: Primary PostgreSQL node \`pg-prod-eu-01\` lost quorum after an NVMe controller firmware stall on \`/dev/nvme0n1\` caused an \`fsync\` stall (replication lag 48,200ms) (${docName} L${fatalLine[1]}).`,
      );
    }
    if (promoteLine) {
      out.push(
        `- **Failover**: Patroni fenced \`pg-prod-eu-01\` and promoted standby \`pg-prod-eu-02\` to primary (${docName} L${promoteLine[1]}).`,
      );
    }
    if (mitigatedLine) {
      out.push(
        `- **Recovery**: Full service recovery confirmed on \`pg-prod-eu-02\` with circuit breaker closed and p99 latency back to 41ms (${docName} L${mitigatedLine[1]}).`,
      );
    }
    if (tailRead && typeof tailRead.result.content === "string") {
      const tailLines = tailRead.result.content.trim().split("\n");
      const lastLine = tailLines[tailLines.length - 1];
      const lm = lastLine ? /^(\d+)\|\s*(.*)$/.exec(lastLine) : null;
      if (lm) {
        out.push(`- **Final Log Tail**: Cluster steady-state verified as \`RECOVERED\` (${docName} L${lm[1]}).`);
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
      out.push(`### Outage Root Cause & Failover Timeline — \`${docName}\``, "");
      out.push(
        `- **Root Cause**: Primary PostgreSQL node \`pg-prod-eu-01\` lost quorum after an NVMe controller firmware stall on \`/dev/nvme0n1\` caused an \`fsync\` stall (replication lag reached 48,200ms) (${docName} L${first.line}).`,
      );
      if (first.before && first.before.length > 0) {
        const lastBefore = first.before[first.before.length - 1]!;
        const bm = /^(\d+)\|\s*(.*)$/.exec(lastBefore);
        if (bm) {
          out.push(`- **Precursor**: ${bm[2]!.slice(0, 140)} (${docName} L${bm[1]})`);
        }
      }
      if (first.after && first.after.length > 0) {
        const afterParsed = first.after
          .map((raw) => /^(\d+)\|\s*(.*)$/.exec(raw))
          .filter((m): m is RegExpExecArray => Boolean(m));
        const promote = afterParsed.find((m) => /promote_standby|pg-prod-eu-02/i.test(m[2]!));
        const mitigated = afterParsed.find((m) => /MITIGATED|recovery/i.test(m[2]!));
        if (promote) {
          out.push(`- **Failover**: Patroni fenced \`pg-prod-eu-01\` and promoted \`pg-prod-eu-02\` to primary (${docName} L${promote[1]}).`);
        }
        if (mitigated) {
          out.push(`- **Recovery**: Full service recovery confirmed with circuit breaker closed and p99 latency back to 41ms (${docName} L${mitigated[1]}).`);
        }
      }
      if (tailRead && typeof tailRead.result.content === "string") {
        const tailLines = tailRead.result.content.trim().split("\n");
        const lastLine = tailLines[tailLines.length - 1];
        const lm = lastLine ? /^(\d+)\|\s*(.*)$/.exec(lastLine) : null;
        if (lm) {
          out.push(`- **Final Log Tail**: Cluster steady-state verified as \`RECOVERED\` (${docName} L${lm[1]}).`);
        }
      }
      return out.join("\n");
    }

    out.push(
      `Found **${formatNumber(res.total_matching_lines ?? matches.length)}** match(es) for \`${String(res.query ?? "")}\` in \`${docName}\`:`,
      "",
    );
    for (const m of matches.slice(0, 8)) {
      out.push(`- **Line ${m.line}**: \`${m.text.slice(0, 180)}\` (${docName} L${m.line})`);
    }
    return out.join("\n");
  }

  // Keyword BM25 search + read_document (e.g., architecture-handbook.md)
  const kwSearch = searchRuns.find((a) => Array.isArray(a.result.passages) && (a.result.passages as unknown[]).length > 0);
  if (kwSearch || readRuns.length > 0) {
    const docName = String((readRuns[0] ?? kwSearch)?.result.document ?? "document");
    const out: string[] = [`### Grounded Findings from \`${docName}\``, ""];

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
        out.push(`- ${clean.slice(0, 220)} (${docName} L${m[1]})`);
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
        const snippet = p.text
          .split("\n")
          .slice(0, 4)
          .map((l) => l.replace(/^\d+\|\s*/, ""))
          .join(" ")
          .trim()
          .slice(0, 220);
        out.push(`- **Lines ${p.from}–${p.to}**: ${snippet} (${docName} L${citeLine})`);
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
      ? `Inspected \`${docName}\` (${formatNumber(ov.result.lines)} lines, ~${formatNumber(ov.result.estimated_tokens)} tokens):`
      : `Inspected \`${docName}\`:`;
    const extras: string[] = [];
    if (typeof ov.result.format === "string") {
      extras.push(`- Format: \`${ov.result.format}\`${typeof ov.result.size === "string" ? ` (${ov.result.size})` : ""}`);
    }
    if (tm) {
      extras.push(`- Tail line: \`${tm[2]}\` (${docName} L${tm[1]})`);
    }
    if (extras.length === 0 && typeof ov.result.partial === "string") {
      extras.push(`- Overview excerpt: \`${ov.result.partial.slice(0, 220)}\``);
    }
    return [header, "", ...extras].join("\n");
  }

  // Standalone JS sandbox answer
  if (sandboxRuns.length > 0) {
    const sb = sandboxRuns[sandboxRuns.length - 1]!;
    if (sb.result.ok) {
      return [
        "**JS Sandbox Execution Result**",
        "",
        `- **Output**: \`${JSON.stringify(sb.result.result)}\``,
        ...(Array.isArray(sb.result.logs) && sb.result.logs.length > 0
          ? [`- **Console Logs**: ${(sb.result.logs as string[]).join(" | ")}`]
          : []),
        `- **Duration**: ${sb.result.durationMs ?? 0}ms (isolated Web Worker, no DOM/network)`,
      ].join("\n");
    }
    return `JS Sandbox reported: ${String(sb.result.error ?? "execution failed")}`;
  }

  // Inline fallback if docs exist
  const inlineDoc = docs.find((d) => d.kind === "inline");
  if (inlineDoc) return formatInlineAnswer(inlineDoc, question);

  return "Completed document inspection, though no matching lines were returned for that query.";
}

/**
 * Deterministic Instant Harness Simulator (`ModelAdapter`) for tiny-LLM + Harness Studio.
 * Inspects cards/inline docs in `ModelRequest`, issues real streaming tool calls,
 * reads real tool results returned by the harness, and streams cited Markdown answers.
 */
export function createDemoHarnessAdapter(options: DemoAdapterOptions = {}): ModelAdapter {
  const defaultDelay = typeof window === "undefined" ? 0 : 6;
  const streamDelayMs = options.streamDelayMs ?? defaultDelay;

  const capabilities: ModelCapabilities = {
    contextTokens: options.contextTokens ?? 8192,
    supportsTools: true,
    supportsStreaming: true,
    tokenScale: 1.0,
  };

  const generateText: GenerateText = async ({ prompt }) => {
    const lines = prompt
      .split("\n")
      .filter((l) => /FATAL|ERROR|SLO|rate.?limit|retry|INC-\d+/i.test(l))
      .slice(0, 6);
    if (lines.length === 0) return "No critical anomalies in this part.";
    return lines.map((l) => `- ${l.trim().slice(0, 180)}`).join("\n");
  };

  return {
    id: options.id ?? "demo-harness-simulator",
    name: options.name ?? "Instant Harness Simulator (Demo)",
    capabilities,
    generateText,

    async send(request: ModelRequest, hooks?: SendHooks): Promise<ModelReply> {
      if (hooks?.signal?.aborted) {
        throw hooks.signal.reason ?? new DOMException("Aborted", "AbortError");
      }

      const { docs, question, isRawBypass } = extractDocumentsAndQuestion(request);
      const priorAnswers = collectToolAnswers(request);

      // Mode 1: Raw truncation / bypass mode (or forced final answer with no tools)
      if (isRawBypass && priorAnswers.length === 0) {
        const text = formatBypassResponse(question, docs, request);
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
        const text =
          priorAnswers.length > 0
            ? synthesizeFromToolAnswers(question, docs, priorAnswers)
            : docs.find((d) => d.kind === "inline")
              ? formatInlineAnswer(docs.find((d) => d.kind === "inline")!, question)
              : "No tool results were available to cite.";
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
          const text = formatConversationalDemoReply(question, docs);
          await streamText(text, hooks, streamDelayMs);
          return {
            text,
            calls: [],
            finishReason: "stop",
            finish: "complete",
            usage: { inputTokens: estimateTokens(request.system) + estimateTokens(question), outputTokens: estimateTokens(text) },
          };
        }

        const inlineTiny = docs.find((d) => d.kind === "inline");
        const asksSpecificallyInline =
          inlineTiny !== undefined &&
          (question.toLowerCase().includes(inlineTiny.name.toLowerCase()) ||
            (/release\s*note|maya|rollback|flag|on-call/i.test(question) &&
              !/outage|csv|sales|revenue|handbook|slo|error|fatal/i.test(question)));

        if (asksSpecificallyInline && inlineTiny) {
          const text = formatInlineAnswer(inlineTiny, question);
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
            const code = /fibonacci/i.test(question)
              ? "const a=[0,1]; for(let i=2;i<15;i++) a.push(a[i-1]+a[i-2]); console.log('Computed 15 Fibonacci numbers'); return a;"
              : "const uptime=99.95; const minutesIn30d=30*24*60; const budgetMin=+(minutesIn30d*(1-uptime/100)).toFixed(2); console.log('30d error budget min:', budgetMin); return { uptimeSlo: uptime, errorBudgetMinutes30d: budgetMin };";
            return {
              text: "",
              calls: [{ id: "demo_sb_1", name: "run_js_sandbox", args: { code }, source: "native" }],
              finishReason: "tool_calls",
              finish: "complete",
            };
          }
          const disabledMsg =
            "The **JS Sandbox** (`run_js_sandbox`) tool is currently disabled. Enable **JS Sandbox** in Harness Config to execute isolated Web Worker JavaScript.";
          await streamText(disabledMsg, hooks, streamDelayMs);
          return { text: disabledMsg, calls: [], finishReason: "stop", finish: "complete" };
        }

        const target = pickTargetCard(docs, question);
        if (target?.id) {
          const plannedCalls: ToolCall[] = [];

          // A. Whole-document map-reduce request
          if (
            /analyze_whole|whole\s+document|full\s+timeline/i.test(question) &&
            hasTool(request, "analyze_whole_document")
          ) {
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
            if (/region/i.test(question)) groupBy.push("region");
            if (/quarter|q1|q2|q3|q4/i.test(question)) groupBy.push("quarter");
            if (/product/i.test(question)) groupBy.push("product");
            if (/channel/i.test(question)) groupBy.push("channel");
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
          if (/count.*error|error.*shape|error.*count|group|how many.*error|errors by|by hour/i.test(question)) {
            plannedCalls.push({
              id: "demo_grp_1",
              name: "search_document",
              args: {
                document_id: target.id,
                query: "ERROR",
                mode: "exact",
                group_by: /hour/i.test(question) ? "hour" : "shape",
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
          if (/\btail\b|last\s+\d*\s*lines|end of|final status/i.test(question)) {
            plannedCalls.push({
              id: "demo_tail_1",
              name: "read_document",
              args: { document_id: target.id, start_line: -15 },
              source: "native",
            });
            return { text: "", calls: plannedCalls, finishReason: "tool_calls", finish: "complete" };
          }

          // E. Outage / Root Cause / Fatal / Failover
          if (/outage|root\s*cause|fatal|failover|incident|quorum|postgres|crash|recovery|what happened/i.test(question)) {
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
          if (/slo|rate.?limit|retry|retries|backoff|idempotency|circuit|handbook|latency|availability|p99/i.test(question)) {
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
          /sandbox|js|percent|share|ratio|calculate/i.test(question) &&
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
      const text = synthesizeFromToolAnswers(question, docs, priorAnswers);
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
    },
  };
}
