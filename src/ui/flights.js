/* A sorted file flying from its folder to its rule. */
import { S } from "../core/state.js";
import { $, extBadge, h, reduceMotion } from "./dom.js";

let flying = 0;
const waiting = new Set();
const landed = () => {
  if (--flying > 0) return;
  for (const fn of waiting) fn();
  waiting.clear();
};

/** Runs fn once no file is in flight, so redrawing the rules doesn't cut an animation short. */
export function afterFlights(fn) {
  if (flying > 0) waiting.add(fn);
  else fn();
}

export function flyToSlot(rule, F, delay = 0) {
  const slot = $(`.rule[data-id="${CSS.escape(rule.id)}"] .slot`);
  const from = $(`.folder[data-folder="${CSS.escape(rule.folder)}"]`);
  const land = () => {
    if (slot) {
      const n = slot.querySelector(".num");
      if (n) n.textContent = rule.sorted;
      slot.classList.remove("bump");
      void slot.offsetWidth;
      slot.classList.add("bump");
    }
  };
  if (reduceMotion || !slot || !from || S.view !== "rules" || document.hidden) {
    land();
    return;
  }
  flying++;
  setTimeout(() => {
    const a = from.getBoundingClientRect(),
      b = slot.getBoundingClientRect();
    if (!b.width || b.bottom < 0 || b.top > innerHeight) {
      land();
      landed();
      return;
    }
    from.classList.add("receiving");
    const el = h("div", { class: "flier" }, extBadge(F.name), h("span", null, F.name));
    $("#flights").append(el);
    const x0 = a.left + 20,
      y0 = a.top + a.height / 2 - 14,
      x1 = b.left + 8,
      y1 = b.top + 10;
    const cx = (x0 + x1) / 2,
      cy = Math.min(y0, y1) - 140;
    const frames = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16,
        u = 1 - t;
      const x = u * u * x0 + 2 * u * t * cx + t * t * x1,
        y = u * u * y0 + 2 * u * t * cy + t * t * y1;
      frames.push({
        transform: `translate(${x}px, ${y}px) scale(${1 - 0.3 * t})`,
        opacity: t > 0.88 ? Math.max(0, (1 - t) * 8) : 1,
        offset: t,
      });
    }
    el.animate(frames, { duration: 950, easing: "cubic-bezier(.5,0,.3,1)" }).finished.then(
      () => {
        el.remove();
        from.classList.remove("receiving");
        land();
        landed();
      },
      () => {
        el.remove();
        land();
        landed();
      },
    );
  }, delay);
}
