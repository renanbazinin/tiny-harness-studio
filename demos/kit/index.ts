/** Everything a demo imports: `import { … } from "../kit/index.js"`. */
export {
  createModelEngine,
  createScriptedEngine,
  estimateRequestTokens,
  isAbort,
  streamOut,
  type Engine,
  type EngineKind,
  type EngineStats,
  type ScriptedBrain,
  type ScriptedTurn,
  type TaskRequest,
  type TaskResult,
  type TurnView,
} from "./engine.js";
export {
  askChoice,
  askJson,
  clip,
  firstJsonSpan,
  forEachSerial,
  parseJson,
  pickChoice,
  type ChoiceOutcome,
  type JsonOutcome,
} from "./parse.js";
export { EngineProvider, useDemoEngine, useEngineApi, useEngineStats } from "./EngineContext.js";
export { EngineBar, EngineMeter, privacyLine } from "./EngineBar.js";
export { DemoShell } from "./DemoShell.js";
export { AUDIENCE_LABEL, type Audience, type DemoMeta } from "./meta.js";
export {
  Badge,
  By,
  CallLog,
  Empty,
  Panel,
  Progress,
  Stat,
  Stream,
  useCallLog,
  type BadgeTone,
  type CallEntry,
} from "./ui.js";
