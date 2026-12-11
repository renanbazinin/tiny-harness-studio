/**
 * Error messages for the code unions in src/state/types.ts. Each one is short, says what happened
 * in plain words and what to do next; the raw technical message goes in the "Details" disclosure.
 *
 * Keys: `errors.load.<LoadErrorCode>`, `errors.connect.<ConnectErrorCode>`,
 * `errors.chat.<ChatErrorCode>`, `errors.upload.<UploadErrorCode>` ({name} = the file name), plus
 * connection hints `errors.connect.hint.<ProviderHintPresetId>`, `errors.connect.hint.localNetwork`
 * and `errors.connect.hint.cors` ({origin} = `location.origin`). Ollama's hint is not a message: the
 * `OllamaSetupHint` component (src/components/model) shows the commands to copy.
 *
 * Bidi note: he / ar messages never start with a Latin word (the paragraph direction stays RTL
 * even under dir="auto"), and "/v1" is preceded by U+200E so the slash stays with "v1".
 */
import type { OpenAiProviderPresetId } from "keyhole-harness/openai";
import type { ChatErrorCode, ConnectErrorCode, LoadErrorCode, UploadErrorCode } from "../../state/types";
import { defineMessages, prefixed, type CodeMessages } from "./define";

/** Provider presets that run on the user's machine and get a setup hint when unreachable. */
export type LocalProviderPresetId = Extract<OpenAiProviderPresetId, "ollama" | "lmstudio" | "llamacpp">;

/** Local providers whose setup hint is a message, `errors.connect.hint.<id>` (Ollama's is a component). */
export type ProviderHintPresetId = Exclude<LocalProviderPresetId, "ollama">;

const LRM = "\u200E";
/** U+200F RIGHT-TO-LEFT MARK: before each Latin item of a Hebrew list, so the list keeps its right-to-left order. */
const RLM = "\u200F";

