/**
 * SafeNote's phrasebook: every sentence a note can say, in English, Hebrew, Arabic and Russian.
 *
 * DEMO TRANSLATIONS. No native speaker reviewed them; the page says so in a banner and next to the
 * Copy button (`DEMO_WARNING`). In a real deployment this file is what people translate and sign
 * off, once, by hand, together with the few fixed words logic.ts puts before a date or a time
 * (`dayPhrase`, `timePhrase`) and the way Intl writes a date in each language.
 *
 * A phrase is a template. `{day.on}` is a slot that code fills (the part after the dot is the
 * grammatical form: "on Thursday" or "by Thursday"); `[ ... ]` is an optional piece that is left
 * out when its slot has no value. A phrase has the same slots in every language: a test checks it.
 *
 * What a slot may take, so that nothing code fills in needs agreement (gender, number, case) with
 * the words around it:
 *
 * - `day`: a calendar date, written out by Intl with the language's own fixed little word;
 * - `time`: a clock time in digits, with a fixed little word;
 * - `amount`: digits and a currency sign as Intl writes it ("8 $"; Arabic gets "8 US$"), never a
 *   currency word that would change with the number;
 * - `place`: a place from `PLACES`, whose "to" and "at" forms are written in full per language.
 *
 * There is no slot for a name or for a counted thing. A line about one child says "your child":
 * Russian ("ребёнок") and Arabic ("طفل") use their general word for a child, which is masculine
 * in grammar and stands for a child of either sex, and Hebrew, which has no such word, writes
 * both forms out with a slash (also in the two tap-replies about "our child", R-01 and R-02, so
 * that every language says what the English says). Whether that reads well is for the native
 * reviewer to say. A slot stands on its own in the template, with a space or a punctuation mark
 * on each side (`checkPhrasebook` refuses a slot glued to a word, and a word right after the
 * amount). That check cannot tell in general whether a word next to a slot would have to agree
 * with the value, so a new phrase still needs a reader who knows the language.
 */

/** The page's warning, shown in a banner above everything else. */
export const DEMO_WARNING =
  "Demo phrasebook. The Hebrew, Arabic and Russian lines were not reviewed by a native speaker. Do not send them to real families.";

/** Its short form, next to the Copy button. */
export const DEMO_WARNING_SHORT = "Demo phrasebook, not reviewed by a native speaker: do not send this to a real family.";

export type Lang = "he" | "ar" | "ru";
export type AnyLang = "en" | Lang;
export type Texts = Record<AnyLang, string>;
export type SlotKind = "amount" | "day" | "time" | "place";

export const LANGS: ReadonlyArray<{ id: Lang; label: string; native: string; dir: "rtl" | "ltr"; locale: string }> = [
  // Western digits on purpose: a sender who cannot read the language can still check the numbers.
  { id: "he", label: "Hebrew", native: "עברית", dir: "rtl", locale: "he-IL-u-nu-latn-ca-gregory" },
  { id: "ar", label: "Arabic", native: "العربية", dir: "rtl", locale: "ar-u-nu-latn-ca-gregory" },
  { id: "ru", label: "Russian", native: "Русский", dir: "ltr", locale: "ru-RU" },
];

export const LOCALE: Record<AnyLang, string> = {
  en: "en-US",
  he: "he-IL-u-nu-latn-ca-gregory",
  ar: "ar-u-nu-latn-ca-gregory",
  ru: "ru-RU",
};

export const DIR: Record<AnyLang, "rtl" | "ltr"> = { en: "ltr", he: "rtl", ar: "rtl", ru: "ltr" };

export type Polarity = "plain" | "negative" | "either";

