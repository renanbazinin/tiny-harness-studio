/**
 * Time words that `Intl` does not cover. Relative phrases ("3 hours ago", "yesterday") come from
 * `fmt.relative`; durations from `fmt.duration`.
 *
 * `time.group.<DateGroupKey>` are the chat-list date buckets from `groupConversationsByDate`
 * (src/state/conversations.ts): ``t(`time.group.${group.key}`)``.
 * `time.left` takes a formatted duration: `t("time.left", { duration: fmt.duration(ms) })`.
 */
import type { DateGroupKey } from "../../state/conversations";
import { defineMessages, prefixed, type CodeMessages } from "./define";

/** Chat-list date buckets (same union as `DateGroupKey` in src/state/conversations.ts). */
export type DateGroupId = DateGroupKey;

/** Namespace "time": chat-list date groups and time phrases. */
export const time = defineMessages({
  en: {
    ...prefixed("time.group.", {
      today: "Today",
      yesterday: "Yesterday",
      previous7: "Previous 7 days",
      previous30: "Previous 30 days",
      older: "Older",
    } satisfies CodeMessages<DateGroupId>),
    "time.left": "~{duration} left",
  },
  ru: {
    ...prefixed("time.group.", {
      today: "Сегодня",
      yesterday: "Вчера",
      previous7: "Предыдущие 7 дней",
      previous30: "Предыдущие 30 дней",
      older: "Ранее",
    } satisfies CodeMessages<DateGroupId>),
    "time.left": "Осталось ~{duration}",
  },
  he: {
    ...prefixed("time.group.", {
      today: "היום",
      yesterday: "אתמול",
      previous7: "7 הימים הקודמים",
      previous30: "30 הימים הקודמים",
      older: "מוקדם יותר",
    } satisfies CodeMessages<DateGroupId>),
    "time.left": "עוד כ־{duration}",
  },
  ar: {
    ...prefixed("time.group.", {
      today: "اليوم",
      yesterday: "أمس",
      previous7: "آخر 7 أيام",
      previous30: "آخر 30 يومًا",
      older: "أقدم",
    } satisfies CodeMessages<DateGroupId>),
    "time.left": "يتبقى نحو {duration}",
  },
});
