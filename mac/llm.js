/* AI providers for the Mac app. The page asks through sample(input, opts) as it does in the
   artifact runtime; this module answers with one of:
   - "anthropic":   the Anthropic API with the person's own key (official SDK)
   - "openai":      any OpenAI-compatible server: OpenRouter, Ollama, LM Studio…
   - "claude-code": the claude CLI already signed in on this Mac (personal builds only;
                    Anthropic's terms don't let a third-party app offer people their Claude
                    subscription, so the public build leaves it out)
   Keys never reach the page: they are encrypted with the macOS Keychain (safeStorage)
   into secrets.json in the app's data folder (~/Library/Application Support/Sorta). */
const path = require("node:path");
const fsp = require("node:fs/promises");
const { spawn, execFile } = require("node:child_process");
const secrets = require("./secrets");
const { Anthropic } = require("@anthropic-ai/sdk");

let DATA = "",
  PERSONAL = false,
  ENV = process.env;
const running = new Map(); // request id → AbortController

const SYSTEM =
  "You answer requests from Sorta, a Mac app that sorts files into folders. Follow the request's instructions exactly and reply with only what it asks for, in the format it asks for.";
const DEFAULT_CLAUDE = { default: "claude-sonnet-5-5", quick: "claude-haiku-5-5", complex: "claude-opus-5-5" };
// models that accept the server-side refusal fallback (Claude Haiku 5.5 has none)
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5"]);
const OPENAI_PRESETS = {
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", needsKey: true },
  ollama: { label: "Ollama on this Mac", baseUrl: "http://localhost:11434/v1", needsKey: false },
  lmstudio: { label: "LM Studio on this Mac", baseUrl: "http://localhost:1234/v1", needsKey: false },
  custom: { label: "Other", baseUrl: "", needsKey: false },
};

const fail = (code, message) => Object.assign(new Error(message), { code });

/* ---------------------------------------------------------------- settings and keys */
const cfgPath = () => path.join(DATA, "ai.json");
function defaults() {
  return {
    provider: PERSONAL ? "claude-code" : "anthropic",
    openai: { preset: "openrouter", baseUrl: OPENAI_PRESETS.openrouter.baseUrl, draftModel: "", readModel: "" },
  };
}
async function loadCfg() {
  const d = defaults();
  try {
    const j = JSON.parse(await fsp.readFile(cfgPath(), "utf8"));
    const c = { ...d, ...j, openai: { ...d.openai, ...(j.openai || {}) } };
    if (c.provider === "claude-code" && !PERSONAL) c.provider = "anthropic";
    if (!["claude-code", "anthropic", "openai"].includes(c.provider)) c.provider = d.provider;
    return c;
  } catch {
    return d;
  }
}
async function saveCfg(c) {
  await fsp.mkdir(DATA, { recursive: true });
  await fsp.writeFile(cfgPath() + ".tmp", JSON.stringify(c, null, 2), "utf8");
  await fsp.rename(cfgPath() + ".tmp", cfgPath());
}
const getKey = (name) => secrets.get(name);
const tail = secrets.tail;

/* ---------------------------------------------------------------- requests
   req = { input: string | [{role, content}], images: [{type, data(base64)}], model, modelTier,
           effort, purpose: "draft" | "read" | "quick" } */
function turns(req) {
  const list =
    typeof req.input === "string"
      ? [{ role: "user", content: req.input }]
      : (Array.isArray(req.input) ? req.input : []).map((m) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: String(m.content || ""),
        }));
  if (!list.length || list[list.length - 1].role !== "user")
    throw fail("bad_request", "The request has no question to answer.");
  return list;
}
function claudeModel(req) {
  if (req.model && /^claude-[a-z0-9-]+$/.test(req.model)) return req.model;
  return DEFAULT_CLAUDE[req.modelTier] || DEFAULT_CLAUDE.default;
}

