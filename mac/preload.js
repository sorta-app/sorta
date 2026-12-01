/* The only door between the page and the Mac: a few named calls, no Node in the page.
   mac/host.js (inlined into the page) turns these into window.claude.use("desktop" | "sample"). */
const { contextBridge, ipcRenderer } = require("electron");

const call =
  (channel) =>
  (...args) =>
    ipcRenderer.invoke(channel, ...args);
let procListener = null,
  trayListener = null,
  menuListener = null,
  updateListener = null;
ipcRenderer.on("proc", (_e, id, type, a, b) => {
  if (procListener) procListener(id, type, a, b);
});
ipcRenderer.on("tray", (_e, id) => {
  if (trayListener) trayListener(id);
});
ipcRenderer.on("menu", (_e, what) => {
  if (menuListener) menuListener(what);
});
ipcRenderer.on("update", (_e, st) => {
  if (updateListener) updateListener(st);
});

contextBridge.exposeInMainWorld("sortaHost", {
  fs: call("fs"),
  spawn: call("spawn"),
  stdin: call("stdin"),
  kill: call("kill"),
  onProc: (fn) => {
    procListener = fn;
  },
  os: call("os"),
  shell: call("shell"),
  notify: call("notify"),
  window: call("window"),
  dock: call("dock"),
  tray: call("tray"),
  onTray: (fn) => {
    trayListener = fn;
  },
  onMenu: (fn) => {
    menuListener = fn;
  },
  login: call("login"),
  privacy: call("privacy"),
  info: call("info"),
  llm: call("llm"),
  llmAbort: call("llmAbort"),
  ai: call("ai"),
  dictation: call("dictation"),
  update: call("update"),
  onUpdate: (fn) => {
    updateListener = fn;
  },
});
