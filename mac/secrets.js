/* API keys, encrypted with the macOS Keychain (Electron's safeStorage) into secrets.json in the app's data
   folder. Keys never reach the page: it only ever sees their last four characters. */
const path = require("node:path");
const fsp = require("node:fs/promises");
const { safeStorage } = require("electron");

const NAMES = ["anthropic", "openai", "groq"];
let DATA = "";

const fail = (code, message) => Object.assign(new Error(message), { code });
const file = () => path.join(DATA, "secrets.json");

async function load() {
  try {
    return JSON.parse(await fsp.readFile(file(), "utf8"));
  } catch {
    return {};
  }
}

function check(name) {
  if (!NAMES.includes(name)) throw fail("bad_request", "Unknown key: " + name);
}

module.exports = {
  setup(dataDir) {
    DATA = dataDir;
  },

  async get(name) {
    check(name);
    const s = await load();
    if (!s[name]) return "";
    try {
      return safeStorage.decryptString(Buffer.from(s[name], "base64"));
    } catch {
      return "";
    }
  },

  /** An empty value removes the key. */
  async set(name, value) {
    check(name);
    const s = await load();
    value = String(value || "").trim();
    if (!value) delete s[name];
    else {
      if (!safeStorage.isEncryptionAvailable())
        throw fail("no_keychain", "macOS Keychain isn't available, so Sorta can't store the key safely.");
      s[name] = safeStorage.encryptString(value).toString("base64");
    }
    await fsp.mkdir(DATA, { recursive: true });
    await fsp.writeFile(file() + ".tmp", JSON.stringify(s), { encoding: "utf8", mode: 0o600 });
    await fsp.rename(file() + ".tmp", file());
  },

  tail: (key) => (key ? key.slice(-4) : ""),
};