async function anthropicCall(req, signal) {
  const key = await getKey("anthropic");
  if (!key) throw fail("no_provider", "Add your Anthropic API key in Settings → AI provider.");
  const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 5 * 60 * 1000 });
  const model = claudeModel(req);
  const msgs = turns(req);
  const imgs = (req.images || []).map((im) => ({
    type: "image",
    source: { type: "base64", media_type: im.type, data: im.data },
  }));
  const last = msgs[msgs.length - 1];
  msgs[msgs.length - 1] = { role: "user", content: [...imgs, { type: "text", text: last.content }] };
  const params = { model, max_tokens: 16000, system: SYSTEM, messages: msgs };
  if (req.effort) params.output_config = { effort: req.effort };
  let res;
  try {
    res = FALLBACK_MODELS.has(model)
      ? // a declined request is retried on Anthropic's side with the model it picks for that case
        await client.beta.messages.create(
          { ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" },
          { signal },
        )
      : await client.messages.create(params, { signal });
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError) throw fail("cancelled", "Stopped.");
    if (e instanceof Anthropic.AuthenticationError)
      throw fail("auth", "Anthropic didn't accept the API key. Check it in Settings → AI provider.");
    if (e instanceof Anthropic.PermissionDeniedError)
      throw fail("auth", "This API key isn't allowed to use " + model + ".");
    if (e instanceof Anthropic.NotFoundError)
      throw fail(
        "model_not_found",
        model + " isn't available to this API key. Pick another model in Settings → Claude.",
      );
    if (e instanceof Anthropic.RateLimitError)
      throw fail("rate_limited", "Anthropic's rate limit for this key was reached. Sorta will try again later.");
    if (e instanceof Anthropic.BadRequestError)
      throw fail("bad_request", "Anthropic refused the request: " + e.message);
    if (e instanceof Anthropic.APIConnectionTimeoutError)
      throw fail(
        "timeout",
        "Anthropic took too long to answer. Try again, or pick a faster model in Settings → Claude.",
      );
    if (e instanceof Anthropic.APIConnectionError)
      throw fail("offline", "Sorta couldn't reach Anthropic. Check the internet connection.");
    if (e instanceof Anthropic.APIError)
      throw fail("api_error", "Anthropic answered with an error (" + (e.status || "?") + "): " + e.message);
    throw e;
  }
  if (res.stop_reason === "refusal") throw fail("refused", "Claude declined this request.");
  const text = res.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  return { text, truncated: res.stop_reason === "max_tokens", model: res.model };
}

