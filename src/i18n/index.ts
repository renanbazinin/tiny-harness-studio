/**
 * Public i18n API for UI code. State / adapter code should import the pure modules directly
 * ("../i18n/locales", "../i18n/format", "../i18n/translate") so it does not depend on React.
 */
export * from "./locales";
export * from "./format";
export * from "./translate";
export * from "./browser";
export {
  Auto,
  I18nProvider,
  Ltr,
  useI18n,
  type BidiProps,
  type I18nContextValue,
  type I18nProviderProps,
  type RichNodes,
  type RichTranslate,
} from "./I18nProvider";
export {
  MESSAGES,
  NAMESPACES,
  findDuplicateKeys,
  findMisplacedKeys,
  type DuplicateKey,
  type LocaleMessages,
  type MessageKey,
  type NamespaceName,
} from "./messages";
export {
  defineMessages,
  prefixed,
  type Catalog,
  type CatalogKey,
  type CodeMessages,
  type MessageDict,
  type MessageValue,
  type PluralCategory,
  type PluralMessage,
} from "./messages/define";
export type { LocalProviderPresetId, ProviderHintPresetId } from "./messages/errors";
export type { DateGroupId } from "./messages/time";
