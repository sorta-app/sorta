/* The app around the page: dock icon and badge, menu bar item, notifications. */
import { assistantName } from "../core/ai/options.js";
import { activeFolders } from "../core/folders.js";
import { S } from "../core/state.js";
import { save } from "../core/store.js";
import { togglePause } from "../core/watcher.js";
import { iconPng, trayPng } from "./icon.js";
import { setView } from "./shell.js";

// ------------------------------------------------------------------ desktop window, icon, tray
const WIN_OPTS = { titleBarStyle: "hiddenInset", dragHeight: 56, minWidth: 860, minHeight: 580 };
export async function setupWindow() {
  const d = S.desktop;
  d.app.dock.setIcon(iconPng(512)).catch(() => {});
  // the Edit menu is what makes Cmd+C / Cmd+V / Cmd+X work in the app's text fields
  d.Menu.setApplicationMenu([{ role: "editMenu" }, { role: "windowMenu" }]).catch(() => {});
  try {
    const cur = await d.window.getOptions();
    const same = Object.keys(WIN_OPTS).every((k) => cur.applied && cur.applied[k] === WIN_OPTS[k]);
    let last = 0;
    try {
      last = Number(localStorage.getItem("sorta-winopts") || 0);
    } catch {}
    if (!same && Date.now() - last > 20000) {
      try {
        localStorage.setItem("sorta-winopts", String(Date.now()));
      } catch {}
      await d.window.setOptions(WIN_OPTS);
    }
  } catch {}
}
async function placeOnce() {
  if (S.settings.placed || S.mode !== "app") return;
  S.settings.placed = true;
  save();
  S.desktop.window.place({ anchor: "center", width: 1160, height: 780 }).catch(() => {});
}
export async function permState(name) {
  if (S.mode !== "app") return "unavailable";
  return S.desktop.permissions.state(name).catch(() => "unavailable");
}
let trayKey = "";
export async function setupTray() {
  placeOnce();
  updateTray();
}
export async function updateTray() {
  if (S.mode !== "app") return;
  const n = S.waiting.length;
  S.desktop.app.dock.setBadge(n ? String(n) : "").catch(() => {});
  if ((await permState("menu-bar")) !== "granted") return;
  const key = [S.paused, n, assistantName()].join("|");
  if (key === trayKey) return;
  trayKey = key;
  S.desktop.tray
    .set({
      icon: trayPng(),
      toolTip: S.paused ? "Paused" : "Watching " + activeFolders().length + " folder(s)",
      menu: [
        { label: "Open Sorta", click: () => S.desktop.window.show().catch(() => {}) },
        { label: S.paused ? "Resume watching" : "Pause watching", click: () => togglePause() },
        { type: "separator" },
        {
          label: n ? `${n} file${n > 1 ? "s" : ""} waiting for ${assistantName()}` : "Nothing waiting",
          enabled: n > 0,
          click: () => {
            S.desktop.window.show().catch(() => {});
            setView("waiting");
          },
        },
      ],
    })
    .catch(() => {
      trayKey = "";
    });
}
export async function notify(body) {
  if (!S.settings.notify || S.mode !== "app") return;
  if ((await permState("notifications")) !== "granted") return;
  S.io.notify(body).catch(() => {});
}
