/* Toasts and the status line. */
import { $, h } from "./dom.js";

// ------------------------------------------------------------------ toasts, status, flights
export function toast(msg, o = {}) {
  if (!msg) return;
  const el = h(
    "div",
    { class: "toast" + (o.err ? " err" : ""), role: o.err ? "alert" : "status" },
    h("span", null, msg),
  );
  if (o.action)
    el.append(
      h(
        "button",
        {
          class: "btn small",
          type: "button",
          onclick: () => {
            o.onAction?.();
            close();
          },
        },
        o.action,
      ),
    );
  $("#toasts").append(el);
  const t = setTimeout(close, o.ms || 4200);
  function close() {
    clearTimeout(t);
    el.classList.add("out");
    setTimeout(() => el.remove(), 260);
  }
}
export function setStatus(s) {
  const el = $("#status");
  if (el.textContent !== s) el.textContent = s;
}
