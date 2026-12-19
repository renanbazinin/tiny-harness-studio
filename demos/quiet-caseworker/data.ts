/**
 * Quiet Caseworker: the bundled data. All of it is fictional: Riverbend, its ordinance, its
 * crowns and the four people in the samples are invented, and so are the dates.
 *
 * The rule table is the part a lawyer would read and edit. Each rule names the ordinance line it
 * rests on; logic.ts checks that the line is there and holds the rule's figures before the page
 * shows a result. Whether a rule reads its line correctly is for the lawyer, not for code.
 *
 * How a rule speaks: `met` gives information, the way a leaflet would. First what the ordinance
 * line gives, with its line number, then the visitor's own figure. It never names a conclusion
 * ("you qualify", "the notice is invalid"). A letter point states a fact and asks a question.
 */
import { ordinanceFrom, type Cond, type CountingLines, type LetterSupport, type Rule } from "./logic.js";
import { ORDINANCE_TEXT } from "./ordinance.js";

/** The day the samples are dated around. Logic takes it as an argument and never reads a clock. */
export const TODAY = "2026-12-19";

/** The made-up date the invented ordinance carries (its line 2). The page shows it in the notice at the top. */
export const ORDINANCE_AS_OF = "2026-07-01";

export const ORDINANCE = ordinanceFrom("Riverbend Housing Ordinance", ORDINANCE_TEXT);

const renting: Cond = { renting: true };

export const RULES: readonly Rule[] = [
  {
    id: "R1",
    name: "Rent increase notice",
    when: { all: [renting, { fact: "noticeDays", op: "<", value: 60 }] },
    line: 41,
    met: "The ordinance asks for no fewer than 60 days' written notice before a rent increase starts (line {line}). Your notice gives {noticeDays}.",
    letter: {
      to: "landlord",
      point:
        "Your notice gives me {noticeDays}. The ordinance asks for no fewer than 60 days' written notice before an increase in rent takes effect. Could you tell me how your notice fits with that line?",
    },
    increase: { days: 60 },
  },
  {
    id: "R2",
    name: "Longer notice for long tenancies",
    when: {
      all: [renting, { fact: "tenancyMonths", op: ">=", value: 60 }, { fact: "noticeDays", op: "<", value: 90 }],
    },
    line: 42,
    met: "Where a tenancy has lasted 60 months or longer, the ordinance asks for no fewer than 90 days' notice of a rent increase (line {line}). Your tenancy has lasted {tenancyMonths} and your notice gives {noticeDays}.",
    letter: {
      to: "landlord",
      point:
        "I have lived in this home for {tenancyMonths}, and your notice gives me {noticeDays}. Where a tenancy has lasted 60 months or longer, the ordinance asks for a notice of no fewer than 90 days. Could you tell me how your notice fits with that line?",
    },
    increase: { days: 90 },
  },
  {
    id: "R3",
    name: "Notice given in the first year",
    when: { all: [renting, { fact: "tenancyMonths", op: "<", value: 12 }, { given: "noticeDays" }] },
    line: 43,
    // The rule reads the tenancy as it is today, so the line it rests on is about a notice given
    // in the first 12 months, not about the day an increase would start. "void" is the
    // ordinance's own word, quoted as such on the page and left out of the letter.
    met: "The ordinance says a notice of a rent increase given during the first 12 months of a tenancy is \"void\" (line {line}). Your tenancy has lasted {tenancyMonths} and you have a notice.",
    letter: {
      to: "landlord",
      point:
        "I have lived in this home for {tenancyMonths}. The ordinance has a line about a notice of an increase in rent that is given during the first 12 months of a tenancy. Could you tell me how your notice fits with that line?",
    },
    increase: { freeze: true },
  },
  {
    id: "R4",
    name: "Child housing supplement",
    when: { all: [renting, { fact: "children", op: ">=", value: 1 }, { fact: "income", op: "<=", value: 7200 }] },
    line: 88,
    met: "The ordinance names these conditions for the child housing supplement: a tenant with at least 1 child in the household and a monthly household income of at most 7,200 crowns (line {line}). Your facts: children at home: {children}; household income a month: {income}.",
    letter: {
      to: "office",
      point:
        "Child housing supplement. Children in my household: {children}. Monthly household income: {income}, which is not above 7,200 crowns.",
    },
  },
  {
    id: "R5",
    name: "Large family supplement",
    when: { all: [renting, { fact: "children", op: ">=", value: 3 }, { fact: "income", op: "<=", value: 9500 }] },
    line: 89,
    met: "The ordinance names these conditions for the large family supplement: a tenant with at least 3 children in the household and a monthly household income of at most 9,500 crowns (line {line}). Your facts: children at home: {children}; household income a month: {income}.",
    letter: {
      to: "office",
      point:
        "Large family supplement. Children in my household: {children}. Monthly household income: {income}, which is not above 9,500 crowns.",
    },
  },
  {
    id: "R6",
    name: "Senior rent discount",
    when: { all: [renting, { fact: "age", op: ">=", value: 65 }, { fact: "income", op: "<=", value: 6000 }] },
    line: 79,
    met: "The ordinance names these conditions for the senior rent discount: a tenant aged 65 or over with a monthly household income of at most 6,000 crowns (line {line}). Your facts: age: {age}; household income a month: {income}.",
    letter: {
      to: "office",
      point: "Senior rent discount. My age: {age}. Monthly household income: {income}, which is not above 6,000 crowns.",
    },
  },
  {
    id: "R7",
    name: "Rent burden relief",
    when: {
      all: [renting, { fact: "income", op: "<=", value: 4000 }, { share: ["rent", "income"], over: 40 }],
    },
    line: 48,
    met: "The ordinance names these conditions for applying for rent burden relief: a tenant with a monthly household income of at most 4,000 crowns and a monthly rent above 40 percent of that income (line {line}). Your facts: household income a month: {income}; rent a month: {rent}.",
    letter: {
      to: "office",
      point:
        "Rent burden relief. Monthly household income: {income}, which is not above 4,000 crowns. Monthly rent: {rent}, which is more than 40 percent of that income.",
    },
  },
  {
    id: "R8",
    name: "Deposit cap for tenants under 25",
    when: { all: [renting, { fact: "age", op: "<", value: 25 }] },
    line: 38,
    met: "The ordinance gives 1 month's rent as the largest deposit a landlord may ask from a tenant under 25 (line {line}). Your age: {age}.",
    letter: {
      to: "landlord",
      point:
        // The rule reads the age only: the page does not know whether a deposit was asked for, or
        // how large it is, so the point does not say that one was.
        "My age is {age}. The ordinance has a line about the deposit of a tenant under 25: no more than 1 month's rent. Could you tell me how the deposit for this home fits with that line?",
    },
  },
  {
    id: "R9",
    name: "Rent deferral for job seekers",
    when: { all: [renting, { work: ["unemployed"] }, { fact: "tenancyMonths", op: ">=", value: 6 }] },
    line: 52,
    met: "The ordinance lets a tenant who is unemployed and whose tenancy has lasted 6 months or longer defer rent for up to 2 months (line {line}). Your facts: work: {work}; time in this home: {tenancyMonths}.",
    letter: {
      to: "landlord",
      point:
        "I am unemployed and have lived in this home for {tenancyMonths}. The ordinance has a line about deferring the payment of rent for up to 2 months when a tenant is unemployed and the tenancy has lasted 6 months or longer. Could we talk about deferring my rent under that line?",
    },
  },
  {
    id: "R10",
    name: "Working parent top-up",
    when: {
      all: [
        { work: ["full time", "part time"] },
        { fact: "children", op: ">=", value: 1 },
        { fact: "income", op: "<=", value: 6500 },
      ],
    },
    line: 93,
    met: "The ordinance names these conditions for the working parent top-up: in work, full time or part time, with at least 1 child in the household and a monthly household income of at most 6,500 crowns (line {line}). Your facts: work: {work}; children at home: {children}; household income a month: {income}.",
    letter: {
      to: "office",
      point:
        "Working parent top-up. My work: {work}. Children in my household: {children}. Monthly household income: {income}, which is not above 6,500 crowns.",
    },
  },
  {
    id: "R11",
    name: "Student housing grant",
    when: {
      all: [
        renting,
        { work: ["student"] },
        { fact: "age", op: "<", value: 30 },
        { fact: "income", op: "<=", value: 3000 },
      ],
    },
    line: 83,
    met: "The ordinance names these conditions for the student housing grant: a tenant who is a student under 30 with a monthly household income of at most 3,000 crowns (line {line}). Your facts: work: {work}; age: {age}; household income a month: {income}.",
    letter: {
      to: "office",
      point: "Student housing grant. I am a student. My age: {age}. Monthly household income: {income}, which is not above 3,000 crowns.",
    },
  },
  {
    id: "R12",
    name: "Evictions in winter",
    when: {
      all: [renting, { any: [{ fact: "children", op: ">=", value: 1 }, { fact: "age", op: ">=", value: 65 }] }],
    },
    line: 56,
    quote: ["1 December", "28 February"],
    met: "The ordinance says no eviction of a household with at least 1 child or a person aged 65 or over is to be carried out between 1 December and 28 February (line {line}). Your facts: children at home: {children}; age: {age}.",
    season: { from: [12, 1], to: [2, 28] },
  },
];

