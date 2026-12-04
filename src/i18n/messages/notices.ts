/**
 * Harness / run notices shown in the activity timeline: `notices.<NoticeCode>`, rendered with
 * the step's `params` as vars, e.g. ``t(`notices.${step.code}`, step.params)``.
 *
 * Params (see NoticeCode in src/state/types.ts): masking { rounds, tokens } (plural on rounds),
 * request-retry { attempt }, history-trimmed { pairs } (plural on pairs). Numbers that do not pick
 * the plural form are phrased so they need no agreement ("освобождено токенов: ~1 840",
 * "نحو 1,840 من الرموز").
 */
import type { NoticeCode } from "../../state/types";
import { defineMessages, prefixed, type CodeMessages } from "./define";

/** Namespace "notices": one message per NoticeCode. */
export const notices = defineMessages({
  en: prefixed("notices.", {
    "nudge-empty": "The model replied with nothing, so it was asked again.",
    "nudge-malformed": "A tool call couldn't be read, so the model was asked to try again.",
    "nudge-no-text": "The model didn't write an answer, so it was asked to.",
    masking: {
      by: "rounds",
      one: "Collapsed tool results from {rounds} earlier step to free ~{tokens} tokens",
      other: "Collapsed tool results from {rounds} earlier steps to free ~{tokens} tokens",
    },
    "overflow-recovery": "The context window was full, so tool results were shortened.",
    "request-retry": "Temporary error — sent the request again (attempt {attempt}).",
    "repetition-stopped": "The reply kept repeating itself, so it was stopped.",
    "history-trimmed": {
      by: "pairs",
      one: "Left out {pairs} earlier exchange that didn't fit in the context window",
      other: "Left out {pairs} earlier exchanges that didn't fit in the context window",
    },
  } satisfies CodeMessages<NoticeCode>),
  ru: prefixed("notices.", {
    "nudge-empty": "Модель ничего не ответила, поэтому запрос отправлен повторно.",
    "nudge-malformed": "Не удалось прочитать вызов инструмента, поэтому модель попросили повторить.",
    "nudge-no-text": "Модель не написала ответ, поэтому её попросили ответить.",
    masking: {
      by: "rounds",
      one: "Свёрнуты результаты инструментов за {rounds} предыдущий шаг, освобождено токенов: ~{tokens}",
      few: "Свёрнуты результаты инструментов за {rounds} предыдущих шага, освобождено токенов: ~{tokens}",
      many: "Свёрнуты результаты инструментов за {rounds} предыдущих шагов, освобождено токенов: ~{tokens}",
      other: "Свёрнуты результаты инструментов за {rounds} предыдущего шага, освобождено токенов: ~{tokens}",
    },
    "overflow-recovery": "Контекстное окно заполнилось, поэтому результаты инструментов сокращены.",
    "request-retry": "Временная ошибка — запрос отправлен повторно (попытка {attempt}).",
    "repetition-stopped": "Ответ начал повторяться, поэтому генерация остановлена.",
    "history-trimmed": {
      by: "pairs",
      one: "{pairs} предыдущая пара сообщений не поместилась в контекстное окно и не отправлена",
      few: "{pairs} предыдущие пары сообщений не поместились в контекстное окно и не отправлены",
      many: "{pairs} предыдущих пар сообщений не поместились в контекстное окно и не отправлены",
      other: "Не отправлено предыдущих пар сообщений: {pairs} — они не поместились в контекстное окно",
    },
  } satisfies CodeMessages<NoticeCode>),
  he: prefixed("notices.", {
    "nudge-empty": "המודל החזיר תשובה ריקה, ולכן נשלחה אליו בקשה חוזרת.",
    "nudge-malformed": "לא ניתן היה לפענח קריאה לכלי, ולכן המודל התבקש לנסות שוב.",
    "nudge-no-text": "המודל לא כתב תשובה, ולכן התבקש לכתוב אחת.",
    masking: {
      by: "rounds",
      one: "תוצאות הכלים משלב קודם אחד כווצו כדי לפנות כ־{tokens} טוקנים",
      other: "תוצאות הכלים מ־{rounds} שלבים קודמים כווצו כדי לפנות כ־{tokens} טוקנים",
    },
    "overflow-recovery": "חלון ההקשר התמלא, ולכן תוצאות הכלים קוצרו.",
    "request-retry": "שגיאה זמנית – הבקשה נשלחה שוב (ניסיון {attempt}).",
    "repetition-stopped": "התשובה חזרה על עצמה שוב ושוב, ולכן נעצרה.",
    "history-trimmed": {
      by: "pairs",
      one: "זוג הודעות מוקדם אחד לא נכנס לחלון ההקשר ולא נשלח",
      other: "{pairs} זוגות הודעות מוקדמים לא נכנסו לחלון ההקשר ולא נשלחו",
    },
  } satisfies CodeMessages<NoticeCode>),
  ar: prefixed("notices.", {
    "nudge-empty": "لم يُرجع النموذج أي رد، لذا طُلب منه المحاولة مجددًا.",
    "nudge-malformed": "تعذّرت قراءة استدعاء أداة، لذا طُلب من النموذج المحاولة مجددًا.",
    "nudge-no-text": "لم يكتب النموذج إجابة، لذا طُلب منه ذلك.",
    masking: {
      by: "rounds",
      one: "طُويت نتائج الأدوات من خطوة سابقة واحدة لتحرير نحو {tokens} من الرموز",
      two: "طُويت نتائج الأدوات من خطوتين سابقتين لتحرير نحو {tokens} من الرموز",
      few: "طُويت نتائج الأدوات من {rounds} خطوات سابقة لتحرير نحو {tokens} من الرموز",
      many: "طُويت نتائج الأدوات من {rounds} خطوة سابقة لتحرير نحو {tokens} من الرموز",
      other: "طُويت نتائج الأدوات من {rounds} خطوة سابقة لتحرير نحو {tokens} من الرموز",
    },
    "overflow-recovery": "امتلأت نافذة السياق، لذا تم اختصار نتائج الأدوات.",
    "request-retry": "خطأ مؤقت — أُعيد إرسال الطلب (المحاولة {attempt}).",
    "repetition-stopped": "أخذ الرد يكرر نفسه، لذا تم إيقافه.",
    "history-trimmed": {
      by: "pairs",
      one: "لم يُرسَل زوج واحد من الرسائل السابقة لأنه لم يتسع في نافذة السياق",
      two: "لم يُرسَل زوجان من الرسائل السابقة لأنهما لم يتسعا في نافذة السياق",
      few: "لم تُرسَل {pairs} أزواج من الرسائل السابقة لأنها لم تتسع في نافذة السياق",
      many: "لم يُرسَل {pairs} زوجًا من الرسائل السابقة لأنها لم تتسع في نافذة السياق",
      other: "لم يُرسَل {pairs} زوج من الرسائل السابقة لأنها لم تتسع في نافذة السياق",
    },
  } satisfies CodeMessages<NoticeCode>),
});
