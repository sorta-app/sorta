/* Human-readable sizes, times, durations and counts. */
export function fmtSize(b) {
  if (!(b >= 0)) return "";
  if (b < 1024) return b + " B";
  const u = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do {
    b /= 1024;
    i++;
  } while (b >= 1024 && i < u.length - 1);
  return (b >= 100 ? Math.round(b) : b.toFixed(1).replace(/\.0$/, "")) + " " + u[i];
}
export function fmtAgo(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
export const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
export function dayLabel(t) {
  const d = new Date(t),
    today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}
export function folderName(f) {
  const s = String(f).replace(/\/+$/, "");
  return s === "~" ? "Home" : s.slice(s.lastIndexOf("/") + 1) || s;
}

export const fmtTok = (n) =>
  n < 1000
    ? String(Math.round(n))
    : n < 1e6
      ? (n / 1000).toFixed(n < 1e4 ? 1 : 0) + "K"
      : (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + "M";
export function fmtDur(s) {
  if (s < 60) return "under a minute";
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
export const fmtClock = (s) => {
  s = Math.floor(s);
  const hh = Math.floor(s / 3600),
    mm = Math.floor(s / 60) % 60,
    ss = String(s % 60).padStart(2, "0");
  return hh ? `${hh}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
};
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
