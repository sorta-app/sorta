/* Connects the core's events to the interface: what to redraw, what to say, what to animate. */
import { on } from "../core/events.js";
import { S } from "../core/state.js";
import { notify, updateTray } from "./desktop-shell.js";
import { afterFlights, flyToSlot } from "./flights.js";
import { renderCounts, renderPause, setView } from "./shell.js";
import { renderFolders } from "./sidebar.js";
import { setStatus, toast } from "./toast.js";
import { renderActivity } from "./views/activity.js";
import { renderRack } from "./views/rules.js";
import { renderSettings } from "./views/settings.js";
import { bindWaiting, renderWaiting } from "./views/waiting.js";

/* Hidden views are drawn when they're opened, so only the visible one is redrawn here. */
const RENDER = {
  rules: () => S.view === "rules" && afterFlights(() => S.view === "rules" && renderRack()),
  folders: () => renderFolders(),
  waiting: () => S.view === "waiting" && renderWaiting(),
  activity: () => S.view === "activity" && renderActivity(),
  counts: () => renderCounts(),
  pause: () => renderPause(),
  tray: () => updateTray(),
  settings: () => S.view === "settings" && renderSettings(),
};

function openAction(action) {
  if (action.tab) S.actTab = action.tab;
  setView(action.view);
}

export function bindCore() {
  on("change", ({ areas }) => {
    for (const a of areas) RENDER[a]?.();
  });
  on("status", ({ text }) => setStatus(text));
  on("sorted", ({ rule, file, delay }) => flyToSlot(rule, file, delay));
  on("notice", (n) => {
    if (n.system) notify(n.system === true ? n.text : n.system);
    if (!n.text || n.exceptOn === S.view) return;
    toast(n.text, {
      err: !!n.error,
      ms: n.ms,
      action: n.action && n.action.label,
      onAction: n.action && (() => openAction(n.action)),
    });
  });
  bindWaiting();
}
