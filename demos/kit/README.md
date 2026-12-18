# The demos' kit

Everything the ten demos share. A demo imports from `../kit/index.js` and nothing else of the kit.

## The rule every demo follows

**The model writes; code guarantees.** A small model (1B to 4B, 4,096-token window) gets one tiny
language job per call: pick from a short fixed list, pull a few fields out of a short text, write
one or two sentences. Everything that must be right is done by code: sums, dates, prices, rules,
state, solving, and checking what the model wrote. A reply that fails its check is asked for once
more, and after that code falls back to something safe (hide it, quote the source, ask the person).

## A demo's files

```
demos/<slug>/
  meta.ts      what the gallery and the page frame say (title, tagline, the four explanations)
  index.tsx    default export: the demo's React component (the router adds the page frame)
  logic.ts     pure code, no React and no DOM: every guarantee lives here, and is tested
  brain.ts     export const brain: ScriptedBrain  (the stand-in for a model)
  data.ts      the bundled sample data
  style.css    the demo's own styles, class names prefixed with the slug
test/demos/<slug>.test.ts   vitest, Node environment
```

## The engine

`useDemoEngine(brain)` returns the active `Engine`. It is one of three, and a demo never needs to
know which:

- **Scripted demo** (the default): no model. `brain.task(request)` returns the text a careful small
  model would write for that job. It is computed from `request.input`, so it also answers for text
  the visitor types, not only for the bundled sample.
- **In this browser**: a WebGPU model through `keyhole-harness/webllm`.
- **Your own server**: Ollama, LM Studio or llama.cpp through `keyhole-harness/openai`.

```ts
const engine = useDemoEngine(brain);

// One small job. A real model sees only `system` and `prompt`; `input` is for the brain.
const result = await engine.run({
  task: "banter",
  system: "You are Mira, a cheerful market stall keeper. Reply in one or two short sentences.",
  prompt: `The customer said: "${line}". Reply, and use {PRICE} where the price goes.`,
  input: { line, tactic },
  maxOutputTokens: 60,
  onText: (delta) => setDraft((text) => text + delta),
  signal,
});

// A choice from a fixed list, checked. Asked once more if the reply names none, then `fallback`.
const tactic = await askChoice(engine, {
  task: "tactic",
  system: "Name the customer's bargaining tactic.",
  prompt: `Message: "${line}"\nAnswer with one of: ${TACTICS.join(", ")}`,
  input: { line },
  choices: TACTICS,
  fallback: "polite offer",
});
// tactic.choice is always one of TACTICS; tactic.ok says whether the model named it.

// JSON, checked by your own function. It returns the clean value or throws an Error that says
// what is wrong; the message goes back to the model for one more try.
const parsed = await askJson(engine, {
  task: "constraints",
  system: "Fill the form for one chat message. Reply with JSON only.",
  prompt: `Message: "${text}"\nForm: {"day": one of ${DAYS.join("|")}, "part": "morning"|"evening"|"all", "kind": "can"|"cannot"|"prefers"}`,
  input: { text },
  maxOutputTokens: 80,
  check: (value) => checkConstraint(value), // in logic.ts
});
// parsed.value is the checked value, or null after two failures (parsed.problem says why).
```

Calls are queued one at a time and counted; the page frame shows calls and tokens.
`engine.adapter` is a keyhole-harness `ModelAdapter` (counted too), for `askWithHarness` and
`createHarness`. In the scripted engine the harness loop is answered by `brain.turn(view, request)`,
which returns either `{ calls: [{ name, args }] }` or `{ text }`; `view` holds the question, every
tool answer so far and the number of tool rounds. See `test/demos/kit.test.ts` for a full loop.

## The scripted brain

```ts
export const brain: ScriptedBrain = {
  task(request) {
    const input = request.input as { line: string };
    switch (request.task) {
      case "tactic":
        return guessTactic(input.line); // keywords and patterns, from the text itself
      case "banter":
        return banterFor(input);
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
```

Write the brain as an honest stand-in: derive its reply from the input with simple rules, the way
a small model would, and let it be imperfect in a few fixed, realistic places (a digit where none
is allowed, a label off the list, an invented time). Then the visitor sees code catch it. Never let
the brain read the expected answer from the sample data.

## UI pieces

`Panel`, `Badge`, `By` (who produced a value: model or code), `Stat`, `Progress`, `Stream` (text
being written), `Empty`, `CallLog` with `useCallLog()` (every call: what was asked, what came
back, what code did with it). Classes in `kit.css`: `btn`, `btn-primary`, `btn-sm`, `btn-ghost`,
`btn-danger`, `badge-*`, `kit-input`, `kit-textarea`, `kit-field`, `kit-cols`, `kit-stack`,
`kit-row`, `kit-chips`, `kit-chip`, `kit-table`, `kit-scroll`, `kit-stats`, `kit-note`, `mono`.
Colours come from the CSS variables at the top of `kit.css`. Violet marks what the model wrote,
green what code checked, amber what code refused or could not confirm.

## Limits a demo keeps

- No new packages. Imports: `react`, `lucide-react`, `keyhole-harness` and its entry points, the kit.
- No network. No `fetch`, no fonts or images from elsewhere, no analytics.
- A job's request stays small: about 250 tokens in, well under 100 out for labels and forms.
- A long run shows progress and can be stopped (`AbortController`, `isAbort`).
- Whatever is staged or precomputed says so on the page, and `meta.status` is then `"mock"`.
