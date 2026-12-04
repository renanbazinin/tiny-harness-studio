/**
 * Toasts raised by the state layer: `toasts.<ToastCode>`, rendered with the toast's `params`,
 * e.g. ``t(`toasts.${toast.code}`, toast.params)``.
 *
 * Params (see ToastCode in src/state/types.ts): model-ready { model, seconds } — the UI adds
 * {duration} (`fmt.duration` of the seconds, e.g. "41s", "1m 05s") and the template shows that;
 * storage-trimmed { count } (plural), load-failed { model }, library-attached { count } (plural).
 */
import type { ToastCode } from "../../state/types";
import { defineMessages, prefixed, type CodeMessages } from "./define";

/** Namespace "toasts": one message per ToastCode. */
export const toasts = defineMessages({
  en: prefixed("toasts.", {
    "model-ready": "{model} is ready · loaded in {duration}",
    "storage-trimmed": {
      one: "Removed the oldest chat to free up browser storage",
      other: "Removed the {count} oldest chats to free up browser storage",
    },
    "storage-full": "Browser storage is full, so recent changes weren't saved. Export or delete old chats.",
    "load-cancelled": "Loading stopped. Parts already downloaded are kept for next time.",
    "load-failed": "Couldn't load {model}.",
    "synced-from-other-tab": "Chats were updated in another tab.",
    "library-attached": {
      one: "{count} file from your library is attached to this chat. Remove it if you don't need it.",
      other: "{count} files from your library are attached to this chat. Remove any you don't need.",
    },
  } satisfies CodeMessages<ToastCode>),
  ru: prefixed("toasts.", {
    "model-ready": "Модель {model} готова · загрузка заняла {duration}",
    "storage-trimmed": {
      one: "Удалён {count} самый старый чат, чтобы освободить место в браузере",
      few: "Удалены {count} самых старых чата, чтобы освободить место в браузере",
      many: "Удалено {count} самых старых чатов, чтобы освободить место в браузере",
      other: "Удалено {count} самых старых чата, чтобы освободить место в браузере",
    },
    "storage-full": "Хранилище браузера заполнено, поэтому последние изменения не сохранены. Экспортируйте или удалите старые чаты.",
    "load-cancelled": "Загрузка остановлена. Уже скачанные части сохранены до следующего раза.",
    "load-failed": "Не удалось загрузить {model}.",
    "synced-from-other-tab": "Чаты обновлены в другой вкладке.",
    "library-attached": {
      one: "К этому чату прикреплён {count} файл из библиотеки. Уберите ненужное.",
      few: "К этому чату прикреплены {count} файла из библиотеки. Уберите ненужные.",
      many: "К этому чату прикреплено {count} файлов из библиотеки. Уберите ненужные.",
      other: "К этому чату прикреплено {count} файла из библиотеки. Уберите ненужные.",
    },
  } satisfies CodeMessages<ToastCode>),
  he: prefixed("toasts.", {
    "model-ready": "המודל {model} מוכן · נטען תוך {duration}",
    "storage-trimmed": {
      one: "הצ׳אט הישן ביותר נמחק כדי לפנות מקום באחסון של הדפדפן",
      other: "{count} הצ׳אטים הישנים ביותר נמחקו כדי לפנות מקום באחסון של הדפדפן",
    },
    "storage-full": "האחסון בדפדפן מלא, ולכן השינויים האחרונים לא נשמרו. אפשר לייצא או למחוק צ׳אטים ישנים.",
    "load-cancelled": "הטעינה הופסקה. החלקים שכבר הורדו נשמרים לפעם הבאה.",
    "load-failed": "לא ניתן היה לטעון את {model}.",
    "synced-from-other-tab": "הצ׳אטים עודכנו בכרטיסייה אחרת.",
    "library-attached": {
      one: "קובץ אחד מהספרייה צורף לצ׳אט הזה. אפשר להסיר אותו אם אין בו צורך.",
      other: "{count} קבצים מהספרייה צורפו לצ׳אט הזה. אפשר להסיר את אלה שאין בהם צורך.",
    },
  } satisfies CodeMessages<ToastCode>),
  ar: prefixed("toasts.", {
    "model-ready": "النموذج {model} جاهز · استغرق التحميل {duration}",
    "storage-trimmed": {
      one: "حُذفت أقدم محادثة لتوفير مساحة في تخزين المتصفح",
      two: "حُذفت أقدم محادثتين لتوفير مساحة في تخزين المتصفح",
      few: "حُذفت أقدم {count} محادثات لتوفير مساحة في تخزين المتصفح",
      many: "حُذفت أقدم {count} محادثة لتوفير مساحة في تخزين المتصفح",
      other: "حُذفت أقدم {count} محادثة لتوفير مساحة في تخزين المتصفح",
    },
    "storage-full": "تخزين المتصفح ممتلئ، لذا لم تُحفظ التغييرات الأخيرة. صدّر المحادثات القديمة أو احذفها.",
    "load-cancelled": "توقف التحميل. الأجزاء التي نُزّلت تبقى محفوظة للمرة القادمة.",
    "load-failed": "تعذّر تحميل {model}.",
    "synced-from-other-tab": "حُدّثت المحادثات في علامة تبويب أخرى.",
    "library-attached": {
      one: "تم إرفاق ملف واحد من المكتبة بهذه المحادثة. أزِله إن لم تكن بحاجة إليه.",
      two: "تم إرفاق ملفين من المكتبة بهذه المحادثة. أزِل ما لا تحتاج إليه.",
      few: "تم إرفاق {count} ملفات من المكتبة بهذه المحادثة. أزِل ما لا تحتاج إليه.",
      many: "تم إرفاق {count} ملفًا من المكتبة بهذه المحادثة. أزِل ما لا تحتاج إليه.",
      other: "تم إرفاق {count} ملف من المكتبة بهذه المحادثة. أزِل ما لا تحتاج إليه.",
    },
  } satisfies CodeMessages<ToastCode>),
});