async function openaiCall(req, signal) {
  const cfg = (await loadCfg()).openai;
  const base = String(cfg.baseUrl || "")
    .trim()
    .replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) throw fail("no_provider", "Set the server address in Settings → AI provider.");
  const model = (
    req.purpose === "read" ? cfg.readModel || cfg.draftModel : cfg.draftModel || cfg.readModel || ""
  ).trim();
  if (!model) throw fail("no_provider", "Name the model to use in Settings → AI provider.");
  const key = await getKey("openai");
  const msgs = [{ role: "system", content: SYSTEM }, ...turns(req)];
  if ((req.images || []).length) {
    const last = msgs[msgs.length - 1];
    msgs[msgs.length - 1] = {
      role: "user",
      content: [
        { type: "text", text: last.content },
        ...req.images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.type};base64,${im.data}` } })),
      ],
    };
  }
  const headers = { "content-type": "application/json" };
  if (key) headers.authorization = "Bearer " + key;
  if (/openrouter\.ai/.test(base)) headers["X-Title"] = "Sorta";
  let r;
  try {
    r = await fetch(base + "/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages: msgs, max_tokens: 8000 }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(5 * 60 * 1000)]),
    });
  } catch (e) {
    if (signal.aborted) throw fail("cancelled", "Stopped.");
    if (e && e.name === "TimeoutError") throw fail("timeout", "The server took more than 5 minutes to answer.");
    throw fail(
      "offline",
      "Sorta couldn't reach " +
        base +
        ". " +
        (/localhost|127\.0\.0\.1/.test(base)
          ? "Is the server running?"
          : "Check the address and the internet connection."),
    );
  }
  const body = await r.text();
  let j = null;
  try {
    j = JSON.parse(body);
  } catch {}
  if (!r.ok) {
    const msg = (j && j.error && (j.error.message || j.error)) || body.slice(0, 200) || r.statusText;
    if (r.status === 401 || r.status === 403) throw fail("auth", "The server didn't accept the key: " + msg);
    if (r.status === 429) throw fail("rate_limited", "The server's rate limit was reached: " + msg);
    if (r.status === 404) throw fail("model_not_found", "The server doesn't know the model " + model + ": " + msg);
    throw fail("api_error", "The server answered with an error (" + r.status + "): " + msg);
  }
  const choice = j && j.choices && j.choices[0];
  const content = choice && choice.message && choice.message.content;
  const text = Array.isArray(content) ? content.map((p) => p.text || "").join("") : String(content || "");
  if (!text) throw fail("api_error", "The model sent back an empty answer.");
  return { text, truncated: choice.finish_reason === "length", model: j.model || model };
}

/* ---------------------------------------------------------------- Claude Code */
let ccCache = { at: 0, bin: "" };
function run(bin, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { timeout: opts.timeout || 15000, env: ENV, cwd: opts.cwd, maxBuffer: 4 * 1048576 },
      (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ""), stderr: String(stderr || "") }),
    );
  });
}
async function findClaude() {
  if (ccCache.bin && Date.now() - ccCache.at < 60000) return ccCache.bin;
  const home = require("node:os").homedir();
  const spots = [
    path.join(home, ".local/bin/claude"),
    "/usr/local/bin/claude",
    "/opt/homebrew/bin/claude",
    path.join(home, ".claude/local/claude"),
    path.join(home, ".npm-global/bin/claude"),
  ];
  let bin = "";
  for (const p of spots) {
    try {
      await fsp.access(p);
      bin = p;
      break;
    } catch {}
  }
  if (!bin) {
    // the person's own shell knows where they installed it
    const r = await run("/bin/zsh", ["-lc", "command -v claude"], { timeout: 8000 });
    const p = r.stdout.trim().split("\n").pop();
    if (p && p.startsWith("/")) bin = p;
  }
  ccCache = { at: Date.now(), bin };
  return bin;
}
async function claudeStatus() {
  const bin = await findClaude();
  if (!bin) return { found: false };
  const v = await run(bin, ["--version"], { timeout: 15000 });
  const a = await run(bin, ["auth", "status"], { timeout: 15000 });
  let auth = {};
  try {
    auth = JSON.parse(a.stdout);
  } catch {}
  return {
    found: true,
    path: bin,
    version: (v.stdout.match(/[\d.]+/) || [""])[0],
    loggedIn: !!auth.loggedIn,
    authMethod: auth.authMethod || "",
    provider: auth.apiProvider || "",
  };
}
async function claudeLogin() {
  const bin = await findClaude();
  if (!bin) throw fail("no_claude_code", "Claude Code isn't installed on this Mac.");
  // a .command file opens in Terminal without asking for permission to control it
  const f = path.join(DATA, "tmp", "claude-sign-in.command");
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await fsp.writeFile(
    f,
    `#!/bin/zsh\nclear\necho "Signing Claude Code in for Sorta. Follow the browser, then come back to Sorta."\n"${bin.replace(/"/g, '\\"')}" auth login\necho\necho "You can close this window."\n`,
    { mode: 0o755 },
  );
  const { shell } = require("electron");
  const err = await shell.openPath(f);
  if (err) throw fail("api_error", err);
  ccCache.at = 0;
  return true;
}
async function claudeCodeCall(req, signal) {
  if (!PERSONAL) throw fail("no_provider", "Claude Code isn't available in this build of Sorta.");
  const bin = await findClaude();
  if (!bin)
    throw fail(
      "no_claude_code",
      "Claude Code isn't installed on this Mac. Install it, or pick another provider in Settings → AI provider.",
    );
  const cwd = path.join(DATA, "tmp", "claude-code");
  await fsp.mkdir(cwd, { recursive: true });
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--input-format",
    "stream-json",
    // no tools, no CLAUDE.md, plugins, hooks or MCP servers, nothing saved: just the question
    "--safe-mode",
    "--tools",
    "",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--model",
    claudeModel(req),
    "--system-prompt",
    SYSTEM,
  ];
  if (req.effort) args.push("--effort", req.effort);
  const msgs = turns(req);
  const imgs = (req.images || []).map((im) => ({
    type: "image",
    source: { type: "base64", media_type: im.type, data: im.data },
  }));
  const prompt =
    msgs.length === 1
      ? msgs[0].content
      : msgs.map((m) => (m.role === "assistant" ? "Earlier answer:\n" : "Request:\n") + m.content).join("\n\n");
  const line =
    JSON.stringify({ type: "user", message: { role: "user", content: [...imgs, { type: "text", text: prompt }] } }) +
    "\n";
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env: ENV });
    let buf = "",
      errText = "",
      result = null,
      settled = false;
    const done = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill("SIGINT");
      done(() => reject(fail("cancelled", "Stopped.")));
    };
    signal.addEventListener("abort", onAbort);
    const timer = setTimeout(
      () => {
        child.kill("SIGTERM");
        done(() => reject(fail("api_error", "Claude Code took longer than 5 minutes.")));
      },
      5 * 60 * 1000,
    );
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const ln = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!ln) continue;
        let m;
        try {
          m = JSON.parse(ln);
        } catch {
          continue;
        }
        if (m.type === "result") result = m;
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c) => {
      if (errText.length < 8000) errText += c;
    });
    child.on("error", (e) => done(() => reject(fail("no_claude_code", "Claude Code couldn't start: " + e.message))));
    child.on("close", (code) =>
      done(() => {
        if (!result)
          return reject(
            fail(
              "api_error",
              "Claude Code stopped without an answer" + (errText.trim() ? ": " + errText.trim().slice(0, 300) : "."),
            ),
          );
        const text = String(result.result || "");
        if (result.is_error || result.subtype !== "success") {
          if (/not logged in|\/login|log in/i.test(text))
            return reject(
              fail(
                "not_logged_in",
                "Claude Code on this Mac isn't signed in. Use Sign in under Settings → AI provider.",
              ),
            );
          if (/rate limit|usage limit|limit reached/i.test(text))
            return reject(fail("rate_limited", "Claude Code's usage limit was reached: " + text.slice(0, 200)));
          return reject(
            fail("api_error", "Claude Code: " + (text || "the request failed (exit " + code + ")").slice(0, 300)),
          );
        }
        resolve({ text, truncated: result.stop_reason === "max_tokens", model: claudeModel(req) });
      }),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(line);
  });
}

