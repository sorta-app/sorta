/* Dictation with Groq's Whisper: the key, the microphones ffmpeg sees, and transcription. */
import { S } from "./state.js";
import { dataName } from "./store.js";

// ------------------------------------------------------------------ dictation (Groq)
const groqAuthPath = () => S.io.dataDir + "/groq-auth";

/* Audio inputs as ffmpeg lists them, in its order (the order changes when devices come and go). */
export async function listMics() {
  if (!S.io || !S.io.tools.ffmpeg) return [];
  const r = await S.io
    .run(S.io.tools.ffmpeg, ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""], {
      timeout: 8000,
    })
    .catch(() => null);
  const txt = (r && r.stderr) || "",
    at = txt.indexOf("audio devices:");
  if (at < 0) return [];
  const out = [];
  for (const line of txt.slice(at).split("\n").slice(1)) {
    const m = line.match(/\]\s*\[(\d+)\]\s+(.+?)\s*$/);
    if (!m) break;
    out.push({ index: Number(m[1]), name: m[2] });
  }
  return out;
}
/* Loudness of 16-bit WAV audio: the whole file's peak, and the level of its last `tail` samples. */
export function wavLevel(bytes, tail) {
  let off = -1;
  for (let i = 12; i < Math.min(bytes.length - 8, 4096); i++) {
    if (bytes[i] === 0x64 && bytes[i + 1] === 0x61 && bytes[i + 2] === 0x74 && bytes[i + 3] === 0x61) {
      off = i + 8;
      break;
    }
  }
  if (off < 0) return null;
  const n = Math.floor((bytes.length - off) / 2);
  const dv = new DataView(bytes.buffer, bytes.byteOffset + off, n * 2);
  let peak = 0,
    sum = 0;
  const from = tail ? Math.max(0, n - tail) : 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(dv.getInt16(i * 2, true)) / 32768;
    if (v > peak) peak = v;
    if (i >= from) sum += v * v;
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, n - from)), samples: n };
}
export const SILENT = 0.002; // peak under about -54 dB: nothing but a muted or blocked input

const VOCAB =
  "File sorting rules. Downloads, Desktop, Documents, subfolder, .zip, .xml, .csv, .tsv, .pdf, .aep, .aepx, feeds, Google Merchant, Meta, Facebook, TikTok, Yandex Market, YML, After Effects.";

/* Where the Groq key lives. The Mac app keeps it in the macOS Keychain and calls Groq itself
   (mac/dictation.js), so the page never holds it. The Claude artifact can't: it keeps the key in a file
   only this account can read, and calls Groq with curl. */
const viaHost = () => !!(S.host && S.host.dictation);

export function groqKeyPlace() {
  return viaHost() ? "in the macOS Keychain" : `in ${dataName()}/groq-auth`;
}

export async function loadGroqStatus() {
  if (viaHost()) S.groq = await S.host.dictation.status().catch(() => ({ saved: false, tail: "" }));
  else {
    const saved = await S.io.exists(groqAuthPath()).catch(() => false);
    const tail = saved ? (await S.io.readText(groqAuthPath()).catch(() => "")).trim().slice(-4) : "";
    S.groq = { saved, tail };
  }
  return S.groq;
}

export async function removeGroqKey() {
  if (viaHost()) await S.host.dictation.setKey("");
  else await S.io.remove(groqAuthPath());
  S.groq = { saved: false, tail: "" };
}

/* Checks a pasted key with Groq before keeping it. A key Groq refuses is not saved;
   if Groq can't be reached, the key is saved and the message says it wasn't checked. */
export async function saveGroqKey(k) {
  const verdict = viaHost() ? await S.host.dictation.setKey(k) : await saveKeyFile(k);
  S.groq = { saved: true, tail: k.slice(-4) };
  return verdict.checked
    ? "Groq key works and is saved on this Mac."
    : "Key saved, but Sorta couldn't reach Groq to check it (" + String(verdict.why).slice(0, 120) + ").";
}

async function saveKeyFile(k) {
  const tmp = S.io.dataDir + "/tmp/groq-auth-check";
  // made private before the key is written into it
  await S.io.remove(tmp).catch(() => {});
  await S.io.run("/usr/bin/install", ["-m", "600", "/dev/null", tmp]);
  await S.io.writeBytes(tmp, new TextEncoder().encode("Authorization: Bearer " + k + "\n"));
  let checked = false,
    why = "";
  try {
    const r = await S.io.run(
      S.io.tools.curl,
      ["-sS", "--max-time", "15", "-H", "@" + tmp, "https://api.groq.com/openai/v1/models"],
      { timeout: 20000 },
    );
    let j = null;
    try {
      j = JSON.parse(r.stdout);
    } catch {
      why = (r.stderr || "no answer").trim().split("\n").pop();
    }
    if (j && j.error) {
      await S.io.remove(tmp).catch(() => {});
      throw new Error("Groq didn't accept this key: " + (j.error.message || "the key was refused"));
    }
    checked = !!(j && Array.isArray(j.data));
  } catch (e) {
    if (/^Groq didn't accept/.test(e.message)) throw e;
    why = e.message;
  }
  await S.io.rename(tmp, groqAuthPath());
  return { checked, why };
}

export async function groqTranscribe(path) {
  const model = S.settings.groqModel || "whisper-large-v3-turbo";
  if (viaHost()) return S.host.dictation.transcribe(path, { model, language: S.settings.groqLang, prompt: VOCAB });
  const args = [
    "-sS",
    "--max-time",
    "90",
    "-X",
    "POST",
    "https://api.groq.com/openai/v1/audio/transcriptions",
    "-H",
    "@" + groqAuthPath(),
    "--form-string",
    "model=" + model,
    "-F",
    "file=@" + path,
    "--form-string",
    "response_format=verbose_json",
    "--form-string",
    "temperature=0",
    "--form-string",
    "prompt=" + VOCAB,
  ];
  if (S.settings.groqLang) args.push("--form-string", "language=" + S.settings.groqLang);
  const r = await S.io.run(S.io.tools.curl, args, { timeout: 100000 });
  let j;
  try {
    j = JSON.parse(r.stdout);
  } catch {
    throw new Error("Groq didn't answer: " + (r.stderr.trim() || "no response").slice(0, 200));
  }
  if (j.error) throw new Error("Groq: " + (j.error.message || "the request failed"));
  if (Array.isArray(j.segments) && j.segments.length) {
    return j.segments
      .filter((x) => !(Number(x.no_speech_prob) > 0.7))
      .map((x) => String(x.text || "").trim())
      .filter(Boolean)
      .join(" ")
      .trim();
  }
  return String(j.text || "").trim();
}
