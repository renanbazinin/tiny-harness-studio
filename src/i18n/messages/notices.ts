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
 * "skill-form" too: `notices.skill-form.ran.<operation>` ({column}; `….values` adds {values}, the
 * filters' values), `notices.skill-form.none` and `notices.skill-form.skipped.<reason>`. Column names
 * and values are the file's own, shown as written.
 */
import type { NoticeCode } from "../../state/types";
import { defineMessages, prefixed, type CodeMessages, type MessageValue } from "./define";

/** The cases of a "thinking-stopped" notice: its reason, and whether the model answered without thinking. */
type ThinkingStopCase = `${"budget" | "loop"}.${"answered" | "stopped"}`;
type ThinkingStopMessages = { readonly [K in ThinkingStopCase]: MessageValue };

/** The cases of a "skill-form" notice: what code computed (with the filters' values or not), no fit, or why the form was skipped. */
type SkillOperation = "sum" | "average" | "min" | "max" | "count";
type SkillFormCase =
  | `ran.${SkillOperation}`
  | `ran.${SkillOperation}.values`
  | "none"
  | `skipped.${"missed-twice" | "unreadable" | "cut-off" | "too-long" | "error"}`;
type SkillFormMessages = { readonly [K in SkillFormCase]: MessageValue };

/** Namespace "notices": one message per NoticeCode, and one per case of "thinking-stopped" and of "skill-form". */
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
      "skill-form": "Before answering, the model was given a short form to fill in.",
    } satisfies CodeMessages<NoticeCode>),
    ...prefixed("notices.thinking-stopped.", {
      "budget.answered": "Thinking ran out of room, so the model answered without it.",
      "budget.stopped": "Thinking ran out of room, so it was stopped.",
      "loop.answered": "Thinking started repeating itself, so the model answered without it.",
      "loop.stopped": "Thinking started repeating itself, so it was stopped.",
    } satisfies ThinkingStopMessages),
    ...prefixed("notices.skill-form.", {
      "ran.sum": "Table form: sum of {column}",
      "ran.sum.values": "Table form: sum of {column}, {values}",
      "ran.average": "Table form: average of {column}",
      "ran.average.values": "Table form: average of {column}, {values}",
      "ran.min": "Table form: smallest {column}",
      "ran.min.values": "Table form: smallest {column}, {values}",
      "ran.max": "Table form: largest {column}",
      "ran.max.values": "Table form: largest {column}, {values}",
      "ran.count": "Table form: count of rows",
      "ran.count.values": "Table form: count of rows, {values}",
      none: "Table form: no number from the table fit the question.",
      "skipped.missed-twice": "Table form skipped: the answers didn't match the table, even when asked again.",
      "skipped.unreadable": "Table form skipped: the reply couldn't be read.",
      "skipped.cut-off": "Table form skipped: the reply was cut off.",
      "skipped.too-long": "Table form skipped: it didn't fit in the context window.",
      "skipped.error": "Table form skipped: the request failed.",
    } satisfies SkillFormMessages),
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
      "skill-form": "Перед ответом модели дали заполнить короткую форму.",
    } satisfies CodeMessages<NoticeCode>),
    ...prefixed("notices.thinking-stopped.", {
      "budget.answered": "Рассуждениям не хватило места, поэтому модель ответила без них.",
      "budget.stopped": "Рассуждениям не хватило места, поэтому они остановлены.",
      "loop.answered": "Рассуждения начали повторяться, поэтому модель ответила без них.",
      "loop.stopped": "Рассуждения начали повторяться, поэтому они остановлены.",
    } satisfies ThinkingStopMessages),
    ...prefixed("notices.skill-form.", {
      "ran.sum": "Форма таблицы: сумма по столбцу {column}",
      "ran.sum.values": "Форма таблицы: сумма по столбцу {column}, {values}",
      "ran.average": "Форма таблицы: среднее по столбцу {column}",
      "ran.average.values": "Форма таблицы: среднее по столбцу {column}, {values}",
      "ran.min": "Форма таблицы: наименьшее значение в столбце {column}",
      "ran.min.values": "Форма таблицы: наименьшее значение в столбце {column}, {values}",
      "ran.max": "Форма таблицы: наибольшее значение в столбце {column}",
      "ran.max.values": "Форма таблицы: наибольшее значение в столбце {column}, {values}",
      "ran.count": "Форма таблицы: число строк",
      "ran.count.values": "Форма таблицы: число строк, {values}",
      none: "Форма таблицы: ни одно число из таблицы не подошло к вопросу.",
      "skipped.missed-twice": "Форма таблицы пропущена: ответы не совпали с таблицей даже после повторного вопроса.",
      "skipped.unreadable": "Форма таблицы пропущена: ответ не удалось прочитать.",
      "skipped.cut-off": "Форма таблицы пропущена: ответ оборвался.",
      "skipped.too-long": "Форма таблицы пропущена: она не поместилась в контекстное окно.",
      "skipped.error": "Форма таблицы пропущена: запрос не удался.",
    } satisfies SkillFormMessages),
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
      "skill-form": "לפני התשובה, המודל קיבל טופס קצר למילוי.",
    } satisfies CodeMessages<NoticeCode>),
    ...prefixed("notices.thinking-stopped.", {
      "budget.answered": "לחשיבה נגמר המקום, ולכן המודל ענה בלעדיה.",
      "budget.stopped": "לחשיבה נגמר המקום, ולכן היא נעצרה.",
      "loop.answered": "החשיבה התחילה לחזור על עצמה, ולכן המודל ענה בלעדיה.",
      "loop.stopped": "החשיבה התחילה לחזור על עצמה, ולכן היא נעצרה.",
    } satisfies ThinkingStopMessages),
    ...prefixed("notices.skill-form.", {
      "ran.sum": "טופס טבלה: סכום העמודה {column}",
      "ran.sum.values": "טופס טבלה: סכום העמודה {column}, מסונן לפי {values}",
      "ran.average": "טופס טבלה: ממוצע העמודה {column}",
      "ran.average.values": "טופס טבלה: ממוצע העמודה {column}, מסונן לפי {values}",
      "ran.min": "טופס טבלה: הערך הקטן ביותר בעמודה {column}",
      "ran.min.values": "טופס טבלה: הערך הקטן ביותר בעמודה {column}, מסונן לפי {values}",
      "ran.max": "טופס טבלה: הערך הגדול ביותר בעמודה {column}",
      "ran.max.values": "טופס טבלה: הערך הגדול ביותר בעמודה {column}, מסונן לפי {values}",
      "ran.count": "טופס טבלה: מספר השורות",
      "ran.count.values": "טופס טבלה: מספר השורות, מסונן לפי {values}",
      none: "טופס טבלה: אף מספר מהטבלה לא התאים לשאלה.",
      "skipped.missed-twice": "טופס הטבלה דולג: התשובות לא התאימו לטבלה, גם אחרי שאלה חוזרת.",
      "skipped.unreadable": "טופס הטבלה דולג: לא היה אפשר לקרוא את התשובה.",
      "skipped.cut-off": "טופס הטבלה דולג: התשובה נקטעה.",
      "skipped.too-long": "טופס הטבלה דולג: הוא לא נכנס בחלון ההקשר.",
      "skipped.error": "טופס הטבלה דולג: הבקשה נכשלה.",
    } satisfies SkillFormMessages),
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
      "skill-form": "قبل الإجابة، طُلب من النموذج ملء استمارة قصيرة.",
    } satisfies CodeMessages<NoticeCode>),
    ...prefixed("notices.thinking-stopped.", {
      "budget.answered": "نفدت المساحة المتاحة للتفكير، لذا أجاب النموذج من دونه.",
      "budget.stopped": "نفدت المساحة المتاحة للتفكير، لذا تم إيقافه.",
      "loop.answered": "أخذ التفكير يكرر نفسه، لذا أجاب النموذج من دونه.",
      "loop.stopped": "أخذ التفكير يكرر نفسه، لذا تم إيقافه.",
    } satisfies ThinkingStopMessages),
    ...prefixed("notices.skill-form.", {
      "ran.sum": "استمارة الجدول: مجموع العمود {column}",
      "ran.sum.values": "استمارة الجدول: مجموع العمود {column}، بعد التصفية حسب {values}",
      "ran.average": "استمارة الجدول: متوسط العمود {column}",
      "ran.average.values": "استمارة الجدول: متوسط العمود {column}، بعد التصفية حسب {values}",
      "ran.min": "استمارة الجدول: أصغر قيمة في العمود {column}",
      "ran.min.values": "استمارة الجدول: أصغر قيمة في العمود {column}، بعد التصفية حسب {values}",
      "ran.max": "استمارة الجدول: أكبر قيمة في العمود {column}",
      "ran.max.values": "استمارة الجدول: أكبر قيمة في العمود {column}، بعد التصفية حسب {values}",
      "ran.count": "استمارة الجدول: عدد الصفوف",
      "ran.count.values": "استمارة الجدول: عدد الصفوف، بعد التصفية حسب {values}",
      none: "استمارة الجدول: لا رقم في الجدول يناسب السؤال.",
      "skipped.missed-twice": "تم تخطي استمارة الجدول: لم تطابق الإجابات الجدول حتى بعد السؤال مرة ثانية.",
      "skipped.unreadable": "تم تخطي استمارة الجدول: تعذّرت قراءة الرد.",
      "skipped.cut-off": "تم تخطي استمارة الجدول: انقطع الرد.",
      "skipped.too-long": "تم تخطي استمارة الجدول: لم تتسع في نافذة السياق.",
      "skipped.error": "تم تخطي استمارة الجدول: فشل الطلب.",
    } satisfies SkillFormMessages),
  },
});
