/**
 * The bundled samples. Both are fiction: the people, the flat, the firm and every message.
 *
 * The chat is built here as text, in WhatsApp's export layout, from two parts: the leak story,
 * written by hand, and everyday chit-chat between neighbours, drawn from a seeded generator so the
 * file is the same on every load. Nothing in this file says what a message is about: no labels, no
 * expected sentences, no counts. The page learns those the way it would for any file.
 */
import type { DisputeId } from "./logic.js";

/** The day the samples are read on. The counts that reach "today" use it. */
export const SAMPLE_TODAY = "2026-12-19";

const TENANT = "Lena Hartman";
const LANDLORD = "Mr. Brenner";

type Line = { day: string; time: string; who: string | null; text: string };

const story = (rows: Array<[day: string, time: string, who: "L" | "B" | "-", text: string]>): Line[] =>
  rows.map(([day, time, who, text]) => ({ day, time, who: who === "L" ? TENANT : who === "B" ? LANDLORD : null, text }));

/** The leak, from the first drip to the week before the hearing. */
const LEAK_STORY: Line[] = story([
  ["03/11/2025", "18:02", "-", "Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them."],
  ["03/11/2025", "18:02", "B", "Hello Lena, this is Mr Brenner from the ground floor. Welcome to flat 3."],
  ["03/11/2025", "18:09", "L", "Thank you, Mr Brenner! We are very happy to be here."],
  ["12/11/2025", "08:42", "L", "Good morning Mr Brenner. There is water dripping from the bedroom ceiling, near the window. It started last night after the rain."],
  ["12/11/2025", "08:43", "L", "<Media omitted>"],
  ["12/11/2025", "13:05", "B", "Thanks for letting me know. I will come and have a look on Friday."],
  ["14/11/2025", "18:20", "L", "Thank you for coming today."],
  ["14/11/2025", "18:31", "B", "It is probably a slipped tile. I will ask my roofer to check it next week."],
  ["27/11/2025", "07:55", "L", "Hello, has the roofer been yet? The ceiling dripped again on Tuesday and there is a brown stain now, about 30 cm wide."],
  ["27/11/2025", "12:40", "B", "He is busy until December. I will chase him."],
  ["09/12/2025", "07:31", "L", "Mr Brenner, the leak is worse. I put a bucket under it and it filled twice during the storm on Sunday."],
  ["09/12/2025", "07:32", "L", "<Media omitted>"],
  ["10/12/2025", "09:15", "B", "The roofer is booked for 18 December, between 9:00 and 12:00."],
  ["18/12/2025", "12:20", "L", "Nobody came today. I took the morning off work for this."],
  ["18/12/2025", "16:48", "B", "Sorry, the roofer cancelled because of the frost. It will be January now."],
  ["24/12/2025", "10:02", "B", "Merry Christmas to you and your daughter."],
  ["24/12/2025", "10:30", "L", "Merry Christmas, Mr Brenner! 🎄"],
  ["31/12/2025", "23:58", "L", "Happy new year!"],
  ["01/01/2026", "09:12", "B", "Happy new year, Lena."],
  ["02/01/2026", "08:05", "L", "Rent for January sent, £1,150 as usual."],
  ["02/01/2026", "08:40", "B", "Received, thank you."],
  ["08/01/2026", "08:10", "L", "Happy new year. Any news on the roofer? The stain has reached the wall and there is mould in the corner."],
  ["15/01/2026", "19:22", "L", "Hello? I wrote a week ago about the mould."],
  ["16/01/2026", "08:03", "B", "Mould is from condensation. You need to open the window more."],
  ["16/01/2026", "08:20", "L", "It is not condensation. The water comes through the ceiling when it rains.\nI sent you photos on 9 December."],
  ["17/01/2026", "10:11", "B", "Fine. I will send someone to look at it."],
  ["01/02/2026", "08:00", "L", "Rent for February sent, £1,150."],
  ["05/02/2026", "18:45", "L", "It has been three weeks since you said you would send someone. The ceiling paint is peeling and the bedroom smells of damp."],
  ["06/02/2026", "09:30", "B", "A roofer is coming Tuesday 10 February at 14:00."],
  ["10/02/2026", "16:35", "B", "The roofer has been and replaced two tiles. It is fixed now."],
  ["10/02/2026", "17:02", "L", "Thank you. I will let you know after the next rain."],
  ["24/02/2026", "07:14", "L", "It rained last night and the ceiling is dripping in the same place. The repair did not work."],
  ["24/02/2026", "07:15", "L", "<Media omitted>"],
  ["24/02/2026", "19:40", "L", "The bucket is back under it. This is the fourth month."],
  ["25/02/2026", "11:26", "B", "I paid 480 for that repair. I am not paying again. It must be something you are doing in the flat."],
  ["01/03/2026", "08:02", "L", "Rent for March sent, £1,150."],
  ["03/03/2026", "18:10", "L", "The leak is still there and the roof is not something I can fix. Please send the roofer back."],
  ["12/03/2026", "07:48", "L", "Mr Brenner? The ceiling leaked again last night. Please answer."],
  ["26/03/2026", "21:15", "L", "This is disgusting. There is black mould all over the bedroom ceiling and my daughter is coughing at night."],
  ["26/03/2026", "21:16", "L", "<Media omitted>"],
  ["01/04/2026", "08:01", "L", "Rent for April sent, £1,150."],
  ["05/04/2026", "10:00", "L", "Happy Easter."],
  ["13/04/2026", "20:05", "B", "I have been away. I will deal with it when I am back."],
  ["20/04/2026", "09:00", "B", "Rent goes up to £1,250 from 1 June. Letter is in your postbox."],
  ["04/05/2026", "07:20", "L", "It has been three weeks since you wrote that you would deal with it. Water came through the light fitting last night."],
  ["05/05/2026", "12:31", "B", "I have told you, I cannot afford a new roof this year. Stop messaging me every week."],
  ["05/05/2026", "12:50", "L", "Then I will report it to the council's environmental health team."],
  ["06/05/2026", "08:15", "B", "If the council gets involved, you can look for another flat. Plenty of people want it."],
  ["20/05/2026", "15:40", "L", "Environmental health inspected today. The officer measured 28% moisture in the bedroom ceiling and found that the leak comes from the roof.\nTheir reference is EH-2026-0417."],
  ["01/06/2026", "08:03", "L", "Rent sent, £1,250. The ceiling is still leaking, by the way."],
  ["02/06/2026", "09:11", "B", "Received."],
  ["15/06/2026", "17:30", "B", "The council wrote to me. I will get quotes for the roof."],
  ["14/07/2026", "18:05", "L", "It has been a month since the council wrote to you. Any update on the quotes?"],
  ["15/07/2026", "08:50", "B", "The quotes are 6,400 and 7,900. I am not paying that this year."],
  ["03/08/2026", "07:40", "L", "The bedroom is not usable. We have been sleeping in the living room since 26 July because of the mould."],
  ["03/08/2026", "13:15", "B", "Sleeping in the living room is your choice."],
  ["18/08/2026", "06:58", "L", "A piece of plaster about 40 cm across fell from the bedroom ceiling this morning."],
  ["18/08/2026", "06:59", "L", "<Media omitted>"],
  ["19/08/2026", "10:20", "B", "I will send someone to make it safe this week."],
  ["28/08/2026", "18:30", "L", "Nobody has come about the ceiling. The hole is still open."],
  ["01/09/2026", "08:00", "L", "Rent for September sent, £1,250."],
  ["10/09/2026", "12:10", "L", "I have applied to the rent tribunal. You will get a letter."],
  ["11/09/2026", "09:05", "B", "You are making a big mistake. I will not renew your contract in March."],
  ["02/10/2026", "07:25", "L", "Heavy rain last night. Water is coming through the hole in the ceiling and the carpet is soaked."],
  ["02/10/2026", "07:26", "L", "<Media omitted>"],
  ["09/10/2026", "19:10", "L", "No answer for a week. The carpet smells and the mould is back on the wall."],
  ["23/10/2026", "11:45", "B", "I got your tribunal papers. My roofer can start on 16 November."],
  ["16/11/2026", "17:05", "L", "Nobody came today. You said the roofer would start on 16 November."],
  ["17/11/2026", "08:30", "B", "He is ill. The new date is 30 November."],
  ["30/11/2026", "17:20", "L", "Nobody came today either."],
  ["01/12/2026", "08:01", "L", "Rent for December sent, £1,250."],
  ["08/12/2026", "20:40", "L", "The ceiling still leaks every time it rains. It has been more than a year since my first message."],
]);

