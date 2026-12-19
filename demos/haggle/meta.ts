import type { DemoMeta } from "../kit/meta.js";

export const meta: DemoMeta = {
  slug: "haggle",
  title: "Haggle Bot",
  tagline:
    "A market stall's page where the customer bargains with a shopkeeper character. A small local model writes the banter; code owns the price.",
  audience: "business",
  icon: "HandCoins",
  modelJob:
    "Two small jobs a turn, each asked for once more when the reply fails its check. One: name the customer's tactic from a fixed list of eight (polite offer, lowball, flattery, sob story, bundle, walk-away, insult, trick). Two: write one or two sentences of banter around a {PRICE} slot. It gets the customer's message, the names of the items and a line from code that says what has just happened. Code never gives it the list price, the asking price or the floor.",
  codeJob:
    "Reads the amount the customer offers from the wording around the number (patterns, so a heuristic), decides from that amount what a lowball is, and runs the state machine: list price, floor, one step per tactic, six rounds. Fills the price into the sentence. A word filter refuses a line that holds a digit, an amount in words, a currency, a listed promise word or a listed way of saying the sale is made when it is not: the line is asked for once more, then code writes a plain one. The filter's word lists are English and catch the plain cases, not every phrasing. Writes the deal ticket; the till refuses any ticket priced under the floor.",
  whyLocal:
    "A haggle is two to four small calls a round, for up to six rounds, to settle a small discount (the bundled sample makes fifteen with the scripted stand-in). Run locally they need no backend, no key and no account, and nothing is uploaded when the model runs in the tab. With the \"your own server\" engine the customer's messages go to that server. The in-browser model is a large one-off download, hundreds of megabytes to a few gigabytes, so this suits a desk or a kiosk more than a phone on mobile data. The floor price and the ticket's secret word sit in the page's source: this is a discount game for a stall, not a security boundary.",
  newHere:
    "Haggling bots with a seller-set floor exist for online shops (Nibble, and free WooCommerce plugins), and keeping the model to the words while code owns the number is a published pattern. Close to Haggle by szweibel, an in-browser haggling game where the player is the shopkeeper and a rules engine checks the model's offers. What differs here is the split made visible on a stall's page: code never gives the model a price, a line in which the model types a digit is refused, and each line passes a word filter before it stands as the shopkeeper's answer.",
  status: "works",
};
