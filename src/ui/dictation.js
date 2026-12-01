/* The microphone button: recording, the level meter, and the Groq key form. */
import { SILENT, groqKeyPlace, groqTranscribe, listMics, saveGroqKey, wavLevel } from "../core/dictation.js";
import { S } from "../core/state.js";
import { sleep } from "../lib/util.js";
import { $, ICON, h, reduceMotion, svg } from "./dom.js";
import { toast } from "./toast.js";
import { renderSettings } from "./views/settings.js";

const Mic = {
  state: "idle",
  kind: "",
  rec: null,
  chunks: [],
  stream: null,
  proc: null,
  exit: null,
  t0: 0,
  raf: 0,
  analyser: null,
  ctx: null,
  err: "",
  level: 0,
  peak: 0,
  poll: 0,
  dev: "",
};

function silenceMessage() {
  return `Sorta heard only silence from ${Mic.dev ? `“${Mic.dev}”` : "the microphone"}, so nothing was sent to Groq. Pick your microphone in Settings → Dictation. If it's already right, macOS may be blocking it: System Settings → Privacy & Security → Microphone.`;
}

export async function micToggle() {
  if (Mic.state === "recording") return micStop();
  if (Mic.state !== "idle") return;
  if (S.mode !== "app") {
    toast("Dictation works in the installed app.");
    return;
  }
  if (!S.groq.saved) {
    showKeyPanel();
    return;
  }
  Mic.chunks = [];
  Mic.err = "";
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("no web audio");
    // a microphone picked in Settings is recorded with ffmpeg, which can address it by name
    if (S.settings.micName && S.io.tools.ffmpeg) throw new Error("picked microphone");
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    Mic.dev = stream.getAudioTracks()[0]?.label || "";
    const mime =
      ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
    Mic.stream = stream;
    Mic.rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    Mic.rec.ondataavailable = (e) => {
      if (e.data && e.data.size) Mic.chunks.push(e.data);
    };
    Mic.rec.start(250);
    Mic.kind = "web";
    Mic.peak = 0;
    Mic.level = 0;
    try {
      Mic.ctx = new AudioContext();
      const src = Mic.ctx.createMediaStreamSource(stream);
      Mic.analyser = Mic.ctx.createAnalyser();
      Mic.analyser.fftSize = 512;
      src.connect(Mic.analyser);
    } catch {
      Mic.analyser = null;
    }
  } catch (webErr) {
    if (!S.io.tools.ffmpeg) {
      toast(
        "Sorta can't reach the microphone here. Install ffmpeg (brew install ffmpeg) so it can record, or use macOS dictation in the text box.",
        { err: true, ms: 8000 },
      );
      return;
    }
    const out = S.io.dataDir + "/tmp/dictation.wav";
    // Device 0 is often a virtual input (screen sharing, Teams, remote desktop) that only ever gives
    // silence, so Sorta records the picked microphone, else the one macOS uses by default.
    let input = ":default";
    Mic.dev = "";
    if (S.settings.micName) {
      const mics = await listMics();
      const hit = mics.find((m) => m.name === S.settings.micName);
      if (hit) {
        input = ":" + hit.index;
        Mic.dev = hit.name;
      } else
        toast(`“${S.settings.micName}” isn't connected, so Sorta records from the system's default microphone.`, {
          ms: 6000,
        });
    }
    const p = S.io.spawn(S.io.tools.ffmpeg, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "avfoundation",
      "-i",
      input,
      "-ac",
      "1",
      "-ar",
      "16000",
      "-y",
      out,
    ]);
    Mic.proc = p;
    Mic.kind = "ffmpeg";
    Mic.out = out;
    Mic.analyser = null;
    Mic.peak = 0;
    Mic.level = 0;
    // the recording grows on disk: read it a few times a second for the level meter
    clearInterval(Mic.poll);
    Mic.poll = setInterval(async () => {
      if (Mic.state !== "recording" || Mic.kind !== "ffmpeg") return;
      const b = await S.io.readBytes(out).catch(() => null);
      const lv = b && wavLevel(b, 4800);
      if (lv) {
        Mic.peak = Math.max(Mic.peak, lv.peak);
        Mic.level = Math.min(1, lv.rms * 6);
      }
    }, 300);
    let errText = "";
    p.stderr.on("data", (c) => {
      errText += c;
    });
    Mic.exit = new Promise((res) => {
      p.on("exit", (code) => res(code));
      p.on("error", (e) => {
        errText += e.message;
        res(-1);
      });
    });
    Mic.exit.then((code) => {
      if (Mic.state === "recording" && Mic.kind === "ffmpeg") {
        // ended on its own: no microphone access
        Mic.state = "idle";
        renderMic();
        toast("Recording stopped: " + (errText.trim().split("\n").pop() || "ffmpeg exited " + code), {
          err: true,
          ms: 8000,
        });
      }
    });
  }
  Mic.state = "recording";
  Mic.t0 = Date.now();
  renderMic();
  drawWave();
}