// ---------- The chit-chat between two neighbours ----------

/** A small seeded generator (mulberry32): the same numbers on every load. */
function seeded(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Turn = ["L" | "B", string];
type Pick = { weekday: string; clock: string; reading: string };

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * Short exchanges about parcels, bins, the cat and the yard. None is about the leak. The number is
 * how often an exchange comes up: the everyday ones most.
 */
const SMALL_TALK: Array<[weight: number, turns: (pick: Pick) => Turn[]]> = [
  [6, () => [
    ["B", "A parcel came for you today. It is on the shelf in the hallway."],
    ["L", "Thank you!"],
  ]],
  [2, (pick) => [
    ["B", "The courier left a package for flat 3 with me."],
    ["L", `Great, thanks. Can I pick it up at ${pick.clock}?`],
    ["B", "Yes, fine."],
  ]],
  [6, (pick) => [
    ["B", `Reminder: the bins go out on ${pick.weekday} this week.`],
    ["L", "Ok, thanks."],
  ]],
  [3, () => [
    ["L", "Did the recycling get collected today?"],
    ["B", "Not yet, they come after lunch."],
  ]],
  [2, (pick) => [
    ["B", "Could you send me the electricity meter reading when you have a minute?"],
    ["L", `It says ${pick.reading}.`],
    ["B", "Thanks."],
  ]],
  [6, () => [
    ["L", "Good morning!"],
    ["B", "Good morning Lena."],
  ]],
  [6, () => [
    ["B", "Have a nice weekend."],
    ["L", "You too!"],
  ]],
  [3, () => [
    ["L", "Your cat is on my balcony again 😄"],
    ["B", "Sorry! She likes the sun up there."],
  ]],
  [5, (pick) => [
    ["L", `Is it ok if my brother parks in the yard on ${pick.weekday}?`],
    ["B", "Yes, no problem."],
  ]],
  [5, () => [
    ["B", "The postman left a card for you. I put it under your door."],
    ["L", "👍"],
  ]],
  [1, (pick) => [
    ["B", `Are you in on ${pick.weekday} morning? The chimney sweep has to get into the loft.`],
    ["L", "Yes, I am home until 10."],
  ]],
  [1, () => [
    ["L", "Thank you for the apples, they were lovely."],
    ["B", "From the tree in the yard. Take more if you like."],
  ]],
  [1, () => [
    ["B", "My wife made too much soup. There is a pot outside your door."],
    ["L", "That is so kind, thank you both!"],
  ]],
  [1, () => [
    ["L", "Is the garden hose yours? Can I use it for the balcony plants?"],
    ["B", "Of course."],
  ]],
  [1, (pick) => [
    ["B", `The street is closed on ${pick.weekday} for the market.`],
    ["L", "Good to know, thanks."],
  ]],
  [1, () => [
    ["L", "Thanks for taking in my washing before the rain!"],
    ["B", "No problem."],
  ]],
  [1, (pick) => [
    ["B", `The water company is reading the meters on ${pick.weekday} morning.`],
    ["L", "Ok."],
  ]],
  [1, () => [
    ["L", "The new roof on the bike shed looks great, by the way."],
    ["B", "Thank you. My son built it."],
  ]],
  [1, () => [
    ["B", "Someone left the front door open last night. Please check that it clicks shut."],
    ["L", "Will do, sorry."],
  ]],
  [1, (pick) => [
    ["L", `Do you have a ladder I could borrow on ${pick.weekday}?`],
    ["B", "In the shed, help yourself."],
  ]],
  [4, () => [
    ["B", "We are away from Friday to Monday. My son feeds the cat."],
    ["L", "Have a lovely trip!"],
  ]],
  [1, () => [
    ["L", "<Media omitted>"],
    ["L", "The sunset from the balcony tonight!"],
    ["B", "Beautiful."],
  ]],
];

/** Each exchange as many times as its weight, to draw from. */
const DECK: number[] = SMALL_TALK.flatMap(([weight], index) => Array.from({ length: weight }, () => index));

const DAY_MS = 86_400_000;
const two = (value: number) => String(value).padStart(2, "0");
const dayIndex = (day: string): number => {
  const [d, mo, y] = day.split("/").map(Number);
  return Math.floor(Date.UTC(y!, mo! - 1, d!) / DAY_MS);
};
const dayText = (index: number): string => {
  const date = new Date(index * DAY_MS);
  return `${two(date.getUTCDate())}/${two(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
};

/**
 * The months in which the two still chat, with how likely a day is to have an exchange. Outside
 * them the landlord writes nothing but what the story has him write.
 */
const CHATTY: Array<{ from: string; to: string; chance: number }> = [
  { from: "04/11/2025", to: "02/03/2026", chance: 0.9 },
  { from: "14/04/2026", to: "03/05/2026", chance: 0.6 },
  { from: "16/06/2026", to: "17/08/2026", chance: 0.55 },
];

function smallTalk(storyDays: ReadonlySet<string>): Line[] {
  const random = seeded(20261219);
  const lines: Line[] = [];
  const recent: number[] = [];
  for (const window of CHATTY) {
    for (let index = dayIndex(window.from); index <= dayIndex(window.to); index++) {
      const day = dayText(index);
      // Draw first, so that a story day does not shift every later draw.
      const happens = random() < window.chance;
      let choice = DECK[Math.floor(random() * DECK.length)]!;
      const start = 8 * 60 + Math.floor(random() * 12 * 60);
      const pick: Pick = {
        weekday: WEEKDAYS[Math.floor(random() * WEEKDAYS.length)]!,
        clock: `${17 + Math.floor(random() * 4)}:${random() < 0.5 ? "00" : "30"}`,
        reading: String(40_000 + Math.floor(random() * 9_000)),
      };
      const gaps = [2 + Math.floor(random() * 40), 2 + Math.floor(random() * 40)];
      if (!happens || storyDays.has(day)) continue;
      while (recent.includes(choice)) choice = (choice + 1) % SMALL_TALK.length;
      recent.push(choice);
      if (recent.length > 4) recent.shift();
      let minutes = start;
      SMALL_TALK[choice]![1](pick).forEach(([who, text], turn) => {
        if (turn > 0) minutes += gaps[(turn - 1) % gaps.length]!;
        lines.push({
          day,
          time: `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`,
          who: who === "L" ? TENANT : LANDLORD,
          text,
        });
      });
    }
  }
  return lines;
}

function buildChat(): string {
  const storyDays = new Set(LEAK_STORY.map((line) => line.day));
  const all = [...LEAK_STORY, ...smallTalk(storyDays)].map((line, order) => ({
    line,
    order,
    key: dayIndex(line.day) * 1440 + Number(line.time.slice(0, 2)) * 60 + Number(line.time.slice(3)),
  }));
  all.sort((a, b) => a.key - b.key || a.order - b.order);
  return all
    .map(({ line }) => `${line.day}, ${line.time} - ${line.who ? `${line.who}: ` : ""}${line.text}`)
    .join("\n");
}

/** A dated private diary, typed into a notes app: a second layout, and a second kind of dispute. */
const OVERTIME_DIARY = `Overtime diary. Tomas Varga, Kessler Logistics.
Contract hours: 07:00 to 15:30, Monday to Friday.

Mon 07/09/2026: Stayed until 18:10 to unload the late Hamburg lorry. Ms Calloway asked me at 15:15.
Tue 08/09/2026: Normal day. Football with the lads after work.
Thu 10/09/2026: Stayed until 17:45 for the stock count.
Fri 11/09/2026: Car MOT booked for Saturday.
Tue 15/09/2026: Stayed until 19:00, two lorries late. No break after 13:00.
Fri 18/09/2026: Asked Ms Calloway when the extra hours will be paid.
Mon 21/09/2026: Ms Calloway said the extra hours will be on the October payslip.
Wed 23/09/2026: Stayed until 18:30 to cover for Dario.
Sat 26/09/2026: Mum's birthday lunch.
Tue 29/09/2026: Came in at 05:30 for the early ferry load, left at 15:30.
Thu 01/10/2026: Stayed until 17:15.
Mon 05/10/2026: Dentist at 16:00.
Wed 07/10/2026: Ridiculous. Stayed until 19:30 because the rota was wrong again.
Fri 09/10/2026: Asked Ms Calloway again about the September hours. She said she was busy.
Tue 13/10/2026: Stayed until 18:00 for the stock count.
Fri 16/10/2026: Pub quiz. We came third.
Tue 20/10/2026: Stayed until 20:30 for the Christmas stock delivery.
Thu 22/10/2026: Worked through lunch, no break at all.
Fri 30/10/2026: October payslip came with no overtime on it. Asked Ms Calloway why.
Mon 02/11/2026: Ms Calloway said payroll made a mistake and it will be on the November payslip.
Wed 04/11/2026: Stayed until 18:20.
Sat 07/11/2026: Took the kids swimming.
Tue 10/11/2026: Stayed until 17:50 to finish the returns.
Wed 18/11/2026: Stayed until 18:45, two drivers off sick.
Mon 23/11/2026: New boots arrived, wrong size.
Mon 30/11/2026: November payslip came with no overtime on it again.
Emailed Ms Calloway and HR at 16:05 about the pay.
Thu 03/12/2026: Ms Calloway said the overtime was never approved in writing, so the company will not pay it.
Fri 04/12/2026: Ms Calloway said people who make trouble over a few hours do not get the good shifts.
Mon 07/12/2026: Stayed until 17:30.
Wed 09/12/2026: Asked HR for my clock-in records. No answer yet.
Mon 14/12/2026: Stayed until 18:15 for the Christmas rush.
Thu 17/12/2026: Works Christmas dinner. Did not go.`;

export type Sample = {
  id: "leak" | "diary";
  /** The chip's words. */
  chip: string;
  fileName: string;
  text: string;
  dispute: DisputeId;
  /** Which sender is the person the timeline is for ("" for a diary). */
  me: string;
  /** One line about whose file it is. */
  about: string;
};

export const SAMPLES: readonly Sample[] = [
  {
    id: "leak",
    chip: "Leak dispute: a chat with the landlord",
    fileName: "WhatsApp chat with Mr. Brenner (landlord).txt",
    text: buildChat(),
    dispute: "housing",
    me: TENANT,
    about:
      "Lena rents flat 3 from Mr Brenner, who lives downstairs. Thirteen months of messages: parcels, bins, the cat, and a bedroom ceiling that leaks. She sees a housing adviser in three weeks and wants a dated summary to bring.",
  },
  {
    id: "diary",
    chip: "Unpaid overtime: a private diary",
    fileName: "Overtime diary (Tomas).txt",
    text: OVERTIME_DIARY,
    dispute: "work",
    me: "",
    about:
      "Tomas leads a warehouse shift and has kept a dated note on his phone since September: late evenings, what his manager said about the pay, and the rest of his life in between.",
  },
];

/** A few lines in the iPhone layout, as the hint in the box for the visitor's own text. */
export const OWN_PLACEHOLDER = `[04/03/2026, 08:15:02] Sam: The heating has been off since Monday.
[04/03/2026, 09:40:11] Mrs Ortiz: I will send the engineer on Thursday.
[12/03/2026, 18:02:45] Sam: Nobody came on Thursday. It is 14 degrees in the flat.`;
