/* Byte-level readers that run in the page, with no helper programs: plain text, .gz, and .zip/.xlsx (central directory). */
import * as E from "../engine/index.js";

export const blobText = async (blob, n) => new TextDecoder("utf-8").decode(await blob.slice(0, n).arrayBuffer());
export async function streamText(stream, n) {
  const reader = stream.getReader();
  const parts = [];
  let total = 0;
  try {
    while (total < n) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      total += value.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const all = new Uint8Array(Math.min(total, n));
  let o = 0;
  for (const p of parts) {
    const take = Math.min(p.length, all.length - o);
    all.set(p.subarray(0, take), o);
    o += take;
    if (o >= all.length) break;
  }
  return new TextDecoder("utf-8").decode(all);
}
export async function zipEntries(blob) {
  const tailLen = Math.min(blob.size, 65557);
  const tail = new DataView(await blob.slice(blob.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--)
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) return null;
  const count = tail.getUint16(eocd + 10, true),
    cdSize = tail.getUint32(eocd + 12, true),
    cdOff = tail.getUint32(eocd + 16, true);
  if (cdOff === 0xffffffff || cdOff + cdSize > blob.size) return null; // zip64 or damaged
  const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const out = [];
  let p = 0;
  for (let i = 0; i < count && p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50; i++) {
    const nl = cd.getUint16(p + 28, true),
      el = cd.getUint16(p + 30, true),
      cl = cd.getUint16(p + 32, true);
    out.push({
      name: dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl)),
      method: cd.getUint16(p + 10, true),
      comp: cd.getUint32(p + 20, true),
      off: cd.getUint32(p + 42, true),
    });
    p += 46 + nl + el + cl;
  }
  return out;
}
export async function zipRead(blob, e, n) {
  const lh = new DataView(await blob.slice(e.off, e.off + 30).arrayBuffer());
  if (lh.byteLength < 30 || lh.getUint32(0, true) !== 0x04034b50) return "";
  const start = e.off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  const data = blob.slice(start, start + e.comp);
  if (e.method === 0) return blobText(data, n);
  if (e.method === 8 && typeof DecompressionStream !== "undefined")
    return streamText(data.stream().pipeThrough(new DecompressionStream("deflate-raw")), n).catch(() => "");
  return "";
}
export const isGz = (name) => /\.gz$/i.test(name) && !/\.(tar\.gz|tgz)$/i.test(name);
/**
 * The one text file an archive holds (a zipped feed), from its entry names: at most three files, one of
 * them text. Never a name that starts with "-", which a helper program could read as an option.
 */
export function singleTextName(names) {
  const files = (names || []).filter((n) => !n.endsWith("/") && !/(^|\/)(__MACOSX\/|\.DS_Store$)/.test(n));
  if (!files.length || files.length > 3) return null;
  return files.find((n) => /\.(xml|csv|tsv|txt|yml|yaml|json)$/i.test(n) && !n.startsWith("-")) || null;
}
export const singleText = (entries) => {
  const name = singleTextName((entries || []).map((e) => e.name));
  return name == null ? null : entries.find((e) => e.name === name);
};
export async function headOf(name, blob, n, entries) {
  if (isGz(name) && typeof DecompressionStream !== "undefined")
    return streamText(blob.stream().pipeThrough(new DecompressionStream("gzip")), n).catch(() => "");
  if (/\.zip$/i.test(name)) {
    const inner = singleText(entries || (await zipEntries(blob).catch(() => null)));
    if (inner) return zipRead(blob, inner, n);
  }
  return blobText(blob, n);
}
export async function xlsxOf(blob, entries) {
  entries = entries || (await zipEntries(blob).catch(() => null));
  if (!entries) return [];
  const num = (e) => Number((/sheet(\d+)\.xml$/i.exec(e.name) || [])[1] || 0);
  const sheet = entries
    .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.name))
    .sort((a, b) => num(a) - num(b))[0];
  if (!sheet) return [];
  const ss = entries.find((e) => e.name === "xl/sharedStrings.xml");
  return E.parseXlsxHeader(await zipRead(blob, sheet, 200000), ss ? await zipRead(blob, ss, 400000) : "");
}
