import fs from "node:fs/promises";
import path from "node:path";

/**
 * A project's check surfaces (ADR 0072 slice 2): the places a deterministic check can live that
 * the project already has. The retro writer must name one of these, so a check never needs a new
 * tool. The scan reads files only: no model, no network, no quota.
 */

type CheckSurfaceKind = "script" | "lint" | "test" | "preflight" | "ci" | "hook" | "git-hook" | "xctest";

export interface CheckSurface {
  kind: CheckSurfaceKind;
  /** Repo-relative. A folder ends with "/"; a part of a file follows "#". */
  path: string;
  detail: string;
}

const MAX_CHECK_SURFACES = 48;

const CHECK_SCRIPT = /^(test|tests|lint|check|checks|typecheck|preflight|verify|ci|qa)(?:$|[:._-])/i;
const LINT_CONFIGS = [
  "eslint.config.js", "eslint.config.mjs", "eslint.config.cjs", "eslint.config.ts", ".eslintrc", ".eslintrc.js",
  ".eslintrc.cjs", ".eslintrc.json", ".eslintrc.yml", "biome.json", "biome.jsonc", ".swiftlint.yml", ".swiftformat",
  "ruff.toml", ".markdownlint.json"
];
const TEST_CONFIGS = [
  "vitest.config.ts", "vitest.config.mts", "vitest.config.js", "vitest.config.mjs", "vitest.workspace.ts",
  "jest.config.js", "jest.config.ts", "jest.config.mjs", "playwright.config.ts", "playwright.config.js"
];
/** Settings that decide how strict a lint, test or type check is, wherever a package keeps them, under every ending. */
const OTHER_CONFIG = /^(?:tsconfig[\w.-]*\.json|(?:vite|vitest|jest|eslint)\.config\.\w+|vitest\.workspace\.\w+|\.eslintrc\.\w+|(?:playwright|cypress)[\w.-]*\.config\.\w+|cypress\.json|\.eslintignore|\.mocharc\.\w+|pytest\.ini|tox\.ini|conftest\.py|noxfile\.py|mypy\.ini|\.flake8|\.coveragerc|\.swift-format|\.swiftlint[\w.-]*\.ya?ml)$/;
export const isCheckConfig = (name: string) => LINT_CONFIGS.includes(name) || TEST_CONFIGS.includes(name) || OTHER_CONFIG.test(name);
const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec"]);
const CHECK_FILE = /^(preflight|checks?|verify|lint)(?:[-._][\w.-]*)?\.(mjs|cjs|js|ts|sh|py)$/i;
const SCRIPT_DIRS = ["scripts", "scripts/ci", "ops/qa", "bin", "tools"];
const HOOK_DIRS = ["ops/hooks", "scripts/hooks", ".claude/hooks"];
const PACKAGE_PARENTS = ["apps", "packages"];

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

async function readText(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    return null;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.stat(file);
    return true;
  } catch {
    return false;
  }
}

