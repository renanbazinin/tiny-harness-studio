# TinyHarness Studio: a short guide

What the app does, which models it has and how they differ, and how thinking works.

## What the app does

- **The model runs on your device.** It downloads once, then runs on your GPU inside the browser. Chats and files stay in the browser. You can also connect a local server (Ollama, LM Studio) or an API.
- **Everything fits a small window.** A model in the browser reads 4,096 tokens at a time, about 3,000 English words. Your question, your files and the answer share that room.
- **Large files are searched, not sent.** A small file goes to the model whole. A large one becomes a short card, and the model finds what it needs in it with exact tools: search, read lines, table totals.
- **Code does the counting.** Sums, counts and averages over a table are computed by code, so the model doesn't have to guess them. For a question about a table, the model first fills in a short form (what to compute, which column, which values), and code checks it and computes the number before the model writes.
- **Every chat ends with an answer.** Thinking has a limit. When it is used up, the same model answers without thinking.
- **You can check an answer.** A reply points to the lines it used, and a line under it says what the model read.
- **Models are measured.** The same 15 test chats run in the real app, and code grades the answers.

## Models

### In the browser

| Model | Thinks | Download | GPU memory | In short |
| --- | --- | --- | --- | --- |
| Gemma 2 2B | No | 1.4 GB | 1.9 GB | All-rounder, works best in English |
| Gemma 3 1B | No | 600 MB | 711 MB | Lightest: older laptops & phones |
| Qwen 3.5 2B | Yes | 1.4 GB | 2.2 GB | Shows its thinking |
| Hermes 3 3B | No | 1.8 GB | 2.2 GB | Reliable with tools for your files |
| Gemma 4 E2B | No | 2.2 GB | 3.3 GB | Newest Gemma, trained on many languages |
| Llama 3.2 3B | No | 1.8 GB | 2.2 GB | Clear answers in English |
| Qwen 3.5 4B | Yes | 2.2 GB | 3.8 GB | Shows its thinking, better with your files |
| Hermes 3 8B | No | 4.2 GB | 4.8 GB | The most capable of all |
| Qwen 2.5 Coder 3B | No | 1.9 GB | 2.4 GB | Code, regex and log files |

- **Sizes.** The download happens once, and the model is kept in the browser. GPU memory is what the model needs while it is loaded. Up to 1.7 GB suits phones and older laptops, up to 2.5 GB suits most laptops, and more needs a strong GPU.
- **Suggested first.** Gemma 2 2B, Qwen 3.5 2B and Gemma 3 1B. The start screen marks the one that fits your device.
- **Language.** These models are small and trained mostly on English. They are weak in Hebrew.

### Server or API

Any model on Ollama, LM Studio, llama.cpp, OpenRouter, DeepSeek or OpenAI. Such a model can be much larger and read more text at a time: set the window's size in **Settings → Chat → Advanced → Context window**. For Hebrew, a larger model from here works better.

### What we measured

Right answers in the same 15 test chats, and the usual time for a reply (15 and 16 December 2026):

| Model | "Think" on | "Think" off |
| --- | --- | --- |
| Qwen 3.5 2B | 9 of 15, about 36 s | 9 of 15, about 6 s |
| Qwen 3.5 4B | 13 of 15, about 15 s | 9 of 15, about 6 s |

Thinking helps the 4B a lot. For the 2B it changed almost nothing, and the wait was six times as long. Gemma 3 1B got 4 of 15 right on 17 December, usually in about a second. It got only one of the 10 questions about files right, and it answered neither Hebrew question in Hebrew. The other models have no score from this test yet.

## Thinking

A thinking model reasons step by step before it answers. That takes longer, and the answer is often better, but not always.

### Which models think

- **In the browser:** the Qwen 3.5 models (2B, 4B). The other models don't think: they have no **Think** button, and the setting changes nothing for them.
- **Server or API:** the app can't know, so the **Think** button is always shown. It matters only if the model you connected is a thinking model.

### Turning it on and off

The **Think** button in the message box and the setting **Settings → Chat → Think before answering** are one switch. It starts on. While a reply is being written it is locked, and a change applies from the next reply.

| Model | "Think" on | "Think" off |
| --- | --- | --- |
| A Qwen 3.5 model in the browser | The model thinks first, and you see the thinking live. | The model doesn't think. Replies come faster. |
| Other models in the browser | No thinking. | No thinking. |
| Server or API | The thinking the server sends is shown. | The thinking is hidden, not stopped: the app can't switch off the thinking of a model on a server, so a reply can take just as long. |

### When the app stops the thinking

With a Qwen 3.5 model in the browser:

- Thinking gets at most half of the room left for the reply. The answer keeps room of its own.
- When that half is used up, or the thinking starts repeating itself, the app stops it and the same model answers without thinking. A note in the reply says so: "Thinking ran out of room, so the model answered without it." Such an answer doesn't see the thinking that was stopped.
- When the window is almost full, the model is asked not to think in that reply.

With a model on a server there is no such limit: only thinking that repeats itself is stopped.

### When you can see the thinking

- **While the model thinks.** The panel above the reply opens by itself and shows the thinking as it is written. It closes by itself once the answer is being written.
- **Later.** Click the panel's line, such as "Thought for 6.2s", to open it again. The thinking is saved with the chat and is part of an exported chat.
- **Never.** In a reply written with "Think" off, from a model that doesn't think, or from a server that doesn't send its thinking. Thinking that was never written can't be shown later: turn "Think" on and regenerate the reply.

The same panel also lists the tools the model used, such as "Worked for 9.1s · 3 tools". So a panel on a reply doesn't always mean the model was thinking. The **Inspect in Nerd Mode** button inside the panel shows the token counts and every step.

## What was built, December 2026

- **1 to 4 December.** The app: models in the browser, local servers and APIs, files searched with exact tools, Nerd Mode. Then the chat view: starting from a model, saved chats, the thinking panel, four languages.
- **5 and 6 December.** The harness became a package of its own, keyhole-harness. Web access was added: it is off by default, and every page needs your approval.
- **10 to 12 December.** Qwen 3.5 4B was added. Spreadsheets are read as tables. An instant report on a file you add, one-click questions about it, and a line that says what a reply is based on.
- **16 December.** An acceptance test of 15 chats, and a limit on thinking, so that every chat ends with an answer.
- **17 December.** Qwen 3.5 0.8B is no longer in the list: in the tests of 15 December, before thinking had a limit, it mostly thought until it ran out of room and didn't answer. If you downloaded it, it still shows, so you can use or remove it. Gemma 3 1B is now the lightest model. For a question about a table, the model now fills in a short form first, and code computes the number from it.

**Next.** For tables, the app now gathers the facts before the model writes. Text files and logs come next. Answers will be checked before they are shown, and one that fails the check will be marked "Not verified". A new model will need a record and a passing score, not new code.

More (in English): the [README](https://github.com/renanbazinin/tiny-harness-studio#readme), the [changelog](https://github.com/renanbazinin/tiny-harness-studio/blob/main/docs/CHANGELOG.md) and the [harness roadmap](https://github.com/renanbazinin/tiny-harness-studio/blob/main/docs/HARNESS_ROADMAP.md).
