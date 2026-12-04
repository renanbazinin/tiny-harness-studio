/**
 * App-shell messages: the error-boundary fallback, the banner shown when this page is out of date
 * because the app was updated (`app.update.banner`), model labels the state hook builds
 * (`modelShortLabel`, `activeModelLabel`, the label stored in a reply's metrics), the words
 * `conversationToMarkdown` uses for export / download, per-chat file actions and the
 * "send when ready" queue, and the browser tab title (`app.documentTitle`, set by src/App.tsx; RTL
 * titles start with the RTL words so the tab reads right to left). Terms follow src/i18n/GLOSSARY.md.
 *
 * Placeholders: {model} is a model name (Latin script, e.g. "Gemma 2 2B"); {date} is filled in
 * by `conversationToMarkdown` (pass the message through `t()` without vars so it stays).
 *
 * `app.config.<ConfigImportErrorCode>`: why `handleImportConfigJson` refused a settings file (one
 * message per code: a new code without a message fails to typecheck).
 */
import type { ConfigImportErrorCode } from "../../state/types";
import { defineMessages, prefixed, type CodeMessages } from "./define";

/** Namespace "app": app shell, hook-built labels and Markdown export words. */
export const app = defineMessages({
  en: {
    "app.error.title": "Something went wrong",
    "app.error.body": "This part of the app stopped working. Try again — if it keeps happening, reload the page.",
    "app.error.tryAgain": "Try again",
    "app.update.banner": "This page is out of date: the app was updated.",
    "app.model.demo": "Demo",
    "app.model.demoLong": "Scripted demo",
    "app.model.none": "No model",
    "app.model.server": "Server model",
    "app.model.loading": "{model} · loading",
    "app.export.you": "You",
    "app.export.assistant": "Assistant",
    "app.export.reasoning": "Reasoning",
    "app.export.tools": "Tools",
    "app.export.exportedOn": "Exported from TinyHarness Studio · {date}",
    "app.export.error": "Error",
    "app.files.attach": "Attach to this chat",
    "app.files.detach": "Remove from this chat",
    "app.files.inChat": "In this chat",
    "app.queue.waiting": "Sends when {model} is ready",
    "app.documentTitle": "TinyHarness Studio — 5K-Token Browser LLM Harness",
    ...prefixed("app.config.", {
      "invalid-json": "This file isn't valid JSON. Choose a settings file exported from TinyHarness Studio.",
      "not-object": "This file doesn't contain TinyHarness Studio settings.",
    } satisfies CodeMessages<ConfigImportErrorCode>),
  },
  ru: {
    "app.error.title": "Что-то пошло не так",
    "app.error.body": "Эта часть приложения перестала работать. Попробуйте ещё раз, а если ошибка повторится, перезагрузите страницу.",
    "app.error.tryAgain": "Попробовать снова",
    "app.update.banner": "Эта страница устарела: приложение обновилось.",
    "app.model.demo": "Демо",
    "app.model.demoLong": "Демо по сценарию",
    "app.model.none": "Нет модели",
    "app.model.server": "Модель на сервере",
    "app.model.loading": "{model} · загрузка",
    "app.export.you": "Вы",
    "app.export.assistant": "Ассистент",
    "app.export.reasoning": "Рассуждения",
    "app.export.tools": "Инструменты",
    "app.export.exportedOn": "Экспортировано из TinyHarness Studio · {date}",
    "app.export.error": "Ошибка",
    "app.files.attach": "Прикрепить к этому чату",
    "app.files.detach": "Убрать из этого чата",
    "app.files.inChat": "В этом чате",
    "app.queue.waiting": "Отправится, когда {model} загрузится",
    "app.documentTitle": "TinyHarness Studio — обвязка на 5\u00a0тыс. токенов для языковых моделей в браузере",
    ...prefixed("app.config.", {
      "invalid-json": "Этот файл не является корректным JSON. Выберите файл настроек, экспортированный из TinyHarness Studio.",
      "not-object": "В этом файле нет настроек TinyHarness Studio.",
    } satisfies CodeMessages<ConfigImportErrorCode>),
  },
  he: {
    "app.error.title": "משהו השתבש",
    "app.error.body": "החלק הזה של האפליקציה הפסיק לעבוד. אפשר לנסות שוב, ואם זה חוזר על עצמו – לרענן את הדף.",
    "app.error.tryAgain": "לנסות שוב",
    "app.update.banner": "הדף הזה לא מעודכן: האפליקציה עודכנה.",
    "app.model.demo": "הדגמה",
    "app.model.demoLong": "הדגמה מתוסרטת",
    "app.model.none": "אין מודל",
    "app.model.server": "מודל בשרת",
    "app.model.loading": "{model} · בטעינה",
    "app.export.you": "ההודעה שלך",
    "app.export.assistant": "תשובה",
    "app.export.reasoning": "תהליך החשיבה",
    "app.export.tools": "כלים",
    "app.export.exportedOn": "יוצא מ־TinyHarness Studio ב־{date}",
    "app.export.error": "שגיאה",
    "app.files.attach": "צירוף לצ׳אט הזה",
    "app.files.detach": "הסרה מהצ׳אט הזה",
    "app.files.inChat": "בצ׳אט הזה",
    "app.queue.waiting": "תישלח כשהמודל {model} יהיה מוכן",
    "app.documentTitle": "מעטפת למודלי שפה בדפדפן עם 5K טוקנים – TinyHarness Studio",
    ...prefixed("app.config.", {
      "invalid-json": "הקובץ הזה אינו קובץ JSON תקין. צריך לבחור קובץ הגדרות שיוצא מ־TinyHarness Studio.",
      "not-object": "הקובץ הזה לא מכיל הגדרות של TinyHarness Studio.",
    } satisfies CodeMessages<ConfigImportErrorCode>),
  },
  ar: {
    "app.error.title": "حدث خطأ ما",
    "app.error.body": "توقف هذا الجزء من التطبيق عن العمل. حاول مجددًا، وإذا تكرر الأمر فأعد تحميل الصفحة.",
    "app.error.tryAgain": "إعادة المحاولة",
    "app.update.banner": "هذه الصفحة قديمة: تم تحديث التطبيق.",
    "app.model.demo": "عرض توضيحي",
    "app.model.demoLong": "عرض توضيحي مُعدّ مسبقًا",
    "app.model.none": "لا يوجد نموذج",
    "app.model.server": "نموذج على الخادم",
    "app.model.loading": "{model} · جارٍ التحميل",
    "app.export.you": "أنت",
    "app.export.assistant": "المساعد",
    "app.export.reasoning": "التفكير",
    "app.export.tools": "الأدوات",
    "app.export.exportedOn": "تم التصدير من TinyHarness Studio في {date}",
    "app.export.error": "خطأ",
    "app.files.attach": "إرفاق بهذه المحادثة",
    "app.files.detach": "إزالة من هذه المحادثة",
    "app.files.inChat": "في هذه المحادثة",
    "app.queue.waiting": "ستُرسل عندما يصبح {model} جاهزًا",
    "app.documentTitle": "إطار لنماذج اللغة في المتصفح بسياق 5K من الرموز — TinyHarness Studio",
    ...prefixed("app.config.", {
      "invalid-json": "هذا الملف ليس ملف JSON صالحًا. اختر ملف إعدادات تم تصديره من TinyHarness Studio.",
      "not-object": "لا يحتوي هذا الملف على إعدادات TinyHarness Studio.",
    } satisfies CodeMessages<ConfigImportErrorCode>),
  },
});