async function listDir(dir: string): Promise<Array<{ name: string; dir: boolean }>> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => !e.name.startsWith(".") || e.name === ".claude" || e.name === ".github")
      .map((e) => ({ name: e.name, dir: e.isDirectory() }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

async function packageSurfaces(root: string, rel: string): Promise<CheckSurface[]> {
  const raw = await readText(path.join(root, rel));
  if (!raw) return [];
  let scripts: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(raw) as { scripts?: Record<string, unknown> };
    scripts = parsed.scripts && typeof parsed.scripts === "object" ? parsed.scripts : {};
  } catch {
    return [];
  }
  return Object.entries(scripts)
    .filter(([name, cmd]) => CHECK_SCRIPT.test(name) && typeof cmd === "string")
    .map(([name, cmd]) => ({
      kind: /^test/i.test(name) ? ("test" as const) : /^lint/i.test(name) ? ("lint" as const) : ("script" as const),
      path: `${rel}#scripts.${name}`,
      detail: clip(String(cmd), 100)
    }));
}

interface ClaudeHookEntry {
  matcher?: unknown;
  hooks?: Array<{ command?: unknown }>;
}

async function claudeHookSurfaces(root: string): Promise<CheckSurface[]> {
  const raw = await readText(path.join(root, ".claude", "settings.json"));
  if (!raw) return [];
  let hooks: Record<string, ClaudeHookEntry[]> = {};
  try {
    const parsed = JSON.parse(raw) as { hooks?: Record<string, ClaudeHookEntry[]> };
    hooks = parsed.hooks && typeof parsed.hooks === "object" ? parsed.hooks : {};
  } catch {
    return [];
  }
  const out: CheckSurface[] = [];
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const matcher = typeof entry?.matcher === "string" && entry.matcher ? ` (${entry.matcher})` : "";
      for (const hook of Array.isArray(entry?.hooks) ? entry.hooks : []) {
        if (typeof hook?.command !== "string") continue;
        out.push({ kind: "hook", path: `.claude/settings.json#${event}`, detail: `Claude Code ${event}${matcher}: ${clip(hook.command, 90)}` });
      }
    }
  }
  return out;
}

/** XcodeGen `project.yml` test targets, `Package.swift` test targets and `*Tests` folders. */
async function xctestSurfaces(root: string): Promise<CheckSurface[]> {
  const out: CheckSurface[] = [];
  const seen = new Set<string>();
  const add = (s: CheckSurface) => {
    if (seen.has(s.path)) return;
    seen.add(s.path);
    out.push(s);
  };
  const scanLevel = async (rel: string, depth: number) => {
    for (const entry of await listDir(path.join(root, rel))) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.dir && /Tests$/.test(entry.name)) {
        add({ kind: "xctest", path: `${child}/`, detail: /UITests$/.test(entry.name) ? "XCTest UI test target" : "XCTest target" });
      } else if (entry.dir && depth > 0 && !["node_modules", "build", "DerivedData", "Pods", ".git"].includes(entry.name)) {
        await scanLevel(child, depth - 1);
      } else if (!entry.dir && entry.name === "project.yml") {
        const text = (await readText(path.join(root, child))) ?? "";
        if (/type:\s*bundle\.(unit-test|ui-testing)/.test(text)) {
          add({ kind: "xctest", path: child, detail: "XcodeGen test targets" });
        }
      } else if (!entry.dir && entry.name === "Package.swift") {
        const text = (await readText(path.join(root, child))) ?? "";
        if (/\.testTarget\(/.test(text)) add({ kind: "xctest", path: child, detail: "SwiftPM test targets" });
      }
    }
  };
  await scanLevel("", 2);
  return out;
}

/**
 * Lists the project's existing check surfaces at zero quota: package scripts, lint configs, test
 * runners and folders, preflight-style scripts, CI workflows, Claude Code hooks, git hooks and
 * XCTest targets. Capped at {@link MAX_CHECK_SURFACES}.
 */
