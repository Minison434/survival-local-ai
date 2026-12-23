# Third-party components

SurvivalLocalAI is licensed under PolyForm Strict 1.0.0 (see LICENSE). The components below keep their own licenses.
Nothing here is changed by this project, except where a row says so.

Sources: versions and licenses of npm packages are from `package-lock.json`, the installed `node_modules/*/package.json`
where present, and the npm registry metadata (`npm view <package> license`) for the rest. Other licenses are from the
projects' own LICENSE files or pages, read on the day of writing.

## Runtime code (in the repository, through npm)

| Component | Version | License | Where it is used | Changed here |
|---|---|---|---|---|
| pdfjs-dist | 6.4.299 | Apache-2.0 | reads text of PDF files in archives (`src/pdf.js`) | no (npm package) |
| @napi-rs/canvas | 1.1.0 | MIT | optional dependency of pdfjs-dist (canvas for pdf.js) | no; the platform packages below are part of it |
| @napi-rs/canvas-* (platform packages: android-arm64, darwin-arm64, darwin-x64, linux-arm-gnueabihf, linux-arm64-gnu, linux-arm64-musl, linux-riscv64-gnu, linux-x64-gnu, linux-x64-musl, win32-arm64-msvc, win32-x64-msvc) | 1.1.0 | MIT | optional, one per platform | no |

## Development and run-time tools (in the repository, through npm)

| Component | Version | License | Note |
|---|---|---|---|
| electron | 45.2.1 | MIT | runs the window (`npm start`). Electron bundles Chromium, Node.js and other components under their own licenses; they come with the Electron build, not with this repository. |
| @electron/get | 5.1.0 | MIT | installs Electron |
| @electron-internal/extract-zip | 1.0.8 | MIT | installs Electron |
| @types/node | 24.19.2 | MIT | type definitions only |
| debug | 4.4.3 | MIT | installs Electron |
| env-paths | 3.0.0 | MIT | installs Electron |
| graceful-fs | 4.2.11 | ISC | installs Electron |
| ms | 2.1.3 | MIT | installs Electron |
| progress | 2.0.3 | MIT | installs Electron |
| semver | 7.8.5 | ISC | installs Electron |
| sumchecker | 3.0.1 | Apache-2.0 | installs Electron |
| undici | 7.30.1 | MIT | installs Electron |
| undici-types | 7.24.6 | MIT | type definitions only |

## Not in the repository: model servers and models

The app talks to these over HTTP on this computer. Their files are not in the repository and not downloaded by it.

| Component | License | Note |
|---|---|---|
| llama.cpp (llama-server) | MIT | copyright The ggml authors; LICENSE of ggml-org/llama.cpp |
| Ollama | MIT | LICENSE of ollama/ollama |
| Strata | MIT | a separate project by Niko1221 and contributors; LICENSE of Niko1221/Strata |
| bge-m3 (embedding model, BAAI) | MIT | license field of the model card on Hugging Face (BAAI/bge-m3) |
| Gemma 4 12B (Google; the app prefers the Ollama model `gemma4:12b` when it is installed) | Apache-2.0 | license as stated on the Hugging Face page of google/gemma-4-12b-it |

## Not in the repository: Kiwix archives (ZIM files)

Archives are downloaded by the owner or the user from the Kiwix library. Each archive has its own license. The archive
license is written in `kb/sources.json` (field `license`) only where it is known:

| Archives | License in kb/sources.json | Basis |
|---|---|---|
| wikipedia_en_all | CC BY-SA 4.0 | common knowledge for Wikipedia content |
| ham.stackexchange.com, engineering.stackexchange.com, mechanics.stackexchange.com, electronics.stackexchange.com | CC BY-SA 4.0 | common knowledge for Stack Exchange content (current license) |
| all other archives (zimgit-*, wikiciv, appropedia, energypedia, irp.fas.org, nhs.uk, ifixit, survivorlibrary) | check the source | the Kiwix browse pages returned an access check page when read, and the Kiwix OPDS catalog has no license field |

Users must check the license of each archive they download on its source page before they use or share it.

## Specifications

- openZIM ZIM file format: the reader in `src/zim.js` is written from the openZIM specification (openzim.org, wiki page "ZIM file format"). The page is under Creative Commons Attribution Share Alike 3.0. No text of the specification is copied into this repository.

## Made for this project (no third-party content)

- `assets/icon.png`, `assets/icon.ico`: drawn by `tools/make-icon.js` (no external images).
- `assets/cover.png`: drawn for this project in HTML and rendered to PNG. It uses no logos or trademarks.
- `assets/window.png`: a screenshot of this app.
- `LICENSE` is an unchanged copy of PolyForm Strict 1.0.0.
