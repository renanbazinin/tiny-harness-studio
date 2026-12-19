/**
 * Shared UI primitives (src/components/ui) rendered with react-dom/server: roles, ARIA wiring and
 * translated labels in several languages, plus their pure helpers (positioning, roving arrow keys,
 * layer stack), the modal check and the SSR-safe media-query hooks.
 */
import { Copy } from "lucide-react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  computeFloatingPosition,
  Dialog,
  IconButton,
  LanguageMenu,
  Menu,
  nextRovingIndex,
  Popover,
  Spinner,
  Switch,
  tabDomId,
  tabPanelDomId,
  tabPanelProps,
  Tabs,
  type MenuEntry,
  type MenuTriggerProps,
  type PopoverTriggerProps,
} from "../src/components/ui";
import { isInLayerAbove, isTopLayer, openLayerCount, pushLayer } from "../src/components/ui/layers";
import { cx } from "../src/components/ui/utils";
import { NAMESPACES, SUPPORTED_LOCALES, type Locale } from "../src/i18n";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { isModalOpen, type QueryRoot } from "../src/lib/modal";
import { matchesMediaQuery, useHoverNone, useMediaQuery, usePointerCoarse } from "../src/lib/useMediaQuery";

// ---------------------------------------------------------------------------
// Tiny markup helpers
// ---------------------------------------------------------------------------

type Tag = { name: string; attrs: Record<string, string> };

function decode(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Every start tag with its attributes, in document order. */
function tags(html: string): Tag[] {
  const out: Tag[] = [];
  for (const match of html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g)) {
    const attrs: Record<string, string> = {};
    for (const attr of (match[2] ?? "").matchAll(/([^\s=/]+)(?:="([^"]*)")?/g)) {
      const name = attr[1];
      if (name) attrs[name] = decode(attr[2] ?? "");
    }
    out.push({ name: (match[1] ?? "").toLowerCase(), attrs });
  }
  return out;
}

function byRole(html: string, role: string): Tag[] {
  return tags(html).filter((tag) => tag.attrs.role === role);
}

function byId(html: string, id: string | undefined): Tag | undefined {
  return id === undefined ? undefined : tags(html).find((tag) => tag.attrs.id === id);
}

function one<T>(list: readonly T[]): T {
  expect(list).toHaveLength(1);
  const [first] = list;
  if (first === undefined) throw new Error("expected one element");
  return first;
}

function render(node: ReactElement, locale: Locale = "en"): string {
  return renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
}

const noop = (): void => undefined;
const NATIVE_NAMES = ["English", "Русский", "עברית", "العربية"];

