import type { OpenAiProviderPresetId } from "../adapters";
import { DEFAULT_BROWSER_BUDGET } from "../harness/budget";
import type { CitationReport, ToolStepRecord } from "../harness/types";

export type UiMode = "minimal" | "nerd";

export type ModelBackendTab = "demo" | "webgpu" | "openai";

export type OpenAiUiConfig = {
  presetId: OpenAiProviderPresetId;
  baseUrl: string;
  model: string;
  apiKey: string;
};

export type CustomToolSpec = {
  id: string;
  name: string;
  description: string;
  argName: string;
  argDescription: string;
  code: string;
  enabled: boolean;
};

export type HarnessUiConfig = {
  // Essential settings (shown in Minimalist Settings modal & Nerd Mode)
  inlineTokens: number;
  contextTokens: number;
  jsSandboxEnabled: boolean;
  showThinking: boolean;
  bypassHarness: boolean;

  // Nerd Mode advanced tweaks
  maxTurns: number;
  keepFullRounds: number;
  toolResultCharacters: number;
  reservedTokens: number;
  callsPerTurn: number;
  wholeDocumentAnalysis: boolean;
  customSystemPrompt: string;
};

export const DEFAULT_HARNESS_UI_CONFIG: HarnessUiConfig = {
  inlineTokens: DEFAULT_BROWSER_BUDGET.inlineTokens,
  contextTokens: DEFAULT_BROWSER_BUDGET.contextTokens,
  jsSandboxEnabled: true,
  showThinking: true,
  bypassHarness: false,
  maxTurns: 8,
  keepFullRounds: 2,
  toolResultCharacters: DEFAULT_BROWSER_BUDGET.toolResultCharacters,
  reservedTokens: DEFAULT_BROWSER_BUDGET.reservedTokens,
  callsPerTurn: 8,
  wholeDocumentAnalysis: true,
  customSystemPrompt: "",
};

export type ChatUiMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  thinking?: string;
  isThinking?: boolean;
  streaming?: boolean;
  toolSteps?: ToolStepRecord[];
  citations?: CitationReport;
  error?: string;
  bypassed?: boolean;
  savingsPercent?: number;
  finalSentTokens?: number;
  rawDocumentsTokens?: number;
};

export const CUSTOM_TOOL_TEMPLATES: ReadonlyArray<Omit<CustomToolSpec, "id" | "enabled">> = [
  {
    name: "calc_expression",
    description: "Safely evaluate a JavaScript math or date calculation expression and return the value.",
    argName: "expression",
    argDescription: "Math expression or short JS calculation using `input`, e.g. '(3577100 / 1220).toFixed(2)'.",
    code: [
      "const expr = String(input ?? '').trim();",
      "if (!expr) throw new Error('expression is required');",
      "// Evaluate pure arithmetic or JSON expressions safely inside the worker",
      "const fn = new Function('return (' + expr + ')');",
      "return { expression: expr, value: fn() };",
    ].join("\n"),
  },
  {
    name: "extract_emails_urls",
    description: "Extract unique email addresses, IPv4 addresses, and URLs from a text snippet.",
    argName: "text",
    argDescription: "Text snippet to scan for emails, IPs, and URLs.",
    code: [
      "const src = String(input ?? '');",
      "const emails = [...new Set(src.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}/g) ?? [])];",
      "const urls = [...new Set(src.match(/https?:\\/\\/[^\\s)\"'>]+/g) ?? [])];",
      "const ips = [...new Set(src.match(/\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b/g) ?? [])];",
      "return { emails, urls, ips };",
    ].join("\n"),
  },
];
