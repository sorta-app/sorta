/* Settings → AI provider (Mac app only). */
import { assistantName } from "../../core/ai/options.js";
import { S } from "../../core/state.js";
import { updateTray } from "../desktop-shell.js";
import { h } from "../dom.js";
import { applyAiName, renderAll } from "../shell.js";
import { toast } from "../toast.js";
import { renderSettings } from "./settings.js";

// ------------------------------------------------------------------ settings
/* ——— AI provider (only in the Mac app) ———
   Claude Code on this Mac (personal builds only), the Anthropic API with the person's own key,
   or any OpenAI-compatible server. Keys go straight to the Keychain through mac/llm.js; the
   page only ever sees their last four characters. */
const PROVIDERS = [
  ["claude-code", "Claude Code on this Mac"],
  ["anthropic", "Anthropic API"],
  ["openai", "OpenAI-compatible"],
];
export function aiProviderCard() {
  const cfg = S.aiCfg || { provider: "anthropic", openai: {}, keys: {}, presets: {} };
  const note = h("p", { class: "composer-note", hidden: true });
  const say = (text, err) => {
    note.hidden = !text;
    note.className = "composer-note" + (err ? " err" : "");
    note.textContent = text || "";
  };
  const refresh = async () => {
    S.aiCfg = await S.host.ai.get().catch(() => S.aiCfg);
    applyAiName();
    renderAll();
    updateTray();
    renderSettings();
  };
  const link = (url, text) => h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text);
  const seg = h(
    "div",
    { class: "seg", role: "group", "aria-label": "AI provider" },
    ...PROVIDERS.filter(([v]) => v !== "claude-code" || cfg.personal).map(([v, t]) =>
      h(
        "button",
        {
          type: "button",
          "aria-pressed": String(cfg.provider === v),
          onclick: async () => {
            if (cfg.provider === v) return;
            try {
              await S.host.ai.set({ provider: v });
              await refresh();
              toast(`Sorta now asks ${t}.`);
            } catch (e) {
              toast(e.message, { err: true });
            }
          },
        },
        t,
      ),
    ),
  );
  const test = h("button", { class: "btn small", type: "button" }, "Check connection");
  test.addEventListener("click", async () => {
    test.classList.add("busy");
    say("");
    try {
      const r = await S.host.ai.test();
      say(`It works: ${r.model || "the model"} answered in ${(r.ms / 1000).toFixed(1)} s.`);
    } catch (e) {
      say(e.message, true);
    } finally {
      test.classList.remove("busy");
    }
  });
  const keyForm = (name, label, hint, placeholder) => {
    const id = "aiKey-" + name,
      saved = cfg.keys && cfg.keys[name];
    const inp = h("input", {
      class: "field mono",
      id,
      type: "password",
      autocomplete: "off",
      spellcheck: false,
      placeholder: saved ? `Key ending ${saved} is saved. Paste another to replace it` : placeholder,
    });
    const keep = h("button", { class: "btn small", type: "button", disabled: true }, "Save");
    const go = async () => {
      const k = inp.value.trim();
      if (!k) return;
      keep.classList.add("busy");
      try {
        await S.host.ai.setKey(name, k);
        inp.value = "";
        await refresh();
        toast("Key saved, encrypted with the macOS Keychain.");
      } catch (e) {
        say(e.message, true);
      } finally {
        keep.classList.remove("busy");
      }
    };
    inp.addEventListener("input", () => {
      keep.disabled = !inp.value.trim();
    });
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        go();
      }
    });
    keep.addEventListener("click", go);
    const drop = saved
      ? h(
          "button",
          {
            class: "btn small ghost",
            type: "button",
            onclick: async () => {
              await S.host.ai.setKey(name, "");
              await refresh();
              toast("Key removed from this Mac.");
            },
          },
          "Remove",
        )
      : null;
    return h(
      "div",
      { class: "key-form" },
      h("label", { class: "lbl", for: id }, label),
      h("div", { class: "key-row" }, h("div", { class: "key-field" }, inp), keep, drop),
      h("p", { class: "hint" }, ...hint),
    );
  };
  let body;
  if (cfg.provider === "claude-code") {
    const st = h("div", { class: "read-box" }, h("p", null, "Looking for Claude Code…"));
    S.host.ai
      .claudeStatus()
      .then((s) => {
        if (!s.found) {
          st.replaceChildren(
            h(
              "p",
              null,
              h("b", null, "Claude Code isn't installed on this Mac. "),
              "Install it from ",
              link("https://claude.com/claude-code", "claude.com/claude-code"),
              ", then press Check connection.",
            ),
          );
          return;
        }
        const signIn = h(
          "button",
          {
            class: "btn small",
            type: "button",
            onclick: async () => {
              try {
                await S.host.ai.claudeLogin();
                toast("Terminal opened. Sign in there, then press Check again.", { ms: 8000 });
              } catch (e) {
                toast(e.message, { err: true });
              }
            },
          },
          "Sign in…",
        );
        const again = h(
          "button",
          { class: "btn small ghost", type: "button", onclick: () => renderSettings() },
          "Check again",
        );
        st.replaceChildren(
          h(
            "p",
            null,
            h("b", null, s.loggedIn ? "Ready. " : "Not signed in yet. "),
            `Claude Code ${s.version || ""} is at `,
            h("code", null, s.path),
            s.loggedIn ? ` and signed in${s.authMethod === "claude.ai" ? " with a Claude plan" : ""}.` : ".",
          ),
          ...(s.loggedIn ? [] : [h("div", { class: "row" }, signIn, again)]),
        ); // replaceChildren() would print a null
      })
      .catch((e) => st.replaceChildren(h("p", null, e.message)));
    body = [
      st,
      h(
        "p",
        null,
        "Sorta runs your own Claude Code with no tools and without your settings, plugins, hooks or CLAUDE.md files, and sends it only Sorta's question. This choice is only in your personal build of Sorta.",
      ),
    ];
  } else if (cfg.provider === "anthropic") {
    body = [
      keyForm(
        "anthropic",
        "Anthropic API key",
        [
          "Create one at ",
          link("https://platform.claude.com/settings/keys", "platform.claude.com"),
          ". It stays on this Mac, encrypted with the Keychain, and Sorta's requests are billed to it.",
        ],
        "sk-ant-…",
      ),
    ];
  } else {
    const o = cfg.openai || {},
      presets = cfg.presets || {};
    const pre = h(
      "select",
      { class: "field", id: "aiPreset" },
      ...Object.entries(presets).map(([k, p]) => h("option", { value: k, selected: o.preset === k }, p.label)),
    );
    const base = h("input", {
      class: "field mono",
      id: "aiBase",
      value: o.baseUrl || "",
      placeholder: "https://…/v1",
      spellcheck: false,
    });
    const dm = h("input", {
      class: "field mono",
      id: "aiDraftModel",
      value: o.draftModel || "",
      placeholder: "e.g. anthropic/claude-sonnet-4.5",
      spellcheck: false,
    });
    const rm = h("input", {
      class: "field mono",
      id: "aiReadModel",
      value: o.readModel || "",
      placeholder: "one that can see pictures",
      spellcheck: false,
    });
    const put = async (patch) => {
      try {
        await S.host.ai.set({ openai: patch });
        S.aiCfg = await S.host.ai.get();
      } catch (e) {
        say(e.message, true);
      }
    };
    pre.addEventListener("change", async () => {
      const p = presets[pre.value];
      await put({ preset: pre.value, ...(p && p.baseUrl ? { baseUrl: p.baseUrl } : {}) });
      renderSettings();
    });
    base.addEventListener("change", () => {
      const v = base.value.trim();
      put({
        baseUrl: v,
        preset: Object.keys(presets).find((k) => presets[k].baseUrl && presets[k].baseUrl === v) || "custom",
      });
    });
    dm.addEventListener("change", () => put({ draftModel: dm.value.trim() }));
    rm.addEventListener("change", () => put({ readModel: rm.value.trim() }));
    body = [
      h(
        "div",
        { class: "set-row" },
        h("div", null, h("label", { class: "lbl", for: "aiPreset" }, "Server"), pre),
        h("div", null, h("label", { class: "lbl", for: "aiBase" }, "Address"), base),
      ),
      h(
        "div",
        { class: "set-row" },
        h("div", null, h("label", { class: "lbl", for: "aiDraftModel" }, "Model for writing rules"), dm),
        h("div", null, h("label", { class: "lbl", for: "aiReadModel" }, "Model for reading files"), rm),
      ),
      keyForm(
        "openai",
        (presets[o.preset] || {}).needsKey ? "API key" : "API key, if the server needs one",
        ["Stays on this Mac, encrypted with the Keychain. Ollama and LM Studio on this Mac need none."],
        "sk-…",
      ),
      h(
        "p",
        null,
        `“${assistantName()} decides” checks on pictures and PDFs send an image, so the model for reading files has to accept images. Leave it empty to use the model for writing rules.`,
      ),
    ];
  }
  return h(
    "div",
    { class: "set-card", id: "aiCard" },
    h("h2", null, "AI provider"),
    h(
      "p",
      null,
      `Who writes your rules, answers “${assistantName()} decides” questions, names files and writes the rule summaries.`,
    ),
    seg,
    ...body,
    h("div", { class: "set-line" }, h("span"), test),
    note,
  );
}