/** Namespace "errors": load / connect / chat error codes and local-server hints. */
export const errors = defineMessages({
  en: {
    ...prefixed("errors.load.", {
      "webgpu-unsupported":
        "This browser can't run models on your GPU. Try a recent Chrome, Edge or Safari, or connect a local server.",
      "shader-f16-unsupported": "Your GPU can't run this version of the model. Pick a model that isn't marked “Not supported on this GPU”.",
      "out-of-memory": "Not enough GPU memory for this model. Close other tabs or apps, or pick a smaller model.",
      "device-lost": "The GPU stopped responding. Reload the page and try again, or pick a smaller model.",
      network: "The download was interrupted. Check your connection and try again — parts already downloaded are kept.",
      unreachable: "Couldn't reach the download server. Check your internet connection, VPN or firewall, then try again.",
      "storage-full": "Not enough storage space for this model. Free up space or delete models you no longer use.",
      "worker-failed": "The model engine couldn't start. Reload the page and try again.",
      "app-updated": "The app has been updated since you opened this page. Reload the page, then load the model again.",
      unknown: "The model couldn't be loaded. Try again or pick another model.",
    } satisfies CodeMessages<LoadErrorCode>),
    ...prefixed("errors.connect.", {
      "missing-url": "Enter the server address first.",
      "missing-key": "This provider needs an API key.",
      unreachable: "Couldn't reach the server. Make sure it's running and accepts requests from this page.",
      unauthorized: "The server rejected the API key. Check the key and try again.",
      "not-found": "Nothing found at this address. Check the URL — it usually ends in /v1.",
      timeout: "The server didn't respond in time. Make sure it's running and try again.",
      "bad-response": "The server's reply couldn't be read. Is it an OpenAI-compatible server?",
      "no-models": "Connected, but the server has no models. Download or load a model on the server first.",
      http: "The server returned an error (HTTP {status}).",
    } satisfies CodeMessages<ConnectErrorCode>),
    ...prefixed("errors.connect.hint.", {
      lmstudio: "In LM Studio, turn on CORS in the server settings (Developer tab) and make sure the server is running.",
      llamacpp: "Make sure llama-server is running at this address, for example: llama-server -m model.gguf --port 8080",
    } satisfies CodeMessages<ProviderHintPresetId>),
    "errors.connect.hint.localNetwork":
      "Your browser may ask to allow access to devices on your local network. Allow it, then try again.",
    "errors.connect.hint.cors": "If the server runs on this computer, allow requests from {origin} (CORS) in its settings.",
    ...prefixed("errors.chat.", {
      "not-ready": "No model is loaded yet. Choose a model to start.",
      "stopped-before-answer": "Stopped before an answer was written.",
      "no-answer": "The model finished without an answer. Try regenerating or rephrasing your message.",
      interrupted: "This reply was interrupted because the page was closed or reloaded.",
      "context-overflow": "This chat is too long for the model's context window. Start a new chat or attach fewer files.",
      unreachable: "Couldn't reach the server. Make sure it's running, then try again.",
      unauthorized: "The server rejected the API key. Check it in Settings.",
      quota: "Your API quota or credits have run out. Check your account with the provider.",
      "rate-limited": "Too many requests right now. Wait a moment and try again.",
      timeout: "The model took too long to respond. Try again or pick a smaller model.",
      server: "The server ran into an error. Try again in a moment.",
      "gpu-lost": "The GPU stopped responding, possibly out of memory. Reload the model or pick a smaller one.",
      "invalid-request": "The server couldn't process this request. Check the model name and settings.",
      repetition: "The reply kept repeating itself, so it was stopped.",
      "app-updated": "This reply failed because the app was updated while the page was open. Reload the page, then try again.",
      unknown: "Something went wrong. Try again.",
    } satisfies CodeMessages<ChatErrorCode>),
    ...prefixed("errors.upload.", {
      "too-large": "{name} is too large to open in the browser.",
      unreadable: "{name} couldn't be read. Make sure the file still exists and try again.",
      "storage-full": "Not enough browser storage to add {name}. Delete files or models you no longer need.",
      unsupported: "{name} isn't a text file. Add logs, CSV, JSON, Markdown, code or other plain text.",
      "legacy-excel": "{name} couldn't be read: the Excel workbook may be password-protected or damaged. Save it as CSV UTF-8 or .xlsx without a password and add it again.",
    } satisfies CodeMessages<UploadErrorCode>),
  },
  ru: {
    ...prefixed("errors.load.", {
      "webgpu-unsupported":
        "Этот браузер не может запускать модели на видеокарте. Попробуйте свежую версию Chrome, Edge или Safari либо подключите локальный сервер.",
      "shader-f16-unsupported": "Ваша видеокарта не поддерживает эту версию модели. Выберите модель без пометки «Не поддерживается этой видеокартой».",
      "out-of-memory": "Для этой модели не хватает видеопамяти. Закройте другие вкладки и программы или выберите модель поменьше.",
      "device-lost": "Видеокарта перестала отвечать. Перезагрузите страницу и попробуйте снова или выберите модель поменьше.",
      network: "Скачивание прервалось. Проверьте подключение и попробуйте снова — уже скачанные части сохранятся.",
      unreachable: "Не удалось подключиться к серверу, с которого скачивается модель. Проверьте подключение к интернету, VPN или брандмауэр и попробуйте снова.",
      "storage-full": "Недостаточно места для этой модели. Освободите место или удалите ненужные модели.",
      "worker-failed": "Не удалось запустить движок модели. Перезагрузите страницу и попробуйте снова.",
      "app-updated": "Приложение обновилось после того, как вы открыли эту страницу. Перезагрузите страницу и загрузите модель снова.",
      unknown: "Не удалось загрузить модель. Попробуйте снова или выберите другую модель.",
    } satisfies CodeMessages<LoadErrorCode>),
    ...prefixed("errors.connect.", {
      "missing-url": "Сначала укажите адрес сервера.",
      "missing-key": "Для этого провайдера нужен API-ключ.",
      unreachable: "Не удалось подключиться к серверу. Убедитесь, что он запущен и принимает запросы с этой страницы.",
      unauthorized: "Сервер отклонил API-ключ. Проверьте ключ и попробуйте снова.",
      "not-found": "По этому адресу ничего не найдено. Проверьте URL — обычно он заканчивается на /v1.",
      timeout: "Сервер не ответил вовремя. Убедитесь, что он запущен, и попробуйте снова.",
      "bad-response": "Не удалось прочитать ответ сервера. Это точно сервер, совместимый с OpenAI?",
      "no-models": "Подключение есть, но на сервере нет моделей. Сначала скачайте или загрузите модель на сервере.",
      http: "Сервер вернул ошибку (HTTP {status}).",
    } satisfies CodeMessages<ConnectErrorCode>),
    ...prefixed("errors.connect.hint.", {
      lmstudio: "В LM Studio включите CORS в настройках сервера (вкладка «Developer») и убедитесь, что сервер запущен.",
      llamacpp: "Убедитесь, что llama-server запущен по этому адресу, например: llama-server -m model.gguf --port 8080",
    } satisfies CodeMessages<ProviderHintPresetId>),
    "errors.connect.hint.localNetwork":
      "Браузер может запросить доступ к устройствам в локальной сети. Разрешите его и попробуйте снова.",
    "errors.connect.hint.cors": "Если сервер работает на этом компьютере, разрешите в его настройках запросы с {origin} (CORS).",
    ...prefixed("errors.chat.", {
      "not-ready": "Модель ещё не загружена. Выберите модель, чтобы начать.",
      "stopped-before-answer": "Остановлено до того, как модель начала отвечать.",
      "no-answer": "Модель закончила без ответа. Попробуйте сгенерировать ответ заново или переформулировать сообщение.",
      interrupted: "Ответ прервался: страница была закрыта или перезагружена.",
      "context-overflow": "Чат не помещается в контекстное окно модели. Начните новый чат или прикрепите меньше файлов.",
      unreachable: "Не удалось подключиться к серверу. Убедитесь, что он запущен, и попробуйте снова.",
      unauthorized: "Сервер отклонил API-ключ. Проверьте его в настройках.",
      quota: "Квота или баланс API исчерпаны. Проверьте аккаунт у провайдера.",
      "rate-limited": "Слишком много запросов. Подождите немного и попробуйте снова.",
      timeout: "Модель слишком долго не отвечала. Попробуйте снова или выберите модель поменьше.",
      server: "На сервере произошла ошибка. Попробуйте ещё раз чуть позже.",
      "gpu-lost": "Видеокарта перестала отвечать — возможно, не хватило памяти. Перезапустите модель или выберите модель поменьше.",
      "invalid-request": "Сервер не смог обработать запрос. Проверьте название модели и настройки.",
      repetition: "Ответ начал повторяться, поэтому генерация остановлена.",
      "app-updated": "Не удалось получить ответ: приложение обновилось, пока страница была открыта. Перезагрузите страницу и попробуйте снова.",
      unknown: "Что-то пошло не так. Попробуйте снова.",
    } satisfies CodeMessages<ChatErrorCode>),
    ...prefixed("errors.upload.", {
      "too-large": "Файл {name} слишком большой, чтобы открыть его в браузере.",
      unreadable: "Не удалось прочитать файл {name}. Убедитесь, что он ещё существует, и попробуйте снова.",
      "storage-full": "Недостаточно места в хранилище браузера, чтобы добавить {name}. Удалите ненужные файлы или модели.",
      unsupported: "Файл {name} не текстовый. Добавьте логи, CSV, JSON, Markdown, код или другой обычный текст.",
      "legacy-excel": "Не удалось прочитать файл {name}: книга Excel, возможно, защищена паролем или повреждена. Сохраните её в формате «CSV UTF-8» или .xlsx без пароля и добавьте снова.",
    } satisfies CodeMessages<UploadErrorCode>),
  },
  he: {
    ...prefixed("errors.load.", {
      "webgpu-unsupported":
        `הדפדפן הזה לא יכול להריץ מודלים על המעבד הגרפי. אפשר לנסות גרסה עדכנית של Chrome, ${RLM}Edge או Safari, או להתחבר לשרת מקומי.`,
      "shader-f16-unsupported": "המעבד הגרפי לא תומך בגרסה הזו של המודל. כדאי לבחור מודל שלא מסומן „לא נתמך במעבד הגרפי הזה”.",
      "out-of-memory": "אין מספיק זיכרון גרפי בשביל המודל הזה. אפשר לסגור כרטיסיות או אפליקציות אחרות, או לבחור מודל קטן יותר.",
      "device-lost": "המעבד הגרפי הפסיק להגיב. כדאי לרענן את הדף ולנסות שוב, או לבחור מודל קטן יותר.",
      network: "ההורדה נקטעה. כדאי לבדוק את החיבור ולנסות שוב – החלקים שכבר הורדו נשמרים.",
      unreachable: "לא ניתן להתחבר לשרת ההורדה. כדאי לבדוק את החיבור לאינטרנט, ה־VPN או חומת האש, ולנסות שוב.",
      "storage-full": "אין מספיק מקום אחסון בשביל המודל הזה. אפשר לפנות מקום או למחוק מודלים שכבר לא בשימוש.",
      "worker-failed": "לא ניתן היה להפעיל את מנוע המודל. כדאי לרענן את הדף ולנסות שוב.",
      "app-updated": "האפליקציה עודכנה מאז שהדף הזה נפתח. כדאי לרענן את הדף ולטעון את המודל שוב.",
      unknown: "לא ניתן היה לטעון את המודל. אפשר לנסות שוב או לבחור מודל אחר.",
    } satisfies CodeMessages<LoadErrorCode>),
    ...prefixed("errors.connect.", {
      "missing-url": "קודם צריך להזין את כתובת השרת.",
      "missing-key": "הספק הזה דורש מפתח API.",
      unreachable: "לא ניתן להתחבר לשרת. כדאי לוודא שהוא פועל ומקבל בקשות מהדף הזה.",
      unauthorized: "השרת דחה את מפתח ה־API. כדאי לבדוק את המפתח ולנסות שוב.",
      "not-found": `לא נמצא כלום בכתובת הזו. כדאי לבדוק את הכתובת – בדרך כלל היא מסתיימת ב־${LRM}/v1.`,
      timeout: "השרת לא הגיב בזמן. כדאי לוודא שהוא פועל ולנסות שוב.",
      "bad-response": "לא ניתן היה לקרוא את התשובה מהשרת. האם זה שרת שתואם ל־OpenAI?",
      "no-models": "החיבור הצליח, אבל אין בשרת מודלים. קודם צריך להוריד או לטעון מודל בשרת.",
      http: "השרת החזיר שגיאה (HTTP {status}).",
    } satisfies CodeMessages<ConnectErrorCode>),
    ...prefixed("errors.connect.hint.", {
      lmstudio: "ב־LM Studio צריך להפעיל CORS בהגדרות השרת (בלשונית Developer) ולוודא שהשרת פועל.",
      llamacpp: "כדאי לוודא ש־llama-server פועל בכתובת הזו, לדוגמה: llama-server -m model.gguf --port 8080",
    } satisfies CodeMessages<ProviderHintPresetId>),
    "errors.connect.hint.localNetwork": "ייתכן שהדפדפן יבקש אישור לגישה למכשירים ברשת המקומית. צריך לאשר ולנסות שוב.",
    "errors.connect.hint.cors": "אם השרת פועל במחשב הזה, צריך לאפשר בהגדרות שלו בקשות מ־{origin} (CORS).",
    ...prefixed("errors.chat.", {
      "not-ready": "עדיין לא נטען מודל. צריך לבחור מודל כדי להתחיל.",
      "stopped-before-answer": "הופסק לפני שנכתבה תשובה.",
      "no-answer": "המודל סיים בלי לכתוב תשובה. אפשר ליצור תשובה מחדש או לנסח את ההודעה אחרת.",
      interrupted: "התשובה נקטעה כי הדף נסגר או רוענן.",
      "context-overflow": "הצ׳אט ארוך מדי לחלון ההקשר של המודל. אפשר להתחיל צ׳אט חדש או לצרף פחות קבצים.",
      unreachable: "לא ניתן להתחבר לשרת. כדאי לוודא שהוא פועל ולנסות שוב.",
      unauthorized: "השרת דחה את מפתח ה־API. אפשר לבדוק אותו בהגדרות.",
      quota: "המכסה או הקרדיט ב־API נגמרו. כדאי לבדוק את החשבון אצל הספק.",
      "rate-limited": "יותר מדי בקשות כרגע. כדאי לחכות רגע ולנסות שוב.",
      timeout: "למודל לקח יותר מדי זמן להגיב. אפשר לנסות שוב או לבחור מודל קטן יותר.",
      server: "אירעה שגיאה בשרת. כדאי לנסות שוב בעוד רגע.",
      "gpu-lost": "המעבד הגרפי הפסיק להגיב, אולי בגלל מחסור בזיכרון. אפשר לטעון את המודל מחדש או לבחור מודל קטן יותר.",
      "invalid-request": "השרת לא הצליח לעבד את הבקשה. כדאי לבדוק את שם המודל ואת ההגדרות.",
      repetition: "התשובה חזרה על עצמה שוב ושוב, ולכן נעצרה.",
      "app-updated": "התשובה לא נכתבה כי האפליקציה עודכנה בזמן שהדף היה פתוח. כדאי לרענן את הדף ולנסות שוב.",
      unknown: "משהו השתבש. אפשר לנסות שוב.",
    } satisfies CodeMessages<ChatErrorCode>),
    ...prefixed("errors.upload.", {
      "too-large": "הקובץ {name} גדול מדי לפתיחה בדפדפן.",
      unreadable: "לא ניתן היה לקרוא את הקובץ {name}. כדאי לוודא שהוא עדיין קיים ולנסות שוב.",
      "storage-full": "אין מספיק מקום באחסון בדפדפן כדי להוסיף את {name}. אפשר למחוק קבצים או מודלים שכבר לא בשימוש.",
      unsupported: `הקובץ {name} אינו קובץ טקסט. אפשר להוסיף קובצי לוג, ${RLM}CSV, ${RLM}JSON, ${RLM}Markdown, קוד או טקסט רגיל אחר.`,
      "legacy-excel": `לא ניתן היה לקרוא את הקובץ {name}: ייתכן שחוברת העבודה של Excel מוגנת בסיסמה או פגומה. אפשר לשמור אותה בפורמט CSV UTF-8 או ${LRM}.xlsx בלי סיסמה ולהוסיף אותה שוב.`,
    } satisfies CodeMessages<UploadErrorCode>),
  },
  ar: {
    ...prefixed("errors.load.", {
      "webgpu-unsupported":
        "لا يمكن لهذا المتصفح تشغيل النماذج على معالج الرسومات. جرّب إصدارًا حديثًا من Chrome أو Edge أو Safari، أو اتصل بخادم محلي.",
      "shader-f16-unsupported": "معالج الرسومات لديك لا يدعم هذا الإصدار من النموذج. اختر نموذجًا لا يحمل علامة «غير مدعوم على معالج الرسومات هذا».",
      "out-of-memory": "ذاكرة معالج الرسومات لا تكفي لهذا النموذج. أغلق علامات التبويب أو التطبيقات الأخرى، أو اختر نموذجًا أصغر.",
      "device-lost": "توقف معالج الرسومات عن الاستجابة. أعد تحميل الصفحة وحاول مجددًا، أو اختر نموذجًا أصغر.",
      network: "انقطع التنزيل. تحقق من اتصالك وحاول مجددًا، فالأجزاء التي نُزّلت تبقى محفوظة.",
      unreachable: "تعذّر الوصول إلى خادم التنزيل. تحقق من اتصالك بالإنترنت أو من شبكة VPN أو جدار الحماية، ثم حاول مجددًا.",
      "storage-full": "لا توجد مساحة تخزين كافية لهذا النموذج. حرّر بعض المساحة أو احذف النماذج التي لم تعد تستخدمها.",
      "worker-failed": "تعذّر تشغيل محرك النموذج. أعد تحميل الصفحة وحاول مجددًا.",
      "app-updated": "تم تحديث التطبيق بعد فتح هذه الصفحة. أعد تحميل الصفحة ثم حمّل النموذج مجددًا.",
      unknown: "تعذّر تحميل النموذج. حاول مجددًا أو اختر نموذجًا آخر.",
    } satisfies CodeMessages<LoadErrorCode>),
    ...prefixed("errors.connect.", {
      "missing-url": "أدخل عنوان الخادم أولًا.",
      "missing-key": "يتطلب هذا المزوّد مفتاح API.",
      unreachable: "تعذّر الوصول إلى الخادم. تأكد من أنه يعمل ويقبل الطلبات من هذه الصفحة.",
      unauthorized: "رفض الخادم مفتاح API. تحقق من المفتاح وحاول مجددًا.",
      "not-found": `لم يُعثر على شيء في هذا العنوان. تحقق من الرابط، فهو ينتهي عادةً بـ ${LRM}/v1.`,
      timeout: "لم يستجب الخادم في الوقت المحدد. تأكد من أنه يعمل وحاول مجددًا.",
      "bad-response": "تعذّرت قراءة رد الخادم. هل هو خادم متوافق مع OpenAI؟",
      "no-models": "تم الاتصال، لكن لا توجد نماذج على الخادم. نزّل نموذجًا أو حمّله على الخادم أولًا.",
      http: "أعاد الخادم خطأً (HTTP {status}).",
    } satisfies CodeMessages<ConnectErrorCode>),
    ...prefixed("errors.connect.hint.", {
      lmstudio: "في LM Studio، فعّل CORS في إعدادات الخادم (علامة التبويب Developer) وتأكد من أن الخادم يعمل.",
      llamacpp: "تأكد من أن llama-server يعمل على هذا العنوان، مثلًا: llama-server -m model.gguf --port 8080",
    } satisfies CodeMessages<ProviderHintPresetId>),
    "errors.connect.hint.localNetwork": "قد يطلب المتصفح إذنًا للوصول إلى الأجهزة على شبكتك المحلية. اسمح بذلك ثم حاول مجددًا.",
    "errors.connect.hint.cors": "إذا كان الخادم يعمل على هذا الكمبيوتر، فاسمح في إعداداته بالطلبات القادمة من {origin} (CORS).",
    ...prefixed("errors.chat.", {
      "not-ready": "لم يُحمَّل أي نموذج بعد. اختر نموذجًا للبدء.",
      "stopped-before-answer": "تم الإيقاف قبل كتابة الإجابة.",
      "no-answer": "انتهى النموذج دون أن يكتب إجابة. جرّب إعادة الإنشاء أو صياغة رسالتك بطريقة أخرى.",
      interrupted: "انقطع هذا الرد لأن الصفحة أُغلقت أو أُعيد تحميلها.",
      "context-overflow": "هذه المحادثة أطول من نافذة السياق في النموذج. ابدأ محادثة جديدة أو أرفق ملفات أقل.",
      unreachable: "تعذّر الوصول إلى الخادم. تأكد من أنه يعمل ثم حاول مجددًا.",
      unauthorized: "رفض الخادم مفتاح API. تحقق منه في الإعدادات.",
      quota: "نفدت حصتك أو رصيدك في API. تحقق من حسابك لدى المزوّد.",
      "rate-limited": "عدد الطلبات كبير جدًا الآن. انتظر قليلًا ثم حاول مجددًا.",
      timeout: "استغرق النموذج وقتًا طويلًا في الرد. حاول مجددًا أو اختر نموذجًا أصغر.",
      server: "حدث خطأ في الخادم. حاول مجددًا بعد قليل.",
      "gpu-lost": "توقف معالج الرسومات عن الاستجابة، ربما بسبب نفاد الذاكرة. أعد تحميل النموذج أو اختر نموذجًا أصغر.",
      "invalid-request": "تعذّر على الخادم معالجة هذا الطلب. تحقق من اسم النموذج والإعدادات.",
      repetition: "أخذ الرد يكرر نفسه، لذا تم إيقافه.",
      "app-updated": "تعذّر إكمال هذا الرد لأن التطبيق حُدِّث بينما كانت الصفحة مفتوحة. أعد تحميل الصفحة وحاول مجددًا.",
      unknown: "حدث خطأ ما. حاول مجددًا.",
    } satisfies CodeMessages<ChatErrorCode>),
    ...prefixed("errors.upload.", {
      "too-large": "الملف {name} أكبر من أن يُفتح في المتصفح.",
      unreadable: "تعذّرت قراءة الملف {name}. تأكد من أنه ما زال موجودًا وحاول مجددًا.",
      "storage-full": "لا توجد مساحة كافية في تخزين المتصفح لإضافة {name}. احذف الملفات أو النماذج التي لم تعد تحتاج إليها.",
      unsupported: "الملف {name} ليس ملفًا نصيًا. أضف ملفات سجل أو CSV أو JSON أو Markdown أو شيفرة أو أي نص عادي.",
      "legacy-excel": `تعذّرت قراءة الملف {name}: قد يكون مصنّف Excel محميًا بكلمة مرور أو تالفًا. احفظه بتنسيق CSV UTF-8 أو ${LRM}.xlsx بدون كلمة مرور ثم أضفه مجددًا.`,
    } satisfies CodeMessages<UploadErrorCode>),
  },
});
