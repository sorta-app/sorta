# Sorta for Mac

The same Sorta page as the Claude artifact (`../src`), in its own Electron app.

- `host.js` builds `window.claude.use("desktop" | "sample")` on top of `preload.js`, so `src/` runs unchanged in both places. `../build.mjs` inlines it into `app/index.html`.
- `main.js` handles files, processes, the menu bar item, notifications, the login item and the window.
- `llm.js` holds the AI providers: the Anthropic API (official SDK), any OpenAI-compatible server (OpenRouter, Ollama, LM Studio), and Claude Code on this Mac (`claude -p`).
- `dictation.js` sends recordings to Groq's Whisper.
- `secrets.js` keeps the keys (Anthropic, OpenAI-compatible, Groq), encrypted with the macOS Keychain, in `secrets.json`. The page only ever sees the last four characters.
- The page can run helper programs (head, bsdtar, sips…) through `main.js`, but never through a shell and never with its own environment; copies never overwrite a file.

## Where the data lives

The Mac app keeps everything in `~/Library/Application Support/Sorta`: `state.json` (rules and history), `ai.json`, `secrets.json`, `read-cache.json` and `tmp/`. Versions before 1.1 kept the Groq key in a plain file, `groq-auth`; the app moves it into the Keychain on its first start. Electron's own cache goes there too. The Sorta artifact keeps using `~/.sorta`.

On its first start the app copies `state.json`, `groq-auth` and `read-cache.json` from `~/.sorta`, if that folder has them, and leaves a note in `copied-from-dot-sorta.txt`. It copies only while it has no `state.json` of its own, so this happens once, and `~/.sorta` is never changed.

## Two builds

| Command | Output | Claude Code option |
|---|---|---|
| `npm run dist:personal` | `release/Sorta-personal-mac-arm64.dmg` | yes |
| `npm run dist` | `release/Sorta-mac-arm64.{dmg,zip}`, `release/Sorta-mac-x64.{dmg,zip}` | no |

The public build leaves out Claude Code. Anthropic's terms don't allow a third-party app to offer people their Claude subscription (claude.ai login or rate limits) unless Anthropic has approved it. People using the public build bring an Anthropic API key or an OpenAI-compatible server. Releases are built by `.github/workflows/release.yml` from a `v*` tag.

Building needs Node 22.13 or later and the page's build tools: run `npm ci` in the repository's root folder first.

## Updates

`updater.js` reads the latest (non-pre-release) release of the repository named in `package.json` (`repository.url`). It downloads `Sorta-mac-<arch>.zip`, checks it against the release's `SHA256SUMS.txt`, unpacks it and checks the bundle id, the version and the code signature. When `sortaUpdates.certSha1` in `package.json` names a signing certificate, it also requires the update to be signed with exactly that certificate. After Sorta quits, a small script swaps the new app in place (keeping the old one next to it until the swap succeeds, and putting it back if it fails) and writes the outcome to `update-result.json`, which the next start shows. Nothing is installed while macOS shuts down. Electron's usual macOS updater (Squirrel.Mac) needs a Developer ID signature, which these builds don't have. Personal builds only report new versions.

The packaged app turns off the Electron fuses that would let another program run code as Sorta (RunAsNode, NODE_OPTIONS, `--inspect`) and only loads its own `app.asar`, checked against the hash in Info.plist. `SORTA_SELFTEST`, reload and DevTools work only when running from source.

## Trying it without touching real files

Sorta moves real files as soon as it starts. To test, point `HOME` at a scratch folder. `SORTA_SELFTEST=<dir>` runs the JavaScript steps in `<dir>/steps.json` inside the page, saves a screenshot after each step and writes `<dir>/result.json`, then quits:

```bash
HOME=/tmp/sorta-home SORTA_SELFTEST=/tmp/sorta-test ./node_modules/.bin/electron .
```

## Signing

Releases are signed with Sorta's own self-signed certificate, "Sorta Release Signing" (public half: `build/sorta-release.pem`; its SHA-1 is `sortaUpdates.certSha1` in `package.json`). Every version has the same signing identity, so macOS keeps the folder access and Keychain permissions people gave Sorta when it updates, and the updater refuses a version that isn't signed with this certificate. The release workflow signs with the repository secrets `MAC_SIGNING_P12` (the certificate and key as base64) and `MAC_SIGNING_P12_PASSWORD`, after trusting the public half on the build runner, since `codesign` only signs with a trusted identity. Keep a backup of the key: if it's lost, installed copies won't take updates signed with a new one, and people would have to download the next version by hand.

Builds from source (`npm run dist`, `npm run dist:personal`) are signed ad-hoc (`identity: "-"`) and open normally on the Mac that built them.

Apple doesn't know this certificate, so someone who downloads Sorta still sees "Apple could not verify Sorta" the first time. They open it once from System Settings → Privacy & Security → Open Anyway.

To ship without that warning:

1. Join the Apple Developer Program.
2. Install a "Developer ID Application" certificate.
3. In `package.json`, remove `"identity": "-"` and add `"notarize": true` under `build.mac`.
4. Build with `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` set.
