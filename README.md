# SurvivalLocalAI

![Cover](assets/cover.png)

An offline survival reference for one computer. A local model answers your questions from Kiwix archives (ZIM files)
stored on the same machine and shows the source of each statement. No internet, no accounts, no cloud.

Русская версия: [README.ru.md](README.ru.md).

## This is a reference, not a doctor and not a rescuer

- Answers can be wrong. The model can misread a source or invent a detail. Check important facts in the cited source.
- Do not eat a plant, mushroom or berry, or touch an animal, because of a photo or an answer. The app shows a warning for
  such questions, but a warning is not an identification.
- In a real emergency, call your local emergency number or go to someone trained in first aid.

![The main window](assets/window.png)

## What it is for

For someone who wants a field and survival reference on a laptop or desktop, without internet, who runs their own model
(llama-server, Strata or Ollama) and has their own archives. It is not a service and it does not ship any archive or model.

## How it works

```
question (and a photo, optional)
  -> rewrite: one short model call gives 2-3 English queries and 2-5 likely article titles
  -> search:  vectors over the index in kb/index (archives that are indexed)
              + titles and word ranking (BM25) inside archives without an index
  -> best passages (topK) -> answer model, streamed, with citations [1], [2]
  -> check by code: citation numbers, numbers with units and doses against the cited passage
  -> window: answer, notes, sources (click one to read the article)
```

- **Model servers.** Two protocols are supported: the OpenAI protocol (llama-server or Strata, default
  `http://127.0.0.1:8080/v1`) and Ollama (default `http://127.0.0.1:11434`, or the `OLLAMA_URL` variable).
  Only loopback addresses are accepted: `127.0.0.1`, `localhost`, `[::1]`.
- **Settings** (window, Settings; saved in `data/settings.json`):
  - `backend`: `auto` (default) tries the server at Server URL first, then Ollama; `openai` uses only Server URL; `ollama` uses only Ollama.
  - `serverUrl`: the OpenAI-protocol address, with `/v1`.
  - `chatModel`, `visionModel`: empty means the first model the server lists. With the OpenAI protocol that is the first
    model in `/v1/models`. With Ollama it is `gemma4:12b` if installed, otherwise the first model that is not an embedding model.
  - `embedModel`: `bge-m3` by default.
  - `embedUrl`: empty means embeddings through Ollama (`/api/embed`). Set it to an address with `/v1` and the app uses
    `/v1/embeddings` there.
  - `topK` (2 to 16, default 8): how many passages go to the model. `num_ctx` (2048 to 32768, default 8192): context size.
    For llama-server and Strata the context size is set on the server itself (llama-server: `-c`); `num_ctx` is not sent to them,
    so set at least 8192 on the server. For Ollama the setting is used.
  - `gpuIndexing`: index on the graphics card (Ollama only).
  - Reasoning output of the model is off by default.
- **Search without an index.** Big archives do not need indexing for title search. The app binary-searches the archive's
  title list, reads the matching article, cuts it into passages and ranks them with BM25. The best 40 also get vectors when
  embeddings work. Results from both lists are merged with reciprocal rank fusion. At most two passages come from one page, unless places are left free.
  A neighbouring passage is added when a list is cut across passages.
- **Indexed archives.** `tools/build-index.js` reads every page and PDF of an archive, cuts it into passages and embeds
  them with `bge-m3`. The index is kept in `kb/index/<archive>/`. Indexing is stoppable and can be resumed.
- **PDF collections.** In zimgit archives the article names are file names, so title search finds little. Index these archives.
  PDFs over 20 MB are skipped when read without an index.
- **Without embeddings** the search works by words only, and the answer gets a note about it.

## Checks on the answer

The check is code only, no second model.

- Citation numbers `[n]` that point outside the sources are removed.
- Each number with a unit (dose, temperature, time, concentration, distance and others) in a sentence with a citation must
  match the cited passage. Simple unit conversions are allowed. What cannot be confirmed is marked as not verified.
- A sentence with a dose or a processing time and no citation is marked.
- If there are problems, the model gets one repeat with the exact list. What is still wrong is shown under the answer.
- Warnings for plants, fungi, berries and animals (edibility, touching) are set by the code, even if the model forgot them.

**The check does NOT catch:**

- whether the answer makes sense or matches the question;
- negations ("not more than 2 g" is read the same as "2 g");
- who a dose is for (adult or child);
- numbers without a unit: they are marked "not verified" only when the cited passage has no same number with the same word, and no repeat is asked for them;
- number words without a unit ("take two of them") are not caught at all;
- swapped numbers: when both numbers with units are in the cited passage, the check only sees number and unit pairs, so "10 minutes, then 20 minutes" passes for a source that says "20 minutes, then 10 minutes";
- advice that has no numbers;
- number words and units in other languages: the code mainly covers English and Russian (some Ukrainian and German unit forms are included).

