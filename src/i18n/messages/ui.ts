/**
 * Strings of the shared UI primitives (src/components/ui: Dialog, Menu, Popover, Switch, IconButton,
 * Spinner, Tabs, LanguageMenu) that `common` does not already have. The primitives reuse
 * `common.close` (dialog close button), `common.loading` (spinner) and `common.language` (language
 * menu) instead of duplicating them.
 *
 * Placeholders: {language} is a language's native name ("English", "Русский", "עברית", "العربية").
 */
import { defineMessages } from "./define";

/** Namespace "ui": shared UI primitives. */
export const ui = defineMessages({
  en: {
    /** Accessible name and tooltip of the language button: "Language: English". */
    "ui.language.trigger": "Language: {language}",
  },
  ru: {
    "ui.language.trigger": "Язык: {language}",
  },
  he: {
    "ui.language.trigger": "שפה: {language}",
  },
  ar: {
    "ui.language.trigger": "اللغة: {language}",
  },
});
