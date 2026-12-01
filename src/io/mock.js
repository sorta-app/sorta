/* The I/O backend for the demo: an in-memory folder tree with example files. */
import * as E from "../engine/index.js";

// ---------------------------------------------------------------- mock
export function MockIO() {
  const HOME = "/Users/you";
  const now = Date.now();
  const H = 3600e3;
  const dirs = new Map(); // abs dir -> Map(name -> node)
  const io = { mode: "demo", home: HOME, platform: "darwin", tools: {}, dataDir: HOME + "/.sorta" };

  const googleXml = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel><title>Lumen Home</title>\n<item><g:id>LH-1042</g:id><g:title>Brass desk lamp</g:title><g:price>89.00 USD</g:price><g:availability>in_stock</g:availability></item>\n</channel></rss>`;
  const ymlXml = `<?xml version="1.0" encoding="UTF-8"?>\n<yml_catalog date="2026-11-28 09:00">\n<shop><name>Lumen Home</name><currencies><currency id="RUB" rate="1"/></currencies>\n<offers><offer id="1042" available="true"><price>7990</price><name>Настольная лампа</name></offer></offers></shop></yml_catalog>`;
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url></urlset>`;
  const fbCsv = `id,title,description,availability,condition,price,link,image_link,brand\nLH-1042,Brass desk lamp,"Warm light, brass finish",in stock,new,89.00 USD,https://example.com/p/1042,https://example.com/i/1042.jpg,Lumen`;
  const tiktok = `sku_id\ttitle\tdescription\tavailability\tcondition\tprice\tlink\timage_link\tbrand\nLH-1042\tBrass desk lamp\tWarm light\tin stock\tnew\t89.00 USD\thttps://example.com/p/1042\thttps://example.com/i/1042.jpg\tLumen`;
  const bank = `Date,Description,Amount,Balance\n2026-11-01,Coffee Corner,-3.50,1204.10\n2026-11-02,Salary,2500.00,3704.10`;

  const seed = {
    "~/Downloads": [
      {
        name: "merchant_feed_nov.xml",
        size: 4.2e6,
        age: 2,
        content: googleXml,
        from: ["https://merchants.google.com/mc/products/feeds/download?id=1042"],
      },
      {
        name: "merchant_feed_full.xml.gz",
        size: 0.9e6,
        age: 8,
        content: googleXml,
        from: ["https://merchants.google.com/mc/products/feeds/download?id=7"],
      },
      { name: "catalog_export.csv.zip", size: 210e3, age: 11, content: fbCsv, archive: ["catalog_export.csv"] },
      {
        name: "ozon_products.xlsx",
        size: 380e3,
        age: 14,
        xlsx: ["id", "title", "description", "price", "link", "image_link", "availability"],
      },
      { name: "market_yml_export.xml", size: 1.8e6, age: 5, content: ymlXml },
      { name: "poster_final.psd", size: 96e6, age: 18 },
      {
        name: "UI_Mockups_Pack.zip",
        size: 240e6,
        age: 30,
        archive: ["UI Mockups/Phone.psd", "UI Mockups/Laptop.psd", "UI Mockups/License.txt"],
        from: ["https://elements.envato.com/download/ui-mockups"],
      },
      { name: "Zoom-6.2.dmg", size: 140e6, age: 24 * 40 },
      { name: "sitemap.xml", size: 22e3, age: 30, content: sitemap },
      { name: "catalog_meta.csv", size: 960e3, age: 7, content: fbCsv },
      { name: "tiktok_catalog.tsv", size: 640e3, age: 26, content: tiktok },
      { name: "statement_nov_2026.csv", size: 14e3, age: 50, content: bank },
      {
        name: "Glitch_Titles_Pack.zip",
        size: 312e6,
        age: 3,
        archive: [
          "Glitch Titles/",
          "Glitch Titles/Glitch_Titles.aep",
          "Glitch Titles/(Footage)/noise_01.mp4",
          "Glitch Titles/Help.pdf",
          "__MACOSX/Glitch Titles/._Glitch_Titles.aep",
        ],
      },
      {
        name: "Lower_Thirds_v2.zip",
        size: 88e6,
        age: 20,
        archive: ["Lower Thirds/Lower_Thirds_CC2024.aepx", "Lower Thirds/Fonts.txt"],
      },
      {
        name: "photos_trip_backup.zip",
        size: 1.2e9,
        age: 70,
        archive: ["IMG_2041.HEIC", "IMG_2042.HEIC", "IMG_2043.HEIC"],
      },
      { name: "Figma-125.3.dmg", size: 210e6, age: 12 },
      { name: "invoice_INV-2041.pdf", size: 120e3, age: 9, content: "%PDF-1.7\n" },
      { name: "brief_v3.docx", size: 48e3, age: 15 },
      { name: "brief_v3 (1).docx", size: 48e3, age: 6, body: "brief_v3.docx" },
      { name: "Figma-125.3 (1).dmg", size: 210e6, age: 2, body: "Figma-125.3.dmg" },
      { name: "IMG_2077.HEIC", size: 2.9e6, age: 40 },
    ],
    "~/Desktop": [
      { name: "Screenshot 2026-11-27 at 14.02.11.png", size: 840e3, age: 22 },
      { name: "Снимок экрана 2026-11-28 в 09.15.40.png", size: 1.1e6, age: 4 },
      { name: "notes.txt", size: 2e3, age: 60, content: "call the printer" },
    ],
  };

  io.expand = (p) => {
    p = String(p || "");
    return p === "~" ? HOME : p.startsWith("~/") ? HOME + p.slice(1) : p;
  };
  io.pretty = (abs) => (abs === HOME || abs.startsWith(HOME + "/") ? "~" + abs.slice(HOME.length) : abs);
  const parentOf = (abs) => abs.slice(0, abs.lastIndexOf("/")) || "/";
  const nameOf = (abs) => abs.slice(abs.lastIndexOf("/") + 1);
  const dir = (abs, make) => {
    if (!dirs.has(abs) && make) {
      dirs.set(abs, new Map());
      if (abs !== "/" && abs !== HOME) {
        const par = dir(parentOf(abs), true);
        if (!par.has(nameOf(abs))) par.set(nameOf(abs), { name: nameOf(abs), dir: true, mtimeMs: Date.now() });
      }
    }
    return dirs.get(abs);
  };
  const node = (abs) => dirs.get(parentOf(abs))?.get(nameOf(abs));
  const enoent = (p) => {
    const e = new Error("ENOENT: no such file or directory, " + p);
    return e;
  };

  dir(HOME, true);
  for (const [f, files] of Object.entries(seed)) {
    const d = dir(io.expand(f), true);
    for (const x of files)
      d.set(x.name, {
        name: x.name,
        size: Math.round(x.size),
        mtimeMs: now - x.age * H,
        content: x.content,
        archive: x.archive,
        xlsx: x.xlsx,
        from: x.from,
        body: x.body || x.name,
      });
  }
  for (const f of ["~/Documents", "~/Pictures", "~/.Trash"]) dir(io.expand(f), true);

  io.init = async () => {};
  io.list = async (p) => {
    const d = dirs.get(io.expand(p));
    if (!d) throw enoent(p);
    return [...d.values()].map((n) => ({ name: n.name, isFile: !n.dir, isDirectory: !!n.dir, isSymbolicLink: false }));
  };
  io.stat = async (p) => {
    const abs = io.expand(p);
    if (dirs.has(abs))
      return { size: 0, mtimeMs: now, birthtimeMs: now, isFile: false, isDirectory: true, isSymbolicLink: false };
    const n = node(abs);
    if (!n) throw enoent(p);
    return {
      size: n.size || 0,
      mtimeMs: n.mtimeMs,
      birthtimeMs: n.mtimeMs,
      isFile: !n.dir,
      isDirectory: !!n.dir,
      isSymbolicLink: false,
    };
  };
  io.exists = async (p) => {
    const abs = io.expand(p);
    return dirs.has(abs) || !!node(abs);
  };
  io.mkdirp = async (p) => {
    dir(io.expand(p), true);
  };
  io.realpath = async (p) => {
    const abs = io.expand(p);
    if (!dirs.has(abs) && !node(abs)) throw enoent(p);
    return abs;
  };
  io.rename = async (a, b) => {
    a = io.expand(a);
    b = io.expand(b);
    const n = node(a);
    if (!n) throw enoent(a);
    const to = dirs.get(parentOf(b));
    if (!to) throw enoent(b);
    dirs.get(parentOf(a)).delete(nameOf(a));
    to.set(nameOf(b), { ...n, name: nameOf(b) });
  };
  io.copy = async (a, b) => {
    a = io.expand(a);
    b = io.expand(b);
    const n = node(a);
    if (!n) throw enoent(a);
    dirs.get(parentOf(b)).set(nameOf(b), { ...n, name: nameOf(b) });
  };
  io.trash = async (p) => {
    const abs = io.expand(p);
    const n = node(abs);
    if (!n) throw enoent(p);
    dirs.get(parentOf(abs)).delete(nameOf(abs));
    dirs.get(HOME + "/.Trash").set(n.name, n);
  };
  io.remove = async (p) => {
    const abs = io.expand(p);
    dirs.get(parentOf(abs))?.delete(nameOf(abs));
  };
  io.untrash = async (name, to, expect = {}) => {
    const t = dirs.get(HOME + "/.Trash");
    const n = t.get(name);
    if (!n || (Number.isFinite(expect.size) && !n.dir && n.size !== expect.size) || (await io.exists(to))) return false;
    t.delete(name);
    dirs.get(parentOf(io.expand(to))).set(nameOf(io.expand(to)), { ...n, name: nameOf(io.expand(to)) });
    return true;
  };
  io.unpack = async (archive, destDir) => {
    const n = node(io.expand(archive));
    const d = dir(io.expand(destDir), true);
    for (const e of (n && n.archive) || [])
      if (!e.endsWith("/")) d.set(nameOf("/" + e), { name: nameOf("/" + e), size: 1000, mtimeMs: Date.now() });
  };
  io.reveal = async () => {};
  io.open = async () => {};
  io.readHead = async (p, n = E.HEAD_BYTES) => (node(io.expand(p))?.content || "").slice(0, n);
  io.listArchive = async (p) => node(io.expand(p))?.archive || [];
  io.xlsxHeader = async (p) => node(io.expand(p))?.xlsx || [];
  io.whereFrom = async (p) => node(io.expand(p))?.from || [];
  // the demo's files have no bytes: copies of the same download share a stand-in
  io.readBytes = async (p) => {
    const n = node(io.expand(p));
    if (!n) throw enoent(p);
    return new TextEncoder().encode(`${n.body || n.name}|${n.size}|${n.content || ""}`);
  };
  io.previewPng = async () => "";
  io.chooseFolder = async () => "";
  io.notify = async () => {};

  const arrivals = [
    {
      name: "merchant_feed_dec.xml",
      size: 4.4e6,
      content: googleXml,
      from: ["https://merchants.google.com/mc/products/feeds/download?id=1043"],
    },
    { name: "Brand_Kit_2026.zip", size: 64e6, archive: ["Brand Kit/Logo.psd", "Brand Kit/Colors.pdf"] },
    { name: "invoice_dec.pdf", size: 90e3 },
    {
      name: "Neon_Logo_Reveal.zip",
      size: 140e6,
      archive: ["Neon Logo Reveal/Neon_Logo.aep", "Neon Logo Reveal/Read me.txt"],
    },
    { name: "yml_full_2026-12-01.xml", size: 2.2e6, content: ymlXml },
    { name: "catalog_tiktok_dec.csv", size: 720e3, content: tiktok.replace(/\t/g, ",") },
    { name: "Slack-4.41.dmg", size: 180e6 },
    { name: "receipts_dec.csv", size: 6e3, content: bank },
  ];
  let arrival = 0;
  /* Demo: a file "finishes downloading" into ~/Downloads. */
  io.simulateArrival = () => {
    const x = arrivals[arrival++ % arrivals.length];
    const d = dirs.get(io.expand("~/Downloads"));
    let name = x.name,
      i = 2;
    while (d.has(name)) name = E.baseOf(x.name) + " (" + i++ + ")." + E.extOf(x.name);
    d.set(name, {
      name,
      size: x.size,
      mtimeMs: Date.now() - 5000,
      content: x.content,
      archive: x.archive,
      from: x.from,
      body: x.name,
    });
    return name;
  };
  return io;
}