## Requirements

- Node.js 22.15 or newer (the built-in `zlib` reads zstd archives from that version).
- The `xz` command-line tool, for archives that use xz compression. Without it those archives are reported as unreadable.
  On Windows put `xz.exe` in PATH.
- A model server on this computer: llama-server or Strata with a chat model loaded, or Ollama with a chat model.
- Embeddings for indexing and for search by meaning: Ollama with `bge-m3`, or a server with `/v1/embeddings` set in Embedding server URL.
- Disk space for archives. The pack-1 archives listed in `kb/sources.json` add up to about 2.9 GB by their listed sizes.
  Indexes take extra space.

## Install

1. Install Node.js 22.15 or newer.
2. Get the code and go to its folder (`git clone https://github.com/Minison434/survival-local-ai.git`, or unpack the archive).
3. `npm install`. Electron (45) downloads its own runtime at the first `npm start`, so start the window once while you still have internet.
4. Start a model server on this computer. For example: llama-server or Strata on `http://127.0.0.1:8080/v1` with a chat
   model loaded. For embeddings, run Ollama with `bge-m3`, or set Embedding server URL.
5. Put archives into `kb/zim`: download them with `node tools/get-zim.js wikiciv_en_all` (names from `kb/sources.json`;
   no names = all pack-1 archives), or copy your own `.zim` files there.
6. Index the archives you want searched by meaning: `node tools/build-index.js --list` shows the state, and
   `node tools/build-index.js <part of the name>` builds an index. It can be stopped and started again.
7. `npm start` opens the window. The window shows which server and model are working.

To check the search on your archives: `npm run eval` (20 questions, 10 Russian and 10 English, a hit is an expected English
word in the first 8 sources). `npm run eval -- --no-model` skips the query rewrite. Results depend on your archives and
models; this repository publishes no result.

Tests: `npm test`.

## Rollback

Keep a copy of the 0.1 folder before you update. To go back, put that folder in place. The index in `kb/index` is the same
format in 0.1 and 0.2. The settings file `data/settings.json` is written by 0.2; copy it before you go back, if you want to keep it.

## Update from 0.1

- The index format and the `bge-m3` model are not changed, so a 0.1 index in `kb/index` should keep working.
  This is not tested on a real 0.1 index (see below).
- A model name saved in the settings from 0.1 (for example `gemma4:12b`) is sent to the server as it is.
  With llama-server or Strata, clear the Answer model field, so the first model the server lists is used.

## Common problems

- **"No model server is running"**: start llama-server, Strata or Ollama, then check Server URL and the port.
- **"the model server has no models loaded"**: the OpenAI-protocol server runs without a model. Load one.
- **"search by meaning is unavailable, searched by words only"**: the embedding server or Ollama with `bge-m3` does not answer.
- **"could not read archive X"**: the file is damaged, or it uses xz and the `xz` tool is missing.
- **"numbers in the answer were not checked"**: the check failed; the answer is shown without it.
- **"the answer was cut off by length"**: ask again, or ask a shorter question.
- **An archive gives no results**: it has no index. Build the index, or try a more exact article title in the question.

## How the code is laid out

- `src/backend.js`, `src/openai.js`, `src/ollama.js`: model servers and embeddings.
- `src/query.js`: query rewrite. `src/search.js`, `src/titles.js`, `src/store.js`, `src/zim.js`: search and archives.
- `src/answer.js`, `src/engine.js`, `src/verify.js`, `src/quantities.js`, `src/safety.js`: answer, check, warnings.
- `src/main` Electron process; `src/renderer` window; `tools` indexing, downloads and the eval.

## What was checked, and what was not

Checked on 2026-12-23:

- Eight questions in Russian and English with Strata and Qwen4 35B A3B on the archives WikiCiv, NHS medicines, military medicine and
  zimgit-water, without embeddings. With a source the answers cited it; without one the app said so and gave no dose.
  The model sometimes mixes a foreign word into a Russian answer. This is a small check, not a measurement.
- Stop ends the answer at once.
- The window starts in Electron on Linux. On Windows this version was not started.

Not verified:

- Photos: the test server had no vision model.
- llama-server and Ollama with a real model in this version.
- The full English Wikipedia (title search was checked on small archives only).
- Embeddings from bge-m3 through llama-server against an index built by Ollama, and an index made by version 0.1.
- There is no build and no installer.

## License

SurvivalLocalAI is licensed under the PolyForm Strict License 1.0.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)).
In plain words: you may use it yourself for non-commercial purposes. You may not change it, distribute it or sell it.

Components that are not in this repository (archives, models, Electron, Ollama, llama.cpp) keep their own licenses.
See [THIRD-PARTY.md](THIRD-PARTY.md).
