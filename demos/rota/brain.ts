/**
 * The scripted stand-in for a model: hand-written word rules, no model. It reads each message with
 * a handful of English word rules, so it also answers for a chat the visitor pastes. It shares no
 * code with logic.ts: what it writes is checked there exactly as a real model's reply is. Nothing
 * here was measured against a real model.
 *
 * It is made imperfect in five fixed places, chosen by hand, and code catches each one:
 *  1. it calls a swap "swap offer", a label that is not on the list (asked again, then it conforms);
 *  2. in the first wording it copies a written date ("25th") into the day field (refused; on the
 *     second try it uses the calendar line code gave it);
 *  3. in the second wording, "can't do Mon or Tue evening" is read as all of Monday (the two
 *     wordings then disagree, and the message goes to a person);
 *  4. when a message names no day at all it copies the example from its prompt (refused twice:
 *     those days are not in the message);
 *  5. its first draft of an ask invents a start time (refused; the second draft has none).
 */
import type { ScriptedBrain } from "../kit/index.js";

type Hint = { label: string; day: string | null };
type MessageInput = { author: string; text: string; hints?: Hint[]; wording?: "a" | "b" };
type AskInput = { to: string; day: string; part: string; short: number };
type Item = { day: string; part: string; kind: string };

const DAY = "(?:mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?";
const DAY_ONLY = new RegExp(`^${DAY}$`);
const DAY_IN = new RegExp(`\\b${DAY}\\b`);
const GROUP_IN = /\bweek-?(?:ends?|days?|nights?)\b/;
const PART_IN = new RegExp(
  `\\b(?:mornings?|evenings?|nights?|open|opens|opening|close|closes|closing|all day)\\b|\\b${DAY}\\s+(?:am|pm)\\b`,
);
const WEEK_IN = /\b(?:all week|whole week|every day|everyday|any day|any shift|anything|anytime|whenever|flexible|always)\b/;
const ABOUT_SHIFTS =
  /\b(?:can|can't|cant|cannot|free|available|off|out|away|busy|works?|shifts?|prefer|rather|flexible|fine|happy to|for me|put me|first choice|i'm in|count me in|will do|i'll (?:do|take|cover|open|close))\b/;
const ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const FULL: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

const tidy = (text: string) => text.toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, " ").trim();

// ---------- The label ----------

function labelFor(input: MessageInput, askedAgain: boolean): string {
  const text = tidy(input.text);
  const hasDay = DAY_IN.test(text) || GROUP_IN.test(text) || (input.hints ?? []).some((hint) => hint.day);
  const hasPart = PART_IN.test(text);
  const byReference = /\b(?:same as|as usual|the usual|like last)\b/.test(text);
  const toOthers = text.includes("?") && /\b(?:who|anyone|anybody|someone|somebody|everyone|you|guys)\b/.test(text);
  if (toOthers) return "chit-chat";
  if (!hasDay && !hasPart && !WEEK_IN.test(text) && !byReference) return "chit-chat";
  const words = text.split(" ").length;
  if (!ABOUT_SHIFTS.test(text) && !byReference && !(hasDay && (hasPart || words <= 3))) return "chit-chat";
  if (/\b(?:if|unless|as long as|provided|depends)\b/.test(text)) {
    // Imperfection 1: a near-synonym that is not on the list.
    const swap = /\bif \w+ (?:opens|closes|covers|swaps|takes)\b/.test(text);
    return swap && !askedAgain ? "swap offer" : "conditional";
  }
  if (text.includes("?") || /\b(?:maybe|might|perhaps|possibly|probably|not sure)\b/.test(text)) return "unsure";
  return "availability";
}

// ---------- The form ----------

function partOf(word: string | undefined, afterDay = false): string | null {
  if (!word) return null;
  // "am" and "pm" only right after a day ("Tue am"): "I am free Monday" is not about the morning.
  if (afterDay && word === "am") return "morning";
  if (afterDay && word === "pm") return "evening";
  if (/^(?:mornings?|open|opens|opening|early|earlies)$/.test(word)) return "morning";
  if (/^(?:evenings?|nights?|close|closes|closing|late|lates)$/.test(word)) return "evening";
  if (word === "allday") return "all";
  return null;
}

function expandRange(from: string, to: string): string {
  const start = ORDER.indexOf(from.slice(0, 3));
  const end = ORDER.indexOf(to.slice(0, 3));
  // The form has a word for these two ranges, and only four lines.
  if (start === 0 && end === 4) return "weekdays";
  if (start === 5 && end === 6) return "weekend";
  const days: string[] = [];
  for (let at = start; ; at = (at + 1) % 7) {
    days.push(ORDER[at]!);
    if (at === end || days.length === 7) break;
  }
  return days.join(" and ");
}

