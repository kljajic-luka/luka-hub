import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/** The craft gate's colour maths, token reader and token lint (ADR 0048, slice A0). */

const QA = path.resolve(import.meta.dirname, "../../../ops/qa/craft");
type Rgba = { r: number; g: number; b: number; a: number };
type ColorMod = {
  parseColor(v: string, resolve?: (n: string) => string | null): Rgba | null;
  toHex(c: Rgba): string;
  contrast(a: Rgba, b: Rgba): number;
  rgbToOklch(c: Rgba): { L: number; C: number; h: number };
};
type Hit = { file: string; line: number; rule: string; text: string };
type LintMod = {
  lintTokens(root: string): Hit[];
  compareToBaseline(hits: Hit[], baseline: Record<string, number>): { over: Array<{ key: string }>; total: number };
};
type TokensMod = {
  readTokens(root: string): { dark: Record<string, string>; light: Record<string, string> };
  contrastMatrix(root: string, pairs?: Array<{ token: string; kind: string; on: string[] }>): Array<{ theme: string; ratio?: number; pass: boolean; missing?: string }>;
};
const load = async <T>(name: string) => (await import(pathToFileURL(path.join(QA, name)).href)) as T;

const dirs: string[] = [];
function fakeRepo(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "craft-test-"));
  dirs.push(root);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("craft colour maths", () => {
  it("converts the report's OKLCH tokens to its published hex values", async () => {
    const { parseColor, toHex } = await load<ColorMod>("color.mjs");
    const cases: Array<[string, string]> = [
      ["oklch(19% 0.006 285)", "#131316"],
      ["oklch(55.5% 0.150 282)", "#6764c7"],
      ["oklch(84% 0.150 80)", "#fdbe45"],
      ["oklch(53% 0.110 65)", "#975c16"]
    ];
    for (const [css, hex] of cases) expect(toHex(parseColor(css)!)).toBe(hex);
  });

  it("computes WCAG contrast (white on the accent fill is 4.97:1 in the report)", async () => {
    const { parseColor, contrast } = await load<ColorMod>("color.mjs");
    expect(contrast(parseColor("white")!, parseColor("oklch(55.5% 0.150 282)")!)).toBeCloseTo(4.97, 1);
    expect(contrast(parseColor("#000")!, parseColor("#fff")!)).toBeCloseTo(21, 5);
  });

  it("resolves var() and alpha color-mix() tints", async () => {
    const { parseColor } = await load<ColorMod>("color.mjs");
    const vars: Record<string, string> = { "--a": "#ff0000", "--b": "var(--a)" };
    expect(parseColor("var(--b)", (n) => vars[n] ?? null)).toMatchObject({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseColor("color-mix(in oklab, var(--a) 14%, transparent)", (n) => vars[n] ?? null)?.a).toBeCloseTo(0.14);
    expect(parseColor("rgba(255, 255, 255, 0.07)")?.a).toBeCloseTo(0.07);
  });

  it("measures OKLCH chroma for the idle-colour check", async () => {
    const { parseColor, rgbToOklch } = await load<ColorMod>("color.mjs");
    expect(rgbToOklch(parseColor("#131316")!).C).toBeLessThan(0.01);
    expect(rgbToOklch(parseColor("#fdbe45")!).C).toBeGreaterThan(0.08);
  });
});

describe("craft tokens and contrast matrix", () => {
  it("reads dark tokens from @theme and :root and lets light override them", async () => {
    const { readTokens, contrastMatrix } = await load<TokensMod>("tokens.mjs");
    const root = fakeRepo({
      "apps/web/src/styles/tokens.css": `@theme { --color-surface-canvas: #000; --color-fg: #fff; }\n[data-theme="light"] { --color-surface-canvas: #fff; }\n.x { --color-fg: red; }`
    });
    const t = readTokens(root);
    expect(t.dark["--color-surface-canvas"]).toBe("#000");
    expect(t.light["--color-surface-canvas"]).toBe("#fff");
    expect(t.light["--color-fg"]).toBe("#fff");
    const rows = contrastMatrix(root, [{ token: "--color-fg", kind: "text", on: ["--color-surface-canvas"] }]);
    expect(rows.find((r) => r.theme === "dark")?.pass).toBe(true);
    expect(rows.find((r) => r.theme === "light")?.pass).toBe(false);
  });

  it("reports a token the matrix needs but tokens.css lacks", async () => {
    const { contrastMatrix } = await load<TokensMod>("tokens.mjs");
    const root = fakeRepo({ "apps/web/src/styles/tokens.css": `:root { --color-surface-canvas: #000; }` });
    const rows = contrastMatrix(root, [{ token: "--color-fg", kind: "text", on: ["--color-surface-canvas"] }]);
    expect(rows[0]).toMatchObject({ pass: false, missing: "--color-fg" });
  });
});

describe("craft token lint", () => {
  it("flags raw colours and ad-hoc radii, and honours allow comments", async () => {
    const { lintTokens } = await load<LintMod>("lint.mjs");
    const root = fakeRepo({
      "apps/web/src/A.tsx": [
        `const a = <div className="bg-[#111] rounded-[10px]" />;`,
        `const b = { color: "rgba(0,0,0,0.5)", borderRadius: 4 };`,
        `// a comment with #fff is fine`,
        `const c = "#fff"; // craft-allow: favicon canvas`,
        `const d = <a href="#root" className="rounded-lg" />;`
      ].join("\n"),
      "apps/web/src/Art.tsx": `// craft-allow-file hex: pixel art palette\nconst p = ["#ff0000"];`,
      "apps/web/src/styles.css": `:root { --x: #fff; }\n.card { color: #123456; border-radius: 10px; }\n.ok { border-radius: var(--radius-lg); }`
    });
    const hits = lintTokens(root).map((h) => `${h.rule} ${path.basename(h.file)}:${h.line}`);
    expect(hits.sort()).toEqual(["color-fn A.tsx:2", "css-color styles.css:2", "css-radius styles.css:2", "hex A.tsx:1", "radius A.tsx:1", "radius A.tsx:2"].sort());
  });

  it("flags ad-hoc font sizes and weights that change on hover or selection", async () => {
    const { lintTokens } = await load<LintMod>("lint.mjs");
    const root = fakeRepo({
      "apps/web/src/B.tsx": [
        `const a = <p className="text-[12.5px] text-meta" />;`,
        `const b = <p className="hover:font-semibold data-[active=true]:font-medium font-semibold" />;`,
        `const c = <p className="rounded-[inherit]" />;`
      ].join("\n"),
      "apps/web/src/styles.css": `.x { font-size: 13px; }\n.y { font-size: var(--text-ui); }`
    });
    const hits = lintTokens(root).map((h) => `${h.rule} ${path.basename(h.file)}:${h.line}`);
    expect(hits.sort()).toEqual(["css-type styles.css:1", "type B.tsx:1", "weight-shift B.tsx:2", "weight-shift B.tsx:2"].sort());
  });

  it("fails only on files that grew past the baseline", async () => {
    const { lintTokens, compareToBaseline } = await load<LintMod>("lint.mjs");
    const root = fakeRepo({ "apps/web/src/A.tsx": `const a = "#111";\nconst b = "#222";` });
    const hits = lintTokens(root);
    expect(compareToBaseline(hits, { "hex apps/web/src/A.tsx": 2 }).over).toEqual([]);
    expect(compareToBaseline(hits, { "hex apps/web/src/A.tsx": 1 }).over.map((o) => o.key)).toEqual(["hex apps/web/src/A.tsx"]);
  });
});

describe("craft gate: motion ceiling (ADR 0048 E1)", () => {
  type Ceiling = { file: string; line: number; text: string };
  type MotionMod = {
    ceilingInCss(text: string, file?: string): Ceiling[];
    ceilingInScript(text: string, file: string): Ceiling[];
    motionCeiling(root: string): Ceiling[];
  };
  const motion = () => import(pathToFileURL(path.join(QA, "motion.mjs")).href) as Promise<MotionMod>;

  it("flags a UI token or literal above 300 ms, not sheets, toasts, moments or loops", async () => {
    const { ceilingInCss } = await motion();
    const css = [
      ":root {",
      "  --dur-appear: 350ms;",
      "  --dur-slide: 0.3s;",
      "  --dur-sheet: 500ms;",
      "  --dur-sheet-out: 350ms;",
      "  --dur-toast: 400ms;",
      "  --moment-pulse: 600ms;",
      "  --loop-spin: 1.2s;",
      "}",
      ".a { transition: opacity 120ms ease, width 0.5s ease; }",
      ".b { animation: spin 1.2s linear infinite; }",
      ".c { animation: rise 200ms ease 400ms; }",
      "/* craft-allow: a deliberate slow drift */",
      ".d { transition: left 2s linear; }"
    ].join("\n");
    expect(ceilingInCss(css).map((h) => h.line)).toEqual([2, 10]);
  });

  it("flags literal durations in components", async () => {
    const { ceilingInScript } = await motion();
    const tsx = ['<div className="transition-[width] duration-500" />', '<div className="duration-200 duration-[2000ms]" />', 'style={{ transition: "stroke-dashoffset 400ms ease-out" }}', 'style={{ transition: "width var(--dur-meter) var(--ease-out)" }}'].join("\n");
    expect(ceilingInScript(tsx, "x.tsx").map((h) => `${h.line} ${h.text}`)).toEqual(["1 duration-500", "2 duration-[2000ms]", expect.stringMatching(/^3 /)]);
  });

  it("the app is under the ceiling", async () => {
    const { motionCeiling } = await motion();
    expect(motionCeiling(path.resolve(import.meta.dirname, "../../.."))).toEqual([]);
  });
});
