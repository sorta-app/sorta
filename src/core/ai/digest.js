/* What the AI is shown about one file: a text digest and, where possible, a picture. */
import * as E from "../../engine/index.js";
import { S } from "../state.js";
import { fmtSize } from "../../lib/format.js";

export async function digest(F, chars = 1500) {
  const lines = [
    `name: ${F.name}`,
    `size: ${fmtSize(F.size)}`,
    `modified: ${new Date(F.mtimeMs || Date.now()).toISOString().slice(0, 10)}`,
  ];
  const src = await F.source();
  if (src.length)
    lines.push(
      `downloaded from: ${src
        .slice(0, 2)
        .map((u) => u.slice(0, 160))
        .join(" | ")}`,
    );
  if (/^(xlsx|xlsm)$/.test(F.ext)) {
    const c = await F.columns();
    lines.push(c.length ? `Excel first-row columns: ${c.slice(0, 40).join(", ")}` : "Excel workbook");
  } else if (E.isArchiveName(F.name)) {
    const a = await F.archive();
    lines.push(`archive with ${a.length} entries: ${a.slice(0, 40).join(" | ")}${a.length > 40 ? " | …" : ""}`);
    const head = await F.head();
    if (E.looksText(head)) lines.push("its single text file starts with:\n" + head.slice(0, chars));
  } else if (!["image", "video", "audio", "installer", "font"].includes(F.kind) && F.ext !== "pdf" && F.size > 0) {
    const head = await F.head();
    if (E.looksText(head)) {
      const x = await F.xml();
      if (x.root)
        lines.push(`XML root <${x.root}>${x.ns.length ? "; namespaces: " + x.ns.slice(0, 8).join(", ") : ""}`);
      const c = await F.columns();
      if (c.length > 1) lines.push(`first-line columns: ${c.slice(0, 40).join(", ")}`);
      lines.push("starts with:\n" + head.slice(0, chars));
    } else lines.push("binary content");
  }
  return lines.join("\n");
}

export async function imageFor(F) {
  if (!S.images || S.mode !== "app") return null;
  try {
    let b64 = "",
      type = "image/png";
    const direct = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
    if (direct[F.ext] && F.size < 1048576) {
      b64 = await S.io.readBase64(F.path);
      type = direct[F.ext];
    } else if ((direct[F.ext] || ["pdf", "heic", "heif", "tif", "tiff"].includes(F.ext)) && F.size < 60 * 1048576)
      b64 = await S.io.previewPng(F.path);
    if (!b64) return null;
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type });
  } catch {
    return null;
  }
}
