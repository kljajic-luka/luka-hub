import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CHECK_GROUPS, CHECKS as CRAFT } from "./craft/config.mjs";

/**
 * Which checks a change can affect (engineering audit slice 2). OBSERVATION MODE: `checks.mjs`
 * still runs everything and reports whether this selection would have caught each failure.
 * Nothing may skip a check because of it yet.
 *
 * Rule of the mapping: when in doubt, select more. An unknown path, a changed manifest or a
 * protected area selects everything. A miss is fixed here, with a test in affectedChecks.test.ts.
 */

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const CODE = /\.(?:[cm]?[jt]s|tsx)$/;
const TEST = /^(?:apps|packages)\/[^/]+\/test\//;
const TEST_FILE = /^(?:apps|packages)\/[^/]+\/test\/.*\.test\.ts$/;

/** Anything here runs everything: shared config, the checks themselves, and the areas whose
 *  mistakes cost an account, a permission, stored data or an unreviewed merge. */
const FULL = [
  [/^(?:package(?:-lock)?\.json|\.npmrc|tsconfig[^/]*\.json|vitest\.config\.ts|eslint\.config\.mjs)$/, "shared configuration"],
  [/^(?:apps|packages)\/[^/]+\/(?:package\.json|tsconfig[^/]*\.json|vite\.config\.ts)$/, "shared configuration"],
  [/^\.github\//, "CI configuration"],
  [/^ops\/qa\/(?:checks|affected|diagnostics|preflight|craft|cdp|hub|fixtures|wait)\.mjs$/, "the checks themselves"],
  [/^ops\/prompts\//, "a runtime prompt"],
  [/^apps\/server\/src\/(?:autoRun|integration|attachments)\//, "protected area: merge, execution or private files"],
  [/^apps\/server\/src\/(?:auth|accounts|agyAccounts|claudeConnection|config|db|git|gitPr|protectedPaths|repoGuard|runs|selfUpdate|tools|writers|index)\.ts$/, "protected area: accounts, permissions, storage or execution"],
  [/^apps\/server\/changes\//, "protected area: saved changes"],
  [/^packages\/core\/src\/(?:adapters|attachments|store)\//, "protected area: agent adapters or storage"]
];

const group = (id) => CHECK_GROUPS[id] ?? [id];
const STATIC = ["contrast", "token-lint", "motion-ceiling"];
/** Boots the hub and the page, so a crash at start is always seen. */
const SMOKE = ["webfonts", "mac-conventions"];
/** Every surface with a resting view of the whole app. */
const SURFACES = ["idle-chroma", "a11y-modes", "focus-ring", "calm-title-bar", ...group("calm-audit")];

/**
 * Areas whose pictures and behaviour stay inside known craft checks. Only for parts that appear
 * on demand: what is on every page, such as the Auto-runs control in the header, can break every
 * check (seeded on 2026-12-14: 27 failed, a narrow mapping had picked 16). `files` must be
 * imported only from the area itself or from `hosts`; a test fails when one gets a new user.
 */
export const CRAFT_AREAS = [
  {
    name: "an Auto-runs job's page",
    files: /^apps\/web\/src\/components\/AutoRunPage\.tsx$/,
    hosts: ["apps/web/src/App.tsx"],
    craft: ["auto-run-card", "auto-run-page", ...SURFACES]
  },
  {
    name: "changes review",
    files: /^apps\/web\/src\/components\/inspector\/(?:ChangesReview|ReviewFileScreen|ReviewLines)\.tsx$/,
    hosts: ["apps/web/src/components/InspectorPanel.tsx", "apps/web/src/App.tsx"],
    craft: ["inspector", "inspector-overview", "changes-review", "review-comments", "files-context", "calm-replies", ...SURFACES]
  }
];

/** A craft script belongs to one check; everything else under ops/qa/craft/ reaches all of them. */
const CRAFT_SCRIPTS = {
  "ops/qa/autoRunCard.mjs": ["auto-run-card", "auto-run-page"],
  "ops/qa/autoRunPage.mjs": ["auto-run-page"],
  "ops/qa/craft/calmAudit.mjs": group("calm-audit"),
  "ops/qa/craft/calmMessageBar.mjs": ["calm-message-bar"],
  "ops/qa/craft/calmReplies.mjs": ["calm-replies"],
  "ops/qa/craft/calmRollback.mjs": ["calm-rollback"],
  "ops/qa/craft/calmTitleBar.mjs": ["calm-title-bar"],
  "ops/qa/craft/calmNative.mjs": [],
  "ops/qa/craft/baseline.json": STATIC,
  "ops/qa/craft/lint.mjs": STATIC,
  "ops/qa/craft/motion.mjs": STATIC,
  "ops/qa/craft/tokens.mjs": STATIC
};

const git = (root, ...args) => execFileSync("git", ["-c", "core.quotepath=off", ...args], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 ** 2, stdio: ["ignore", "pipe", "ignore"] });
const list = (text) => text.split("\0").filter(Boolean);

/** Tracked and new files, as the checks see them. */
export const repoFiles = (root = ROOT) => list(git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard")).filter((f) => fs.existsSync(path.join(root, f)));

/** Everything this branch changes against where it left `base`: committed, uncommitted and new. A rename counts twice. */
export function changedFiles(root = ROOT, base = "origin/main") {
  const from = git(root, "merge-base", "HEAD", base).trim();
  return { from, files: [...new Set([
    ...list(git(root, "diff", "--name-only", "--no-renames", "-z", from)),
    ...list(git(root, "ls-files", "--others", "--exclude-standard", "-z"))
  ])].sort() };
}

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bnew URL\(\s*)(["'`])([^"'`\n]+)\1/g;
const LITERALS = /(["'`])([^"'`\n]+)\1(?:\s*,\s*(["'`])([^"'`\n]+)\3)?(?:\s*,\s*(["'`])([^"'`\n]+)\5)?(?:\s*,\s*(["'`])([^"'`\n]+)\7)?/g;
/** Comments name many files they do not use. */
const COMMENT = /^\s*(?:\/\/|\*|\/\*\*).*$/gm;
/** A test that works out where the repository is can read any file in it. */
const READS_REPO = /\.\.\/\.\.(?:["'`]|\/["'`$])|"\.\.", "\.\."/;

/**
 * Who uses whom. Imports, plus the files and folders a source names in a string, because tests
 * and scripts here also read CSS, fixtures and prompts from disk. Vitest's own `related` sees
 * imports only, and a missed read is exactly the failure this must not have.
 */
export function buildUsers(files, read) {
  const known = new Set(files);
  const under = new Map();
  for (const f of files) for (let d = path.posix.dirname(f); d !== "."; d = path.posix.dirname(d)) (under.get(d) ?? under.set(d, []).get(d)).push(f);
  const users = new Map();
  const readsRepo = new Set();
  const link = (from, to) => { if (from !== to) users.set(to, (users.get(to) ?? new Set()).add(from)); };
  const variants = (p) => [p, p.replace(/\.js$/, ".ts"), p.replace(/\.js$/, ".tsx"), `${p}.ts`, `${p}.tsx`, `${p}/index.ts`];
  for (const file of files.filter((f) => CODE.test(f))) {
    const text = read(file).replace(COMMENT, "");
    const dir = path.posix.dirname(file);
    if (TEST.test(file) && READS_REPO.test(text)) readsRepo.add(file);
    for (const [, , spec] of text.matchAll(IMPORT)) {
      const inside = /^@luka-ai-hub\/([^/]+)(?:\/(.+))?$/.exec(spec);
      const target = inside ? `packages/${inside[1]}/src/${inside[2] ?? "index"}` : spec.startsWith(".") ? path.posix.join(dir, spec) : null;
      const hit = target && variants(target).find((v) => known.has(v));
      if (hit) link(file, hit);
    }
    for (const m of text.matchAll(LITERALS)) {
      const parts = [m[2], m[4], m[6], m[8]].filter(Boolean);
      for (let i = 0; i < parts.length; i += 1) for (let n = i + 1; n <= parts.length; n += 1) {
        const named = parts.slice(i, n).join("/").replace(/^\/+|\/+$/g, "");
        if (!named || named === "." || named === "..") continue;
        const beside = path.posix.join(dir, named);
        if (known.has(beside)) link(file, beside);
        else if (TEST.test(file) && !`${dir}/`.startsWith(`${beside}/`)) for (const f of under.get(beside) ?? []) link(file, f);
        // From the repository's root: what a script names, and the helper scripts the product runs.
        // "STATE.md" or "apps/web" in the product is a path in a project of Luka's, not a read.
        const fromRoot = path.posix.normalize(named);
        const scope = file.startsWith("ops/") ? /^(?:ops|design|apps|packages)\// : TEST.test(file) ? null : /^ops\/(?!qa\/)/;
        if (scope?.test(fromRoot) && known.has(fromRoot)) link(file, fromRoot);
      }
    }
  }
  return { users, readsRepo };
}

/** Every file that uses one of these, directly or not. */
export function reach(users, from) {
  const seen = new Set(from);
  const queue = [...from];
  while (queue.length) for (const u of users.get(queue.pop()) ?? []) if (!seen.has(u)) { seen.add(u); queue.push(u); }
  return seen;
}

const product = (f) => /^(?:apps\/(?:web|server)|packages\/[^/]+)\//.test(f) && !TEST.test(f) && !f.endsWith(".md");

const EVERYTHING = { checks: ["preflight", "typecheck", "lint", "test", "build", "craft"], tests: "all", craft: "all" };

/** Craft checks for one changed file. Null: all of them. */
function craftFor(file, craftScripts) {
  if (Object.hasOwn(CRAFT_SCRIPTS, file)) return CRAFT_SCRIPTS[file];
  if (file.startsWith("ops/")) return craftScripts.has(file) ? null : [];
  if (!product(file)) return [];
  if (/^apps\/server\/src\/company\//.test(file)) return SMOKE;
  const area = CRAFT_AREAS.find((a) => a.files.test(file));
  return area ? [...STATIC, ...SMOKE, ...area.craft] : null;
}

/**
 * The selection. `tests` and `craft` are "all" or a list; `full` says why everything is needed.
 * Deleted files stay in the graph, so whoever still names them is selected.
 */
export function planAffected({ changed, files, read }) {
  const all = [...new Set([...files, ...changed])].sort();
  const present = new Set(files);
  const everyTest = files.filter((f) => TEST_FILE.test(f));
  const why = [];
  for (const file of changed) {
    const rule = FULL.find(([re]) => re.test(file));
    if (rule) why.push(`${file}: ${rule[1]}`);
    else if (!/^(?:apps\/(?:web|server|ios|mac)|packages\/core|docs|design|ops)\/|^[^/]+\.md$|^\.env\.example$|^\.gitignore$/.test(file)) why.push(`${file}: unknown area`);
  }
  if (why.length) return { ...EVERYTHING, full: why, testTotal: everyTest.length };

  const { users, readsRepo } = buildUsers(all, (f) => (present.has(f) ? read(f) : ""));
  const affected = reach(users, changed);
  // Tests that can read the whole repository always run: they guard caps, ledgers and tokens.
  const always = reach(users, readsRepo);
  const tests = everyTest.filter((t) => changed.length > 0 && (affected.has(t) || always.has(t)));
  // What craft.mjs loads, walked forwards.
  const uses = new Map();
  for (const [to, froms] of users) for (const from of froms) uses.set(from, (uses.get(from) ?? new Set()).add(to));
  const craftScripts = reach(uses, ["ops/qa/craft.mjs"]);
  const ids = changed.map((f) => craftFor(f, craftScripts));
  const craft = ids.includes(null) ? "all" : Object.keys(CRAFT).filter((id) => ids.some((l) => l.includes(id)));
  const checks = [
    "preflight",
    ...(changed.some((f) => product(f) && /\.(?:tsx?|json)$/.test(f)) ? ["typecheck"] : []),
    ...(changed.some((f) => CODE.test(f)) ? ["lint"] : []),
    ...(tests.length ? ["test"] : []),
    ...(changed.some(product) ? ["build"] : []),
    ...(craft.length ? ["craft"] : [])
  ];
  return { full: null, checks, tests, craft, testTotal: everyTest.length };
}

/** The selection for this checkout. Without a base to compare with, everything. */
export function planCheckout(root = ROOT, base = "origin/main") {
  let changed;
  try {
    changed = changedFiles(root, base);
  } catch {
    return { ...EVERYTHING, base, changed: [], full: [`no ${base} to compare with`], testTotal: null };
  }
  return { base, from: changed.from, changed: changed.files, ...planAffected({ changed: changed.files, files: repoFiles(root), read: (f) => fs.readFileSync(path.join(root, f), "utf8") }) };
}

const count = (picked, total) => (picked === "all" ? "all" : `${picked.length}/${total}`);

export function planLine(plan) {
  const names = plan.checks.map((c) => (c === "test" ? `test (${count(plan.tests, plan.testTotal)} files)` : c === "craft" ? `craft (${count(plan.craft, Object.keys(CRAFT).length)})` : c));
  const why = plan.full ? `; everything, because ${plan.full[0]}${plan.full.length > 1 ? ` (+${plan.full.length - 1} more)` : ""}` : "";
  const native = plan.changed.some((f) => /^apps\/(?:ios|mac)\//.test(f)) ? "; none of these checks builds the native apps (docs/MAP.md)" : "";
  return `affected by ${plan.changed.length} changed file(s): ${names.join(", ") || "nothing"}${why}${native}`;
}

/** The same selection as commands, for checking while you work. Never a replacement for the full run. */
export function planCommands(plan) {
  const out = [];
  for (const check of plan.checks) {
    if (check === "test" && plan.tests !== "all") out.push(`npx vitest run ${plan.tests.join(" ")}`);
    else if (check === "craft" && plan.craft !== "all") out.push(`npm run craft -- --only ${plan.craft.join(",")}`);
    else out.push(`npm run ${check}`);
  }
  return out;
}

/**
 * Full verification against the selection: which failures would it have missed? A failure that
 * names no test file or craft check counts as missed unless all of that check was selected,
 * because nothing shows it was covered.
 */
export function observe(plan, results) {
  const caught = [];
  const missed = [];
  for (const r of results.filter((x) => x.status === "failed" && x.failureKind !== "infra")) {
    const selected = plan.checks.includes(r.id);
    const picked = r.id === "test" ? plan.tests : r.id === "craft" ? plan.craft : "all";
    const named = r.id === "test" ? r.diagnostics?.map((d) => d.file).filter(Boolean) : r.id === "craft" ? r.diagnostics?.map((d) => d.name).filter(Boolean) : [];
    const items = picked === "all" || !named?.length ? [null] : [...new Set(named)];
    for (const item of items) {
      const ok = selected && (picked === "all" || (item !== null && picked.includes(item)));
      (ok ? caught : missed).push(item ? `${r.id}: ${item}` : r.id);
    }
  }
  return { caught, missed };
}

export function observeLine({ caught, missed }) {
  if (missed.length) return `affected: would have MISSED ${missed.join(", ")}. If this change caused it, fix the mapping in ops/qa/affected.mjs; if not, it is flaky or was already red.`;
  return caught.length ? `affected: would have caught ${caught.join(", ")}` : "affected: nothing failed, so nothing was missed";
}
