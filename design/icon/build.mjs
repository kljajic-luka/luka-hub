#!/usr/bin/env node
/* global console */
// Builds the Luka Hub app icon variants (ADR 0048 decision 10, slice E6) as Icon Composer
// documents: an iris gradient fill, a head layer and an amber-eye layer, drawn from the
// companion's own pixels (design/mascot/v2/soot.js). Then renders every
// appearance with Apple's ictool, so the previews are what the system will draw.
//
// Luka picked "peek" on 2026-12-11. The script also writes that one where the apps read it:
//   design/icon/AppIcon.icon          the Icon Composer document (iPhone target and Mac build use it)
//   design/icon/layers/*.svg          the three flat layers
//   design/icon/AppIcon-mac-512.png   Apple's render, for Macs without Xcode's actool
//   apps/web/public/icon.svg, icon-192.png, icon-512.png, apple-touch-icon.png
//
//   node design/icon/build.mjs [--out DIR] [--only face,peek,ink]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import process from "node:process";
import { findChrome } from "../../ops/qa/cdp.mjs";

const here = import.meta.dirname;
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const OUT = path.resolve(arg("--out", path.join(here, "out")));
const ICTOOL = "/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool";
const src = fs.readFileSync(path.join(here, "..", "mascot", "v2", "soot.js"), "utf8");
const { soot } = new Function(`${src}; return { soot };`)();

