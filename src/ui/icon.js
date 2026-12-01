/* The app icon and the menu bar icon, drawn on a canvas. */
// ---- icon: an amber folder on a deep blue squircle, three files fanning out of it, and a spark for "smart"
export function drawMark(canvas, size) {
  if (!canvas) return;
  canvas.width = canvas.height = size;
  paintIcon(canvas.getContext("2d"), size);
}
export function iconPng(size) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  paintIcon(c.getContext("2d"), size);
  return c.toDataURL("image/png");
}
export function trayPng() {
  const c = document.createElement("canvas");
  c.width = c.height = 36;
  paintTray(c.getContext("2d"), 36);
  return c.toDataURL("image/png");
}
function rr(g, x, y, w, hh, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + hh, r);
  g.arcTo(x + w, y + hh, x, y + hh, r);
  g.arcTo(x, y + hh, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function squircle(g, cx, cy, r, n = 5) {
  g.beginPath();
  for (let i = 0; i <= 720; i++) {
    const t = (i / 720) * Math.PI * 2,
      c = Math.cos(t),
      sn = Math.sin(t);
    const x = cx + r * Math.sign(c) * Math.pow(Math.abs(c), 2 / n),
      y = cy + r * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.closePath();
}
function spark(g, cx, cy, r) {
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2,
      rad = i % 2 ? r * 0.26 : r;
    const x = cx + Math.cos(a) * rad,
      y = cy + Math.sin(a) * rad;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.closePath();
}
export function paintIcon(g, size) {
  const s = size / 1024; // drawn on a 1024 grid; shadows don't scale with the transform, so they get s by hand
  g.clearRect(0, 0, size, size);
  g.save();
  g.scale(s, s);
  // body with a soft drop shadow
  g.save();
  g.shadowColor = "rgba(8,16,64,.45)";
  g.shadowBlur = 44 * s;
  g.shadowOffsetY = 18 * s;
  squircle(g, 512, 500, 412);
  const bg = g.createLinearGradient(160, 80, 860, 940);
  bg.addColorStop(0, "#5b8bff");
  bg.addColorStop(0.55, "#2f55e4");
  bg.addColorStop(1, "#1b2a9e");
  g.fillStyle = bg;
  g.fill();
  g.restore();
  g.save();
  squircle(g, 512, 500, 412);
  g.clip();
  const glow = g.createRadialGradient(300, 170, 20, 300, 170, 560);
  glow.addColorStop(0, "rgba(255,255,255,.38)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, 1024, 1024);
  const floor = g.createLinearGradient(0, 640, 0, 920);
  floor.addColorStop(0, "rgba(10,14,60,0)");
  floor.addColorStop(1, "rgba(10,14,60,.35)");
  g.fillStyle = floor;
  g.fillRect(0, 640, 1024, 300);
  // folder back with its tab
  const back = g.createLinearGradient(0, 330, 0, 800);
  back.addColorStop(0, "#ffb347");
  back.addColorStop(1, "#e7771a");
  g.fillStyle = back;
  rr(g, 206, 336, 236, 130, 42);
  g.fill();
  rr(g, 206, 396, 612, 400, 50);
  g.fill();
  // three files fanning out
  const card = (cx, cy, w, hh, deg, accent) => {
    g.save();
    g.translate(cx, cy);
    g.rotate((deg * Math.PI) / 180);
    g.shadowColor = "rgba(20,24,80,.32)";
    g.shadowBlur = 30 * s;
    g.shadowOffsetY = 10 * s;
    const p = g.createLinearGradient(0, -hh / 2, 0, hh / 2);
    p.addColorStop(0, "#ffffff");
    p.addColorStop(1, "#e6ecfb");
    g.fillStyle = p;
    rr(g, -w / 2, -hh / 2, w, hh, 30);
    g.fill();
    g.shadowColor = "transparent";
    g.fillStyle = accent;
    rr(g, -w / 2 + 28, -hh / 2 + 30, w * 0.44, 28, 14);
    g.fill();
    g.fillStyle = "#cfd8ec";
    [0.78, 0.58, 0.68, 0.46].forEach((k, i) => {
      rr(g, -w / 2 + 28, -hh / 2 + 86 + i * 36, (w - 56) * k, 15, 7.5);
      g.fill();
    });
    g.restore();
  };
  card(372, 430, 236, 300, -17, "#ff5c7a");
  card(664, 438, 236, 300, 15, "#8b6cff");
  card(522, 380, 248, 312, -1, "#1fd39b");
  // folder front, casting a soft shadow up onto the files
  g.save();
  g.shadowColor = "rgba(120,52,0,.45)";
  g.shadowBlur = 34 * s;
  g.shadowOffsetY = -8 * s;
  const front = g.createLinearGradient(0, 540, 0, 812);
  front.addColorStop(0, "#ffd66b");
  front.addColorStop(1, "#ffa21f");
  g.fillStyle = front;
  rr(g, 190, 540, 644, 276, 52);
  g.fill();
  g.restore();
  g.fillStyle = "rgba(255,255,255,.55)";
  rr(g, 228, 552, 568, 9, 4.5);
  g.fill();
  g.fillStyle = "rgba(160,80,0,.22)";
  rr(g, 432, 628, 160, 26, 13);
  g.fill();
  // the spark
  g.save();
  g.shadowColor = "rgba(255,255,255,.9)";
  g.shadowBlur = 36 * s;
  g.fillStyle = "#ffffff";
  spark(g, 806, 226, 70);
  g.fill();
  g.globalAlpha = 0.85;
  spark(g, 884, 330, 30);
  g.fill();
  g.restore();
  g.restore(); // clip
  g.restore();
}
/* Menu bar icon: black on transparent, which macOS recolors. */
export function paintTray(g, size) {
  const s = size / 256;
  g.clearRect(0, 0, size, size);
  g.save();
  g.scale(s, s);
  g.strokeStyle = "#000";
  g.fillStyle = "#000";
  g.lineWidth = 17;
  g.lineJoin = "round";
  const card = (cx, cy, deg) => {
    g.save();
    g.translate(cx, cy);
    g.rotate((deg * Math.PI) / 180);
    rr(g, -38, -52, 76, 104, 14);
    g.stroke();
    g.restore();
  };
  card(96, 98, -16);
  card(160, 96, 14);
  g.globalCompositeOperation = "destination-out";
  rr(g, 20, 124, 216, 120, 24);
  g.fill();
  g.globalCompositeOperation = "source-over";
  rr(g, 30, 138, 196, 96, 22);
  g.fill();
  g.restore();
}
