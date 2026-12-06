// Web access (Settings → Chat): the stored setting, the plugin each mode builds, the question asked
// before a page is fetched, and the settings field. The network is a stubbed global fetch.
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askWithHarness, MemoryDocumentStore, type ModelAdapter, type ModelRequest, type ToolResult } from "keyhole-harness";
import { UrlApprovalDialog } from "../src/components/UrlApprovalDialog";
import { SettingsChat } from "../src/components/settings/SettingsModal";
import { mergeConfig, readStoredWebKeys } from "../src/hooks/studioLogic";
import { I18nProvider } from "../src/i18n";
import { askUrlApproval, webAccessPlugin, type PendingApproval, type UrlApprovalRequest } from "../src/lib/webAccess";
import { DEFAULT_HARNESS_UI_CONFIG, type WebAccessMode, type WebSearchKeys } from "../src/state/types";
import { mockStudioState } from "./helpers/mockStudioState";

const PAGE = "https://example.org/page";
const NO_KEYS: WebSearchKeys = { tavily: "", exa: "" };

/** Records every request and answers like the services do. */
function stubNetwork(): Array<{ url: string; init?: RequestInit }> {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, init });
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url.startsWith("https://api.tavily.com/")) return json({ results: [] });
    if (url.startsWith("https://r.jina.ai/")) return new Response("Varrow Point light, first lit in 1847.", { headers: { "content-type": "text/plain" } });
    if (url === PAGE) return new Response("Direct page text.", { headers: { "content-type": "text/plain" } });
    return json({});
  });
  return requests;
}

