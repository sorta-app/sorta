/* Composition root: finds the runtime (Claude artifact, Mac app or a plain browser), then starts. */
import { assistantName } from "./core/ai/options.js";
import * as E from "./engine/index.js";
import { mockSample } from "./core/ai/mock-sample.js";
import { memScanAll } from "./core/ai/subfolders.js";
import { scheduleSummaries } from "./core/ai/summaries.js";
import { loadGroqStatus } from "./core/dictation.js";
import { watchedFolders } from "./core/folders.js";
import { S } from "./core/state.js";
import { Store, save } from "./core/store.js";
import { queueSweep, startWatcher } from "./core/watcher.js";
import { DesktopIO } from "./io/desktop.js";
import { MockIO } from "./io/mock.js";
import { plural } from "./lib/format.js";
import { clone } from "./lib/util.js";
import { setupTray, setupWindow } from "./ui/desktop-shell.js";
import { $, isMac } from "./ui/dom.js";
import { showGate } from "./ui/gate.js";
import { bindCore } from "./ui/bindings.js";
import { drawMark } from "./ui/icon.js";
import { applyAiName, renderAll, setView, wireStatic } from "./ui/shell.js";
import { toast } from "./ui/toast.js";
import { renderDemoBanner } from "./ui/views/rules.js";
import { paintUpdates } from "./ui/views/settings-updates.js";

// ------------------------------------------------------------------ boot
async function boot() {
  bindCore();
  drawMark($("#brandMark"), 48);
  $("#draftKbd").textContent = isMac ? "⌘ ↵" : "Ctrl ↵";
  wireStatic();
  const cl = window.claude;
  const [desktop, sample] =
    cl && cl.use
      ? await Promise.all([cl.use("desktop").catch(() => null), cl.use("sample").catch(() => null)])
      : [null, null];
  S.desktop = desktop;
  // the Mac app (mac/host.js) adds desktop.host: its AI provider settings, login item and menus
  S.host = (desktop && desktop.host) || null;
  if (S.host) {
    S.hostInfo = await S.host.info().catch(() => ({}));
    S.aiCfg = await S.host.ai.get().catch(() => null);
    S.host.onMenu((what) => {
      if (what === "settings" && S.ready) setView("settings");
      if (what === "updates" && S.ready) {
        setView("settings");
        $("#updCard")?.scrollIntoView({ block: "center", behavior: "smooth" });
        S.host.update.check().catch(() => {});
      }
    });
    S.update = await S.host.update.state().catch(() => null);
    S.host.update.on((st) => {
      const was = S.update && S.update.status;
      S.update = st;
      paintUpdates();
      if (st.status === "ready" && was !== "ready" && st.latest)
        toast(`Sorta ${st.latest.version} is downloaded.${st.auto ? " It goes in when you quit Sorta." : ""}`, {
          action: "Restart now",
          onAction: () => S.host.update.install().catch((e) => toast(e.message, { err: true })),
          ms: 15000,
        });
    });
    applyAiName();
  }
  S.sample = sample || (cl ? null : mockSample());
  if (S.sample && S.sample.limits) {
    const lim = await S.sample.limits().catch(() => null);
    S.images = !!(lim && lim.images);
    S.maxImages = (lim && lim.images && Number(lim.images.maxCount)) || 4;
    S.modelTiers = (lim && lim.modelTiers) || [];
  }

  if (desktop && desktop.fs) {
    S.mode = "app";
    document.documentElement.classList.add("is-app");
    setupWindow();
    const st = await desktop.permissions.state().catch(() => ({}));
    if (st["full-access"] !== "granted") {
      showGate(st["full-access"] || "prompt");
      return;
    }
    await startApp();
  } else {
    S.mode = "demo";
    document.documentElement.classList.add("is-demo");
    await startDemo();
  }
}

export async function startApp() {
  $("#gate").hidden = true;
  S.io = DesktopIO(S.desktop);
  try {
    await S.io.init();
  } catch (e) {
    toast("Sorta couldn't start: " + e.message, { err: true });
    return;
  }
  await Store.load();
  if (S.recovered)
    setTimeout(
      () =>
        toast(
          `Sorta found ${assistantName()}'s earlier “no” for ${plural(S.recovered, "file")} and took them out of Waiting. Older versions forgot those answers.`,
          { ms: 12000 },
        ),
      1200,
    );
  memScanAll().then((n) => {
    if (n) save();
  });
  if (S.io.checkProcesses) await S.io.checkProcesses(watchedFolders()).catch(() => {});
  await loadGroqStatus();
  S.ready = true;
  scheduleSummaries(4000);
  renderAll(true);
  setupTray();
  for (const r of S.rules) if (r.on && r.scope === "all") queueSweep(r.folder);
  startWatcher();
}

async function startDemo() {
  S.io = MockIO();
  await S.io.init();
  S.settings.watched = ["~/Downloads", "~/Desktop"];
  S.settings.interval = 1.5;
  for (const key of ["feeds", "ae", "psd", "invoices", "shots"]) {
    const p = E.PRESETS.find((x) => x.key === key);
    // the Invoices example also looks at files already there, so the demo shows one waiting for Claude
    const r = E.normalizeRule({ ...clone(p.rule), on: true, scope: key === "invoices" ? "all" : p.rule.scope }).rule;
    S.rules.push(r);
    if (r.scope === "all") queueSweep(r.folder);
  }
  S.ready = true;
  scheduleSummaries(2500);
  renderDemoBanner();
  renderAll(true);
  startWatcher();
}

boot().catch((e) => {
  console.error(e);
  toast("Sorta hit a problem starting: " + e.message, { err: true, ms: 10000 });
});
