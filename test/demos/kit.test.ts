import { describe, expect, it } from "vitest";
import { askWithHarness, ingestDocument, MemoryDocumentStore } from "keyhole-harness";
import { createScriptedEngine, type ScriptedBrain } from "../../demos/kit/engine.js";
import { askChoice, askJson, clip, firstJsonSpan, parseJson, pickChoice } from "../../demos/kit/parse.js";

describe("demos kit: reading a small model's reply", () => {
  it("finds the first JSON value among chatter and fences", () => {
    expect(firstJsonSpan('Sure! ```json\n{"a": [1, 2], "b": "x}"}\n``` done')).toBe('{"a": [1, 2], "b": "x}"}');
    expect(parseJson("Here: {day: 'tue', can: True,}")).toEqual({ day: "tue", can: true });
    expect(parseJson("no json here")).toBeNull();
  });

  it("picks the choice a reply names, and none when it names none", () => {
    const choices = ["urgent", "not urgent", "other"] as const;
    expect(pickChoice("I think it is Not urgent.", choices)).toBe("not urgent");
    expect(pickChoice("URGENT!", choices)).toBe("urgent");
    expect(pickChoice("maybe", choices)).toBeNull();
    expect(pickChoice("rent, or maybe groceries", ["groceries", "rent"])).toBe("rent");
  });

  it("clips at a word", () => {
    expect(clip("one two three four five", 12)).toBe("one two…");
    expect(clip("short", 12)).toBe("short");
  });
});

describe("demos kit: the scripted engine", () => {
  it("answers a job from the brain, streams it and counts it", async () => {
    const brain: ScriptedBrain = { task: (request) => `label for ${String(request.input)}` };
    const engine = createScriptedEngine({ brain: () => brain });
    let streamed = "";
    const result = await engine.run({
      task: "label",
      system: "Label it.",
      prompt: "PAYPAL *X",
      input: "x",
      onText: (delta) => {
        streamed += delta;
      },
    });
    expect(result.text).toBe("label for x");
    expect(streamed).toBe("label for x");
    expect(engine.getStats().calls).toBe(1);
    expect(engine.getStats().outputTokens).toBeGreaterThan(0);
  });

  it("asks again when a choice is not on the list, then falls back", async () => {
    const replies = ["hmm", "it is a lowball"];
    const brain: ScriptedBrain = { task: () => replies.shift() ?? "?" };
    const engine = createScriptedEngine({ brain: () => brain });
    const outcome = await askChoice(engine, {
      task: "tactic",
      system: "s",
      prompt: "p",
      choices: ["lowball", "flattery"],
      fallback: "flattery",
    });
    expect(outcome).toMatchObject({ choice: "lowball", ok: true, retried: true });

    const stuck = createScriptedEngine({ brain: () => ({ task: () => "no idea" }) });
    const gaveUp = await askChoice(stuck, {
      task: "tactic",
      system: "s",
      prompt: "p",
      choices: ["lowball", "flattery"],
      fallback: "flattery",
    });
    expect(gaveUp).toMatchObject({ choice: "flattery", ok: false, retried: true });
  });

  it("checks JSON with the demo's own check, and passes the problem back once", async () => {
    const prompts: string[] = [];
    const replies = ['{"day": "someday"}', '{"day": "tue"}'];
    const engine = createScriptedEngine({
      brain: () => ({
        task: (request) => {
          prompts.push(request.prompt);
          return replies.shift() ?? "{}";
        },
      }),
    });
    const outcome = await askJson(engine, {
      task: "constraint",
      system: "s",
      prompt: "p",
      check: (value) => {
        const day = (value as { day?: unknown }).day;
        if (day !== "mon" && day !== "tue") throw new Error(`"${String(day)}" is not a day on the list.`);
        return { day };
      },
    });
    expect(outcome.value).toEqual({ day: "tue" });
    expect(outcome.retried).toBe(true);
    expect(prompts[1]).toContain("is not a day on the list");
  });

  it("drives the real harness loop: the brain calls a tool, then answers from its result", async () => {
    const store = new MemoryDocumentStore();
    const text = Array.from({ length: 900 }, (_, i) =>
      i === 611 ? "The vault code is 7741." : `Line ${i + 1}: nothing of note happened here today.`,
    ).join("\n");
    const doc = await ingestDocument({ name: "log.txt", text });
    await store.put(doc);

    const brain: ScriptedBrain = {
      turn: (view) => {
        if (view.rounds === 0) {
          return { calls: [{ name: "search_document", args: { document_id: doc.meta.id, query: "vault code" } }] };
        }
        const found = JSON.stringify(view.answers.at(-1)?.result ?? {});
        return { text: found.includes("7741") ? "The code is 7741 (log.txt L612)." : "Not found." };
      },
    };
    const engine = createScriptedEngine({ brain: () => brain });
    const result = await askWithHarness({
      store,
      model: engine.adapter,
      documentIds: [doc.meta.id],
      messages: [{ role: "user", text: "What is the vault code?" }],
    });
    expect(result.text).toContain("7741");
    expect(result.steps.map((step) => step.name)).toContain("search_document");
    expect(engine.getStats().calls).toBeGreaterThanOrEqual(2);
  });
});
