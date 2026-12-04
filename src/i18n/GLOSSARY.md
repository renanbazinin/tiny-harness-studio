# Translation glossary

Preferred terms for the UI in Russian, Hebrew and Arabic. New message namespaces follow this
list so the same thing is called the same way everywhere. Use the natural wording of major apps
localised into these languages, not a literal translation of the English.

## Style per language

**English (source).** Short, plain, sentence case. Say what happened and what to do next
("Not enough GPU memory for this model. Close other tabs or pick a smaller model.").

**Russian.** Modern UI register. Buttons and menu items use the infinitive ("Сохранить",
"Удалить"); messages address the user with lowercase "вы" in the imperative ("Проверьте
подключение"). No "Пожалуйста". Quotes are «ёлочки». Write "ё" (ещё, свёрнуты). Russian "one"
also covers 21, 31, 101…, so every plural form keeps the number. When a second number in the
same sentence would need agreement, use the "noun: number" pattern ("освобождено токенов: ~1 840").

**Hebrew.** Gender-neutral. Buttons and labels are nouns or infinitives ("שליחה", "שמירה",
"טעינת מודל"); messages use impersonal phrasing ("אפשר לנסות שוב", "צריך לבחור מודל",
"כדאי לבדוק"), passive or past forms for system events ("הקובץ הועתק"). Avoid gendered
present-tense verbs ("טוען", "חושב") — use a noun instead ("בטעינה…", "חשיבה"). Use the
Hebrew geresh ׳ (U+05F3), gershayim ״ (U+05F4) and maqaf ־ (U+05BE): צ׳אט, שנ׳, ב־LM Studio,
מ־3. Do not start a message with a Latin word (the paragraph would turn left-to-right): write
"כברירת מחדל, Ollama חוסם…", not "Ollama חוסם…".

**Arabic.** Modern Standard Arabic, short. Buttons are verbal nouns ("حفظ", "إلغاء", "إرسال");
messages use the standard masculine singular imperative of Arabic software UIs ("اختر",
"حاول مجددًا") or impersonal forms ("تعذّر…", "تم…"). Punctuation: Arabic comma "،", question
mark "؟", semicolon "؛"; quotes «». Digits are Latin (formatted by `Intl` with `ar-u-nu-latn`,
never typed by hand). Plurals use all six forms (zero / one / two / few / many / other: لا ملفات,
ملف واحد, ملفان, 3–10 ملفات, 11–99 ملفًا, 100+ ملف). A number that does not pick the plural form
takes the partitive "من": "نحو 1,840 من الرموز". Do not start a message with a Latin word.

**All RTL languages.** Product names, model ids, URLs, commands and file names stay in Latin
script; in components wrap them in `<Ltr>` (or `<code>`), and wrap user or model text in
`<Auto>`. A path or URL that starts with "/" after RTL text gets a leading U+200E (LRM) in the
message so the slash stays with it (see `errors.connect.not-found`).

## Terms

| English | Russian | Hebrew | Arabic | Notes |
| --- | --- | --- | --- | --- |
| model | модель | מודל | نموذج (pl. نماذج) | |
| download (files, a model) | скачать · скачивание | הורדה · להוריד | تنزيل | ru: never "загрузить" for downloads; ar: تنزيل = download, تحميل = load |
| load a model (into GPU memory) | загрузить · загрузка | טעינה · טעינת מודל | تحميل · تحميل النموذج | |
| start a model (download if needed + load) | запустить модель | הפעלת מודל | تشغيل النموذج | the main launcher action |
| on this device | на этом устройстве | במכשיר הזה | على هذا الجهاز | |
| thinking (live indicator) | Размышляет… | חשיבה… | يفكّر… | he: no gendered "חושב" |
| reasoning (the panel, the text) | рассуждения | תהליך החשיבה · חשיבה | التفكير · الاستدلال | |
| answer · reply | ответ | תשובה | إجابة · رد | |
| token · tokens | токен (токена, токенов) | טוקן · טוקנים | رمز · رموز | tok/s: ток/с · טוקנים/שנ׳ · رمز/ث |
| context window | контекстное окно | חלון ההקשר | نافذة السياق | |
| chat · conversation | чат | צ׳אט (שיחה in running text) | محادثة | |
| new chat | Новый чат | צ׳אט חדש | محادثة جديدة | |
| file · document | файл · документ | קובץ · מסמך | ملف · مستند | |
| attach | прикрепить | צירוף · לצרף | إرفاق | |
| tool · tool call | инструмент · вызов инструмента | כלי · קריאה לכלי | أداة · استدعاء أداة | |
| citation · cited (a reply's pointer to file lines) | ссылка на строки (short: ссылка) · цитируемые строки | ציטוט · מצוטט | استشهاد · مستشهد به | ru: the noun is never «цитата»; ar: not اقتباس (that is quoting copied text) |
| server | сервер | שרת | خادم | |
| connect · connection | подключить · подключение | התחברות · להתחבר | اتصال · اتصل | |
| provider | провайдер | ספק | مزوّد | for OpenRouter, OpenAI… |
| API key | API-ключ | מפתח API | مفتاح API | |
| demo | демо | הדגמה | عرض توضيحي | "scripted demo": демо по сценарию · הדגמה מתוסרטת · عرض توضيحي مُعدّ مسبقًا |
| GPU | видеокарта (GPU in compact labels) | מעבד גרפי | معالج الرسومات | |
| GPU memory (VRAM) | видеопамять | זיכרון גרפי | ذاكرة معالج الرسومات | |
| downloaded (cached) | скачана · «Скачано» | הורד · שמור במכשיר | تم التنزيل · مُنزَّل | as a tag on a model card |
| settings | настройки | הגדרות | الإعدادات | |
| stop · stopped | Остановить · остановлено | עצירה · הופסק | إيقاف · تم الإيقاف | |
| regenerate | Сгенерировать заново | יצירה מחדש | إعادة الإنشاء | |
| edit | Изменить | עריכה | تعديل | |
| copy · copied | Копировать · Скопировано | העתקה · הועתק | نسخ · تم النسخ | |
| export | Экспорт · экспортировать | ייצוא | تصدير | |
| retry | Повторить | ניסיון חוזר | إعادة المحاولة | |
| steps | шаги | שלבים | خطوات | activity timeline entries |
| browser storage | хранилище браузера | האחסון בדפדפן | تخزين المتصفح | |
| Nerd Mode | режим разработчика (title: Режим разработчика) | מצב מפתחים | وضع المطوّرين | the advanced 3-pane view; never left in English |
| inspector (Nerd Mode pane) | инспектор | בדיקה · חלונית הבדיקה | الفحص · لوحة الفحص | |
| harness (Nerd Mode, technical) | обвязка | מעטפת | الإطار | the chat view's settings say "file harness": обработка файлов · עיבוד קבצים · معالجة الملفات |
| sample files | файлы-примеры | קבצים לדוגמה | ملفات نموذجية | "load sample files": Добавить файлы-примеры · הוספת קבצים לדוגמה · إضافة ملفات نموذجية |
| jump to latest | К последним сообщениям | מעבר להודעה האחרונה | الانتقال إلى أحدث رسالة | |
| answering in “{title}” | Идёт ответ в чате «{title}» | נכתבת תשובה בצ׳אט „{title}” | جارٍ الرد في محادثة «{title}» | another chat is generating |

## Units and numbers

Never build numbers or units by hand: use `fmt` (`useI18n().fmt`) — `fmt.compact` for token
counts, `fmt.duration` for times, `fmt.megabytes` for sizes, `fmt.percent`, `fmt.number`.
Numbers passed to `t()` are formatted for the locale automatically (ru "1 234", ar Latin digits);
pass identifiers such as ports, years or HTTP codes as strings.
