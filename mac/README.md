# Sorta for Mac

The same Sorta page as the Claude artifact (`../src`), in its own Electron app.

- `host.js` builds `window.claude.use("desktop" | "sample")` on top of `preload.js`, so `src/` runs unchanged in both places. `../build.mjs` inlines it into `app/index.html`.
- `main.js` handles files, processes, the menu bar item, notifications, the login item and the window.
- `llm.js` holds the AI providers: the Anthropic API (official SDK), any OpenAI-compatible server (OpenRouter, Ollama, LM Studio), and Claude Code on this Mac (`claude -p`). Keys are encrypted with the macOS Keychain into `secrets.json`. The page only ever sees the last four characters.

## Where the data lives

The Mac app keeps everything in `~/Library/Application Support/Sorta`: `state.json` (rules and history), `ai.json`, `secrets.json`, `groq-auth`, `read-cache.json` and `tmp/`. Electron's own cache goes there too. The Sorta artifact keeps using `~/.sorta`.

On its first start the app copies `state.json`, `groq-auth` and `read-cache.json` from `~/.sorta`, if that folder has them, and leaves a note in `copied-from-dot-sorta.txt`. It copies only while it has no `state.json` of its own, so this happens once, and `~/.sorta` is never changed.

## Two builds

| Command | Output | Claude Code option |
|---|---|---|
| `npm run dist:personal` | `release/Sorta-personal-mac-arm64.dmg` | yes |
| `npm run dist` | `release/Sorta-mac-arm64.{dmg,zip}`, `release/Sorta-mac-x64.{dmg,zip}` | no |

The public build leaves out Claude Code. Anthropic's terms don't allow a third-party app to offer people their Claude subscription (claude.ai login or rate limits) unless Anthropic has approved it. People using the public build bring an Anthropic API key or an OpenAI-compatible server. Releases are built by `.github/workflows/release.yml` from a `v*` tag.

With Node 20, the Electron tools need a flag (Node 22 doesn't):

```bash
NODE_OPTIONS=--experimental-require-module npm run dist
```

## Updates

`updater.js` reads the latest (non-pre-release) release of the repository named in `package.json` (`repository.url`). It downloads `Sorta-mac-<arch>.zip`, checks it against the release's `SHA256SUMS.txt`, unpacks it and checks the bundle id, the version and the code signature. When `sortaUpdates.certSha1` in `package.json` names a signing certificate, it also requires the update to be signed with exactly that certificate. After Sorta quits, a small script swaps the new app in place (keeping the old one next to it until the swap succeeds, and putting it back if it fails) and writes the outcome to `update-result.json`, which the next start shows. Nothing is installed while macOS shuts down. Electron's usual macOS updater (Squirrel.Mac) needs a Developer ID signature, which these builds don't have. Personal builds only report new versions.

The packaged app turns off the Electron fuses that would let another program run code as Sorta (RunAsNode, NODE_OPTIONS, `--inspect`) and only loads its own `app.asar`, checked against the hash in Info.plist. `SORTA_SELFTEST`, reload and DevTools work only when running from source.

## Trying it without touching real files

Sorta moves real files as soon as it starts. To test, point `HOME` at a scratch folder. `SORTA_SELFTEST=<dir>` runs the JavaScript steps in `<dir>/steps.json` inside the page, saves a screenshot after each step and writes `<dir>/result.json`, then quits:

```bash
HOME=/tmp/sorta-home SORTA_SELFTEST=/tmp/sorta-test ./node_modules/.bin/electron .
```

## Signing

The DMGs are signed ad-hoc (`identity: "-"`). On the Mac that built them they open normally.

Someone who downloads one sees "Apple could not verify Sorta". They open it once from System Settings → Privacy & Security → Open Anyway.

To ship without that warning:

1. Join the Apple Developer Program.
2. Install a "Developer ID Application" certificate.
3. In `package.json`, remove `"identity": "-"` and add `"notarize": true` under `build.mac`.
4. Build with `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` set.