/** Asks the model's one round of calls, then answers; returns the results the model got. */
async function runCalls(mode: WebAccessMode, keys: WebSearchKeys, approve: (url: string) => boolean | Promise<boolean>) {
  const plugin = webAccessPlugin(mode, keys, approve, 1600);
  let requests = 0;
  let answers: ToolResult[] = [];
  const model: ModelAdapter = {
    id: "scripted",
    capabilities: { contextTokens: 4096, supportsTools: true },
    async send(req: ModelRequest) {
      requests += 1;
      if (requests === 1) {
        return {
          text: "",
          calls: [
            { id: "1", name: "web_search", args: { query: "Varrow Point" } },
            { id: "2", name: "web_fetch", args: { url: PAGE } },
          ],
        };
      }
      const round = req.messages.find((m) => m.role === "tools");
      answers = round && round.role === "tools" ? round.answers.map((a) => a.result) : [];
      return { text: "Done.", calls: [] };
    },
  };
  await askWithHarness({
    store: new MemoryDocumentStore(),
    model,
    documentIds: [],
    messages: [{ role: "user", text: "When was Varrow Point first lit?" }],
    ...(plugin ? { plugins: [plugin] } : {}),
  });
  return answers;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("web access setting", () => {
  it("keeps only known modes from storage or an imported file, and the keys as strings", () => {
    expect(DEFAULT_HARNESS_UI_CONFIG.webAccess).toBe("off");
    expect(mergeConfig(DEFAULT_HARNESS_UI_CONFIG, { webAccess: "exa" }).webAccess).toBe("exa");
    expect(mergeConfig(DEFAULT_HARNESS_UI_CONFIG, { webAccess: "proxy" })).toBe(DEFAULT_HARNESS_UI_CONFIG);
    expect(readStoredWebKeys({ tavily: "k", exa: 3 })).toEqual({ tavily: "k", exa: "" });
    expect(readStoredWebKeys("junk")).toEqual(NO_KEYS);
  });
});

describe("web access plugin", () => {
  it("is not built when web access is off", () => {
    expect(webAccessPlugin("off", { tavily: "k", exa: "k" }, () => true, 1600)).toBeNull();
  });

  it("keyless: searches the public sources, and fetches nothing the user denied", async () => {
    const requests = stubNetwork();
    const asked: string[] = [];
    const [search, page] = await runCalls("keyless", NO_KEYS, (url) => {
      asked.push(url);
      return false;
    });
    const hosts = new Set(requests.map((r) => new URL(r.url).hostname));
    expect(hosts).toEqual(new Set(["en.wikipedia.org", "hn.algolia.com", "api.github.com"]));
    expect(search?.results).toEqual([]);
    expect(asked).toEqual([PAGE]);
    expect(String(page?.error)).toMatch(/did not approve/);
    expect(requests.some((r) => r.url === PAGE)).toBe(false);
  });

  it("keyless: the browser fetches an approved page itself", async () => {
    const requests = stubNetwork();
    const [, page] = await runCalls("keyless", NO_KEYS, () => true);
    expect(requests.some((r) => r.url === PAGE && r.init?.credentials === "omit")).toBe(true);
    expect(page).toMatchObject({ untrusted: true, text: "Direct page text." });
  });

  it("with a key: searches Tavily with it and reads pages through Jina Reader", async () => {
    const requests = stubNetwork();
    const [, page] = await runCalls("tavily", { tavily: " tvly-test ", exa: "" }, () => true);
    const tavily = requests.find((r) => r.url === "https://api.tavily.com/search");
    expect(new Headers(tavily?.init?.headers).get("authorization")).toBe("Bearer tvly-test");
    expect(requests.some((r) => r.url === `https://r.jina.ai/${PAGE}`)).toBe(true);
    expect(requests.some((r) => r.url === PAGE)).toBe(false);
    expect(String(page?.text)).toContain("1847");
  });

  it("a key mode without its key searches the public sources instead", async () => {
    const requests = stubNetwork();
    await runCalls("exa", { tavily: "k", exa: "  " }, () => false);
    const hosts = new Set(requests.map((r) => new URL(r.url).hostname));
    expect(hosts).toEqual(new Set(["en.wikipedia.org", "hn.algolia.com", "api.github.com"]));
  });
});

describe("asking before a page is fetched", () => {
  const REQUEST: UrlApprovalRequest = { url: PAGE, reader: "browser" };

  it("shows the question, settles with the answer and hides it", async () => {
    const pending: PendingApproval = { current: null };
    const shown: Array<UrlApprovalRequest | null> = [];
    const answer = askUrlApproval(REQUEST, new AbortController().signal, pending, (r) => shown.push(r));
    expect(shown).toEqual([REQUEST]);
    pending.current?.(true);
    await expect(answer).resolves.toBe(true);
    expect(shown).toEqual([REQUEST, null]);
    expect(pending.current).toBeNull();
  });

  it("denies when the reply stops, and never asks once it has stopped", async () => {
    const pending: PendingApproval = { current: null };
    const shown: Array<UrlApprovalRequest | null> = [];
    const controller = new AbortController();
    const answer = askUrlApproval(REQUEST, controller.signal, pending, (r) => shown.push(r));
    controller.abort();
    await expect(answer).resolves.toBe(false);
    expect(shown).toEqual([REQUEST, null]);
    await expect(askUrlApproval(REQUEST, controller.signal, pending, (r) => shown.push(r))).resolves.toBe(false);
    expect(shown).toHaveLength(2);
  });

  it("denies a question that a newer one replaces", async () => {
    const pending: PendingApproval = { current: null };
    const signal = new AbortController().signal;
    const first = askUrlApproval(REQUEST, signal, pending, () => undefined);
    const second = askUrlApproval({ url: "https://example.org/2", reader: "jina" }, signal, pending, () => undefined);
    await expect(first).resolves.toBe(false);
    pending.current?.(true);
    await expect(second).resolves.toBe(true);
  });
});

function render(node: ReactNode, locale: "en" | "he" = "en"): string {
  return renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
}

describe("web access UI", () => {
  it("offers the four modes, and a session-only key field for a key mode", () => {
    const off = render(<SettingsChat studio={mockStudioState()} onClose={() => undefined} />);
    expect(off).toContain("Web access");
    for (const mode of ["off", "keyless", "tavily", "exa"]) expect(off).toContain(`value="${mode}"`);
    expect(off).not.toContain('type="password"');

    const studio = mockStudioState({ config: { ...DEFAULT_HARNESS_UI_CONFIG, webAccess: "tavily" } });
    const tavily = render(<SettingsChat studio={studio} onClose={() => undefined} />);
    expect(tavily).toContain("Tavily API key");
    expect(tavily).toContain('type="password"');
    expect(tavily).toContain("Kept only for this browser session.");
    expect(tavily).toContain("Jina Reader");
  });

  it("shows the whole address to approve, and who fetches it", () => {
    expect(render(<UrlApprovalDialog studio={mockStudioState()} />)).toBe("");
    const url = `${PAGE}?q=${"x".repeat(300)}`;
    const html = render(<UrlApprovalDialog studio={mockStudioState({ urlApproval: { url, reader: "jina" } })} />);
    expect(html).toContain(url);
    expect(html).toContain("Jina Reader fetches it for you and sees the address.");
    expect(html).toMatch(/Deny[\s\S]*Allow/);
    const browser = render(<UrlApprovalDialog studio={mockStudioState({ urlApproval: { url, reader: "browser" } })} />, "he");
    expect(browser).toContain("הדפדפן יביא אותו ישירות");
  });
});
