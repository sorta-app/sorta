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

Keys are encrypted with the macOS Keychain and stay on the Mac. Dictation uses Groq's Whisper with your own Groq key, kept in a file only your account can read.

## Building

```bash
node --test test/*.test.mjs # engine tests
node build.mjs             # dist/sorta.html (the Claude artifact) and mac/app/index.html
cd mac && npm ci
npm start                  # run the Mac app from source
npm run dist               # release/Sorta-mac-{arm64,x64}.{dmg,zip}
```

With Node 20, the Electron tools need `NODE_OPTIONS=--experimental-require-module`; Node 22 works as is.

`npm run dist:personal` builds a copy for yourself with one more provider, **Claude Code on this Mac**, which runs your own signed-in `claude` CLI. It isn't in the public build: Anthropic's terms don't let a third-party app offer people their Claude subscription unless Anthropic has approved it.

## Releases

Push a tag such as `v1.1.0` (a tag with a `-`, like `v1.2.0-rc.1`, becomes a pre-release that the updater and the website skip). [The release workflow](.github/workflows/release.yml) builds both chips in a job that can't write to the repository, unpacks and checks what it built (version, signature, public build, Electron fuses), and a separate job publishes the release as a draft first, then makes it public once every file is up. Releases are signed with Sorta's own certificate (see [mac/README.md](mac/README.md#signing)), the same for every version. The app's updater ([mac/updater.js](mac/updater.js)) checks every download against `SHA256SUMS.txt` and requires that signature before it swaps the new version in, and puts the old one back if the swap fails.

## Layout

| Path | What |
|---|---|
| `src/` | The app itself: `engine.js` (rules), `io.js` (files), `app.js` (interface), `styles.css`, `index.html` |
| `mac/` | The Electron shell: `main.js`, `preload.js`, `host.js` (the bridge the page talks to), `llm.js` (AI providers), `updater.js` |
| `test/` | Engine tests |
| `tools/` | Icon preview and website screenshots |

The website is in its own repository, [sorta-app.github.io](https://github.com/sorta-app/sorta-app.github.io), so GitHub Pages serves it at https://sorta-app.github.io.

The same `src/` also runs as a Claude artifact; `mac/host.js` gives it the same `window.claude.use("desktop" | "sample")` interface in the Mac app.

## License

[MIT](LICENSE)