async function micStop() {
  Mic.state = "transcribing";
  renderMic();
  cancelAnimationFrame(Mic.raf);
  clearInterval(Mic.poll);
  let path = "";
  const dur = Date.now() - Mic.t0;
  try {
    if (Mic.kind === "web") {
      await new Promise((res) => {
        Mic.rec.onstop = res;
        try {
          Mic.rec.stop();
        } catch {
          res();
        }
      });
      Mic.stream.getTracks().forEach((t) => t.stop());
      Mic.ctx?.close().catch(() => {});
      const type = Mic.rec.mimeType || "audio/webm";
      const blob = new Blob(Mic.chunks, { type });
      if (dur < 600 || blob.size < 2000) throw new Error("");
      if (Mic.analyser && Mic.peak < SILENT) throw new Error(silenceMessage());
      path = S.io.dataDir + "/tmp/dictation." + (type.includes("mp4") ? "m4a" : "webm");
      await S.io.writeBytes(path, new Uint8Array(await blob.arrayBuffer()));
    } else {
      Mic.proc.stdin.write("q").catch(() => {});
      const code = await Promise.race([Mic.exit, sleep(1500).then(() => "slow")]);
      if (code === "slow") {
        Mic.proc.kill("SIGINT").catch(() => {});
        await Promise.race([Mic.exit, sleep(2500)]);
      }
      if (dur < 600) throw new Error("");
      path = Mic.out;
      const lv = wavLevel(await S.io.readBytes(path).catch(() => new Uint8Array(0)), 0);
      if (lv && lv.samples > 4000 && lv.peak < SILENT) throw new Error(silenceMessage());
    }
    const text = await groqTranscribe(path);
    if (text) await typeInto($("#prompt"), text);
    else toast("Groq didn't hear any words. Try again a little closer to the microphone.");
  } catch (e) {
    if (e.message) toast(e.message, { err: true, ms: 7000 });
  } finally {
    Mic.state = "idle";
    renderMic();
    if (path) S.io.remove(path).catch(() => {});
  }
}

/* Paste-and-save field for the Groq key, used in Settings and under the rule box. */
export function groqKeyForm(o = {}) {
  const app = S.mode === "app";
  const id = o.inline ? "groqKeyInline" : "groqKey";
  const inp = h("input", {
    class: "field mono",
    id,
    type: "password",
    disabled: !app,
    autocomplete: "off",
    spellcheck: "false",
    placeholder: !app
      ? "Available in the installed app"
      : S.groq.saved
        ? "Paste a new key to replace the saved one"
        : "Paste your key here (gsk_…)",
  });
  const eye = h(
    "button",
    {
      class: "btn ghost icon",
      type: "button",
      "aria-label": "Show or hide the key",
      title: "Show or hide",
      disabled: !app,
    },
    svg(ICON.eye),
  );
  eye.addEventListener("click", () => {
    inp.type = inp.type === "password" ? "text" : "password";
    inp.focus();
  });
  const save = h("button", { class: "btn primary", type: "button", disabled: true }, "Save key");
  const note = h("p", { class: "composer-note", hidden: true });
  const clean = () =>
    inp.value
      .trim()
      .replace(/^authorization:\s*/i, "")
      .replace(/^bearer\s+/i, "")
      .replace(/\s+/g, "");
  const valid = (k) => /^[A-Za-z0-9_-]{20,200}$/.test(k);
  const go = async () => {
    const k = clean();
    if (!valid(k)) {
      note.hidden = false;
      note.className = "composer-note err";
      note.textContent = "That doesn't look like a Groq API key. Keys start with gsk_.";
      return;
    }
    save.classList.add("busy");
    inp.disabled = true;
    note.hidden = true;
    try {
      const msg = await saveGroqKey(k);
      inp.value = "";
      toast(msg);
      o.onSaved ? o.onSaved() : renderSettings();
    } catch (e) {
      note.hidden = false;
      note.className = "composer-note err";
      note.textContent = e.message;
    } finally {
      save.classList.remove("busy");
      inp.disabled = !app;
      save.disabled = !clean();
    }
  };
  inp.addEventListener("input", () => {
    save.disabled = !app || !clean();
    note.hidden = true;
  });
  inp.addEventListener("paste", () =>
    setTimeout(() => {
      if (valid(clean())) go();
    }, 0),
  ); // paste is enough
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      go();
    }
  });
  save.addEventListener("click", go);
  return h(
    "div",
    { class: "key-form" },
    h("label", { class: "lbl", for: id }, "Groq API key"),
    h("div", { class: "key-row" }, h("div", { class: "key-field" }, inp, eye), save),
    note,
    h(
      "p",
      { class: "hint" },
      "Get one at ",
      h(
        "a",
        { href: "https://console.groq.com/keys", target: "_blank", rel: "noopener noreferrer" },
        "console.groq.com/keys",
      ),
      `. Paste it here: Sorta checks it with Groq and keeps it only on this Mac, ${groqKeyPlace()}.`,
    ),
  );
}

