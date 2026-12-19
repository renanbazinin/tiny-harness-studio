import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "say-it-for-me",
  title: "Say It For Me",
  tagline:
    "For people who find full sentences hard to type or say: tap a few words, choose one of up to three sentences, and the browser says it aloud or shows it large. Code refuses a sentence that leaves out a tapped word, or that adds a name, a number, a time, a day or a “not” the person did not tap. The check is a word filter, so some of these get past it.",
  audience: "access",
  icon: "Speech",
  modelJob:
    "Write one short sentence from up to six tapped or typed words and an intent (tell, ask or want). It is asked once for each of three options, and again when code refuses what it wrote. A few words rarely say who does what, so the options are asked for one at a time, each told to differ from the ones before, and the person chooses. How well a small model does this job has not been measured here.",
  codeJob:
    "Checks each sentence with a word filter: English word lists and a few patterns, not understanding. Every entered word must be in it, compared by word form (call, calls, called). A sentence is refused when the filter finds a name, a person such as “the nurse”, a number, a clock time, a day or time word, a “not” or a word like “stop” that the person did not enter, when it adds more than three words of its own (small joining words are not counted), or when it repeats another option. A refused sentence is asked for again: three tries for each option, then nothing is offered there. Code also checks the NOT switch (one “not” when on, none when off) and the intent (Ask must hold a question mark, Tell must not), picks the content words out of the other person’s question, ranks what was said before, and speaks only with a voice the browser lists as on the device. It cannot tell who does what to whom, judge tone, or catch a wrong meaning made only from the entered words, and a name or another word that is on none of its lists gets past it as an added word. So the person chooses, can listen before saying where the browser has a voice, and sees the words the model added marked, apart from small joining words and a few everyday verbs such as “want” and “need”.",
  whyLocal:
    "Every sentence a person says with a tool like this passes through it, so where the text goes matters. With the model in the tab there is no backend, no key and no account, and the words and sentences are not uploaded. With the “your own server” engine they go to that server. The history and the typed words are stored in this browser only, where anyone who uses the browser can read them until “Clear history” removes them. A refused sentence costs waiting, not money, so code can ask again.",
  newHere:
    "Turning a few keywords into sentences to choose from exists in research on communication aids (Compansion, KWickChat, a 2025 University of Maryland study with the same design) and in a product (Smartbox Grid 3’s cloud AI tools, as a reseller describes them), and a free app already runs a local model in the browser (SpeakEasy, whose sentences come from templates). Close to the Maryland prototype; what differs here is that the model can run in the tab and that code refuses a sentence when its word filter finds a name, a number, a time, a day or a “not” the person did not tap. We found no tool that has both. This is a demo, not a clinical aid: it was not assessed by a speech and language therapist and not tried with the people it is meant for.",
  status: "works",
};
