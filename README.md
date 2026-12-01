<p align="center"><img src="https://sorta-app.github.io/icon.png" width="96" height="96" alt=""></p>

<h1 align="center">Sorta</h1>

<p align="center">Your Downloads, sorted by rules you write in plain words.<br>
<a href="https://sorta-app.github.io/">Website</a> ·
<a href="https://github.com/sorta-app/sorta/releases/latest">Download</a></p>

<p align="center"><img src="https://sorta-app.github.io/img/rules.png" alt="Sorta's Rules view" width="860"></p>

Sorta watches the folders you choose and moves each new file into the right subfolder: product feeds, invoices, screenshots, After Effects packs. Exact checks (names, types, what's inside a file, the site it came from) run on their own. When a rule needs judgment, an AI model reads the file.

## Download

| Mac | File |
|---|---|
| Apple Silicon (M1 and later) | [Sorta-mac-arm64.dmg](https://github.com/sorta-app/sorta/releases/latest/download/Sorta-mac-arm64.dmg) |
| Intel | [Sorta-mac-x64.dmg](https://github.com/sorta-app/sorta/releases/latest/download/Sorta-mac-x64.dmg) |

macOS 13 or later. Sorta isn't notarized by Apple yet. The first time, macOS says it can't verify the app: open System Settings → Privacy & Security and choose **Open Anyway** next to Sorta. After that Sorta updates itself from this repository's releases (Settings → Updates).

## What a rule can check

- **Name and type:** extension, kind of file, name patterns, size, how long it has been in the folder.
- **Contents:** XML roots and namespaces, CSV/TSV/XLSX columns, text, what's inside .zip/.7z/.rar/.tar archives, exact copies (SHA-256).
- **Where it came from:** the site, read from the browsers' own download lists.
- **AI decides:** a question in your words ("is this an invoice?"). The model sees the text, the picture or a PDF's first page, can pick the subfolder and can name the file.

Rules move or copy files into subfolders of the watched folder, rename them (`{date}`, `{year}`, `{category}`, `{title}` and more), unpack archives, or send files to the Trash. Every move is listed in Activity with an Undo.

## AI providers

Plain checks need no AI. For drafting rules from words and for "decides" questions, pick one in Settings → AI provider:

- **Anthropic API** with your own key: Claude Haiku, Sonnet, Opus or Fable.
- **OpenAI-compatible**: OpenRouter, or a local model with Ollama or LM Studio.

Keys, including the Groq key for dictation (Groq's Whisper), are encrypted with the macOS Keychain and stay on the Mac. The page never sees them: the app's main process makes those calls.

## Building

Node 22.13 or later (`.nvmrc` names the version CI uses).

```bash
npm ci                     # the page's build tools: esbuild, ESLint, Prettier
npm run check              # lint, formatting, tests and build, as CI runs them
npm run build              # dist/sorta.html (the Claude artifact) and mac/app/index.html
cd mac && npm ci
npm start                  # run the Mac app from source
npm run dist               # release/Sorta-mac-{arm64,x64}.{dmg,zip}
```

`npm run dist:personal` builds a copy for yourself with one more provider, **Claude Code on this Mac**, which runs your own signed-in `claude` CLI. It isn't in the public build: Anthropic's terms don't let a third-party app offer people their Claude subscription unless Anthropic has approved it.

## Releases

Push a tag such as `v1.1.0` (a tag with a `-`, like `v1.2.0-rc.1`, becomes a pre-release that the updater and the website skip). [The release workflow](.github/workflows/release.yml) builds both chips in a job that can't write to the repository, unpacks and checks what it built (version, signature, public build, Electron fuses), and a separate job publishes the release as a draft first, then makes it public once every file is up. Releases are signed with Sorta's own certificate (see [mac/README.md](mac/README.md#signing)), the same for every version. The app's updater ([mac/updater.js](mac/updater.js)) checks every download against `SHA256SUMS.txt` and requires that signature before it swaps the new version in, and puts the old one back if the swap fails.

## Layout

`src/` is one page in layers, each importing only from the ones above it (ESLint enforces it):

| Path | What |
|---|---|
| `src/engine/` | The rule engine: schema, matching, destinations, descriptions. Pure: no DOM, no files |
| `src/lib/` | Small helpers: formatting, a semaphore, SHA-256 |
| `src/io/` | File access: `desktop.js` (the installed app), `mock.js` (the demo), `blobs.js` (reading in the page) |
| `src/core/` | The app without its interface: state, saving, the watcher, sorting and Undo, the AI. It reports what happened through `core/events.js` |
| `src/ui/` | The interface: views, the rule editor, dialogs. `ui/bindings.js` turns the core's events into redraws and messages |
| `src/main.js` | Starts the page in the Claude artifact, the Mac app or a plain browser |
| `mac/` | The Electron shell: `main.js`, `preload.js`, `host.js` (the bridge the page talks to), `llm.js` (AI providers), `dictation.js`, `secrets.js` (Keychain), `updater.js` |
| `test/` | Tests for the engine, the archive reader, sorting and Undo, the watcher (on the demo's in-memory folders) |
| `tools/` | Icon preview and website screenshots |

`build.mjs` bundles `src/main.js` with esbuild into one script and inlines it into the page.

The website is in its own repository, [sorta-app.github.io](https://github.com/sorta-app/sorta-app.github.io), so GitHub Pages serves it at https://sorta-app.github.io.

The same `src/` also runs as a Claude artifact; `mac/host.js` gives it the same `window.claude.use("desktop" | "sample")` interface in the Mac app.

## License

[MIT](LICENSE)
