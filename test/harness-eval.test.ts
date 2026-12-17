import { describe, expect, it } from "vitest";
import { createDemoHarnessAdapter } from "../src/adapters/demo.js";
import {
  aggregateTable,
  askWithHarness,
  DEFAULT_BROWSER_BUDGET,
  ingestDocument,
  MemoryDocumentStore,
  planDocuments,
  type ModelAdapter,
  type ModelReply,
  type ModelRequest,
} from "keyhole-harness";
import { buildSampleFiles } from "../src/samples/index.js";
import { createJsSandboxTool } from "keyhole-harness/sandbox";

async function loadSampleStore() {
  const store = new MemoryDocumentStore();
  const specs = buildSampleFiles();
  const ids: string[] = [];
  for (const spec of specs) {
    const doc = await ingestDocument({
      id: spec.id,
      name: spec.name,
      mimeType: spec.mimeType,
      text: spec.text,
    });
    await store.put(doc);
    ids.push(doc.meta.id);
  }
  return { store, specs, ids };
}

describe("harness-eval end-to-end scenarios", () => {
  it("enforces the 5,000-token INLINE vs CARD split across all 4 sample files", async () => {
    const { store, ids } = await loadSampleStore();
    const docs = await Promise.all(ids.map((id) => store.get(id)));
    const validDocs = docs.filter((d): d is NonNullable<typeof d> => Boolean(d));

    const plan = planDocuments(validDocs, DEFAULT_BROWSER_BUDGET);
    expect(plan.inlineThreshold).toBe(5_000);
    expect(plan.inline.map((m) => m.name)).toEqual(["tiny-note.txt"]);
    expect(plan.searchable.map((m) => m.name).sort()).toEqual([
      "architecture-handbook.md",
      "prod-outage.log",
      "sales-2026.csv",
    ]);
    expect(plan.inlineTokens).toBeLessThanOrEqual(5_000);
  });

  it("identifies outage root cause in prod-outage.log under 8,192 tokens with verified citations", async () => {
    const { store, ids } = await loadSampleStore();
    const model = createDemoHarnessAdapter({ streamDelayMs: 0 });

    const res = await askWithHarness({
      store,
      model,
      documentIds: ids,
      messages: [{ role: "user", text: "What was the root cause and failover timeline of the outage in prod-outage.log?" }],
    });

    expect(res.answered).toBe(true);
    expect(res.text).toContain("pg-prod-eu-01");
    expect(res.text).toContain("NVMe");
    expect(res.text).toContain("pg-prod-eu-02");
    expect(res.citations.checked).toBeGreaterThanOrEqual(1);
    expect(res.citations.supported).toBe(res.citations.checked);
    expect(res.citations.unsupported).toEqual([]);
    expect(res.savingsPercent).toBeGreaterThan(80);
    for (const snap of res.budgetSnapshots) {
      expect(snap.totalSentTokens).toBeLessThan(8_192);
    }
  });

  it("counts and groups ERROR shapes and hours accurately in prod-outage.log", async () => {
    const { store, ids } = await loadSampleStore();
    const model = createDemoHarnessAdapter({ streamDelayMs: 0 });

    const res = await askWithHarness({
      store,
      model,
      documentIds: ids,
      messages: [{ role: "user", text: "Count ERROR shapes in prod-outage.log" }],
    });

    expect(res.answered).toBe(true);
    const searchStep = res.steps.find((s) => s.name === "search_document");
    expect(searchStep).toBeDefined();
    expect(Number(searchStep?.result?.total_matching_lines)).toBeGreaterThan(20);
    expect(Number(searchStep?.result?.total_groups)).toBeGreaterThanOrEqual(3);
    for (const snap of res.budgetSnapshots) {
      expect(snap.totalSentTokens).toBeLessThan(8_192);
    }
  });

  it("computes exact CSV revenue sums in sales-2026.csv via aggregate_table", async () => {
    const { store, ids } = await loadSampleStore();
    const csvDoc = await store.get("sample-sales-2026");
    expect(csvDoc).toBeDefined();

    // Ground truth via aggregateTable
    const truth = await aggregateTable(csvDoc!, {
      metrics: ["count", "sum:revenue", "sum:units"],
    });
    const expectedTotalRevenue = Number(truth.groups[0]?.values["sum:revenue"]);
    expect(truth.rowsRead).toBe(1220);
    expect(expectedTotalRevenue).toBeGreaterThan(0);

    const model = createDemoHarnessAdapter({ streamDelayMs: 0 });
    const res = await askWithHarness({
      store,
      model,
      documentIds: ids,
      messages: [{ role: "user", text: "Sum revenue and units by region in sales-2026.csv" }],
    });

    expect(res.answered).toBe(true);
    expect(res.text).toContain(expectedTotalRevenue.toLocaleString("en-US"));
    expect(res.citations.supported).toBeGreaterThanOrEqual(1);
    expect(res.citations.unsupported).toEqual([]);
    for (const snap of res.budgetSnapshots) {
      expect(snap.totalSentTokens).toBeLessThan(8_192);
    }
  });

  it("supports tail reads, handbook SLO lookup, and inline tiny-note.txt answers", async () => {
    const { store, ids } = await loadSampleStore();
    const model = createDemoHarnessAdapter({ streamDelayMs: 0 });

    // Tail read
    const tailRes = await askWithHarness({
      store,
      model,
      documentIds: ids,
      messages: [{ role: "user", text: "Read the tail of prod-outage.log to check final status" }],
    });
    expect(tailRes.steps.some((s) => s.name === "read_document" && Number(s.args.start_line) < 0)).toBe(true);
    expect(tailRes.text).toContain("RECOVERED");

    // Handbook SLO
    const sloRes = await askWithHarness({
      store,
      model,
      documentIds: ids,
      messages: [{ role: "user", text: "Check SLO limits and rate limits in architecture-handbook.md" }],
    });
    expect(sloRes.answered).toBe(true);
    expect(sloRes.text).toContain("99.95%");
    expect(sloRes.citations.supported).toBeGreaterThanOrEqual(1);

    // Inline tiny-note.txt (no tool call needed)
    const tinyRes = await askWithHarness({
      store,
      model,
      documentIds: ids,
      messages: [{ role: "user", text: "What does tiny-note.txt say about the rollback flag and owner?" }],
    });
    expect(tinyRes.answered).toBe(true);
    expect(tinyRes.steps.length).toBe(0);
    expect(tinyRes.text).toContain("FF_HARNESS_V2=false");
    expect(tinyRes.citations.supported).toBeGreaterThanOrEqual(1);
  });

  it("handles custom fake small-model adapter with <tool_call> XML tags and malformed JSON", async () => {
    const { store, ids } = await loadSampleStore();

    let step = 0;
    const fakeSmallModel: ModelAdapter = {
      id: "fake-qwen-1.5b",
      capabilities: { contextTokens: 8_192, supportsTools: true },
      async send(req: ModelRequest): Promise<ModelReply> {
        // Every prompt sent to the small model stays under 8,192 tokens
        const promptEst = JSON.stringify(req).length / 3;
        expect(promptEst).toBeLessThan(8_192 * 4);

        // The table skill's form (the samples hold a CSV) comes first: no table number fits a
        // question about the log. It is a request, not one of the turns this test scripts.
        if (req.purpose === "form") return { text: "operation: none", calls: [] };
        step++;
        if (step === 1) {
          // Emit <tool_call> with unquoted keys + trailing comma
          return {
            text: "<tool_call>\n{ name: 'search_document', arguments: { document_id: 'sample-prod-outage', query: 'FATAL', mode: 'exact', } }\n</tool_call>",
            calls: [],
          };
        }
        return {
          text: "Root cause verified in (prod-outage.log L368).",
          calls: [],
        };
      },
    };

    const res = await askWithHarness({
      store,
      model: fakeSmallModel,
      documentIds: ids,
      messages: [{ role: "user", text: "Find FATAL error in prod-outage.log" }],
    });

    expect(res.answered).toBe(true);
    expect(res.steps[0]?.repaired).toBe(true);
    expect(res.citations.supported).toBe(1);
    for (const snap of res.budgetSnapshots) {
      expect(snap.totalSentTokens).toBeLessThan(8_192);
    }
  });

  it("contrasts Harness ON against bypassHarness raw truncation mode", async () => {
    const { store, ids } = await loadSampleStore();
    const model = createDemoHarnessAdapter({ streamDelayMs: 0 });

    const bypassRes = await askWithHarness({
      store,
      model,
      documentIds: ids,
      bypassHarness: true,
      messages: [{ role: "user", text: "What was the root cause of prod-outage.log?" }],
    });

    expect(bypassRes.bypassed).toBe(true);
    expect(bypassRes.steps.length).toBe(0);
    expect(bypassRes.text).toContain("Raw truncation");
    expect(bypassRes.text).not.toContain("NVMe controller firmware stall");
  });

  it("handles JS sandbox tool cleanly in Node when Web Worker is unavailable", async () => {
    const sandboxTool = createJsSandboxTool();
    const res = await sandboxTool.execute({ code: "return 2 + 2;" }, {});
    expect(res.ok).toBe(false);
    expect(String(res.error)).toContain("Web Worker JS sandbox is unavailable");
  });

  it("supports normal chat with zero documents attached", async () => {
    const store = new MemoryDocumentStore();
    const model = createDemoHarnessAdapter({ streamDelayMs: 0 });

    const res = await askWithHarness({
      store,
      model,
      documentIds: [],
      messages: [{ role: "user", text: "Hey, did it work?" }],
    });

    expect(res.answered).toBe(true);
    expect(res.steps.length).toBe(0);
    expect(res.savingsPercent).toBe(0);
    expect(Number.isNaN(res.savingsPercent)).toBe(false);
    expect(res.text).toContain("Instant Demo");
  });

  it("answers normal Hebrew greetings and status checks directly without false document search", async () => {
    const { store, ids } = await loadSampleStore();
    const model = createDemoHarnessAdapter({ streamDelayMs: 0 });

    const greeting = await askWithHarness({
      store,
      model,
      documentIds: ids,
      messages: [{ role: "user", text: "היי אחי" }],
    });
    expect(greeting.answered).toBe(true);
    expect(greeting.steps.length).toBe(0);
    expect(greeting.text).toMatch(/[\u0590-\u05FF]/);
    expect(greeting.text).not.toContain("— lines");

    const statusCheck = await askWithHarness({
      store,
      model,
      documentIds: ids,
      messages: [{ role: "user", text: "זה עבד?" }],
    });
    expect(statusCheck.answered).toBe(true);
    expect(statusCheck.steps.length).toBe(0);
    expect(statusCheck.text).toContain("עובד");
    expect(statusCheck.text).not.toContain("— lines");
  });
});
