/**
 * Settings → Guide while its text is fetched (the guide is a file per language, loaded when the
 * tab is opened): "Loading…" until it arrives, then the guide; an error with Retry when it can't
 * be fetched, and Retry fetches it again; a guide that was loaded before is there at once; after a
 * change of language the new language's guide, never the old one in between. Rendered with
 * react-dom/client into the fake DOM of test/helpers/fakeDom.ts. The loader and the Markdown
 * renderer are stand-ins here: test/guide.test.tsx covers the real ones.
 */
import type { JSX } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsGuide } from "../src/components/settings/SettingsModal";
import { createTranslator, useI18n, type Locale } from "../src/i18n";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { all, buttonNamed, click, hasButton, inAct, mount, useFakeDom, type FakeElement } from "./helpers/fakeDom";

type Request = { locale: string; resolve: (text: string) => void; reject: (error: Error) => void };

const loader = vi.hoisted(() => ({
  texts: new Map<string, string>(),
  requests: [] as Request[],
}));

vi.mock("../src/components/settings/guide", () => ({
  guideText: (locale: string): string | null => loader.texts.get(locale) ?? null,
  loadGuide: (locale: string): Promise<string> => {
    const known = loader.texts.get(locale);
    if (known !== undefined) return Promise.resolve(known);
    return new Promise<string>((resolve, reject) => {
      loader.requests.push({
        locale,
        resolve: (text) => {
          loader.texts.set(locale, text);
          resolve(text);
        },
        reject,
      });
    });
  },
}));

vi.mock("../src/components/markdown/Markdown", () => ({
  Markdown: (props: { text: string }): JSX.Element => <div className="md">{props.text}</div>,
  preloadMarkdownExtras: (): Promise<void> => Promise.resolve(),
}));

useFakeDom();

beforeEach(() => {
  loader.texts.clear();
  loader.requests.length = 0;
});

const t = createTranslator("en");

const withRole = (role: string): FakeElement[] => all().filter((element) => element.getAttribute("role") === role);
const guides = (): FakeElement[] => all().filter((element) => element.getAttribute("class") === "st-guide");

/** The fetch the tab is waiting for (the latest one). */
function request(): Request {
  const last = loader.requests.at(-1);
  if (!last) throw new Error("the guide was not asked for");
  return last;
}

/** What the tab shows: "loading", "failed", or the guide's language and text. */
function shown(): string {
  const [guide] = guides();
  if (guide) return `${guide.getAttribute("lang")}: ${guide.textContent}`;
  if (withRole("alert").length > 0) return "failed";
  if (withRole("status").length > 0) return "loading";
  return "nothing";
}

function SwitchTo({ locale }: { locale: Locale }): JSX.Element {
  const { setLocale } = useI18n();
  return (
    <button type="button" onClick={() => setLocale(locale)}>
      {`to ${locale}`}
    </button>
  );
}

describe("Settings → Guide while it loads", () => {
  it("says it is loading, then shows the guide", async () => {
    await mount(<SettingsGuide />);
    expect(shown()).toBe("loading");
    expect(withRole("status").map((element) => element.textContent)).toEqual([t("common.loading")]);
    expect(loader.requests.map((r) => r.locale)).toEqual(["en"]);

    await inAct(() => request().resolve("# Guide"));
    expect(shown()).toBe("en: # Guide");
    expect(withRole("status")).toEqual([]);
  });

  it("shows a guide that was loaded before at once", async () => {
    loader.texts.set("en", "# Guide");
    await mount(<SettingsGuide />);
    expect(shown()).toBe("en: # Guide");
    expect(loader.requests).toEqual([]);
  });

  it("a failed load says so and offers Retry, which loads it again", async () => {
    await mount(<SettingsGuide />);
    await inAct(() => request().reject(new Error("offline")));
    expect(shown()).toBe("failed");
    expect(withRole("alert").map((element) => element.textContent)).toEqual([t("settings.guide.loadFailed")]);
    expect(loader.requests).toHaveLength(1);

    await click(buttonNamed(t("common.retry")));
    expect(shown()).toBe("loading");
    expect(hasButton(t("common.retry"))).toBe(false);
    expect(loader.requests).toHaveLength(2);

    // A second failure offers Retry again.
    await inAct(() => request().reject(new Error("offline")));
    expect(shown()).toBe("failed");
    await click(buttonNamed(t("common.retry")));
    expect(loader.requests).toHaveLength(3);

    await inAct(() => request().resolve("# Guide"));
    expect(shown()).toBe("en: # Guide");
    expect(hasButton(t("common.retry"))).toBe(false);
  });

  it("after a change of language shows the new language's guide, not the old one meanwhile", async () => {
    loader.texts.set("en", "# Guide");
    await mount(
      <I18nProvider initialLocale="en">
        <SwitchTo locale="he" />
        <SettingsGuide />
      </I18nProvider>,
    );
    expect(shown()).toBe("en: # Guide");

    await click(buttonNamed("to he"));
    expect(shown()).toBe("loading");
    expect(withRole("status").map((element) => element.textContent)).toEqual([createTranslator("he")("common.loading")]);
    expect(loader.requests.map((r) => r.locale)).toEqual(["he"]);

    await inAct(() => request().resolve("# מדריך"));
    expect(shown()).toBe("he: # מדריך");
  });

  it("an answer for the language the user left is not shown", async () => {
    await mount(
      <I18nProvider initialLocale="en">
        <SwitchTo locale="ru" />
        <SettingsGuide />
      </I18nProvider>,
    );
    const english = request();
    await click(buttonNamed("to ru"));
    expect(loader.requests.map((r) => r.locale)).toEqual(["en", "ru"]);

    // English fails after the user moved on: no error, still waiting for Russian.
    await inAct(() => english.reject(new Error("offline")));
    expect(shown()).toBe("loading");

    await inAct(() => request().resolve("# Справка"));
    expect(shown()).toBe("ru: # Справка");
  });
});
