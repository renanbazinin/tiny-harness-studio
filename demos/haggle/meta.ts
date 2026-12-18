import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "haggle",
  title: "Haggle Bot",
  tagline:
    "A market stall's page where the customer bargains with a shopkeeper who runs on the customer's own phone. The model only banters; code owns the price.",
  audience: "business",
  icon: "HandCoins",
  modelJob:
    "Two small calls a turn: name the customer's tactic from a fixed list (polite offer, lowball, flattery, sob story, bundle, walk-away, insult, trick), and write one or two sentences of banter around a {PRICE} placeholder. It never types a number.",
  codeJob:
    "Reads the offered amount, runs the negotiation state machine (list price, hidden floor, a concession step per tactic, six rounds), puts the price into the sentence, refuses any reply that holds a digit or a promise, and issues the deal ticket with a checksum the seller can verify offline.",
  whyLocal:
    "A haggle is ten to twenty chatty calls to win a small discount: not worth paying an API for, free when the customer's phone does the computing. The stall owner has no AI bill and collects nothing about the customer.",
  newHere:
    "Cloud negotiation bots exist for large retailers, and free-running chatbots have been talked into absurd deals. Here the page is static, the visitor's device pays, and the model cannot give the shop away because it never holds the number.",
  status: "works",
};