export async function scanCheckSurfaces(root: string): Promise<CheckSurface[]> {
  const out: CheckSurface[] = [];

  out.push(...(await packageSurfaces(root, "package.json")));
  for (const parent of PACKAGE_PARENTS) {
    for (const entry of await listDir(path.join(root, parent))) {
      if (!entry.dir) continue;
      const rel = `${parent}/${entry.name}`;
      out.push(...(await packageSurfaces(root, `${rel}/package.json`)));
      for (const sub of await listDir(path.join(root, rel))) {
        if (sub.dir && TEST_DIRS.has(sub.name)) out.push({ kind: "test", path: `${rel}/${sub.name}/`, detail: "test folder" });
      }
    }
  }
  for (const entry of await listDir(root)) {
    if (entry.dir && TEST_DIRS.has(entry.name)) out.push({ kind: "test", path: `${entry.name}/`, detail: "test folder" });
  }

  for (const name of LINT_CONFIGS) {
    if (await exists(path.join(root, name))) out.push({ kind: "lint", path: name, detail: "lint config" });
  }
  for (const name of TEST_CONFIGS) {
    if (await exists(path.join(root, name))) out.push({ kind: "test", path: name, detail: "test runner config" });
  }

  for (const dir of SCRIPT_DIRS) {
    for (const entry of await listDir(path.join(root, dir))) {
      if (entry.dir || !CHECK_FILE.test(entry.name)) continue;
      const kind = /^lint/i.test(entry.name) ? "lint" : "preflight";
      out.push({ kind, path: `${dir}/${entry.name}`, detail: kind === "lint" ? "lint script" : "check script" });
    }
  }

  for (const entry of await listDir(path.join(root, ".github", "workflows"))) {
    if (!entry.dir && /\.ya?ml$/.test(entry.name)) out.push({ kind: "ci", path: `.github/workflows/${entry.name}`, detail: "GitHub Actions" });
  }
  for (const name of ["codemagic.yaml", ".gitlab-ci.yml", "bitrise.yml"]) {
    if (await exists(path.join(root, name))) out.push({ kind: "ci", path: name, detail: "CI config" });
  }

  out.push(...(await claudeHookSurfaces(root)));
  for (const dir of HOOK_DIRS) {
    for (const entry of await listDir(path.join(root, dir))) {
      if (!entry.dir && /\.(mjs|cjs|js|ts|py|sh)$/.test(entry.name)) {
        out.push({ kind: "hook", path: `${dir}/${entry.name}`, detail: "agent hook script" });
      }
    }
  }

  for (const dir of [".githooks", ".husky"]) {
    for (const entry of await listDir(path.join(root, dir))) {
      if (!entry.dir) out.push({ kind: "git-hook", path: `${dir}/${entry.name}`, detail: "git hook" });
    }
  }
  for (const name of ["lefthook.yml", ".pre-commit-config.yaml"]) {
    if (await exists(path.join(root, name))) out.push({ kind: "git-hook", path: name, detail: "git hook config" });
  }

  out.push(...(await xctestSurfaces(root)));

  const seen = new Set<string>();
  return out
    .filter((s) => {
      const key = `${s.path}\u0000${s.detail}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_CHECK_SURFACES);
}

/** One line per surface, for the writer prompt. */
export function formatCheckSurfaces(surfaces: readonly CheckSurface[]): string {
  if (surfaces.length === 0) return "(none found)";
  return surfaces.map((s) => `- [${s.kind}] ${s.path}: ${s.detail}`).join("\n");
}

function cleanPart(part: string): string {
  return part
    .replace(/[`"']/g, "")
    .replace(/\s*\(.*\)\s*$/, "")
    .trim()
    .replace(/^\.\//, "");
}

/**
 * The scanned surface a writer's `surface` text names, or null. The text may name several parts
 * ("`.claude/settings.json` + `ops/hooks/bashGuard.mjs`"); one real part is enough. A part matches
 * a surface by its path (before any "#"), a file inside a surface folder, or a folder that holds
 * a surface.
 */
export function matchCheckSurface(named: string, surfaces: readonly CheckSurface[]): CheckSurface | null {
  const parts = named
    .split(/\s*(?:\+|,|;|&|\band\b)\s*/)
    .map(cleanPart)
    .filter(Boolean);
  for (const part of parts) {
    const file = part.split("#")[0]!.replace(/\/+$/, "");
    if (!file || file.includes("..")) continue;
    for (const s of surfaces) {
      const base = s.path.split("#")[0]!;
      const baseFile = base.replace(/\/+$/, "");
      if (file === baseFile) return s;
      if (base.endsWith("/") && file.startsWith(base)) return s;
      if (baseFile.startsWith(`${file}/`)) return s;
    }
  }
  return null;
}