// ── colour: OKLCH (the craft tokens' space) to sRGB
function oklch(L, C, H) {
  const h = (H * Math.PI) / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return lin.map((v) => Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
}
const hex = (rgb) => "#" + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
const ic = (rgb) => `srgb:${rgb.map((v) => v.toFixed(5)).join(",")},1.00000`;

// ── geometry: trace a cell mask into one path with softly rounded pixel corners
function tracePath(cells, u, ox, oy, r) {
  const key = (x, y) => `${x},${y}`;
  const set = new Set(cells.map(([x, y]) => key(x, y)));
  const next = new Map(); // directed boundary edges, filled side on the right
  const add = (x1, y1, x2, y2) => { const k = key(x1, y1); if (!next.has(k)) next.set(k, []); next.get(k).push([x2, y2]); };
  for (const [x, y] of cells) {
    if (!set.has(key(x, y - 1))) add(x, y, x + 1, y);
    if (!set.has(key(x + 1, y))) add(x + 1, y, x + 1, y + 1);
    if (!set.has(key(x, y + 1))) add(x + 1, y + 1, x, y + 1);
    if (!set.has(key(x - 1, y))) add(x, y + 1, x, y);
  }
  let d = "";
  while (next.size) {
    const start = next.keys().next().value.split(",").map(Number);
    let cur = start, prevDir = null; const pts = [];
    for (;;) {
      const outs = next.get(key(...cur));
      if (!outs) break;
      // At a pinch point prefer the right turn, so diagonal neighbours stay separate loops.
      let pick = 0;
      if (outs.length > 1 && prevDir) pick = Math.max(0, outs.findIndex(([x, y]) => (x - cur[0]) * -prevDir[1] + (y - cur[1]) * prevDir[0] > 0));
      const [nx, ny] = outs.splice(pick, 1)[0];
      if (!outs.length) next.delete(key(...cur));
      const dir = [nx - cur[0], ny - cur[1]];
      if (!prevDir || dir[0] !== prevDir[0] || dir[1] !== prevDir[1]) pts.push({ p: cur, out: dir });
      prevDir = dir; cur = [nx, ny];
      if (cur[0] === start[0] && cur[1] === start[1]) break;
    }
    // Drop a first point that only continues the last edge.
    if (pts.length > 1 && prevDir && pts[0].out[0] === prevDir[0] && pts[0].out[1] === prevDir[1]) pts.shift();
    const P = ([x, y]) => [ox + x * u, oy + y * u];
    const f = (n) => +n.toFixed(2);
    pts.forEach((v, i) => {
      const prev = pts[(i - 1 + pts.length) % pts.length];
      const [x, y] = P(v.p);
      const a = [x - prev.out[0] * r, y - prev.out[1] * r], b = [x + v.out[0] * r, y + v.out[1] * r];
      d += `${i === 0 ? "M" : "L"}${f(a[0])} ${f(a[1])}Q${f(x)} ${f(y)} ${f(b[0])} ${f(b[1])}`;
    });
    d += "Z";
  }
  return d;
}

const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">\n${body}\n</svg>\n`;

// ── the head, from the companion's idle frame without hands
const grid = soot({ hands: "none", fuzz: false });
const all = [], eyeCells = [], glint = [];
grid.forEach((row, y) => row.split("").forEach((c, x) => {
  if (c === ".") return;
  all.push([x, y]);
  if ("EeW".includes(c)) eyeCells.push([x, y]);
  if (c === "W") glint.push([x, y]);
}));
const xs = all.map((c) => c[0]), ys = all.map((c) => c[1]);
const box = { x0: Math.min(...xs), x1: Math.max(...xs) + 1, y0: Math.min(...ys), y1: Math.max(...ys) + 1 };

const AMBER = oklch(0.84, 0.15, 80), AMBER_HI = [1, 0.93, 0.72];
const FIELD = { light: [oklch(0.53, 0.16, 282), oklch(0.36, 0.13, 282)], dark: [oklch(0.3, 0.1, 282), oklch(0.19, 0.06, 282)] };
const VARIANTS = {
  face: { title: "Face", note: "The whole head, centred. Light head, amber eyes.", u: 25, top: null, head: oklch(0.92, 0.045, 285), headDark: oklch(0.72, 0.13, 285), field: FIELD },
  peek: { title: "Peek", note: "Big and close, sitting on the bottom edge, as it sits on the composer.", u: 32, top: 290, head: oklch(0.92, 0.045, 285), headDark: oklch(0.72, 0.13, 285), field: FIELD },
  ink: { title: "Ink", note: "The same dark body as in the app, on a brighter iris field.", u: 25, top: null, head: oklch(0.2, 0.012, 285), headDark: oklch(0.5, 0.15, 282), field: { light: [oklch(0.62, 0.16, 282), oklch(0.45, 0.16, 282)], dark: [oklch(0.36, 0.12, 282), oklch(0.22, 0.08, 282)] } }
};

const FINAL = "peek";
const built = {};
const only = arg("--only", "face,peek,ink").split(",");
const RENDITIONS = ["Default", "Dark", "ClearLight", "ClearDark", "TintedLight", "TintedDark"];
fs.mkdirSync(path.join(OUT, "renders"), { recursive: true });
for (const [name, v] of Object.entries(VARIANTS)) {
  if (!only.includes(name)) continue;
  const u = v.u, r = u * 0.28;
  const ox = Math.round(512 - ((box.x0 + box.x1) / 2) * u);
  const oy = v.top !== null ? v.top - box.y0 * u : Math.round(512 + 16 - ((box.y0 + box.y1) / 2) * u);
  // Head layer: the silhouette with the eyes cut out, so the eyes still read when the system removes colour.
  const eyeSet = new Set(eyeCells.map(([x, y]) => `${x},${y}`));
  const headCells = all.filter(([x, y]) => !eyeSet.has(`${x},${y}`));
  const parts = {
    defs: `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hex(v.field.light[0])}"/><stop offset="1" stop-color="${hex(v.field.light[1])}"/></linearGradient>`,
    background: `  <rect width="1024" height="1024" fill="url(#g)"/>`,
    head: `  <path fill="${hex(v.head)}" fill-rule="evenodd" d="${tracePath(headCells, u, ox, oy, r)}"/>`,
    eyes: `  <path fill="${hex(AMBER)}" d="${tracePath(eyeCells, u, ox, oy, r)}"/>\n  <path fill="${hex(AMBER_HI)}" d="${tracePath(glint, u, ox, oy, r * 0.6)}"/>`
  };
  const head = svg(parts.head), eyes = svg(parts.eyes), background = svg(`  <defs>${parts.defs}</defs>\n${parts.background}`);
  const doc = path.join(OUT, `LukaHub-${name}.icon`);
  fs.rmSync(doc, { recursive: true, force: true });
  fs.mkdirSync(path.join(doc, "Assets"), { recursive: true });
  fs.writeFileSync(path.join(doc, "Assets", "head.svg"), head);
  fs.writeFileSync(path.join(doc, "Assets", "eyes.svg"), eyes);
  // Per-appearance fills. macOS and iOS draw their own dark field in Dark, so the head carries the
  // iris there; in the tinted (mono) looks the head is white and the eyes drop out to show the holes.
  const spec = {
    head: { "fill-specializations": [{ appearance: "dark", value: { solid: ic(v.headDark) } }, { appearance: "tinted", value: { solid: ic([1, 1, 1]) } }] },
    eyes: { "opacity-specializations": [{ appearance: "tinted", value: 0 }] }
  };
  const group = (layer, shadow) => ({ layers: [{ "image-name": `${layer}.svg`, name: layer, ...spec[layer] }], shadow: { kind: "neutral", opacity: shadow }, translucency: { enabled: false, value: 0.5 } });
  const json = {
    fill: { "linear-gradient": v.field.light.map(ic) },
    groups: [group("eyes", 0.25), group("head", 0.5)],
    "supported-platforms": { circles: ["watchOS"], squares: "shared" }
  };
  fs.writeFileSync(path.join(doc, "icon.json"), JSON.stringify(json, null, 2) + "\n");
  // Flat layers for the web icon and for anyone who wants to drag them into Icon Composer by hand.
  const flat = path.join(OUT, `layers-${name}`);
  fs.mkdirSync(flat, { recursive: true });
  fs.writeFileSync(path.join(flat, "1-background.svg"), background);
  fs.writeFileSync(path.join(flat, "2-head.svg"), head);
  fs.writeFileSync(path.join(flat, "3-eyes.svg"), eyes);
  for (const platform of ["macOS", "iOS"]) for (const rendition of RENDITIONS) for (const size of [1024, 32, 16]) {
    if (platform === "iOS" && size !== 1024) continue;
    const file = path.join(OUT, "renders", `${name}-${platform}-${rendition}-${size}.png`);
    const scale = size === 1024 ? 1 : 2; // small sizes at @2x, as a Retina Dock or Finder draws them
    execFileSync(ICTOOL, [doc, "--export-image", "--output-file", file, "--platform", platform, "--rendition", rendition, "--width", String(size === 1024 ? 1024 : size), "--height", String(size === 1024 ? 1024 : size), "--scale", String(scale), ...(rendition.startsWith("Tinted") ? ["--tint-color", "0.72", "--tint-strength", "0.8"] : [])], { stdio: "ignore" });
  }
  built[name] = { doc, flat, parts };
  console.log(doc);
}

// ── the picked icon, written where the apps read it
if (built[FINAL]) {
  const { doc, flat, parts } = built[FINAL];
  const copyDir = (from, to) => { fs.rmSync(to, { recursive: true, force: true }); fs.cpSync(from, to, { recursive: true }); };
  copyDir(doc, path.join(here, "AppIcon.icon"));
  copyDir(flat, path.join(here, "layers"));
  execFileSync("/usr/bin/sips", ["-z", "512", "512", path.join(OUT, "renders", `${FINAL}-macOS-Default-1024.png`), "--out", path.join(here, "AppIcon-mac-512.png")], { stdio: "ignore" });
  const pub = path.resolve(here, "..", "..", "apps", "web", "public");
  const flatIcon = (clip) => svg(`  <defs>${parts.defs}${clip ? '<clipPath id="c"><rect width="1024" height="1024" rx="230"/></clipPath>' : ""}</defs>\n  <g${clip ? ' clip-path="url(#c)"' : ""}>\n${parts.background}\n${parts.head}\n${parts.eyes}\n  </g>`);
  fs.writeFileSync(path.join(pub, "icon.svg"), flatIcon(true));
  // Full-bleed PNGs (the home screen and the maskable icon get their corners from the system).
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "luka-icon-"));
  fs.writeFileSync(path.join(tmp, "i.html"), `<!doctype html><style>html,body{margin:0}svg{display:block}</style>${flatIcon(false)}`);
  const full = path.join(tmp, "full.png");
  execFileSync(findChrome(), ["--headless=new", "--use-mock-keychain", "--password-store=basic", "--no-first-run", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${path.join(tmp, "p")}`, "--window-size=1024,1024", "--force-device-scale-factor=1", `--screenshot=${full}`, `file://${path.join(tmp, "i.html")}`], { stdio: "ignore" });
  for (const [file, size] of [["icon-512.png", 512], ["icon-192.png", 192], ["apple-touch-icon.png", 180]]) execFileSync("/usr/bin/sips", ["-z", String(size), String(size), full, "--out", path.join(pub, file)], { stdio: "ignore" });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`final: ${FINAL}`);
}
