/* Settings → Updates (Mac app only). */
import { S } from "../../core/state.js";
import { h } from "../dom.js";
import { toast } from "../toast.js";

/* ——— Updates (only in the Mac app) ———
   mac/updater.js checks the GitHub releases; this card shows where it stands and its buttons. */
export let paintUpdates = () => {};
export function updatesCard() {
  const card = h("div", { class: "set-card", id: "updCard" });
  const act = (label, fn, primary) => {
    const b = h("button", { class: "btn small" + (primary ? " primary" : ""), type: "button" }, label);
    b.addEventListener("click", async () => {
      b.classList.add("busy");
      try {
        const r = await fn();
        if (r && r.status) S.update = r;
      } catch (e) {
        toast(e.message, { err: true, ms: 8000 });
      } finally {
        b.classList.remove("busy");
        paint();
      }
    });
    return b;
  };
  const paint = () => {
    const u = S.update || { status: "idle", current: (S.hostInfo && S.hostInfo.version) || "", auto: false };
    const L = u.latest,
      U = S.host.update;
    const release = () => act("Release page", () => U.openRelease());
    let line,
      actions = [];
    if (u.status === "checking") line = "Checking GitHub for a new version…";
    else if (u.status === "latest") line = "This is the newest version.";
    else if (u.status === "available" && L) {
      line = `Sorta ${L.version} is available.`;
      actions =
        u.personal || !u.canInstall ? [release()] : [act("Download and install", () => U.download(), true), release()];
    } else if (u.status === "downloading" && L)
      line = `Downloading Sorta ${L.version}… ${Math.round((u.progress || 0) * 100)}%`;
    else if (u.status === "ready" && L) {
      line = `Sorta ${L.version} is ready to install.`;
      actions = [act("Restart to update", () => U.install(), true)];
    } else if (u.status === "error") line = u.error || "The last check didn't work.";
    else line = u.lastCheck ? "Last checked " + new Date(u.lastCheck).toLocaleString() + "." : "Not checked yet.";
    if (!["checking", "downloading"].includes(u.status)) actions.push(act("Check now", () => U.check()));
    const autoSw = h("button", {
      class: "switch",
      type: "button",
      role: "switch",
      "aria-checked": String(!!u.auto),
      "aria-label": "Update automatically",
      disabled: !!u.personal,
    });
    autoSw.addEventListener("click", async () => {
      try {
        S.update = await U.setAuto(!u.auto);
      } catch (e) {
        toast(e.message, { err: true });
      }
      paint();
    });
    // replaceChildren() would print a null as "null"; the parts that aren't shown are left out
    card.replaceChildren(
      ...[
        h("h2", null, "Updates"),
        h(
          "div",
          { class: "set-line" },
          h(
            "span",
            null,
            `Sorta ${u.current || ""}`,
            h("small", { class: "sub-note" + (u.status === "error" ? " err" : "") }, line),
          ),
          h("div", { class: "upd-btns" }, ...actions),
        ),
        u.status === "downloading"
          ? h(
              "div",
              {
                class: "upd-bar",
                role: "progressbar",
                "aria-valuemin": "0",
                "aria-valuemax": "100",
                "aria-valuenow": String(Math.round((u.progress || 0) * 100)),
              },
              h("i", { style: `--p:${Math.round((u.progress || 0) * 100)}%` }),
            )
          : null,
        L && L.notes && ["available", "downloading", "ready"].includes(u.status)
          ? h(
              "details",
              { class: "upd-notes" },
              h("summary", null, `What's new in ${L.version}`),
              h("p", null, L.notes),
            )
          : null,
        h(
          "div",
          { class: "set-line" },
          h(
            "span",
            null,
            "Update automatically",
            h(
              "small",
              { class: "sub-note" },
              u.personal
                ? "This is a personal build: it only tells you about new versions. Build them with npm run dist:personal."
                : "Sorta checks GitHub a few times a day, downloads a new version in the background and puts it in place when you quit or restart Sorta. Off: it only checks when you press Check now.",
            ),
          ),
          autoSw,
        ),
        !u.personal && !u.canInstall && u.why ? h("p", { class: "sub-note" }, u.why) : null,
      ].filter(Boolean),
    );
  };
  paint();
  paintUpdates = () => {
    if (card.isConnected) paint();
  };
  return card;
}