let errorSpy: MockInstance;
let warnSpy: MockInstance;
beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  // No React warnings (keys, invalid attributes, server layout effects …).
  expect(errorSpy).not.toHaveBeenCalled();
  expect(warnSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

describe("IconButton", () => {
  it("takes its accessible name and tooltip from the label; the icon is hidden", () => {
    const html = render(<IconButton label="Copy" icon={<Copy size={16} />} />);
    const button = one(tags(html).filter((tag) => tag.name === "button"));
    expect(button.attrs).toMatchObject({
      type: "button",
      "aria-label": "Copy",
      title: "Copy",
      class: "ui-icon-button ui-icon-button--md",
    });
    expect(button.attrs["aria-pressed"]).toBeUndefined();
    expect(html).toContain('<span class="ui-icon-button__icon" aria-hidden="true">');
  });

  it("supports toggle state, size, tone, type and an explicit title", () => {
    const html = render(
      <IconButton label="Think" icon={<Copy />} pressed size="sm" tone="danger" type="submit" title="Think harder" disabled />,
    );
    const button = one(tags(html).filter((tag) => tag.name === "button"));
    expect(button.attrs).toMatchObject({
      type: "submit",
      "aria-label": "Think",
      "aria-pressed": "true",
      title: "Think harder",
      disabled: "",
      class: "ui-icon-button ui-icon-button--sm ui-icon-button--danger",
    });
  });
});

describe("Spinner", () => {
  it("is a status with translated hidden text by default", () => {
    const html = render(<Spinner />);
    one(byRole(html, "status"));
    expect(html).toContain('<span class="ui-visually-hidden">Loading…</span>');
    expect(render(<Spinner />, "he")).toContain("בטעינה…");
    expect(render(<Spinner label="Downloading" size={24} />)).toContain("Downloading");
  });

  it("is hidden from screen readers with an empty label", () => {
    const html = render(<Spinner label="" />);
    expect(byRole(html, "status")).toHaveLength(0);
    expect(tags(html)[0]?.attrs["aria-hidden"]).toBe("true");
    expect(html).not.toContain("ui-visually-hidden");
  });
});

describe("Switch", () => {
  it("is a labelled, described role=switch button", () => {
    const html = render(<Switch checked onChange={noop} label="Show thinking" description="Shows the model's reasoning." />);
    const control = one(byRole(html, "switch"));
    expect(control.name).toBe("button");
    expect(control.attrs).toMatchObject({ type: "button", "aria-checked": "true", class: "ui-switch" });
    const label = byId(html, control.attrs["aria-labelledby"]);
    expect(label?.name).toBe("label");
    expect(label?.attrs.for).toBe(control.attrs.id);
    expect(byId(html, control.attrs["aria-describedby"])?.attrs.class).toBe("ui-switch__description");
    expect(html).toContain("Show thinking");
  });

  it("reflects off / disabled / a given id, without a description", () => {
    const html = render(<Switch checked={false} onChange={noop} label="Harness" disabled id="harness-switch" />);
    const control = one(byRole(html, "switch"));
    expect(control.attrs).toMatchObject({ "aria-checked": "false", id: "harness-switch", disabled: "" });
    expect(control.attrs["aria-describedby"]).toBeUndefined();
  });
});

describe("Tabs", () => {
  const tabs = [
    { id: "device", label: "On this device" },
    { id: "server", label: "Server or API" },
    { id: "demo", label: "Demo", disabled: true },
  ] as const;

  it("renders a tablist with a roving tab stop and panel wiring", () => {
    const html = render(<Tabs ariaLabel="Model source" idPrefix="picker" tabs={tabs} value="server" onChange={noop} fitted />);
    const list = one(byRole(html, "tablist"));
    expect(list.attrs).toMatchObject({
      "aria-label": "Model source",
      "aria-orientation": "horizontal",
      class: "ui-tabs ui-tabs--fitted",
    });
    const tabEls = byRole(html, "tab");
    expect(tabEls.map((tab) => [tab.attrs.id, tab.attrs["aria-selected"], tab.attrs.tabindex])).toEqual([
      ["picker-tab-device", "false", "-1"],
      ["picker-tab-server", "true", "0"],
      ["picker-tab-demo", "false", "-1"],
    ]);
    expect(tabEls.map((tab) => tab.attrs["aria-controls"])).toEqual([
      "picker-panel-device",
      "picker-panel-server",
      "picker-panel-demo",
    ]);
    expect(tabEls[2]?.attrs.disabled).toBe("");
  });

  it("moves the tab stop to the first enabled tab when the selected one is disabled", () => {
    const html = render(<Tabs ariaLabel="Model source" idPrefix="q" tabs={tabs} value="demo" onChange={noop} />);
    expect(byRole(html, "tab").map((tab) => tab.attrs.tabindex)).toEqual(["0", "-1", "-1"]);
  });

  it("builds matching tab and panel ids", () => {
    expect(tabDomId("p", "x")).toBe("p-tab-x");
    expect(tabPanelDomId("p", "x")).toBe("p-panel-x");
    expect(tabPanelProps("picker", "server")).toEqual({
      role: "tabpanel",
      id: "picker-panel-server",
      "aria-labelledby": "picker-tab-server",
      tabIndex: 0,
    });
  });
});

describe("Dialog", () => {
  it("renders nothing while closed", () => {
    expect(render(<Dialog open={false} onClose={noop} title="Settings" />)).toBe("");
  });

  it("is a labelled, described modal dialog with a translated close button and a footer", () => {
    const html = render(
      <Dialog
        open
        onClose={noop}
        title="Settings"
        description="Change how the app works."
        size="lg"
        footer={<button type="button">Done</button>}
      >
        <p>Body</p>
      </Dialog>,
    );
    const dialog = one(byRole(html, "dialog"));
    expect(dialog.attrs).toMatchObject({ "aria-modal": "true", tabindex: "-1", class: "ui-dialog ui-dialog--lg" });
    expect(byId(html, dialog.attrs["aria-labelledby"])?.name).toBe("h2");
    expect(html).toContain(">Settings</h2>");
    expect(byId(html, dialog.attrs["aria-describedby"])?.attrs.class).toBe("ui-dialog__description");
    const close = one(tags(html).filter((tag) => tag.attrs.class?.includes("ui-dialog__close")));
    expect(close.attrs).toMatchObject({ type: "button", "aria-label": "Close" });
    expect(html).toContain('<div class="ui-dialog__body"><p>Body</p></div>');
    expect(html).toContain('<div class="ui-dialog__footer"><button type="button">Done</button></div>');
    const backdrop = one(tags(html).filter((tag) => tag.attrs.class === "ui-dialog-backdrop"));
    expect(backdrop.attrs["aria-hidden"]).toBe("true");
    expect(one(tags(html).filter((tag) => tag.attrs.class === "ui-dialog-root")).attrs["data-ui-layer"]).toBeTruthy();
  });

  it("translates the close button and can hide the title visually", () => {
    const html = render(
      <Dialog open onClose={noop} title="הגדרות" hideTitle>
        <p>גוף</p>
      </Dialog>,
      "he",
    );
    const dialog = one(byRole(html, "dialog"));
    expect(dialog.attrs["aria-describedby"]).toBeUndefined();
    expect(dialog.attrs.class).toBe("ui-dialog ui-dialog--md");
    expect(byId(html, dialog.attrs["aria-labelledby"])?.attrs.class).toBe("ui-dialog__title ui-visually-hidden");
    expect(html).toContain("ui-dialog__header--bare");
    expect(tags(html).find((tag) => tag.attrs.class?.includes("ui-dialog__close"))?.attrs["aria-label"]).toBe("סגירה");
  });
});

describe("Menu", () => {
  const items: MenuEntry[] = [
    { id: "rename", label: "Rename", onSelect: noop },
    { id: "export", label: "Export", onSelect: noop, disabled: true },
    "separator",
    { id: "delete", label: "Delete", onSelect: noop, danger: true },
  ];
  const trigger = (props: MenuTriggerProps) => (
    <button {...props} type="button">
      More
    </button>
  );

  it("renders only a collapsed menu button while closed", () => {
    const html = render(<Menu label="Chat actions" items={items} trigger={trigger} />);
    const button = one(tags(html).filter((tag) => tag.name === "button"));
    expect(button.attrs).toMatchObject({ "aria-haspopup": "menu", "aria-expanded": "false" });
    expect(button.attrs["aria-controls"]).toBeUndefined();
    expect(byRole(html, "menu")).toHaveLength(0);
  });

  it("renders a labelled menu with items, a separator, disabled and danger items when open", () => {
    const html = render(<Menu label="Chat actions" items={items} trigger={trigger} defaultOpen />);
    const menu = one(byRole(html, "menu"));
    expect(menu.attrs).toMatchObject({ "aria-label": "Chat actions", tabindex: "-1" });
    expect(menu.attrs["data-ui-layer"]).toBeTruthy();
    const button = tags(html).find((tag) => tag.attrs["aria-haspopup"] === "menu");
    expect(button?.attrs["aria-expanded"]).toBe("true");
    expect(button?.attrs["aria-controls"]).toBe(menu.attrs.id);
    const entries = byRole(html, "menuitem");
    expect(entries).toHaveLength(3);
    expect(entries.every((entry) => entry.attrs.tabindex === "-1" && entry.name === "button")).toBe(true);
    expect(entries[1]?.attrs["aria-disabled"]).toBe("true");
    expect(entries[0]?.attrs["aria-disabled"]).toBeUndefined();
    expect(entries[2]?.attrs.class).toBe("ui-menu__item ui-menu__item--danger");
    one(byRole(html, "separator"));
    expect(byRole(html, "menuitemradio")).toHaveLength(0);
  });
});

describe("Popover", () => {
  const trigger = (props: PopoverTriggerProps) => (
    <button {...props} type="button">
      Details
    </button>
  );

  it("renders a collapsed dialog button while closed", () => {
    const html = render(
      <Popover label="Reply details" trigger={trigger}>
        Body
      </Popover>,
    );
    const button = one(tags(html).filter((tag) => tag.name === "button"));
    expect(button.attrs).toMatchObject({ "aria-haspopup": "dialog", "aria-expanded": "false" });
    expect(byRole(html, "dialog")).toHaveLength(0);
  });

  it("renders a labelled non-modal panel; render-function children get close()", () => {
    const html = render(
      <Popover label="Reply details" trigger={trigger} defaultOpen>
        {({ close }) => (
          <button type="button" onClick={close}>
            Copy
          </button>
        )}
      </Popover>,
    );
    const panel = one(byRole(html, "dialog"));
    expect(panel.attrs).toMatchObject({ "aria-label": "Reply details", tabindex: "-1", class: "ui-floating ui-popover" });
    expect(panel.attrs["aria-modal"]).toBeUndefined();
    expect(html).toContain(">Copy</button>");
    const button = tags(html).find((tag) => tag.attrs["aria-haspopup"] === "dialog");
    expect(button?.attrs["aria-expanded"]).toBe("true");
    expect(button?.attrs["aria-controls"]).toBe(panel.attrs.id);
  });
});

describe("LanguageMenu", () => {
  it("lists the four languages by native name, with lang, direction and the current one checked", () => {
    const html = render(<LanguageMenu defaultOpen />);
    const menu = one(byRole(html, "menu"));
    expect(menu.attrs["aria-label"]).toBe("Language");
    const entries = byRole(html, "menuitemradio");
    expect(entries.map((entry) => entry.attrs.lang)).toEqual(["en", "ru", "he", "ar"]);
    expect(entries.map((entry) => entry.attrs["aria-checked"])).toEqual(["true", "false", "false", "false"]);
    expect(html).toContain('<span class="ui-menu__label" dir="ltr">English</span>');
    expect(html).toContain('<span class="ui-menu__label" dir="ltr">Русский</span>');
    expect(html).toContain('<span class="ui-menu__label" dir="rtl">עברית</span>');
    expect(html).toContain('<span class="ui-menu__label" dir="rtl">العربية</span>');
    const button = tags(html).find((tag) => tag.attrs["aria-haspopup"] === "menu");
    expect(button?.attrs).toMatchObject({ "aria-label": "Language: English", title: "Language: English", class: "ui-lang-trigger" });
  });

  it("shows the same native names in every UI language and checks the current one", () => {
    SUPPORTED_LOCALES.forEach((locale, index) => {
      const html = render(<LanguageMenu defaultOpen />, locale);
      for (const name of NATIVE_NAMES) expect(html, locale).toContain(name);
      const checked = byRole(html, "menuitemradio").map((entry) => entry.attrs["aria-checked"] === "true");
      expect(checked.indexOf(true), locale).toBe(index);
    });
    const he = render(<LanguageMenu />, "he");
    expect(tags(he).find((tag) => tag.attrs["aria-haspopup"] === "menu")?.attrs["aria-label"]).toBe("שפה: עברית");
    expect(byRole(he, "menu")).toHaveLength(0);
  });

  it("has a compact globe-only variant", () => {
    const html = render(<LanguageMenu compact />, "ru");
    const button = one(tags(html).filter((tag) => tag.name === "button"));
    expect(button.attrs).toMatchObject({
      "aria-haspopup": "menu",
      "aria-label": "Язык: Русский",
      class: "ui-icon-button ui-icon-button--md",
    });
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

describe("computeFloatingPosition", () => {
  const viewport = { width: 1000, height: 800 };
  const anchor = { top: 100, bottom: 132, left: 200, right: 300 };
  const size = { width: 180, height: 200 };

  it("places the layer below, aligned to the trigger's inline start (LTR)", () => {
    expect(computeFloatingPosition({ anchor, size, viewport, align: "start", rtl: false })).toEqual({
      inlineStart: 200,
      top: 138,
      placement: "below",
      maxHeight: 654,
    });
    expect(computeFloatingPosition({ anchor, size, viewport, align: "end", rtl: false }).inlineStart).toBe(120);
  });

  it("mirrors the alignment in RTL (inline start is measured from the right edge)", () => {
    // start in RTL: right edges line up (1000 - 300).
    expect(computeFloatingPosition({ anchor, size, viewport, align: "start", rtl: true }).inlineStart).toBe(700);
    // end in RTL: left edges line up (1000 - (200 + 180)).
    expect(computeFloatingPosition({ anchor, size, viewport, align: "end", rtl: true }).inlineStart).toBe(620);
  });

  it("stays inside the viewport and flips above when there is more room there", () => {
    const nearEdge = { top: 100, bottom: 132, left: 950, right: 990 };
    expect(computeFloatingPosition({ anchor: nearEdge, size, viewport, align: "start", rtl: false }).inlineStart).toBe(812);
    const low = computeFloatingPosition({
      anchor: { top: 700, bottom: 732, left: 10, right: 60 },
      size,
      viewport,
      align: "start",
      rtl: false,
    });
    expect(low).toEqual({ inlineStart: 10, top: 494, placement: "above", maxHeight: 686 });
  });
});

describe("nextRovingIndex", () => {
  it("follows the visual direction and wraps", () => {
    expect(nextRovingIndex(0, 3, "ArrowRight", false)).toBe(1);
    expect(nextRovingIndex(2, 3, "ArrowRight", false)).toBe(0);
    expect(nextRovingIndex(0, 3, "ArrowLeft", false)).toBe(2);
    expect(nextRovingIndex(0, 3, "ArrowLeft", true)).toBe(1);
    expect(nextRovingIndex(0, 3, "ArrowRight", true)).toBe(2);
  });

  it("jumps with Home / End, starts from the ends with nothing focused, ignores other keys", () => {
    expect(nextRovingIndex(1, 3, "Home", false)).toBe(0);
    expect(nextRovingIndex(1, 3, "End", true)).toBe(2);
    expect(nextRovingIndex(-1, 3, "ArrowRight", false)).toBe(0);
    expect(nextRovingIndex(-1, 3, "ArrowLeft", false)).toBe(2);
    expect(nextRovingIndex(1, 3, "ArrowDown", false)).toBeNull();
    expect(nextRovingIndex(0, 0, "ArrowRight", false)).toBeNull();
  });
});

describe("layer stack", () => {
  it("tracks the topmost open layer", () => {
    const removeDialog = pushLayer("dialog-1");
    const removeMenu = pushLayer("menu-1");
    expect(openLayerCount()).toBe(2);
    expect(isTopLayer("menu-1")).toBe(true);
    expect(isTopLayer("dialog-1")).toBe(false);
    removeMenu();
    removeMenu();
    expect(isTopLayer("dialog-1")).toBe(true);
    removeDialog();
    expect(openLayerCount()).toBe(0);
    expect(isInLayerAbove(null, "dialog-1")).toBe(false);
  });
});

describe("isModalOpen", () => {
  it("is false without a DOM and checks for aria-modal", () => {
    expect(isModalOpen()).toBe(false);
    expect(isModalOpen(null)).toBe(false);
    const html = render(<Dialog open onClose={noop} title="Settings" />);
    const fake = {
      querySelector: (selector: string) => (selector === '[aria-modal="true"]' && html.includes('aria-modal="true"') ? {} : null),
    } as unknown as QueryRoot;
    expect(isModalOpen(fake)).toBe(true);
    const empty = { querySelector: () => null } as unknown as QueryRoot;
    expect(isModalOpen(empty)).toBe(false);
    const broken = {
      querySelector: () => {
        throw new Error("bad selector");
      },
    } as unknown as QueryRoot;
    expect(isModalOpen(broken)).toBe(false);
  });
});

describe("media queries", () => {
  it("report false on the server", () => {
    function Probe() {
      const wide = useMediaQuery("(min-width: 1px)");
      const coarse = usePointerCoarse();
      const hoverNone = useHoverNone();
      return <p>{`${wide} ${coarse} ${hoverNone}`}</p>;
    }
    expect(render(<Probe />)).toBe("<p>false false false</p>");
    expect(matchesMediaQuery("(pointer: coarse)")).toBe(false);
  });
});

describe("cx", () => {
  it("joins truthy class names", () => {
    expect(cx("a", false, null, undefined, "", "b")).toBe("a b");
  });
});

describe("i18n wiring", () => {
  it("registers the ui namespace and the feature namespaces", () => {
    const names = Object.keys(NAMESPACES);
    for (const name of ["ui", "markdown", "message", "thinking", "tools", "model", "settings", "chat", "composer", "sidebar", "nerd"]) {
      expect(names).toContain(name);
    }
    for (const locale of SUPPORTED_LOCALES) {
      expect(NAMESPACES.ui[locale]["ui.language.trigger"], locale).toContain("{language}");
    }
  });
});

/** Node's fs, typed just enough to read a stylesheet (Vite's `?raw` returns "" for CSS under vitest). */
type ReadFile = { readFileSync(path: URL, encoding: "utf8"): string };
const nodeFs = (globalThis as unknown as { process: { getBuiltinModule(id: "node:fs"): ReadFile } }).process.getBuiltinModule(
  "node:fs",
);

describe("ui.css colors", () => {
  const uiCss = nodeFs.readFileSync(new URL("../src/components/ui/ui.css", import.meta.url), "utf8");
  const themeCss = nodeFs.readFileSync(new URL("../demos/kit/theme.css", import.meta.url), "utf8");
  const [dark, light] = themeCss.split(':root[data-theme="light"]');

  /** A theme token from the shared palette. */
  const token = (name: string, appCss: string): string => {
    const match = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})\\b`, "i").exec(appCss);
    if (!match) throw new Error(`no --${name} in styles.css`);
    return match[1]!;
  };
  /** A color value as `#rrggbb`, resolving `var(--name)`. */
  const resolve = (value: string, appCss: string): string => {
    const variable = /^var\(--([\w-]+)\)$/.exec(value.trim());
    return variable ? token(variable[1]!, appCss) : value.trim();
  };
  /** WCAG 2 relative luminance of `#rrggbb`. */
  const luminance = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string): number => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light! + 0.05) / (dark! + 0.05);
  };

  // var(--rose) text on the focused item's --surface-3 used to be 4.28:1.
  it("keeps danger menu items at WCAG AA contrast on the menu and on the focused item", () => {
    const start = uiCss.indexOf(".ui-menu__item--danger,");
    expect(start).toBeGreaterThanOrEqual(0);
    const rule = uiCss.slice(start, uiCss.indexOf("}", start));
    const color = /\bcolor:\s*([^;]+);/.exec(rule)?.[1];
    expect(color).toBeDefined();
    for (const css of [dark!, light!]) {
      for (const surface of ["surface-2", "surface-3"]) {
        expect(contrast(resolve(color!, css), token(surface, css)), surface).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
