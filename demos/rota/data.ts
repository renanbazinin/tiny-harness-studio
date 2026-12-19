/**
 * The bundled chats. All three are fictional. The first is dated around 19 December 2026 and plans
 * the week of Monday 21 December; the other two have no dates, so they plan the week after "today".
 */

export type Sample = { id: string; name: string; note: string; text: string };

/** A WhatsApp export (Android shape): 32 messages from nine people, two system lines, one message on two lines. */
const CAFE_LUNA = `02/03/2026, 09:12 - Messages and calls are end-to-end encrypted. Only people in this chat can read, listen to, or share them.
02/03/2026, 09:12 - Noam created group "Cafe Luna staff"
17/12/2026, 18:42 - Noam: Rota time! Who can do what next week (21 to 27 Dec)? Reply here by Saturday please
17/12/2026, 18:43 - Noam: Put me down for mornings all week
17/12/2026, 18:50 - Lior: I'm flexible next week, any shift works
17/12/2026, 18:51 - Lior: except I can't close Friday, family dinner
17/12/2026, 19:02 - Dana: can't do Tue morning, exam
17/12/2026, 19:05 - Tamar: good luck Dana!!
17/12/2026, 19:06 - Dana: thanks, I'll need it
17/12/2026, 19:15 - Yael: Mon and Tue evenings work for me
17/12/2026, 19:21 - Omer: I can close Fri and Sat
17/12/2026, 19:22 - Omer: also happy to open Sunday
17/12/2026, 19:40 - Shira: I'm out on the 25th, family thing all day
17/12/2026, 19:41 - Shira: can't do Mon or Tue evening, pottery class
17/12/2026, 20:03 - Eitan: same as last week for me
17/12/2026, 20:10 - Noam: Eitan I need actual days mate
17/12/2026, 20:14 - Eitan: ok ok. Mon, Tue and Wed mornings
17/12/2026, 20:30 - Tamar: I can do the weekend, mornings or evenings
17/12/2026, 20:31 - Tamar: Sat morning would be my first choice
17/12/2026, 21:02 - Amit: Wed and Thu evenings for me please
17/12/2026, 21:05 - Noam: Amit could you take a morning too?
17/12/2026, 21:09 - Amit: maybe Wednesday?
18/12/2026, 08:15 - Noam: Morning all. Still need to hear from a few of you
18/12/2026, 08:31 - Yael: I can close Friday if Lior opens
18/12/2026, 08:40 - Lior: haha deal
18/12/2026, 08:52 - Lior: I'd rather have mornings, by the way
18/12/2026, 09:20 - Dana: after the exam I'm good:
Tue evening, plus Wed and Thu all day
18/12/2026, 10:05 - Omer: anyone seen my blue apron?
18/12/2026, 10:07 - Tamar: behind the grinder, as always
18/12/2026, 13:15 - Eitan: who's bringing the speaker for the Christmas do?
18/12/2026, 13:20 - Yael: me! and I'm making the playlist
19/12/2026, 09:02 - Noam: Thanks all. Rota goes up tonight
19/12/2026, 09:10 - Amit: legend
19/12/2026, 09:30 - Tamar: see you all Monday`;

/** Plain "Name: text" lines, as someone would type or paste them from any chat app. */
const FOOD_BANK = `Priya: Rota for next week please, everyone. Mornings are sorting, evenings are parcel pick-up
Priya: I'm in every day except Wednesday
Marcus: weekdays are fine, not weekends
Ines: anything but Friday evening
Tom: only weekends for me, sorry
Marcus: actually can't do Thursday morning either, dentist
Leah: I'd rather do evenings. Not Monday though
Ines: lol Tom living the dream
Tom: might manage Wednesday evening if work lets me out
Sam: free all week
Priya: thank you all!`;

/**
 * Plain lines again. Two of the ten people (Pete and Ruth) write nothing about shifts: they are
 * marked "no reply" and get no shift unless the visitor switches that on. By default that leaves
 * two seats empty; with the switch on every seat is filled.
 */
const TUCK_SHOP = `Carla: Tuck shop rota for next week, please. Mornings are set-up, evenings are match teas
Carla: I'll take mornings all week
Deniz: evenings work for me
Joan: Mon, Tue and Wed mornings
Musa: weekdays are fine, not weekends
Aisha: Sat and Sun mornings work for me
Lena: Wed, Thu and Fri evenings for me please
Nico: I can close Friday and Saturday
Bea: happy to close Sunday
Pete: great result at the cup, well played
Ruth: who has the kit bag?
Carla: thanks everyone`;

export const SAMPLES: readonly Sample[] = [
  {
    id: "cafe",
    name: "Cafe Luna staff",
    note: "A WhatsApp export: 32 messages from nine people over three days.",
    text: CAFE_LUNA,
  },
  {
    id: "food-bank",
    name: "Food bank volunteers",
    note: "Plain lines without dates: 11 messages from six people.",
    text: FOOD_BANK,
  },
  {
    id: "tuck-shop",
    name: "Club tuck shop helpers",
    note: "Plain lines without dates: 12 messages from ten people. Two of them write nothing about shifts.",
    text: TUCK_SHOP,
  },
];

/** The day the samples were written, for tests and for a chat without dates. */
export const SAMPLE_TODAY = "2026-12-19";

/** What the paste box shows before anything is typed. */
export const PASTE_HINT = `Paste a chat export, or type lines like these:

Ana: I can do Mon and Wed mornings
Ben: anything but Sunday
Cleo: maybe Friday evening?`;