/* ---------------------------------------------------------------- entry points */
module.exports = {
  setup(o) {
    DATA = o.dataDir;
    PERSONAL = !!o.personal;
    ENV = o.env || process.env;
  },
  async call(reqId, req) {
    const ctl = new AbortController();
    running.set(reqId, ctl);
    try {
      const provider = (await loadCfg()).provider;
      if (provider === "openai") return await openaiCall(req, ctl.signal);
      if (provider === "claude-code") return await claudeCodeCall(req, ctl.signal);
      return await anthropicCall(req, ctl.signal);
    } finally {
      running.delete(reqId);
    }
  },
  abort(reqId) {
    const c = running.get(reqId);
    if (c) c.abort();
    return !!c;
  },
  abortAll() {
    for (const c of running.values()) c.abort();
  },
  async manage(op, a, b) {
    if (op === "get") {
      const c = await loadCfg();
      return {
        ...c,
        personal: PERSONAL,
        presets: OPENAI_PRESETS,
        keys: { anthropic: tail(await getKey("anthropic")), openai: tail(await getKey("openai")) },
      };
    }
    if (op === "set") {
      const c = await loadCfg();
      const n = { ...c, ...(a || {}), openai: { ...c.openai, ...((a && a.openai) || {}) } };
      if (n.provider === "claude-code" && !PERSONAL)
        throw fail("no_provider", "Claude Code isn't available in this build of Sorta.");
      await saveCfg({ provider: n.provider, openai: n.openai });
      return true;
    }
    if (op === "setKey") {
      if (!["anthropic", "openai"].includes(a)) throw fail("bad_request", "Unknown key");
      await secrets.set(a, b);
      return tail(String(b || "").trim());
    }
    if (op === "claudeStatus") {
      if (!PERSONAL) return { found: false, hidden: true };
      return claudeStatus();
    }
    if (op === "claudeLogin") {
      if (!PERSONAL) throw fail("no_provider", "Not in this build.");
      return claudeLogin();
    }
    if (op === "test") {
      const t0 = Date.now();
      const r = await module.exports.call("test-" + t0, {
        input: 'Reply with exactly: {"ok":true}',
        modelTier: "quick",
        purpose: "draft",
      });
      return { ms: Date.now() - t0, model: r.model, text: r.text.slice(0, 200) };
    }
    throw fail("bad_request", "Unknown AI call: " + op);
  },
};
