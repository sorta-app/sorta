/* Dictation for the Mac app: Groq's Whisper with the person's own key, kept in the Keychain (secrets.js).
   The page records the audio into the app's tmp folder and asks for the text; the key never reaches it.
   (The Claude artifact can't do this: it keeps the key in a file and calls Groq with curl.) */
const path = require("node:path");
const fsp = require("node:fs/promises");
const secrets = require("./secrets");

const API = "https://api.groq.com/openai/v1";
const TIMEOUT_MS = 90 * 1000;
const MODELS = ["whisper-large-v3-turbo", "whisper-large-v3"];
const AUDIO_TYPES = { webm: "audio/webm", m4a: "audio/mp4", wav: "audio/wav" };
let TMP = "",
  DATA = "";

const fail = (code, message) => Object.assign(new Error(message), { code });

async function groq(route, init = {}, key) {
  key = key || (await secrets.get("groq"));
  if (!key) throw fail("no_key", "Add a Groq key in Settings → Dictation.");
  let r;
  try {
    r = await fetch(API + route, {
      ...init,
      headers: { authorization: "Bearer " + key, ...(init.headers || {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw fail("offline", "Sorta couldn't reach Groq" + (e && e.name === "TimeoutError" ? " in time." : "."));
  }
  const body = await r.text();
  let j = null;
  try {
    j = JSON.parse(body);
  } catch {}
  if (!r.ok) {
    const msg = (j && j.error && (j.error.message || j.error)) || body.slice(0, 200) || r.statusText;
    throw fail(r.status === 401 || r.status === 403 ? "auth" : "api_error", "Groq: " + msg);
  }
  return j || {};
}

module.exports = {
  setup(dataDir) {
    DATA = dataDir;
    TMP = path.join(dataDir, "tmp");
  },

  /* Versions before 1.1 kept the key in a plain file, groq-auth. It moves into the Keychain, once. */
  async migrateKeyFile() {
    const file = path.join(DATA, "groq-auth");
    let text;
    try {
      text = await fsp.readFile(file, "utf8");
    } catch {
      return;
    }
    const key = text.replace(/^authorization:\s*bearer\s+/i, "").trim();
    if (key && !(await secrets.get("groq"))) await secrets.set("groq", key);
    await fsp.rm(file, { force: true });
  },

  async status() {
    const key = await secrets.get("groq");
    return { saved: !!key, tail: secrets.tail(key) };
  },

  /* Checks a key with Groq before keeping it. A key Groq refuses isn't saved; if Groq can't be
     reached, the key is saved and the answer says it wasn't checked. */
  async setKey(key) {
    key = String(key || "").trim();
    if (!key) {
      await secrets.set("groq", "");
      return { saved: false, checked: false };
    }
    if (!/^[A-Za-z0-9_-]{20,200}$/.test(key)) throw fail("bad_key", "That doesn't look like a Groq API key.");
    let checked = true,
      why = "";
    try {
      await groq("/models", {}, key);
    } catch (e) {
      if (e.code !== "offline") throw fail("auth", "Groq didn't accept this key: " + e.message.replace(/^Groq: /, ""));
      checked = false;
      why = e.message;
    }
    await secrets.set("groq", key);
    return { saved: true, checked, why, tail: secrets.tail(key) };
  },

  /* The words in a recording the page saved in the app's tmp folder (nowhere else). */
  async transcribe(file, o = {}) {
    const abs = path.resolve(String(file || ""));
    if (path.dirname(abs) !== TMP) throw fail("bad_request", "Sorta only sends its own recordings to Groq.");
    const ext = path.extname(abs).slice(1).toLowerCase();
    if (!AUDIO_TYPES[ext]) throw fail("bad_request", "Unknown recording type: " + ext);
    const form = new FormData();
    form.append("file", new Blob([await fsp.readFile(abs)], { type: AUDIO_TYPES[ext] }), path.basename(abs));
    form.append("model", MODELS.includes(o.model) ? o.model : MODELS[0]);
    form.append("response_format", "verbose_json");
    form.append("temperature", "0");
    if (o.prompt) form.append("prompt", String(o.prompt).slice(0, 800));
    if (/^[a-z]{2}$/.test(o.language || "")) form.append("language", o.language);
    const j = await groq("/audio/transcriptions", { method: "POST", body: form });
    // segments Whisper thinks are silence or noise are left out
    if (Array.isArray(j.segments) && j.segments.length)
      return j.segments
        .filter((x) => !(Number(x.no_speech_prob) > 0.7))
        .map((x) => String(x.text || "").trim())
        .filter(Boolean)
        .join(" ")
        .trim();
    return String(j.text || "").trim();
  },
};
