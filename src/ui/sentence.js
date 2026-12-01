/* A rule's conditions as a sentence of chips (the words come from the engine's conditionParts). */
import * as E from "../engine/index.js";
import { folderName } from "../lib/format.js";
import { h } from "./dom.js";

/** "ai" for checks the AI answers, "look" for checks that read the file, "" for name and type. */
export function costClass(n) {
  const c = E.nodeCost(n);
  return c >= 3 ? "ai" : c >= 1 ? "look" : "";
}

/** o.withAction: add where files go; o.detail: options inside groups also say what they check; o.pop: animate. */
export function sentenceEl(rule, o = {}) {
  const p = h("p", { class: "sentence" });
  let i = 0;
  for (const part of E.conditionParts(rule)) {
    if (typeof part === "string") {
      if (part) p.append(part);
      continue;
    }
    if (part.placeholder) {
      p.append(h("span", { class: "chip" }, part.text));
      continue;
    }
    const n = part.node;
    const c = h("span", {
      class: "chip " + costClass(n) + (o.pop ? " pop" : ""),
      style: `--i:${i++}`,
      title: n.label ? n.label + ": " + (part.detail || part.text) : part.detail || part.text,
    });
    if (n.label && part.depth > 0) {
      c.append(n.label);
      if (o.detail) c.append(h("span", { class: "d" }, " · " + part.text));
    } else c.append(part.text);
    p.append(c);
  }
  if (o.withAction) {
    const a = rule.action;
    p.append(", " + (a.op === "copy" ? "copy" : "move") + " it to ");
    p.append(h("span", { class: "chip mono" }, folderName(rule.folder) + "/" + (a.to || "…")));
    if (a.rename) {
      p.append(" named ");
      p.append(h("span", { class: "chip mono" }, a.rename + (a.rename.includes("{ext}") ? "" : ".{ext}")));
    }
  }
  p.append(".");
  return p;
}
