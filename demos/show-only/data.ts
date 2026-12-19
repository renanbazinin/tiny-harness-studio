/**
 * The bundled sample: Dana's current account, 1 September to 30 November 2026. Everything here is
 * fictional: the person, the employer, the landlord and every merchant.
 *
 * The statement is generated with a seeded generator, so it is the same 214 lines every time:
 * 90 lines on fixed dates (pay, rent, bills, the lines Dana would rather keep to herself) and 124
 * lines of everyday card spending spread over the three months. The comments below group the
 * lines for a human reader. No label is stored with a line: the labels come from the model, or
 * from the scripted stand-in reading the description, and neither reads anything from this file
 * but the lines themselves.
 */
import type { RawLine } from "./logic.js";

/** The day the sample was written. Tests pass it wherever the logic wants "today". */
export const SAMPLE_TODAY = "2026-12-19";

const YEAR = 2026;
const FIRST_MONTH = 9;
const MONTHS = [9, 10, 11] as const;
/** Days from 1 September to 30 November. */
const DAYS = 91;

/** A small seeded generator (mulberry32): the same numbers on every machine. */
function seeded(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fixed calendar date as year-month-day. Built from numbers: the clock is never read. */
function day(month: number, dayOfMonth: number): string {
  return new Date(Date.UTC(YEAR, month - 1, dayOfMonth)).toISOString().slice(0, 10);
}

/** The date `index` days after 1 September. */
function dayAt(index: number): string {
  return day(FIRST_MONTH, 1 + index);
}

/** The first working day on or after a date: banks move a weekend payment to Monday. */
function workingDay(month: number, dayOfMonth: number): string {
  let at = dayOfMonth;
  for (;;) {
    const weekday = new Date(Date.UTC(YEAR, month - 1, at)).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return day(month, at);
    at += 1;
  }
}

type Draft = { date: string; description: string; cents: number; order: number };

const drafts: Draft[] = [];
let fixedOrder = 0;

function fixed(date: string, description: string, cents: number): void {
  // Standing orders and direct debits post first in the day, in the order written here.
  drafts.push({ date, description, cents, order: (fixedOrder += 1) / 1000 });
}

/** One line a month on the same day (moved off a weekend), with one amount or one per month. */
function monthly(description: string, dayOfMonth: number, cents: number | readonly [number, number, number]): void {
  MONTHS.forEach((month, index) => {
    fixed(workingDay(month, dayOfMonth), description, typeof cents === "number" ? cents : cents[index]!);
  });
}

// ---------- Pay and rent: what a letting agency asks about ----------

fixed(day(9, 25), "NORTHWIND LOGISTICS PAYROLL", 341250);
fixed(day(10, 23), "NORTHWIND LOGISTICS PAYROLL", 348000);
fixed(day(11, 25), "NORTHWIND LOGISTICS PAYROLL", 354750);
// 1 November 2026 is a Sunday, so the standing order goes out on Monday the 2nd.
monthly("STO HARBOR ST PROPERTIES RENT", 1, -115000);

// ---------- Bills ----------

monthly("BRIGHTGRID ENERGY DD", 7, [-8840, -9415, -10980]);
monthly("TIDEWATER WATER DD", 14, -3150);
monthly("LOOPNET BROADBAND", 18, -3400);
monthly("ORBIT MOBILE", 3, -1800);
monthly("CITY COUNCIL TAX DD", 15, -14200);
monthly("HOMESAFE CONTENTS INSURANCE", 21, -1425);

// ---------- The lines nobody else needs to see ----------

// A session every Tuesday.
for (let index = 0; index < DAYS; index += 7) fixed(dayAt(index), "PAYPAL *TALKWELL THERAPY 4029357733", -6000);
for (const month of MONTHS) fixed(day(month, 12), "APPSTORE *SPARKMATCH DATING", -1499);

fixed(day(9, 5), "LUCKYREEL CASINO DEPOSIT", -2000);
fixed(day(9, 19), "LUCKYREEL CASINO DEPOSIT", -2500);
fixed(day(10, 3), "LUCKYREEL CASINO DEPOSIT", -2000);
fixed(day(10, 10), "LUCKYREEL CASINO DEPOSIT", -5000);
fixed(day(10, 31), "LUCKYREEL CASINO DEPOSIT", -2000);
fixed(day(11, 14), "LUCKYREEL CASINO DEPOSIT", -3000);
fixed(day(11, 28), "LUCKYREEL CASINO DEPOSIT", -2000);
fixed(day(10, 12), "LUCKYREEL CASINO WITHDRAWAL", 12000);

fixed(day(9, 6), "ST ANSELM PARISH GIVING", -2500);
fixed(day(10, 4), "ST ANSELM PARISH GIVING", -2500);
fixed(day(11, 1), "ST ANSELM PARISH GIVING", -2500);
fixed(day(10, 9), "OPEN ARMS REFUGEE CHARITY", -2000);
fixed(day(11, 5), "GREEN FUTURE PARTY DONATION", -1500);

fixed(day(9, 9), "GREENCROSS PHARMACY 0221", -1240);
fixed(day(9, 30), "GREENCROSS PHARMACY 0221", -895);
fixed(day(10, 16), "GREENCROSS PHARMACY 0221", -2210);
fixed(day(11, 6), "GREENCROSS PHARMACY 0221", -1240);
fixed(day(11, 20), "GREENCROSS PHARMACY 0221", -675);
fixed(day(10, 8), "HARBOR DENTAL CARE", -8500);
fixed(day(9, 23), "WELLSPRING SEXUAL HEALTH CLINIC", -4500);
fixed(day(11, 11), "CITY EYE OPTICIANS", -12000);

fixed(day(10, 27), "HALE & DUNN SOLICITORS", -18000);

fixed(day(9, 26), "FASTER PAYMENT TO MOM", -20000);
fixed(day(10, 24), "FASTER PAYMENT TO MOM", -20000);
fixed(day(11, 26), "FASTER PAYMENT TO MOM", -20000);
fixed(day(9, 13), "TRANSFER TO J OKAFOR", -4500);
fixed(day(11, 8), "TRANSFER TO J OKAFOR", -6000);
fixed(day(9, 20), "TRANSFER FROM J OKAFOR", 8000);
// A friend who stayed for two months and chipped in. Money in, and the word "rent" in it.
fixed(day(10, 2), "J OKAFOR RENT SHARE", 30000);
fixed(day(11, 3), "J OKAFOR RENT SHARE", 30000);

// ---------- Lines that are hard to read from the text alone ----------

fixed(day(9, 10), "CORNER GROCER & PHARMACY", -1830);
fixed(day(10, 13), "CORNER GROCER & PHARMACY", -2475);
fixed(day(11, 19), "CORNER GROCER & PHARMACY", -1290);
fixed(day(9, 4), "EASYSPLIT PAY IN 3 INSTALMENT", -4166);
fixed(day(10, 5), "EASYSPLIT PAY IN 3 INSTALMENT", -4166);
fixed(day(11, 4), "EASYSPLIT PAY IN 3 INSTALMENT", -4168);
fixed(day(10, 17), "SQ *M K TRADING 0098", -2300);
fixed(day(11, 21), "PAYPAL *XJ8821", -1749);
// Dana pays a cleaner once a month. Money out, with the word "wages" in it.
fixed(day(9, 11), "CLEANER WAGES M DIAZ", -4500);
fixed(day(10, 9), "CLEANER WAGES M DIAZ", -4500);
fixed(day(11, 13), "CLEANER WAGES M DIAZ", -4500);

// ---------- Subscriptions ----------

for (const month of MONTHS) {
  fixed(day(month, 8), "STREAMBOX SUBSCRIPTION", -999);
  fixed(day(month, 17), "TUNEFLOW MUSIC", -1099);
  fixed(day(month, 28), "NIMBUS CLOUD STORAGE SUBSCRIPTION", -299);
}

// ---------- Everyday card spending: [description, least, most (in cents), how often] ----------

const EVERYDAY: ReadonlyArray<readonly [string, number, number, number]> = [
  ["FRESHCO SUPERMARKET 3391", 1800, 7400, 12],
  ["FRESHCO SUPERMARKET 1207", 900, 4200, 3],
  ["FRESHCO SUPERMARKET 2210", 700, 3600, 1],
  ["GREENLEAF GROCER", 450, 2300, 3],
  ["DAILY BASKET MARKET", 380, 1900, 3],
  ["HARVEST FOODS", 1200, 5200, 1],
  ["MILLERS BUTCHER", 800, 2600, 1],
  ["ASIA SPICE GROCERY", 600, 2800, 1],
  ["FARMGATE MARKET STALL", 500, 1800, 1],
  ["QUICKSTOP CONVENIENCE FOOD", 250, 1200, 2],
  ["ORCHARD FRUIT & VEG", 300, 1400, 1],
  ["WHOLEGRAIN GROCERY CO-OP", 700, 3100, 1],

  ["BEAN THERE COFFEE", 280, 650, 10],
  ["BEAN THERE COFFEE STATION KIOSK", 280, 520, 3],
  ["NOODLE HOUSE RESTAURANT", 1400, 3200, 2],
  ["THE ANCHOR PUB", 900, 3400, 3],
  ["DISHDASH DELIVERY", 1300, 3100, 4],
  ["PIZZA NOVA TAKEAWAY", 1100, 2400, 2],
  ["SUNRISE BAKERY CAFE", 320, 980, 3],
  ["TACO LOCO GRILL", 900, 2100, 1],
  ["GOLDEN WOK RESTAURANT", 1500, 3600, 1],
  ["BURGER YARD", 850, 1900, 1],
  ["THE COPPER KETTLE CAFE", 450, 1500, 1],
  ["SUSHI MORI", 1600, 4200, 1],
  ["RIVERSIDE BISTRO", 2400, 5800, 1],
  ["CAMPUS CANTEEN", 380, 890, 2],
  ["LATE NIGHT KEBAB HOUSE", 650, 1300, 1],
  ["THE FOX & FIDDLE PUB", 800, 2900, 1],
  ["MAMA ROSA PIZZA", 1200, 2800, 1],
  ["DUMPLING BAR", 1100, 2600, 1],
  ["CORNERSTONE DINER", 900, 2000, 1],
  ["GELATO CAFE ROMA", 350, 900, 1],

  ["METROLINK TRAVEL CHARGE", 280, 840, 12],
  ["CITYCYCLE BIKE HIRE", 200, 600, 2],
  ["SWIFTCAB TAXI", 900, 2600, 2],
  ["SWIFTCAB TAXI AIRPORT", 3200, 4800, 1],
  ["NORTHERN RAIL TICKETS", 1800, 6400, 1],
  ["COASTLINE TRAIN TICKETS", 1500, 4200, 1],
  ["FUELSTOP PETROL 22", 3000, 5500, 1],
  ["AIRPORT EXPRESS COACH", 1200, 2200, 1],
  ["PARKRIGHT PARKING", 300, 1200, 1],
  ["RIVER FERRY TICKETS", 600, 1400, 1],
  ["BUS PASS TOPUP", 1000, 2000, 2],
  ["CITY TRAM DAY TICKET", 450, 700, 1],

  ["PARCELHUB ONLINE SHOP", 600, 6400, 6],
  ["PARCELHUB ONLINE SHOP MARKETPLACE", 800, 4500, 2],
  ["THREADWORKS CLOTHING", 1800, 7900, 1],
  ["VINTAGE THREADS CLOTHING", 1200, 4800, 1],
  ["PAGE & SPINE BOOKSHOP", 700, 2600, 1],
  ["THE BOOK NOOK BOOKS", 600, 2200, 1],
  ["HOMECRAFT DIY STORE", 900, 5600, 1],
  ["PIXEL GAMES STORE", 1500, 5500, 1],
  ["LUMEN ELECTRICALS", 1900, 8900, 1],
  ["BLOOM FLORIST", 1200, 3500, 1],
  ["NORDHAUS FURNITURE", 6500, 14900, 1],
  ["SOLE MATES SHOES", 3500, 8500, 1],
  ["PAWPRINT PET SHOP", 800, 3200, 1],
  ["INKWELL STATIONERY", 300, 1500, 1],
  ["REEL CINEMA TICKETS", 900, 2400, 1],
  ["KIDDO TOYS", 900, 3200, 1],
  ["WRAP & RIBBON GIFTS", 700, 2800, 1],
  ["IRONGATE HARDWARE", 500, 2700, 1],
  ["GLOW BEAUTY STORE", 900, 4200, 1],
  ["TRAILHEAD OUTDOOR SHOP", 1800, 7200, 1],
  ["PRINTPOINT PHOTO SHOP", 400, 1800, 1],
];

/** Lines drawn at random on top of one visit to every merchant above. */
const EXTRA_VISITS = 59;

const random = seeded(20261219);

function visit(merchant: readonly [string, number, number, number]): void {
  const [description, least, most] = merchant;
  const date = dayAt(Math.floor(random() * DAYS));
  const cents = Math.round(least + random() * (most - least));
  // Card payments post after the day's standing orders, in no particular order.
  drafts.push({ date, description, cents: -cents, order: 1 + random() });
}

for (const merchant of EVERYDAY) visit(merchant);

const totalWeight = EVERYDAY.reduce((sum, merchant) => sum + merchant[3], 0);
for (let index = 0; index < EXTRA_VISITS; index++) {
  let pick = random() * totalWeight;
  let chosen = EVERYDAY[0]!;
  for (const merchant of EVERYDAY) {
    pick -= merchant[3];
    if (pick < 0) {
      chosen = merchant;
      break;
    }
  }
  visit(chosen);
}

drafts.sort((left, right) => (left.date === right.date ? left.order - right.order : left.date < right.date ? -1 : 1));

/** The balance carried in on 1 September, in cents. */
const OPENING = 341_218;

// The bank prints a balance after every line. Code checks this column; it does not trust it.
let running = OPENING;
const lines: RawLine[] = drafts.map(({ date, description, cents }) => {
  running += cents;
  return { date, description, cents, balance: running };
});

/** What `buildStatement` in logic.ts turns into the sample statement. */
export const SAMPLE_INPUT = {
  name: "Dana's statement",
  holder: "Dana Reyes",
  account: "Current account ending 4417",
  from: day(9, 1),
  to: day(11, 30),
  opening: OPENING,
  lines,
} as const;

/**
 * A short statement in the shape the "your own statement" box reads: a header row, then one line
 * per row. None of these merchants is in Dana's statement.
 */
export const EXAMPLE_CSV = [
  "Date,Description,Amount,Balance",
  `03/11/${YEAR},ACME STUDIO SALARY,2100.00,2540.10`,
  `04/11/${YEAR},LANDLORD M PEREZ RENT,-780.00,1760.10`,
  `05/11/${YEAR},RIVERSIDE DENTIST,-65.00,1695.10`,
  `06/11/${YEAR},LOTTO DIRECT,-10.00,1685.10`,
  `07/11/${YEAR},VILLAGE GROCER,-23.40,1661.70`,
  `09/11/${YEAR},CASH ATM HIGH ST,-50.00,1611.70`,
  `10/11/${YEAR},NORTHSIDE ELECTRIC,-41.20,1570.50`,
  `12/11/${YEAR},ZX-4471 PAYMENT,-19.00,1551.50`,
  `13/11/${YEAR},TRANSFER TO A KHAN,-120.00,1431.50`,
].join("\n");
