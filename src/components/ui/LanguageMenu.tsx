import { ChevronDown, Globe } from "lucide-react";
import { useMemo, type JSX } from "react";
import { LOCALE_INFO, SUPPORTED_LOCALES, useI18n } from "../../i18n";
import { IconButton } from "./IconButton";
import { Menu, type MenuEntry } from "./Menu";
import type { FloatingAlign } from "./floating";
import { cx } from "./utils";
import "./ui.css";

export type LanguageMenuProps = {
  /** Globe icon only (no language name), e.g. in a narrow sidebar footer. */
  compact?: boolean;
  /** Line the menu up with the button's inline start (default) or end edge. */
  align?: FloatingAlign;
  /** Extra class on the trigger button. */
  className?: string;
  /** Open on first render (tests and previews). */
  defaultOpen?: boolean;
};

/**
 * Language switcher (spec §2 rule 10): a globe button with the current language's native name that
 * opens a menu of every supported language in its own script ("English", "Русский", "עברית",
 * "العربية"; each item carries its `lang` and direction, the current one is checked). Choosing one
 * calls `setLocale`: the UI switches at once and the choice is saved.
 */
export function LanguageMenu({ compact = false, align = "start", className, defaultOpen }: LanguageMenuProps): JSX.Element {
  const { t, locale, info, setLocale } = useI18n();
  const items = useMemo<MenuEntry[]>(
    () =>
      SUPPORTED_LOCALES.map((id) => ({
        id,
        label: LOCALE_INFO[id].nativeName,
        checked: id === locale,
        lang: id,
        dir: LOCALE_INFO[id].dir,
        onSelect: () => setLocale(id),
      })),
    [locale, setLocale],
  );
  const triggerLabel = t("ui.language.trigger", { language: info.nativeName });

  return (
    <Menu
      label={t("common.language")}
      items={items}
      align={align}
      defaultOpen={defaultOpen}
      trigger={(props) =>
        compact ? (
          <IconButton {...props} label={triggerLabel} icon={<Globe size={16} />} className={className} />
        ) : (
          <button
            {...props}
            type="button"
            aria-label={triggerLabel}
            title={triggerLabel}
            className={cx("ui-lang-trigger", className)}
          >
            <Globe size={16} aria-hidden="true" />
            <span className="ui-lang-trigger__name">{info.nativeName}</span>
            <ChevronDown size={14} aria-hidden="true" className="ui-lang-trigger__chevron" />
          </button>
        )
      }
    />
  );
}
