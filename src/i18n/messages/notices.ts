/**
 * Harness / run notices shown in the activity timeline: `notices.<NoticeCode>`, rendered with
 * the step's `params` as vars, e.g. ``t(`notices.${step.code}`, step.params)``.
 *
 * Params (see NoticeCode in src/state/types.ts): masking { rounds, tokens } (plural on rounds),
 * request-retry { attempt }, history-trimmed { pairs } (plural on pairs). Numbers that do not pick
 * the plural form are phrased so they need no agreement ("освобождено токенов: ~1 840",
 * "نحو 1,840 من الرموز").
 *
 * "thinking-stopped" has a message for each of its params' cases,
 * `notices.thinking-stopped.<reason>.<answered|stopped>` (`noticeMessageKey` in
 * src/state/activity.ts picks it); `notices.thinking-stopped` itself is for a notice without them.
 */
import type { NoticeCode } from "../../state/types";
import { defineMessages, prefixed, type CodeMessages, type MessageValue } from "./define";

/** The cases of a "thinking-stopped" notice: its reason, and whether the model answered without thinking. */
type ThinkingStopCase = `${"budget" | "loop"}.${"answered" | "stopped"}`;
type ThinkingStopMessages = { readonly [K in ThinkingStopCase]: MessageValue };

/** Namespace "notices": one message per NoticeCode, and one per case of "thinking-stopped". */
export const notices = defineMessages({
  en: {
    ...prefixed("notices.", {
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
      "thinking-stopped": "Thinking was stopped.",
      "answer-loop-stopped": "The answer started repeating itself, so it was cut there.",
    } satisfies CodeMessages<NoticeCode>),
    ...prefixed("notices.thinking-stopped.", {
      "budget.answered": "Thinking ran out of room, so the model answered without it.",
      "budget.stopped": "Thinking ran out of room, so it was stopped.",
      "loop.answered": "Thinking started repeating itself, so the model answered without it.",
      "loop.stopped": "Thinking started repeating itself, so it was stopped.",
    } satisfies ThinkingStopMessages),
  },
  ru: {
    ...prefixed("notices.", {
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
      "thinking-stopped": "Рассуждения остановлены.",
      "answer-loop-stopped": "Ответ начал повторяться, поэтому он обрезан на этом месте.",
    } satisfies CodeMessages<NoticeCode>),
    ...prefixed("notices.thinking-stopped.", {
      "budget.answered": "Рассуждениям не хватило места, поэтому модель ответила без них.",
      "budget.stopped": "Рассуждениям не хватило места, поэтому они остановлены.",
      "loop.answered": "Рассуждения начали повторяться, поэтому модель ответила без них.",
      "loop.stopped": "Рассуждения начали повторяться, поэтому они остановлены.",
    } satisfies ThinkingStopMessages),
  },
  he: {
    ...prefixed("notices.", {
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
      "thinking-stopped": "החשיבה נעצרה.",
      "answer-loop-stopped": "התשובה התחילה לחזור על עצמה, ולכן נקטעה בנקודה הזו.",
    } satisfies CodeMessages<NoticeCode>),
    ...prefixed("notices.thinking-stopped.", {
      "budget.answered": "לחשיבה נגמר המקום, ולכן המודל ענה בלעדיה.",
      "budget.stopped": "לחשיבה נגמר המקום, ולכן היא נעצרה.",
      "loop.answered": "החשיבה התחילה לחזור על עצמה, ולכן המודל ענה בלעדיה.",
      "loop.stopped": "החשיבה התחילה לחזור על עצמה, ולכן היא נעצרה.",
    } satisfies ThinkingStopMessages),
  },
  ar: {
    ...prefixed("notices.", {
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
      "thinking-stopped": "تم إيقاف التفكير.",
      "answer-loop-stopped": "أخذت الإجابة تكرر نفسها، لذا قُطعت عند هذا الحد.",
    } satisfies CodeMessages<NoticeCode>),
    ...prefixed("notices.thinking-stopped.", {
      "budget.answered": "نفدت المساحة المتاحة للتفكير، لذا أجاب النموذج من دونه.",
      "budget.stopped": "نفدت المساحة المتاحة للتفكير، لذا تم إيقافه.",
      "loop.answered": "أخذ التفكير يكرر نفسه، لذا أجاب النموذج من دونه.",
      "loop.stopped": "أخذ التفكير يكرر نفسه، لذا تم إيقافه.",
    } satisfies ThinkingStopMessages),
  },
});
