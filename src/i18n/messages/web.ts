/**
 * Web access: the question shown before the model may fetch a page (src/components/UrlApprovalDialog).
 * The setting itself is in the `settings` namespace.
 */
import { defineMessages } from "./define";

/** Namespace "web": approving a page the model asks to fetch. */
export const web = defineMessages({
  en: {
    "web.approve.title": "Open this page?",
    "web.approve.browser": "The model wants to read this page. Your browser fetches it.",
    "web.approve.jina": "The model wants to read this page. Jina Reader fetches it for you and sees the address.",
    "web.approve.warning": "Allow only addresses you trust: an address can carry text from this chat.",
    "web.approve.allow": "Allow",
    "web.approve.deny": "Deny",
  },
  ru: {
    "web.approve.title": "Открыть эту страницу?",
    "web.approve.browser": "Модель хочет прочитать эту страницу. Её откроет ваш браузер.",
    "web.approve.jina": "Модель хочет прочитать эту страницу. Её откроет Jina Reader, и он увидит адрес.",
    "web.approve.warning": "Разрешайте только адреса, которым доверяете: в адресе может быть текст из этого чата.",
    "web.approve.allow": "Разрешить",
    "web.approve.deny": "Запретить",
  },
  he: {
    "web.approve.title": "לפתוח את הדף הזה?",
    "web.approve.browser": "המודל מבקש לקרוא את הדף הזה. הדפדפן יביא אותו ישירות.",
    "web.approve.jina": "המודל מבקש לקרוא את הדף הזה. השירות Jina Reader יביא אותו ויראה את הכתובת.",
    "web.approve.warning": "כדאי לאשר רק כתובות מהימנות: כתובת יכולה להכיל טקסט מהצ׳אט הזה.",
    "web.approve.allow": "אישור",
    "web.approve.deny": "דחייה",
  },
  ar: {
    "web.approve.title": "فتح هذه الصفحة؟",
    "web.approve.browser": "يريد النموذج قراءة هذه الصفحة. سيجلبها متصفحك مباشرةً.",
    "web.approve.jina": "يريد النموذج قراءة هذه الصفحة. ستجلبها خدمة Jina Reader نيابةً عنك وسترى العنوان.",
    "web.approve.warning": "اسمح فقط بالعناوين التي تثق بها: قد يحمل العنوان نصًا من هذه المحادثة.",
    "web.approve.allow": "سماح",
    "web.approve.deny": "رفض",
  },
});