function showKeyPanel() {
  let panel = $("#keyPanel");
  if (!panel) {
    const close = h(
      "button",
      { class: "btn ghost icon", type: "button", "aria-label": "Close", onclick: () => panel.remove() },
      svg(ICON.x),
    );
    panel = h(
      "div",
      { class: "key-panel", id: "keyPanel" },
      h("div", { class: "key-panel-head" }, h("b", null, "Add a Groq key to dictate"), close),
      groqKeyForm({
        inline: true,
        onSaved: () => {
          panel.remove();
          toast("Key saved. Press the microphone and speak.");
          if (S.view === "settings") renderSettings();
        },
      }),
    );
    $("#composer").append(panel);
  }
  $("#groqKeyInline")?.focus();
}

function drawWave() {
  const c = $("#micWave");
  const g = c.getContext("2d");
  const bars = 16;
  const buf = Mic.analyser ? new Float32Array(Mic.analyser.fftSize) : null;
  const loop = () => {
    if (Mic.state !== "recording") return;
    g.clearRect(0, 0, c.width, c.height);
    let level;
    if (buf) {
      Mic.analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) {
        sum += v * v;
        if (Math.abs(v) > Mic.peak) Mic.peak = Math.abs(v);
      }
      level = Math.min(1, Math.sqrt(sum / buf.length) * 5);
    } else level = Mic.level;
    level = Math.max(0.06, level); // flat bars: the microphone hears nothing
    g.fillStyle = "#fff";
    for (let i = 0; i < bars; i++) {
      const k = 0.35 + 0.65 * Math.abs(Math.sin(Date.now() / 140 + i * 0.9));
      const hh = Math.max(4, level * k * c.height);
      g.globalAlpha = 0.55 + 0.45 * k;
      g.fillRect(i * 8 + 1, (c.height - hh) / 2, 4, hh);
    }
    const s = Math.floor((Date.now() - Mic.t0) / 1000);
    $("#micTime").textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    Mic.raf = requestAnimationFrame(loop);
  };
  loop();
}
export function renderMic() {
  const b = $("#micBtn");
  b.classList.toggle("rec", Mic.state === "recording");
  b.classList.toggle("busy", Mic.state === "transcribing");
  b.setAttribute(
    "aria-label",
    Mic.state === "recording"
      ? "Stop and transcribe"
      : Mic.state === "transcribing"
        ? "Transcribing"
        : "Dictate with Groq",
  );
  b.title =
    Mic.state === "recording"
      ? "Stop and transcribe"
      : Mic.state === "transcribing"
        ? "Transcribing with Groq…"
        : S.mode === "app"
          ? "Dictate (Groq Whisper)"
          : "Dictation works in the installed app";
  if (Mic.state !== "recording") $("#micTime").textContent = "0:00";
}

export async function typeInto(ta, text) {
  const start = ta.selectionStart ?? ta.value.length,
    end = ta.selectionEnd ?? ta.value.length;
  const before = ta.value.slice(0, start),
    after = ta.value.slice(end);
  const sep = before && !/\s$/.test(before) ? " " : "";
  const insert = sep + text;
  ta.focus();
  if (reduceMotion) {
    ta.value = before + insert + after;
  } else {
    const step = Math.max(1, Math.ceil(insert.length / 40));
    for (let i = 0; i <= insert.length; i += step) {
      ta.value = before + insert.slice(0, i) + after;
      autosize(ta);
      await sleep(14);
    }
    ta.value = before + insert + after;
  }
  const pos = (before + insert).length;
  ta.setSelectionRange(pos, pos);
  autosize(ta);
}
export function autosize(ta) {
  ta.style.height = "auto";
  ta.style.height = Math.min(220, Math.max(64, ta.scrollHeight)) + "px";
}