export type Phrase = {
  /** Stable id, shown to the sender: "P-05". */
  id: string;
  /** The short name the model answers with. Unique. */
  name: string;
  text: Texts;
  /**
   * Key words. Code accepts the phrase for a sentence only when every group has a hit in it.
   * "x*" matches any word that starts with x; "#amount" means an amount of money.
   */
  anchors: string[][];
  /** More words that put the phrase on the candidate list (they never make it acceptable). */
  keywords?: string[];
  /**
   * "plain": refused when the sentence says no or not. "negative": refused unless the sentence
   * says no exactly once ("not cancelled" says it twice, and means yes). "either": not checked
   * (a greeting, a thank-you).
   */
  polarity: Polarity;
  /** Words that count as this phrase's "no" ("holiday" for "no school"). */
  negativeWords?: string[];
  /**
   * For a "plain" phrase whose own wording holds a no ("did not feel well", "no need to send"):
   * a pattern for the ways of saying exactly that, in lower case. Code takes them out of the
   * sentence before it looks for a no, so "lunch is not provided" is still refused.
   */
  ownNo?: string;
  /** True for a phrase that tells what happened: its day is counted backwards from today. */
  past?: true;
  /** Tap-replies the family is offered when this phrase is in the note. */
  replies?: string[];
};

export type Place = {
  id: string;
  /** The name on the model's list. */
  name: string;
  /** The sentence must hold one of these before code accepts the place. */
  cues: string[];
  to: Texts;
  at: Texts;
};

export type Reply = { id: string; text: Texts; general?: boolean };

export const PLACES: readonly Place[] = [
  {
    id: "science-museum",
    name: "science museum",
    cues: ["science museum"],
    to: { en: "to the science museum", he: "למוזיאון המדע", ar: "إلى متحف العلوم", ru: "в Музей науки" },
    at: { en: "at the science museum", he: "במוזיאון המדע", ar: "في متحف العلوم", ru: "в Музее науки" },
  },
  {
    id: "zoo",
    name: "zoo",
    cues: ["zoo"],
    to: { en: "to the zoo", he: "לגן החיות", ar: "إلى حديقة الحيوانات", ru: "в зоопарк" },
    at: { en: "at the zoo", he: "בגן החיות", ar: "في حديقة الحيوانات", ru: "в зоопарке" },
  },
  {
    id: "library",
    name: "library",
    cues: ["library"],
    to: { en: "to the library", he: "לספרייה", ar: "إلى المكتبة", ru: "в библиотеку" },
    at: { en: "at the library", he: "בספרייה", ar: "في المكتبة", ru: "в библиотеке" },
  },
  {
    id: "swimming-pool",
    name: "swimming pool",
    cues: ["swimming pool", "pool"],
    to: { en: "to the swimming pool", he: "לבריכת השחייה", ar: "إلى المسبح", ru: "в бассейн" },
    at: { en: "at the swimming pool", he: "בבריכת השחייה", ar: "في المسبح", ru: "в бассейне" },
  },
  {
    id: "school-hall",
    name: "school hall",
    cues: ["school hall", "hall", "auditorium"],
    to: { en: "to the school hall", he: "לאולם בית הספר", ar: "إلى قاعة المدرسة", ru: "в школьный зал" },
    at: { en: "in the school hall", he: "באולם בית הספר", ar: "في قاعة المدرسة", ru: "в школьном зале" },
  },
  {
    id: "classroom",
    name: "classroom",
    cues: ["classroom"],
    to: { en: "to the classroom", he: "לכיתה", ar: "إلى غرفة الصف", ru: "в класс" },
    at: { en: "in the classroom", he: "בכיתה", ar: "في غرفة الصف", ru: "в классе" },
  },
  {
    id: "city-park",
    name: "city park",
    cues: ["city park", "park"],
    to: { en: "to the city park", he: "לפארק העירוני", ar: "إلى الحديقة العامة", ru: "в городской парк" },
    at: { en: "in the city park", he: "בפארק העירוני", ar: "في الحديقة العامة", ru: "в городском парке" },
  },
  {
    id: "theatre",
    name: "theatre",
    cues: ["theatre", "theater"],
    to: { en: "to the theatre", he: "לתיאטרון", ar: "إلى المسرح", ru: "в театр" },
    at: { en: "at the theatre", he: "בתיאטרון", ar: "في المسرح", ru: "в театре" },
  },
  {
    id: "health-clinic",
    name: "health clinic",
    cues: ["health clinic", "clinic"],
    to: { en: "to the health clinic", he: "למרפאה", ar: "إلى العيادة", ru: "в поликлинику" },
    at: { en: "at the health clinic", he: "במרפאה", ar: "في العيادة", ru: "в поликлинике" },
  },
];

