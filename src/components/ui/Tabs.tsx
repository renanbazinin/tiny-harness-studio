import { useRef, type JSX, type KeyboardEvent, type ReactNode } from "react";
import { nextRovingIndex } from "./roving";
import { cx, isRtl } from "./utils";
import "./ui.css";

export type TabItem<T extends string = string> = {
  id: T;
  /** Translated tab label. */
  label: ReactNode;
  disabled?: boolean;
};

export type TabsProps<T extends string = string> = {
  tabs: ReadonlyArray<TabItem<T>>;
  /** Id of the selected tab. */
  value: T;
  onChange: (id: T) => void;
  /** Translated accessible name of the tab list. */
  ariaLabel: string;
  /** Stable, unique prefix for the tab and panel ids (e.g. from `useId()`). */
  idPrefix: string;
  /** Stretch the tabs to fill the row (equal widths). */
  fitted?: boolean;
  className?: string;
};

/** Attributes of a tab panel (spread on the element that shows the selected tab's content). */
export type TabPanelProps = {
  role: "tabpanel";
  id: string;
  "aria-labelledby": string;
  tabIndex: 0;
};

/** DOM id of tab `id`. */
export function tabDomId(idPrefix: string, id: string): string {
  return `${idPrefix}-tab-${id}`;
}

/** DOM id of the panel of tab `id`. */
export function tabPanelDomId(idPrefix: string, id: string): string {
  return `${idPrefix}-panel-${id}`;
}

/**
 * Props for the panel of tab `id`: `<div {...tabPanelProps(prefix, "device")}>…</div>`. Render
 * only the selected panel (or hide the others with `hidden`).
 */
export function tabPanelProps(idPrefix: string, id: string): TabPanelProps {
  return { role: "tabpanel", id: tabPanelDomId(idPrefix, id), "aria-labelledby": tabDomId(idPrefix, id), tabIndex: 0 };
}

/**
 * Segmented tab list with a roving tabindex: Tab enters on the selected tab, ArrowLeft / ArrowRight
 * (mirrored in RTL), Home and End move and select (automatic activation).
 *
 * ```tsx
 * const prefix = useId();
 * <Tabs ariaLabel={t("model.pickerTitle")} idPrefix={prefix} value={tab} onChange={setTab}
 *   tabs={[{ id: "device", label: t("common.onThisDevice") }, { id: "server", label: … }]} />
 * <div {...tabPanelProps(prefix, tab)}>…</div>
 * ```
 */
export function Tabs<T extends string>({ tabs, value, onChange, ariaLabel, idPrefix, fitted = false, className }: TabsProps<T>): JSX.Element {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const enabled = tabs.filter((tab) => !tab.disabled);
  const focusableId = enabled.some((tab) => tab.id === value) ? value : enabled[0]?.id;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const focusedId = (event.target as HTMLElement).getAttribute("data-tab-id");
    const index = enabled.findIndex((tab) => tab.id === focusedId);
    const next = nextRovingIndex(index, enabled.length, event.key, isRtl(event.currentTarget));
    if (next === null) return;
    const tab = enabled[next];
    if (!tab) return;
    event.preventDefault();
    buttons.current.get(tab.id)?.focus();
    if (tab.id !== value) onChange(tab.id);
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      className={cx("ui-tabs", fitted && "ui-tabs--fitted", className)}
      onKeyDown={onKeyDown}
    >
      {tabs.map((tab) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              if (el) buttons.current.set(tab.id, el);
              else buttons.current.delete(tab.id);
            }}
            type="button"
            role="tab"
            id={tabDomId(idPrefix, tab.id)}
            aria-selected={selected}
            aria-controls={tabPanelDomId(idPrefix, tab.id)}
            tabIndex={tab.id === focusableId ? 0 : -1}
            disabled={tab.disabled}
            data-tab-id={tab.id}
            className="ui-tab"
            onClick={() => {
              if (!selected) onChange(tab.id);
            }}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
