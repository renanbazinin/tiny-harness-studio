import { describe, expect, it } from "vitest";
import {
  askWithHarness,
  ingestDocument,
  MemoryDocumentStore,
  type ModelAdapter,
  type ModelRequest,
} from "../src/harness/index.js";
import {
  buildCustomExtraTools,
  isValidCustomToolName,
} from "../src/sandbox/custom-tools.js";
import {
  CUSTOM_TOOL_TEMPLATES,
  type CustomToolSpec,
} from "../src/state/types.js";

describe("custom Nerd-Mode tools & advanced config", () => {
  it("validates tool names, filters disabled/duplicate custom tools, and builds declarations", async () => {
    expect(isValidCustomToolName("calc_expression")).toBe(true);
    expect(isValidCustomToolName("my_tool_2")).toBe(true);
    expect(isValidCustomToolName("BadName")).toBe(false);
    expect(isValidCustomToolName("1bad")).toBe(false);
    expect(isValidCustomToolName("a")).toBe(false);

    const specs: CustomToolSpec[] = [
      {
        id: "1",
        ...CUSTOM_TOOL_TEMPLATES[0]!,
        enabled: true,
      },
      {
        id: "2",
        ...CUSTOM_TOOL_TEMPLATES[1]!,
        enabled: false,
      },
      {
        id: "3",
        ...CUSTOM_TOOL_TEMPLATES[0]!,
        enabled: true, // duplicate name
      },
      {
        id: "4",
        name: "Invalid Name!",
        description: "bad",
        argName: "x",
        argDescription: "x",
        code: "return input;",
        enabled: true,
      },
    ];

    const built = buildCustomExtraTools(specs);
    expect(built.length).toBe(1);
    const tool = built[0]!;
    expect(tool.declaration.name).toBe("calc_expression");
    expect(tool.describe?.({ expression: "2 + 2" })).toContain("calc_expression");

    // In Node (no Worker), execution returns structured error cleanly
    const res = await tool.execute({ expression: "2 + 2" }, {});
    expect(res.ok).toBe(false);
    expect(String(res.error)).toContain("Web Worker JS sandbox is unavailable");
  });

  it("wires custom system prompt, wholeDocumentAnalysis=false, budget overrides, and custom extraTools into askWithHarness", async () => {
    const store = new MemoryDocumentStore();
    const bigText = Array.from({ length: 400 }, (_, i) => `Line ${i + 1}: item=${i} value=${i * 10}`).join("\n");
    const doc = await ingestDocument({
      id: "big-doc",
      name: "big-data.log",
      text: bigText,
    });
    await store.put(doc);

    const customTools = buildCustomExtraTools([
      {
        id: "ct-1",
        ...CUSTOM_TOOL_TEMPLATES[0]!,
        enabled: true,
      },
    ]);

    let capturedReq: ModelRequest | undefined;
    const fakeModel: ModelAdapter = {
      id: "nerd-config-probe",
      capabilities: { contextTokens: 16_384, supportsTools: true },
      generateText: async () => "summary",
      async send(req: ModelRequest) {
        capturedReq = req;
        return { text: "Direct check complete.", calls: [] };
      },
    };

    const res = await askWithHarness({
      store,
      model: fakeModel,
      documentIds: ["big-doc"],
      system: "CUSTOM NERD PERSONA: always be terse.",
      wholeDocumentAnalysis: false,
      budget: {
        inlineTokens: 5_000,
        contextTokens: 16_384,
        reservedTokens: 3_072,
        toolResultCharacters: 1_800,
      },
      limits: {
        callsPerTurn: 3,
      },
      extraTools: customTools,
      messages: [{ role: "user", text: "Hello" }],
    });

    expect(res.answered).toBe(true);
    expect(res.budget.reservedTokens).toBe(3_072);
    expect(res.budget.toolResultCharacters).toBe(1_800);
    expect(capturedReq?.system).toContain("CUSTOM NERD PERSONA: always be terse.");
    const offeredNames = (capturedReq?.tools ?? []).map((t) => t.name);
    expect(offeredNames).toContain("calc_expression");
    expect(offeredNames).not.toContain("analyze_whole_document");
  });
});