export const REPLIES: readonly Reply[] = [
  {
    id: "R-01",
    text: {
      en: "We confirm that our child will join the trip.",
      he: "מאשרים שילדנו/ילדתנו ישתתף/תשתתף בטיול.",
      ar: "نؤكد مشاركة طفلنا في الرحلة.",
      ru: "Подтверждаем, что наш ребёнок поедет на экскурсию.",
    },
  },
  {
    id: "R-02",
    text: {
      en: "Our child will not join the trip.",
      he: "ילדנו/ילדתנו לא ישתתף/תשתתף בטיול.",
      ar: "لن يشارك طفلنا في الرحلة.",
      ru: "Наш ребёнок не поедет на экскурсию.",
    },
  },
  {
    id: "R-03",
    text: {
      en: "We will send the money.",
      he: "נשלח את הכסף.",
      ar: "سنرسل المبلغ.",
      ru: "Мы передадим деньги.",
    },
  },
  {
    id: "R-04",
    text: {
      en: "We need help with the payment.",
      he: "אנחנו צריכים עזרה בתשלום.",
      ar: "نحتاج إلى مساعدة في الدفع.",
      ru: "Нам нужна помощь с оплатой.",
    },
  },
  {
    id: "R-05",
    text: {
      en: "We signed the form and will send it back.",
      he: "חתמנו על הטופס ונחזיר אותו.",
      ar: "وقّعنا الاستمارة وسنعيدها.",
      ru: "Мы подписали бланк и вернём его.",
    },
  },
  {
    id: "R-06",
    text: { en: "We will come.", he: "נגיע.", ar: "سنحضر.", ru: "Мы придём." },
  },
  {
    id: "R-07",
    text: {
      en: "We cannot come at that time. Please offer another time.",
      he: "לא נוכל להגיע במועד הזה. נא להציע מועד אחר.",
      ar: "لا نستطيع الحضور في هذا الموعد. الرجاء اقتراح موعد آخر.",
      ru: "Мы не сможем прийти в это время. Пожалуйста, предложите другое время.",
    },
  },
  {
    id: "R-08",
    text: { en: "We will call.", he: "נתקשר.", ar: "سنتصل.", ru: "Мы позвоним." },
  },
  {
    id: "R-09",
    general: true,
    text: { en: "Thank you.", he: "תודה.", ar: "شكرًا.", ru: "Спасибо." },
  },
  {
    id: "R-10",
    general: true,
    text: {
      en: "Please call us.",
      he: "נא להתקשר אלינו.",
      ar: "الرجاء الاتصال بنا.",
      ru: "Пожалуйста, позвоните нам.",
    },
  },
  {
    id: "R-11",
    general: true,
    text: {
      en: "We did not understand the message. Please call us.",
      he: "לא הבנו את ההודעה. נא להתקשר אלינו.",
      ar: "لم نفهم الرسالة. الرجاء الاتصال بنا.",
      ru: "Мы не поняли сообщение. Пожалуйста, позвоните нам.",
    },
  },
];

const CHILD_KEYWORDS = ["today", "was", "class", "lesson"];