function itemsFor(input: MessageInput, secondTry: boolean): Item[] {
  const wording = input.wording ?? "a";
  const hints = input.hints ?? [];
  let text = tidy(input.text);
  hints.forEach((hint, index) => {
    text = text.split(hint.label.toLowerCase()).join(` date${index} `);
  });
  // Only the main clause: what follows "if" is the condition, not the offer.
  text = text.split(/\b(?:if|unless|as long as|provided)\b/)[0] ?? "";
  text = text.replace(new RegExp(`\\b(${DAY})\\s*(?:-|–|to|through|thru|until|till)\\s*(${DAY})\\b`, "g"), (_all, from: string, to: string) =>
    expandRange(from, to),
  );
  text = text.replace(new RegExp(`\\b(${DAY})\\s*,\\s*(?=${DAY}\\b)`, "g"), "$1 and ");
  text = text.replace(/\b(?:all day|either shift|both shifts|any time)\b/g, " allday ");

  const dayOf = (word: string | undefined): string | null => {
    if (!word) return null;
    const date = /^date(\d+)$/.exec(word);
    if (date) {
      const hint = hints[Number(date[1])];
      if (!hint?.day) return null;
      // Imperfection 2: the first wording copies the written date instead of reading the calendar line.
      return wording === "a" && !secondTry ? hint.label : hint.day;
    }
    if (DAY_ONLY.test(word)) return word.slice(0, 3);
    if (/^week-?ends?$/.test(word)) return "weekend";
    if (/^week-?(?:days?|nights?)$/.test(word)) return "weekdays";
    return null;
  };

  const items: Array<Item & { bare: boolean }> = [];
  let kind = "can";
  let bare: number[] = [];
  const pieces = text.split(/([.;:!?]+|,|\b(?:but|except|though|otherwise|plus|also|apart from|other than)\b)/);
  for (let at = 0; at < pieces.length; at += 2) {
    const clause = pieces[at] ?? "";
    const opener = (pieces[at - 1] ?? "").trim();
    if (/\b(?:can't|cant|cannot|can not|won't|wont|not|no|unable|out|away|off|busy|never)\b/.test(clause)) kind = "cannot";
    else if (/\b(?:prefer|prefers|preferred|rather|ideally|first choice|favou?rite|love)\b/.test(clause)) kind = "prefers";
    else if (/\b(?:can|free|fine|good|ok|okay|works?|available|happy|flexible|put me|around|in)\b/.test(clause)) kind = "can";
    else if (/^(?:but|except|apart from|other than|otherwise)$/.test(opener)) kind = kind === "cannot" ? "can" : "cannot";

    const words = clause.match(/[a-z0-9'-]+/g) ?? [];
    const partAt = (index: number, afterDay = false): { part: string; next: number } | null => {
      const first = partOf(words[index], afterDay);
      if (!first) return null;
      const second = partOf(words[index + 2]);
      const joined = words[index + 1] === "and" || words[index + 1] === "or";
      return joined && second && second !== first ? { part: "all", next: index + 3 } : { part: first, next: index + 1 };
    };
    type Group = { days: string[]; or: boolean; part: string | null; trailing: boolean };
    const groups: Group[] = [];
    let lead: string | null = null;
    for (let index = 0; index < words.length; ) {
      const day = dayOf(words[index]);
      if (day) {
        const group: Group = { days: [day], or: false, part: null, trailing: false };
        index += 1;
        while ((words[index] === "and" || words[index] === "or") && dayOf(words[index + 1])) {
          if (words[index] === "or") group.or = true;
          group.days.push(dayOf(words[index + 1])!);
          index += 2;
        }
        const after = partAt(index, true);
        if (after) {
          group.part = after.part;
          group.trailing = true;
          index = after.next;
        } else if (lead) {
          group.part = lead;
        }
        lead = null;
        groups.push(group);
        continue;
      }
      const part = partAt(index);
      if (part) {
        lead = part.part;
        index = part.next;
        continue;
      }
      index += 1;
    }

    if (groups.length) {
      bare = [];
      for (const group of groups) {
        group.days.forEach((day, index) => {
          // Imperfection 3: the second wording gives "X or Y evening" after a "can't" a narrow
          // reading, where the evening belongs to Y only.
          const narrow =
            wording === "b" && kind === "cannot" && group.or && group.trailing && index < group.days.length - 1;
          if (!group.part) bare.push(items.length);
          items.push({ day, part: narrow ? "all" : (group.part ?? "all"), kind, bare: !group.part });
        });
      }
    } else if (lead) {
      if (bare.length) {
        for (const index of bare) items[index]!.part = lead;
        bare = [];
      } else {
        items.push({ day: "any", part: lead, kind, bare: false });
      }
    } else if (WEEK_IN.test(clause)) {
      items.push({ day: "any", part: "all", kind, bare: false });
    }
  }

  const seen = new Set<string>();
  const out: Item[] = [];
  for (const { day, part, kind: itemKind } of items) {
    const key = `${day}|${part}|${itemKind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ day, part, kind: itemKind });
  }
  return out;
}

function formFor(input: MessageInput, prompt: string): string {
  const items = itemsFor(input, prompt.includes("not usable"));
  if (!items.length) {
    // Imperfection 4: nothing found, and the form still wants an answer, so the example is copied.
    return /\[\{.*\}\]/.exec(prompt)?.[0] ?? "[]";
  }
  const rows = items.map((item) =>
    input.wording === "b"
      ? { kind: item.kind, day: item.day, part: item.part }
      : { day: item.day, part: item.part, kind: item.kind },
  );
  return JSON.stringify(rows);
}

// ---------- The ask ----------

function askFor(input: AskInput, secondTry: boolean): string {
  const when = `${FULL[input.day] ?? input.day} ${input.part}`;
  const gap = input.short === 1 ? "one person" : "two people";
  // Imperfection 5: a start time nobody gave it.
  const time = secondTry ? "" : ` (it starts at ${input.part === "morning" ? "7" : "4"})`;
  return `Hi ${input.to}, ${when} next week is still ${gap} short${time}. Could you take it, and no worries at all if you can't?`;
}

export const brain: ScriptedBrain = {
  task(request) {
    switch (request.task) {
      case "label":
        return labelFor(request.input as MessageInput, request.prompt.includes("Answer with exactly one of"));
      case "form":
        return formFor(request.input as MessageInput, request.prompt);
      case "ask":
        return askFor(request.input as AskInput, request.prompt.includes("not usable"));
      default:
        throw new Error(`No scripted reply for "${request.task}".`);
    }
  },
};