/** The ordinance lines the letters cite besides the rules' own, with what each must say. */
export const LETTER_SUPPORT: LetterSupport = {
  keepPaying: { line: 45, needs: ["present rent"] },
  noticeRuns: { line: 21, needs: ["day after"] },
  decision: { line: 68, needs: ["30"] },
  proof: { line: 72, needs: ["proof"] },
};

/** Where the ordinance says how weeks, months and years are counted. */
export const COUNTING_LINES: CountingLines = { week: 18, month: 19, year: 20 };

export type Sample = { id: string; who: string; text: string };

export const SAMPLES: readonly Sample[] = [
  {
    id: "amira",
    who: "Amira, 34, two children",
    text: "I'm 34, two kids, I work part time and make about 5,800 a month, we rent, and the landlord sent a letter that rent goes up in 3 weeks.",
  },
  {
    id: "tomas",
    who: "Tomas, 71, retired",
    text: "I am 71 and retired. My pension is 3,100 a month and the rent is 1,450. I have lived in this flat for 22 years. Last week the owner wrote that the rent will go up in 2 months.",
  },
  {
    id: "mina",
    who: "Mina, 22, student",
    text: "I'm a student, 22 years old, no kids. I get 2,400 a month from a grant and a weekend job, and I have rented my room for 5 months. The landlord now wants a deposit of three months' rent.",
  },
  {
    id: "dana",
    who: "Dana, 41, homeowner",
    text: "We own our house, so no landlord. I'm 41 and work full time, and my partner stays home with our three children. We bring in 6,200 a month.",
  },
];

/** The longest text the page sends to a model: about 175 tokens, so every job stays small. */
export const MAX_TEXT = 700;