export const PHRASES: readonly Phrase[] = [
  {
    id: "P-01",
    name: "greeting",
    polarity: "either",
    anchors: [["hello", "hi", "dear", "greetings", "good morning", "good afternoon", "good evening"]],
    text: { en: "Hello,", he: "שלום רב,", ar: "تحية طيبة،", ru: "Здравствуйте!" },
  },
  {
    id: "P-02",
    name: "thanks",
    polarity: "either",
    anchors: [["thank", "thanks", "thank you"]],
    text: { en: "Thank you.", he: "תודה.", ar: "شكرًا لكم.", ru: "Спасибо." },
  },
  {
    id: "P-03",
    name: "class trip",
    polarity: "plain",
    anchors: [["trip", "outing", "excursion"]],
    keywords: ["museum", "zoo", "going", "bus"],
    replies: ["R-01", "R-02"],
    text: {
      en: "There is a class trip[ {place.to}] {day.on}.",
      he: "הכיתה יוצאת לטיול[ {place.to}] {day.on}.",
      ar: "سيخرج الصف في رحلة[ {place.to}] {day.on}.",
      ru: "Класс едет на экскурсию[ {place.to}] {day.on}.",
    },
  },
  {
    id: "P-04",
    name: "trip cancelled",
    polarity: "negative",
    anchors: [
      ["trip", "outing", "excursion"],
      ["cancel*", "called off"],
    ],
    text: {
      en: "The class trip is cancelled.",
      he: "הטיול הכיתתי בוטל.",
      ar: "تم إلغاء رحلة الصف.",
      ru: "Экскурсия класса отменена.",
    },
  },
  {
    id: "P-05",
    name: "send money",
    polarity: "plain",
    anchors: [["#amount", "money", "pay", "payment", "fee", "cost", "cash"]],
    replies: ["R-03", "R-04"],
    text: {
      en: "Please send {amount}[ {day.by}].",
      he: "נא לשלוח {amount}[ {day.by}].",
      ar: "الرجاء إرسال مبلغ {amount}[ {day.by}].",
      ru: "Пожалуйста, передайте {amount}[ {day.by}].",
    },
  },
  {
    id: "P-06",
    name: "signed form",
    polarity: "plain",
    anchors: [["form", "slip", "permission", "consent", "sign", "signature"]],
    replies: ["R-05"],
    text: {
      en: "Please sign the form and send it back[ {day.by}].",
      he: "נא לחתום על הטופס ולהחזיר אותו[ {day.by}].",
      ar: "الرجاء توقيع الاستمارة وإعادتها[ {day.by}].",
      ru: "Пожалуйста, подпишите бланк и верните его[ {day.by}].",
    },
  },
  {
    id: "P-07",
    name: "pack lunch",
    polarity: "plain",
    anchors: [["lunch", "sandwich"]],
    keywords: ["pack", "food"],
    text: {
      en: "Please send a lunch from home.",
      he: "נא לשלוח ארוחת צהריים מהבית.",
      ar: "الرجاء إرسال وجبة غداء من البيت.",
      ru: "Пожалуйста, дайте ребёнку с собой обед из дома.",
    },
  },
  {
    id: "P-08",
    name: "lunch provided",
    polarity: "plain",
    ownNo: String.raw`\bno need\b|\b(?:do not|don't|dont|need not|needn't|neednt) (?:need to )?(?:send|pack|bring)\b`,
    anchors: [
      ["lunch", "food", "meal"],
      ["provid*", "includ*", "serv*", "no need", "will eat", "not send", "not pack", "dont send", "dont pack"],
    ],
    text: {
      en: "There is no need to send lunch: lunch is provided.",
      he: "אין צורך לשלוח ארוחת צהריים: הארוחה מסופקת.",
      ar: "لا حاجة لإرسال وجبة غداء: سيتم تقديم الغداء.",
      ru: "Обед с собой давать не нужно: детей накормят.",
    },
  },
  {
    id: "P-09",
    name: "no nuts",
    polarity: "negative",
    anchors: [["nut", "peanut"]],
    keywords: ["allergy", "allergic"],
    text: {
      en: "Please do not send food that contains nuts.",
      he: "נא לא לשלוח מזון שמכיל אגוזים.",
      ar: "الرجاء عدم إرسال طعام يحتوي على مكسرات.",
      ru: "Пожалуйста, не давайте с собой еду с орехами.",
    },
  },
  {
    id: "P-10",
    name: "water bottle",
    polarity: "plain",
    anchors: [["water", "bottle"]],
    keywords: ["drink"],
    text: {
      en: "Please send a water bottle.",
      he: "נא לשלוח בקבוק מים.",
      ar: "الرجاء إرسال زجاجة ماء.",
      ru: "Пожалуйста, дайте ребёнку с собой бутылку воды.",
    },
  },
  {
    id: "P-11",
    name: "hat",
    polarity: "plain",
    anchors: [["hat", "cap"]],
    text: {
      en: "Please send a hat.",
      he: "נא לשלוח כובע.",
      ar: "الرجاء إرسال قبعة.",
      ru: "Пожалуйста, дайте ребёнку с собой головной убор.",
    },
  },
  {
    id: "P-12",
    name: "sports clothes",
    polarity: "plain",
    anchors: [["sport", "pe", "gym", "kit", "trainer", "sneaker"]],
    text: {
      en: "Please send sports clothes and sports shoes[ {day.on}].",
      he: "נא לשלוח בגדי ספורט ונעלי ספורט[ {day.on}].",
      ar: "الرجاء إرسال ملابس رياضية وحذاء رياضي[ {day.on}].",
      ru: "Пожалуйста, дайте ребёнку с собой спортивную форму и спортивную обувь[ {day.on}].",
    },
  },
  {
    id: "P-13",
    name: "no school",
    polarity: "negative",
    negativeWords: ["holiday", "day off"],
    anchors: [
      ["school", "class", "lesson"],
      ["no", "closed", "holiday", "day off", "cancel*"],
    ],
    text: {
      en: "There is no school {day.on}.",
      he: "אין לימודים {day.on}.",
      ar: "لا توجد دراسة {day.on}.",
      ru: "Занятий не будет {day.on}.",
    },
  },
  {
    id: "P-14",
    name: "early finish",
    polarity: "plain",
    anchors: [["early", "half day", "short day"]],
    keywords: ["finish", "end", "close"],
    text: {
      en: "School ends early {day.on}[, {time.at}].",
      he: "הלימודים מסתיימים מוקדם {day.on}[, {time.at}].",
      ar: "تنتهي الدراسة مبكرًا {day.on}[، {time.at}].",
      ru: "Занятия закончатся раньше обычного {day.on}[, {time.at}].",
    },
  },
  {
    id: "P-15",
    name: "arrive by",
    polarity: "plain",
    anchors: [["arriv*", "be at", "be there", "be here", "come by", "come at", "drop off", "at the gate", "on time"]],
    keywords: ["gate", "start"],
    text: {
      en: "Please be at school {time.by}[ {day.on}].",
      he: "נא להגיע לבית הספר {time.by}[ {day.on}].",
      ar: "الرجاء الحضور إلى المدرسة {time.by}[ {day.on}].",
      ru: "Пожалуйста, будьте в школе {time.by}[, {day.on}].",
    },
  },
  {
    id: "P-16",
    name: "pick up",
    polarity: "plain",
    anchors: [["pick up", "pickup", "collect", "collection"]],
    text: {
      en: "Please pick up the children {time.at}[ {day.on}].",
      he: "נא לאסוף את הילדים {time.at}[ {day.on}].",
      ar: "الرجاء استلام الأطفال {time.at}[ {day.on}].",
      ru: "Пожалуйста, заберите детей {time.at}[, {day.on}].",
    },
  },
  {
    id: "P-17",
    name: "parents meeting",
    polarity: "plain",
    anchors: [["meeting", "conference", "parents evening"]],
    replies: ["R-06", "R-07"],
    text: {
      en: "There is a parents' meeting {day.on}[ {time.at}][ {place.at}].",
      he: "אסיפת הורים תתקיים {day.on}[ {time.at}][ {place.at}].",
      ar: "يُعقد اجتماع أولياء الأمور {day.on}[ {time.at}][ {place.at}].",
      ru: "Родительское собрание состоится {day.on}[ {time.at}][ {place.at}].",
    },
  },
  {
    id: "P-18",
    name: "class photos",
    polarity: "plain",
    anchors: [["photo", "picture", "photograph*"]],
    text: {
      en: "Class photos will be taken {day.on}.",
      he: "צילומי הכיתה יתקיימו {day.on}.",
      ar: "سيتم التقاط الصور الصفية {day.on}.",
      ru: "Фотосъёмка класса состоится {day.on}.",
    },
  },
  {
    id: "P-19",
    name: "library books",
    polarity: "plain",
    anchors: [["book"], ["library", "return", "due", "back"]],
    text: {
      en: "Please return the library books[ {day.by}].",
      he: "נא להחזיר את ספרי הספרייה[ {day.by}].",
      ar: "الرجاء إعادة كتب المكتبة[ {day.by}].",
      ru: "Пожалуйста, верните библиотечные книги[ {day.by}].",
    },
  },
  {
    id: "P-20",
    name: "child unwell",
    polarity: "plain",
    past: true,
    ownNo: String.raw`\b(?:not|[a-z]+n't|didnt|doesnt|isnt|wasnt) (?:feel(?:ing)? |look(?:ing)? )?(?:very |so |too )?well\b`,
    anchors: [
      [
        "sick",
        "unwell",
        "ill",
        "poorly",
        "fever",
        "temperature",
        "headache",
        "stomach",
        "vomit*",
        "threw up",
        "not feel well",
        "didnt feel well",
        "doesnt feel well",
        "isnt feel well",
        "wasnt feel well",
        "not well",
        "isnt well",
        "wasnt well",
      ],
    ],
    keywords: CHILD_KEYWORDS,
    replies: ["R-08"],
    text: {
      en: "Your child did not feel well at school[ {day.on}].",
      he: "ילדכם/ילדתכם לא הרגיש/ה טוב בבית הספר[ {day.on}].",
      ar: "شعر طفلكم بتوعك في المدرسة[ {day.on}].",
      ru: "Ваш ребёнок плохо себя чувствовал в школе[ {day.on}].",
    },
  },
  {
    id: "P-21",
    name: "child hurt",
    polarity: "plain",
    past: true,
    anchors: [["hurt", "fell", "fall", "bump", "bang", "scrape", "scratch", "injur*", "accident", "bruise", "cut"]],
    keywords: CHILD_KEYWORDS,
    replies: ["R-08"],
    text: {
      en: "Your child was slightly hurt at school[ {day.on}].",
      he: "ילדכם/ילדתכם נפצע/ה קל בבית הספר[ {day.on}].",
      ar: "تعرّض طفلكم لإصابة خفيفة في المدرسة[ {day.on}].",
      ru: "Ваш ребёнок получил небольшую травму в школе[ {day.on}].",
    },
  },
  {
    id: "P-22",
    name: "child did well",
    polarity: "plain",
    past: true,
    anchors: [
      [
        "great",
        "did well",
        "very well",
        "well done",
        "excellent",
        "wonderful",
        "fantastic",
        "brilliant",
        "proud",
        "good work",
        "good job",
        "worked hard",
      ],
    ],
    keywords: CHILD_KEYWORDS,
    text: {
      en: "Your child did very well at school[ {day.on}].",
      he: "ילדכם/ילדתכם הצליח/ה מאוד בבית הספר[ {day.on}].",
      ar: "كان أداء طفلكم ممتازًا في المدرسة[ {day.on}].",
      ru: "Ваш ребёнок отлично занимался в школе[ {day.on}].",
    },
  },
  {
    id: "P-23",
    name: "child late",
    polarity: "plain",
    past: true,
    anchors: [["late", "tardy"]],
    keywords: CHILD_KEYWORDS,
    text: {
      en: "Your child arrived late at school[ {day.on}].",
      he: "ילדכם/ילדתכם איחר/ה לבית הספר[ {day.on}].",
      ar: "وصل طفلكم متأخرًا إلى المدرسة[ {day.on}].",
      ru: "Ваш ребёнок опоздал в школу[ {day.on}].",
    },
  },
  {
    id: "P-24",
    name: "call us",
    polarity: "plain",
    anchors: [["call", "phone", "ring", "contact"]],
    replies: ["R-08"],
    text: {
      en: "Please call us.",
      he: "נא להתקשר אלינו.",
      ar: "الرجاء الاتصال بنا.",
      ru: "Пожалуйста, позвоните нам.",
    },
  },
  {
    id: "P-25",
    name: "appointment",
    polarity: "plain",
    anchors: [["appointment", "checkup", "check up"]],
    replies: ["R-06", "R-07"],
    text: {
      en: "Your appointment is {day.on}[ {time.at}][ {place.at}].",
      he: "התור שלכם {day.on}[ {time.at}][ {place.at}].",
      ar: "موعدكم {day.on}[ {time.at}][ {place.at}].",
      ru: "Вы записаны на приём {day.on}[ {time.at}][ {place.at}].",
    },
  },
  {
    id: "P-26",
    name: "appointment cancelled",
    polarity: "negative",
    anchors: [["appointment", "checkup", "check up"], ["cancel*"]],
    replies: ["R-08"],
    text: {
      en: "Your appointment[ {day.on}] is cancelled.",
      he: "התור שלכם[ {day.on}] בוטל.",
      ar: "تم إلغاء موعدكم[ {day.on}].",
      ru: "Ваш приём[ {day.on}] отменён.",
    },
  },
  {
    id: "P-27",
    name: "bring id",
    polarity: "plain",
    anchors: [["id", "identity"]],
    text: {
      en: "Please bring your identity card.",
      he: "נא להביא תעודת זהות.",
      ar: "الرجاء إحضار بطاقة الهوية.",
      ru: "Пожалуйста, возьмите с собой удостоверение личности.",
    },
  },
  {
    id: "P-28",
    name: "no food before",
    polarity: "negative",
    negativeWords: ["fast", "empty stomach"],
    anchors: [["eat", "food", "fast", "breakfast", "empty stomach"]],
    text: {
      en: "Please do not eat before the appointment.",
      he: "נא לא לאכול לפני התור.",
      ar: "الرجاء عدم تناول الطعام قبل الموعد.",
      ru: "Пожалуйста, не ешьте перед приёмом.",
    },
  },
  {
    id: "P-29",
    name: "results ready",
    polarity: "plain",
    anchors: [["result"]],
    keywords: ["test", "ready"],
    replies: ["R-08"],
    text: {
      en: "Your test results are ready.",
      he: "תוצאות הבדיקה שלכם מוכנות.",
      ar: "نتائج فحوصاتكم جاهزة.",
      ru: "Результаты ваших анализов готовы.",
    },
  },
  {
    id: "P-30",
    name: "vaccination day",
    polarity: "plain",
    anchors: [["vaccin*", "immuni*", "jab", "shot"]],
    text: {
      en: "Vaccinations will be given at school {day.on}.",
      he: "חיסונים יינתנו בבית הספר {day.on}.",
      ar: "ستُعطى التطعيمات في المدرسة {day.on}.",
      ru: "Вакцинация пройдёт в школе {day.on}.",
    },
  },
  {
    id: "P-31",
    name: "repair visit",
    polarity: "plain",
    anchors: [["repair", "plumber", "electrician", "technician", "fix", "maintenance", "handyman"]],
    text: {
      en: "A repair worker will come to your home {day.on}[ {time.at}].",
      he: "איש תיקונים יגיע לביתכם {day.on}[ {time.at}].",
      ar: "سيحضر عامل الصيانة إلى منزلكم {day.on}[ {time.at}].",
      ru: "Мастер придёт к вам домой {day.on}[ {time.at}].",
    },
  },
  {
    id: "P-32",
    name: "water off",
    polarity: "plain",
    ownNo: String.raw`\b(?:is|are|was|were|be) off\b|\bno water\b(?! (?:cut|outage|shut))`,
    anchors: [["water"], ["off", "cut", "outage", "no water", "shut"]],
    text: {
      en: "The water will be turned off {day.on}.",
      he: "תהיה הפסקת מים {day.on}.",
      ar: "ستُقطع المياه {day.on}.",
      ru: "Воду отключат {day.on}.",
    },
  },
  {
    id: "P-33",
    name: "rent due",
    polarity: "plain",
    anchors: [["rent"]],
    text: {
      en: "Please pay the rent {day.by}.",
      he: "נא לשלם את שכר הדירה {day.by}.",
      ar: "الرجاء دفع الإيجار {day.by}.",
      ru: "Пожалуйста, оплатите аренду {day.by}.",
    },
  },
];

export type Phrasebook = { phrases: readonly Phrase[]; places: readonly Place[]; replies: readonly Reply[] };

export const BOOK: Phrasebook = { phrases: PHRASES, places: PLACES, replies: REPLIES };
