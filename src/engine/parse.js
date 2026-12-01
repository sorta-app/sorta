/* Reading formats from the start of a file: XML root and namespaces, CSV/TSV headers, the first row of an .xlsx. */
import { uniq } from "./util.js";

/* First row of an .xlsx: sheet XML plus shared strings -> lowercase column names. */
export function decodeXml(s) {
  return String(s).replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
    const map = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
    if (e[0] === "#")
      return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return map[e.toLowerCase()] || m;
  });
}
export function parseXlsxHeader(sheetXml, sharedXml) {
  const row = /<row\b[^>]*>([\s\S]*?)<\/row>/i.exec(sheetXml || "");
  if (!row) return [];
  const shared = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let m;
  while ((m = siRe.exec(sharedXml || "")) && shared.length < 5000) {
    let t = "",
      tm;
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
    while ((tm = tRe.exec(m[1]))) t += tm[1];
    shared.push(decodeXml(t));
  }
  const cols = [];
  const cRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
  while ((m = cRe.exec(row[1]))) {
    const attrs = m[1] || "",
      body = m[2] || "";
    const type = (/\bt="([^"]+)"/.exec(attrs) || [])[1] || "";
    let val = "";
    if (type === "s") {
      const v = /<v>([\s\S]*?)<\/v>/.exec(body);
      val = v ? shared[Number(v[1])] || "" : "";
    } else if (type === "inlineStr") {
      let tm;
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
      while ((tm = tRe.exec(body))) val += decodeXml(tm[1]);
    } else {
      const v = /<v>([\s\S]*?)<\/v>/.exec(body);
      val = v ? decodeXml(v[1]) : "";
    }
    cols.push(val.trim().toLowerCase().replace(/\s+/g, " "));
  }
  return cols.filter(Boolean);
}

// ---------- content parsing ----------
export function looksText(head) {
  if (!head) return false;
  const s = head.slice(0, 2000);
  let bad = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0 || c === 0xfffd || c < 9) bad++;
  }
  return bad / Math.max(1, s.length) < 0.02;
}

export function parseXmlHead(text) {
  const out = { root: "", ns: [] };
  if (!text) return out;
  const s = text.slice(0, 65536).replace(/^\uFEFF/, "");
  let i = 0;
  const n = s.length;
  while (i < n) {
    while (i < n && /\s/.test(s[i])) i++;
    if (s.startsWith("<?", i)) {
      const j = s.indexOf("?>", i);
      if (j < 0) return out;
      i = j + 2;
      continue;
    }
    if (s.startsWith("<!--", i)) {
      const j = s.indexOf("-->", i);
      if (j < 0) return out;
      i = j + 3;
      continue;
    }
    if (s.startsWith("<!", i)) {
      const br = s.indexOf("[", i),
        gt = s.indexOf(">", i);
      if (br > -1 && br < gt) {
        const j = s.indexOf("]>", br);
        if (j < 0) return out;
        i = j + 2;
      } else {
        if (gt < 0) return out;
        i = gt + 1;
      }
      continue;
    }
    if (s[i] === "<") {
      const m = /^<([A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?)/.exec(s.slice(i, i + 200));
      if (m) out.root = m[1].replace(/^.*:/, "").toLowerCase();
    }
    break;
  }
  if (!out.root) return out;
  const re = /xmlns(?::[\w.-]+)?\s*=\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(s))) out.ns.push(m[1].toLowerCase());
  out.ns = uniq(out.ns);
  return out;
}

export function parseHeader(text) {
  if (!text) return [];
  const s = text.replace(/^\uFEFF/, "");
  const nl = s.indexOf("\n");
  const line = (nl < 0 ? s : s.slice(0, nl)).replace(/\r$/, "");
  if (!line || /^\s*[<{[]/.test(line) || line.length > 20000) return [];
  const cands = ["\t", ",", ";", "|"];
  let best = ",",
    bestN = 0;
  for (const d of cands) {
    const k = countOutsideQuotes(line, d);
    if (k > bestN) {
      bestN = k;
      best = d;
    }
  }
  if (!bestN) return [];
  return splitLine(line, best).map((c) =>
    c
      .trim()
      .replace(/^"(.*)"$/, "$1")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " "),
  );
}
export function countOutsideQuotes(line, d) {
  let q = false,
    k = 0;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === d && !q) k++;
  }
  return k;
}
export function splitLine(line, d) {
  const out = [];
  let cur = "",
    q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (ch === d && !q) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
