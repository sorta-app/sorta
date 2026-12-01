/* What the engine knows about files: kinds by extension, the checks it can run, archive and partial-download names. */
export const HEAD_BYTES = 262144; // how much of a file content checks read
export const MAX_DEPTH = 3;

export const KINDS = {
  image: [
    "png",
    "jpg",
    "jpeg",
    "gif",
    "webp",
    "heic",
    "heif",
    "tif",
    "tiff",
    "bmp",
    "svg",
    "avif",
    "raw",
    "cr2",
    "cr3",
    "nef",
    "arw",
    "dng",
  ],
  video: ["mp4", "mov", "m4v", "avi", "mkv", "webm", "wmv", "flv", "mpg", "mpeg", "3gp"],
  audio: ["mp3", "wav", "aac", "m4a", "flac", "ogg", "aif", "aiff", "opus", "wma"],
  document: ["pdf", "doc", "docx", "pages", "rtf", "odt", "txt", "md", "epub"],
  spreadsheet: ["xls", "xlsx", "numbers", "ods", "csv", "tsv"],
  presentation: ["ppt", "pptx", "key", "odp"],
  archive: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz"],
  installer: ["dmg", "pkg", "exe", "msi", "appimage", "deb", "rpm"],
  code: [
    "js",
    "ts",
    "py",
    "rb",
    "go",
    "rs",
    "java",
    "c",
    "cpp",
    "h",
    "cs",
    "php",
    "swift",
    "kt",
    "sh",
    "json",
    "yml",
    "yaml",
    "xml",
    "html",
    "css",
    "sql",
  ],
  font: ["ttf", "otf", "woff", "woff2"],
  design: ["psd", "ai", "fig", "sketch", "xd", "indd", "aep", "aepx", "prproj", "blend"],
};

// cost orders checks inside a group: cheap metadata first, Claude last
// who answers "ai" checks, as the sentences name it: Claude, or "AI" for other providers (Mac app)
let aiNameValue = "Claude";
/** Who answers "ai" checks, as sentences name it: "Claude", or "AI" for other providers. */
export const aiName = () => aiNameValue;
export function setAiName(n) {
  aiNameValue = String(n || "Claude");
}
export const LEAF = {
  kind: { cost: 0, title: "File kind" },
  ext: { cost: 0, title: "Extension" },
  name: { cost: 0, title: "Name" },
  size: { cost: 0, title: "Size" },
  age: { cost: 0, title: "Age" },
  source: { cost: 1, title: "Downloaded from" },
  text: { cost: 1, title: "Text inside" },
  xml: { cost: 1, title: "XML structure" },
  columns: { cost: 1, title: "Table columns" },
  archive: { cost: 2, title: "Inside an archive" },
  dupe: { cost: 2, title: "Exact copy" },
  ai: {
    cost: 3,
    get title() {
      return aiName() + " decides";
    },
  },
};
export const GROUPS = ["any", "all"];
export const NAME_OPS = ["contains", "starts", "ends", "glob", "regex"];
export const ARCHIVE_RE = /\.(zip|7z|rar|tar|tgz|tbz2?|txz|tar\.gz|tar\.bz2|tar\.xz)$/i;
export const PARTIAL_RE = /\.(crdownload|download|part|partial|opdownload|tmp)$/i;

export function extOf(name) {
  const m = /\.([^./\\]+)$/.exec(name || "");
  return m ? m[1].toLowerCase() : "";
}
export function baseOf(name) {
  const e = extOf(name);
  return e ? name.slice(0, -(e.length + 1)) : name;
}
export function kindOf(name) {
  const e = extOf(name);
  for (const k in KINDS) if (KINDS[k].includes(e)) return k;
  return "";
}
export function isArchiveName(name) {
  return ARCHIVE_RE.test(name || "");
}
export function isPartialName(name) {
  return PARTIAL_RE.test(name || "");
}
