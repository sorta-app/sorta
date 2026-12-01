/* The Settings view. */
import { assistantName } from "../../core/ai/options.js";
import { autoLeft } from "../../core/ai/auto-ask.js";
import { memForget, memLabel, memShown } from "../../core/ai/subfolders.js";
import { listMics, removeGroqKey } from "../../core/dictation.js";
import { readIssues } from "../../core/facts.js";
import { watchedFolders } from "../../core/folders.js";
import { MODELS, S } from "../../core/state.js";
import { Store, dataName, save } from "../../core/store.js";
import { startWatcher } from "../../core/watcher.js";
import { permState } from "../desktop-shell.js";
import { groqKeyForm } from "../dictation.js";
import { $, ICON, h, svg } from "../dom.js";
import { toast } from "../toast.js";
import { aiProviderCard } from "./settings-ai.js";
import { updatesCard } from "./settings-updates.js";

export function renderSettings() {
  const box = $("#settingsBox");
  const app = S.mode === "app";
  // dictation
  const model = h(
    "select",
    { class: "field", id: "groqModel" },
    ...[
      ["whisper-large-v3-turbo", "Whisper large v3 turbo (fast)"],
      ["whisper-large-v3", "Whisper large v3 (most accurate)"],
    ].map(([v, t]) => h("option", { value: v, selected: S.settings.groqModel === v }, t)),
  );
  model.addEventListener("change", () => {
    S.settings.groqModel = model.value;
    save();
  });
  const LANGS = [
    ["", "Detect automatically"],
    ["en", "English"],
    ["ru", "Russian"],
    ["es", "Spanish"],
    ["pt", "Portuguese"],
    ["de", "German"],
    ["fr", "French"],
    ["uk", "Ukrainian"],
  ];
  const lang = h(
    "select",
    { class: "field", id: "groqLang" },
    ...LANGS.map(([v, t]) => h("option", { value: v, selected: S.settings.groqLang === v }, t)),
  );
  lang.addEventListener("change", () => {
    S.settings.groqLang = lang.value;
    save();
  });
  const mic = h(
    "select",
    { class: "field", id: "micPick", disabled: !(app && S.io.tools.ffmpeg) },
    h("option", { value: "" }, "The one macOS uses by default"),
    S.settings.micName ? h("option", { value: S.settings.micName, selected: true }, S.settings.micName) : null,
  );
  mic.addEventListener("change", () => {
    S.settings.micName = mic.value;
    save();
    toast(
      mic.value
        ? `Dictation records from “${mic.value}”.`
        : "Dictation records from the microphone macOS uses by default.",
    );
  });
  if (app)
    listMics().then((list) => {
      for (const m of list) if (m.name !== S.settings.micName) mic.append(h("option", { value: m.name }, m.name));
      if (S.settings.micName && !list.some((m) => m.name === S.settings.micName))
        mic.options[1].textContent = S.settings.micName + " (not connected)";
    });
  const keyState = S.groq.saved
    ? h(
        "div",
        { class: "set-line key-ok" },
        h("span", { class: "ok-note" }, `✓ Key saved, ending in …${S.groq.tail}`),
        h(
          "button",
          {
            class: "btn small danger",
            type: "button",
            onclick: async () => {
              try {
                await removeGroqKey();
                toast("Groq key removed.");
              } catch (e) {
                toast(e.message, { err: true });
              }
              renderSettings();
            },
          },
          "Remove key",
        ),
      )
    : null;
  const dict = h(
    "div",
    { class: "set-card", id: "dictationCard" },
    h("h2", null, "Dictation with Groq"),
    h(
      "p",
      null,
      "Press the microphone next to the rule box, speak, and press it again. Sorta records on this computer, sends the recording to Groq's Whisper, and puts the words in the box.",
    ),
    !app
      ? h(
          "div",
          { class: "notes" },
          h("p", null, "Keys and dictation work in the installed app. This demo can't reach your Mac."),
        )
      : null,
    keyState,
    groqKeyForm(),
    h(
      "div",
      { class: "set-row" },
      h("div", null, h("label", { class: "lbl", for: "groqModel" }, "Model"), model),
      h("div", null, h("label", { class: "lbl", for: "groqLang" }, "Language you speak"), lang),
    ),
    h("div", null, h("label", { class: "lbl", for: "micPick" }, "Microphone"), mic),
    app
      ? h(
          "p",
          { class: "hint" },
          "Sorta records with the app window's recorder, or with ffmpeg if the window can't record or you picked a microphone here" +
            (S.io.tools.ffmpeg
              ? ` (ffmpeg found at ${S.io.tools.ffmpeg}).`
              : " (ffmpeg not found; install it with brew install ffmpeg).") +
            " If the bars stay flat while you speak, the microphone hears nothing: pick another one.",
        )
      : null,
  );
  // watching
  const interval = h(
    "select",
    { class: "field", id: "interval" },
    ...[2, 3, 5, 10, 30].map((s) =>
      h("option", { value: s, selected: Number(S.settings.interval) === s }, `Every ${s} seconds`),
    ),
  );
  interval.addEventListener("change", () => {
    S.settings.interval = Number(interval.value);
    save();
    startWatcher();
  });
  const copiesSw = h("button", {
    class: "switch",
    type: "button",
    role: "switch",
    "aria-checked": String(!!S.settings.trashCopies),
    "aria-label": "Trash exact copies",
  });
  copiesSw.addEventListener("click", () => {
    S.settings.trashCopies = !S.settings.trashCopies;
    copiesSw.setAttribute("aria-checked", String(S.settings.trashCopies));
    save();
  });
  const notif = h("button", {
    class: "switch",
    type: "button",
    role: "switch",
    "aria-checked": String(!!S.settings.notify),
    "aria-label": "Notifications",
  });
  notif.addEventListener("click", async () => {
    S.settings.notify = !S.settings.notify;
    notif.setAttribute("aria-checked", String(S.settings.notify));
    save();
    if (S.settings.notify && app && (await permState("notifications")) === "prompt")
      S.desktop.permissions.request(["notifications"]).catch(() => {});
  });
  const loginSw = h("button", {
    class: "switch",
    type: "button",
    role: "switch",
    "aria-checked": "false",
    "aria-label": "Open Sorta when you log in",
    disabled: !(app && S.io.setLogin),
  });
  if (app && S.io.loginState) S.io.loginState().then((on) => loginSw.setAttribute("aria-checked", String(!!on)));
  loginSw.addEventListener("click", async () => {
    const on = loginSw.getAttribute("aria-checked") !== "true";
    try {
      await S.io.setLogin(on);
      loginSw.setAttribute("aria-checked", String(on));
      toast(
        on ? "Sorta will open when you log in, so watching keeps going after a restart." : "Sorta won't open at login.",
      );
    } catch (e) {
      toast(e.message, { err: true, ms: 7000 });
    }
  });
  const watch = h(
    "div",
    { class: "set-card" },
    h("h2", null, "Watching"),
    h(
      "div",
      { class: "set-line" },
      h(
        "span",
        null,
        "Open Sorta when you log in",
        h(
          "small",
          { class: "sub-note" },
          app ? "Adds a login item that opens the app quietly in the menu bar." : "Works in the installed app.",
        ),
      ),
      loginSw,
    ),
    h(
      "p",
      null,
      "Sorta checks the top level of each folder that has a rule turned on. Files that were already there are left alone unless a rule is set to sort existing files too. Watching stops when you quit Sorta; closing the window keeps it running in the menu bar.",
    ),
    h(
      "div",
      { class: "set-row" },
      h("div", null, h("label", { class: "lbl", for: "interval" }, "Look for new files"), interval),
    ),
    h("div", { class: "set-line" }, h("span", null, "Notify me when a file is sorted"), notif),
    h(
      "div",
      { class: "set-line" },
      h(
        "span",
        null,
        "Trash exact copies",
        h(
          "small",
          { class: "sub-note" },
          "When a file is moved into a folder that already holds a file with exactly the same contents, the new copy goes to the Trash instead of staying as “name (2)”. Undo brings it back.",
        ),
      ),
      copiesSw,
    ),
  );
  // claude
  const autoSw = h("button", {
    class: "switch",
    type: "button",
    role: "switch",
    "aria-checked": String(!!S.settings.autoAsk),
    "aria-label": `${assistantName()} checks new files by itself`,
    disabled: !S.sample,
  });
  const autoCap = h(
    "select",
    { class: "field", id: "autoCap" },
    ...[25, 50, 100, 200, 500].map((n) =>
      h("option", { value: n, selected: Number(S.settings.autoCap) === n }, `Up to ${n} files a day`),
    ),
  );
  autoCap.addEventListener("change", () => {
    S.settings.autoCap = Number(autoCap.value);
    save();
  });
  autoSw.addEventListener("click", () => {
    S.settings.autoAsk = !S.settings.autoAsk;
    autoSw.setAttribute("aria-checked", String(S.settings.autoAsk));
    save();
    toast(
      S.settings.autoAsk
        ? `${assistantName()} will check new files by itself. Files that were already there still wait for Ask ${assistantName()}.`
        : `New files wait for Ask ${assistantName()} again.`,
    );
  });
  autoLeft();
  const autoCard = [
    h(
      "div",
      { class: "set-line" },
      h(
        "span",
        null,
        `${assistantName()} checks new files by itself`,
        h(
          "small",
          { class: "sub-note" },
          `New files that need ${assistantName()} (a “${assistantName()} decides” question, a subfolder or a name) are checked about 12 seconds after they arrive, several to a request. Files that were already in the folder still wait for Ask ${assistantName()}.`,
        ),
      ),
      autoSw,
    ),
    h(
      "div",
      { class: "set-row" },
      h("div", null, h("label", { class: "lbl", for: "autoCap" }, "Daily limit"), autoCap),
      h(
        "div",
        null,
        h("span", { class: "lbl" }, "Today"),
        h("p", { class: "sub-note", style: "margin:6px 0 0" }, `${S.settings.autoCount || 0} checked automatically`),
      ),
    ),
  ];
  const models = MODELS.filter((m) => m.tier !== "inherit" || S.modelTiers.includes("inherit"));
  const modelSel = (id, key) => {
    const s = h(
      "select",
      { class: "field", id },
      ...models.map((m) => h("option", { value: m.id, selected: S.settings[key] === m.id }, m.label)),
    );
    s.addEventListener("change", () => {
      S.settings[key] = s.value;
      save();
    });
    return s;
  };
  const effort = h(
    "select",
    { class: "field", id: "claudeEffort" },
    ...[
      ["", "Automatic"],
      ["low", "Low · faster"],
      ["medium", "Medium"],
      ["high", "High · most careful"],
    ].map(([v, t]) => h("option", { value: v, selected: (S.settings.claudeEffort || "") === v }, t)),
  );
  effort.addEventListener("change", () => {
    S.settings.claudeEffort = effort.value;
    save();
  });
  // in the Mac app the provider decides who answers; an OpenAI-compatible server brings its own models
  const prov = S.host ? (S.aiCfg && S.aiCfg.provider) || "anthropic" : "";
  const claudeModels = prov !== "openai";
  const planNote = !S.host
    ? `Calls use your ${assistantName()} plan. If a model isn't available on your plan, ${assistantName()} answers with the closest one instead. Larger models are slower and use more of your plan.`
    : prov === "anthropic"
      ? "Calls are billed to your Anthropic API key. Larger models are slower and cost more per request."
      : prov === "claude-code"
        ? "Calls count toward the Claude plan that Claude Code is signed in with. Larger models are slower and use more of it."
        : "Calls go to the server and models chosen under AI provider.";
  const claudeCard = h(
    "div",
    { class: "set-card" },
    h("h2", null, assistantName()), // hints elsewhere point to "Settings → Claude" or "Settings → AI"
    claudeModels
      ? h(
          "div",
          { class: "set-row" },
          h(
            "div",
            null,
            h("label", { class: "lbl", for: "claudeDraft" }, "Writing rules and prompts"),
            modelSel("claudeDraft", "claudeDraft"),
          ),
          h(
            "div",
            null,
            h("label", { class: "lbl", for: "claudeRead" }, `Reading files (“${assistantName()} decides”)`),
            modelSel("claudeRead", "claudeRead"),
          ),
        )
      : null,
    claudeModels
      ? h(
          "div",
          { class: "set-row" },
          h("div", null, h("label", { class: "lbl", for: "claudeEffort" }, "Thinking"), effort),
        )
      : null,
    ...autoCard,
    h("p", null, planNote),
    h(
      "p",
      null,
      `Drafting a rule sends ${assistantName()} your description and the names of up to 80 files in that folder. “Help me target files” also sends the start of the files you pick. A rule that asks ${assistantName()} a question sends a waiting file's start, its archive listing, or a picture of an image or a PDF's first page, when you press Ask ${assistantName()}, or by itself for new files if you turned that on above.`,
    ),
    !S.sample ? h("p", null, h("b", null, `${assistantName()} isn't available in this window.`)) : null,
  );
  // data
  // how files get read in this window, and a way to check again
  const rd = S.io && S.io.reading;
  const readBox = h("div", { class: "read-box" });
  const paintRead = () => {
    if (!app || !rd) {
      readBox.replaceChildren(h("p", null, "The demo reads its example files in the page."));
      return;
    }
    const good = rd.procOk && rd.readOk;
    const folderFail = rd.probes.find((p) => !p.ok && /^Read a file in /.test(p.label));
    const sources = rd.spotlightOk
      ? "Download addresses come from Spotlight, and from the browsers' download lists."
      : "Download addresses come from the browsers' own download lists (below), since the file's own record can't be read here.";
    const copies = rd.peekOk
      ? ` Big files (over 128 MB), .7z, .rar and .tar are copied into ${dataName()} one at a time so the helpers can read the copy, which is deleted right after. Unpacking, and the picture of a PDF's first page that ${assistantName()} looks at, work the same way. A copy needs that much free disk space for a moment; files over 8 GB are skipped.`
      : rd.peekOk === false
        ? ` Reading a copy in ${dataName()} failed too, so .7z, .rar and very big files can't be looked into.`
        : " .7z, .rar and very big files can't be looked into.";
    const summary = good
      ? [
          h("span", { class: "ok-note" }, "✓ Helper programs can read your files"),
          ". Sorta reads the start of big files with head, gzip and bsdtar.",
        ]
      : [
          h(
            "span",
            { class: "warn-note" },
            rd.procOk
              ? "Helper programs run, but can't open files in your folders"
              : "Helper programs don't run in this window",
          ),
          `. Sorta opens files itself instead. It reads a file whole, so big files are read one at a time, and what it finds is remembered so each file is read once.${rd.procOk ? copies : ""} ${sources}`,
        ];
    const fix = folderFail
      ? h(
          "div",
          { class: "notes claude" },
          h(
            "p",
            null,
            h("b", null, "Why: "),
            S.host
              ? "macOS hasn't let Sorta into this folder yet. Allow it under System Settings → Privacy & Security → Files and Folders, or give Sorta Full Disk Access."
              : "Claude starts helper programs on their own, so macOS checks the helper (head, bsdtar) rather than Sorta or Claude, and keeps it out of protected folders like Downloads and Desktop. Full Disk Access for Sorta or Claude doesn't change this, so you can turn those off again.",
          ),
        )
      : null;
    readBox.replaceChildren(
      h("p", null, ...summary),
      h(
        "ul",
        { class: "probes" },
        ...rd.probes.map((p) =>
          h(
            "li",
            { class: p.ok ? "ok" : "bad" },
            h("i", null, p.ok ? "✓" : "✗"),
            h("span", null, p.label, p.ok ? "" : h("small", null, p.detail)),
          ),
        ),
      ),
      fix || "", // replaceChildren() would print a null
      h(
        "p",
        { class: "sub-note" },
        `This session: ${rd.viaProc} read${rd.viaProc === 1 ? "" : "s"} with helpers, ${rd.direct} opened directly (${rd.big || 0} big), ${rd.peeked || 0} read from a copy, ${rd.cached || 0} answered from memory${readIssues.count ? `, ${readIssues.count} failed (last: ${readIssues.last})` : ""}.`,
      ),
    );
  };
  paintRead();
  // where “Downloaded from” finds addresses
  const srcBox = h("div", { class: "src-box" });
  if (app && S.io.downloadListsInfo) {
    S.io
      .downloadListsInfo()
      .then((lists) => {
        const used = lists.filter((l) => l.count),
          blocked = lists.filter((l) => l.err);
        srcBox.replaceChildren(
          h(
            "p",
            null,
            h("b", null, "“Downloaded from” "),
            used.length
              ? `reads the download lists of ${used.map((l) => `${l.label} (${l.count.toLocaleString()})`).join(", ")}. Only the list of downloads is read, on this Mac.`
              : "found no browser download lists on this Mac.",
          ),
          ...blocked.map((l) =>
            h(
              "p",
              { class: "sub-note" },
              `${l.label}: ${/EPERM|not permitted/i.test(l.err) ? `macOS keeps its list closed. Full Disk Access for ${S.host ? "Sorta" : "Claude"} opens it.` : l.err}`,
            ),
          ),
        );
      })
      .catch(() => {});
  }
  const recheck = h("button", { class: "btn small", type: "button", disabled: !app }, "Check again");
  recheck.addEventListener("click", async () => {
    recheck.classList.add("busy");
    try {
      await S.io.checkProcesses(watchedFolders());
    } finally {
      recheck.classList.remove("busy");
      paintRead();
    }
  });
  const reading = h(
    "div",
    { class: "set-card", id: "readingCard" },
    h("h2", null, "File reading"),
    readBox,
    srcBox,
    h("div", { class: "set-line" }, h("span"), recheck),
  );
  const data = h(
    "div",
    { class: "set-card" },
    h("h2", null, "Your rules and history"),
    h(
      "p",
      null,
      app ? `Saved in ${dataName()}/state.json on this computer.` : "The demo keeps nothing after you close it.",
    ),
    app
      ? h(
          "div",
          { class: "set-line" },
          h(
            "button",
            {
              class: "btn small",
              type: "button",
              onclick: () => S.io.reveal(Store.path()).catch((e) => toast(e.message, { err: true })),
            },
            svg(ICON.folder),
            "Show in Finder",
          ),
          h(
            "button",
            {
              class: "btn small",
              type: "button",
              onclick: () =>
                S.desktop.permissions.manage().catch(() => toast("Open Permissions from Sorta's app menu.")),
            },
            "Permissions…",
          ),
        )
      : null,
  );
  const memCard = h("div", { class: "set-card" }, h("h2", null, "Subfolders Sorta made"));
  const paintMem = () => {
    const keys = Object.keys(S.subfolders)
      .filter((k) => memShown(k).length)
      .sort();
    memCard.replaceChildren(
      h("h2", null, "Subfolders Sorta made"),
      h(
        "p",
        null,
        `Rules where ${assistantName()} picks the subfolder share these by folder name: a new rule that sorts into docs/{category}, in any watched folder, already knows the subfolders of docs, including folders you made yourself (dashed). Forgetting one doesn't touch the folder on disk.`,
      ),
      keys.length
        ? h(
            "div",
            { class: "mem-list" },
            ...keys.map((k) =>
              h(
                "div",
                { class: "mem-group" },
                h("b", null, memLabel(k)),
                h(
                  "div",
                  { class: "mem-chips" },
                  ...memShown(k).map((x) =>
                    h(
                      "span",
                      {
                        class: "mem-chip" + (x.disk ? " disk" : ""),
                        title: (x.hint || "") + (x.disk ? (x.hint ? "\n" : "") + "Found on disk" : ""),
                      },
                      x.name,
                      x.n ? h("small", null, String(x.n)) : null,
                      h(
                        "button",
                        {
                          type: "button",
                          "aria-label": `Forget ${x.name} in ${memLabel(k)}`,
                          title: "Forget it (the folder on disk stays)",
                          onclick: () => {
                            memForget(k, x.name);
                            paintMem();
                          },
                        },
                        "×",
                      ),
                    ),
                  ),
                ),
              ),
            ),
          )
        : h("p", { class: "sub-note" }, "None yet."),
    );
  };
  paintMem();
  box.replaceChildren(
    ...(S.host ? [updatesCard()] : []),
    dict,
    watch,
    ...(S.host ? [aiProviderCard()] : []),
    claudeCard,
    memCard,
    reading,
    data,
  );
}
