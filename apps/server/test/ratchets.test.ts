import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const RATCHETS_SCRIPT = path.join(ROOT, "ops/qa/ratchets.mjs");
const DEPCRUISE_CONFIG = path.join(ROOT, ".dependency-cruiser.cjs");
const DEPCRUISE_BIN = path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "depcruise.cmd" : "depcruise");

interface RatchetResult {
  kind: "file" | "metric";
  target: string;
  mode: "enforce" | "report";
  actual: number | null;
  max: number | null;
  delta?: number;
  status: "ok" | "tighten" | "warn" | "fail";
  message: string;
}

interface RatchetsMod {
  countLines: (text: string) => number;
  parseRatchetsToml: (text: string) => {
    files: Record<string, { max_lines: number; mode: "enforce" | "report"; hint: string }>;
    metrics: Record<string, { max: number; mode: "enforce" | "report"; hint: string }>;
  };
  evaluateMetricRatchets: (
    metricSpecs: Record<string, { max: number; mode: "enforce" | "report"; hint: string }>,
    measured: Record<string, number>
  ) => RatchetResult[];
  checkRatchets: (opts?: { rootDir?: string; configPath?: string; metrics?: Record<string, number> }) => {
    ok: boolean;
    results: RatchetResult[];
    failed: RatchetResult[];
    warned: RatchetResult[];
    tighten: RatchetResult[];
    lines: string[];
  };
}

let ratchets: RatchetsMod;
const tempDirs: string[] = [];

function makeTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
}

beforeAll(async () => {
  ratchets = (await import(pathToFileURL(RATCHETS_SCRIPT).href)) as RatchetsMod;
});

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("monotonic file and metric ratchets (ops/qa/ratchets.mjs)", () => {
  it("fails when an enforced file grows by +1 line and prints its remediation hint", () => {
    const dir = makeTmp("ratchets-enforce-");
    writeFiles(dir, {
      "src/big.ts": "line 1\nline 2\nline 3\nline 4\n",
      "ratchets.toml": [
        '[files."src/big.ts"]',
        "max_lines = 3",
        'mode = "enforce"',
        'hint = "Extract routes into modules/*."'
      ].join("\n") + "\n"
    });

    const report = ratchets.checkRatchets({ rootDir: dir });
    expect(report.ok).toBe(false);
    expect(report.failed).toHaveLength(1);
    expect(report.failed[0]!.message).toContain("4 lines exceeds ceiling 3 (+1)");
    expect(report.failed[0]!.message).toContain("Extract routes into modules/*.");

    const cli = spawnSync(process.execPath, [RATCHETS_SCRIPT, "--root", dir], { encoding: "utf8" });
    expect(cli.status).toBe(1);
    expect(cli.stdout).toContain("FAIL src/big.ts: 4 lines exceeds ceiling 3 (+1)");
    expect(cli.stdout).toContain("Extract routes into modules/*.");
  });

  it("warns without failing when a report-mode file grows by +1 line", () => {
    const dir = makeTmp("ratchets-report-");
    writeFiles(dir, {
      "apps/web/src/App.tsx": "a\nb\nc\nd\n",
      "ratchets.toml": [
        '[files."apps/web/src/App.tsx"]',
        "max_lines = 3",
        'mode = "report"',
        'hint = "Report-only during Calm UI slices."'
      ].join("\n") + "\n"
    });

    const report = ratchets.checkRatchets({ rootDir: dir });
    expect(report.ok).toBe(true);
    expect(report.failed).toHaveLength(0);
    expect(report.warned).toHaveLength(1);
    expect(report.warned[0]!.message).toContain("WARN [report]");
    expect(report.warned[0]!.message).toContain("+1");

    const cli = spawnSync(process.execPath, [RATCHETS_SCRIPT, "--root", dir], { encoding: "utf8" });
    expect(cli.status).toBe(0);
    expect(cli.stdout).toContain("WARN [report] apps/web/src/App.tsx");
  });

  it("passes and prints a tighten hint when a file shrinks below its ceiling", () => {
    const dir = makeTmp("ratchets-tighten-");
    writeFiles(dir, {
      "src/big.ts": "line 1\nline 2\n",
      "ratchets.toml": [
        '[files."src/big.ts"]',
        "max_lines = 5",
        'mode = "enforce"',
        'hint = "Keep shrinking."'
      ].join("\n") + "\n"
    });

    const report = ratchets.checkRatchets({ rootDir: dir });
    expect(report.ok).toBe(true);
    expect(report.tighten).toHaveLength(1);
    expect(report.tighten[0]!.message).toContain("TIGHTEN src/big.ts: 2/5 lines (-3); lower max_lines to 2 in ratchets.toml.");
  });

  it("enforces and tightens numeric metric ratchets", () => {
    const specs = {
      jscpd_clone_percent: { max: 8.04, mode: "enforce" as const, hint: "Extract shared helpers." },
      knip_unused_exports: { max: 342, mode: "enforce" as const, hint: "Remove dead exports." }
    };

    const over = ratchets.evaluateMetricRatchets(specs, { jscpd_clone_percent: 8.05, knip_unused_exports: 340 });
    expect(over.find((r) => r.target === "jscpd_clone_percent")?.status).toBe("fail");
    expect(over.find((r) => r.target === "knip_unused_exports")?.status).toBe("tighten");
  });

  it("rejects malformed ratchets.toml and passes on this repository", () => {
    expect(() => ratchets.parseRatchetsToml('[unknown.section]\nmax_lines = 1\n')).toThrow(/unsupported section/i);
    expect(() => ratchets.parseRatchetsToml('[files."a.ts"]\nmax_lines = -1\n')).toThrow(/non-negative integer/i);
    expect(ratchets.checkRatchets({ rootDir: ROOT }).ok).toBe(true);
  });
});

describe("dependency-cruiser architectural boundaries (.dependency-cruiser.cjs)", { timeout: 30_000 }, () => {
  function runDepcruiseOn(dir: string, targets: string[]) {
    const errRes = spawnSync(
      DEPCRUISE_BIN,
      ["--config", DEPCRUISE_CONFIG, "--output-type", "err", ...targets],
      { cwd: dir, encoding: "utf8" }
    );
    const jsonRes = spawnSync(
      DEPCRUISE_BIN,
      ["--config", DEPCRUISE_CONFIG, "--output-type", "json", ...targets],
      { cwd: dir, encoding: "utf8" }
    );
    const parsed = JSON.parse(jsonRes.stdout) as {
      summary: { error: number; violations: Array<{ rule: { name: string }; from: string; to: string }> };
    };
    return { status: errRes.status, errorCount: parsed.summary.error, violations: parsed.summary.violations };
  }

  it("includes a non-empty one-line remediation hint comment on every forbidden rule", async () => {
    const cfg = (await import(pathToFileURL(DEPCRUISE_CONFIG).href)).default as {
      forbidden: Array<{ name: string; comment?: string }>;
    };
    expect(cfg.forbidden.length).toBeGreaterThanOrEqual(10);
    for (const rule of cfg.forbidden) {
      expect(typeof rule.comment, rule.name).toBe("string");
      expect(rule.comment!.trim().length, rule.name).toBeGreaterThan(10);
      expect(rule.comment!.includes("\n"), rule.name).toBe(false);
    }
  });

  it("fails on cross-package escape, circular dependency, cross-module internals, peer web features, and runtime node:sqlite escape", () => {
    const dir = makeTmp("depcruise-fixture-");
    writeFiles(dir, {
      "packages/core/src/escape.ts": 'import { secret } from "../../../apps/server/src/secret.js";\nexport const x = secret;\n',
      "apps/server/src/secret.ts": "export const secret = 1;\n",
      "apps/server/src/cycleA.ts": 'import { b } from "./cycleB.js";\nexport const a = b + 1;\n',
      "apps/server/src/cycleB.ts": 'import { a } from "./cycleA.js";\nexport const b = a + 1;\n',
      "apps/server/src/badSqlite.ts": 'import { DatabaseSync } from "node:sqlite";\nexport const open = () => new DatabaseSync(":memory:");\n',
      "apps/server/src/goodSqliteType.ts": 'import type { DatabaseSync } from "node:sqlite";\nexport type DbHandle = DatabaseSync;\n',
      "apps/server/src/modules/alpha/index.ts": 'import { helper } from "../beta/internal.js";\nimport { ok } from "../beta/index.js";\nexport const alpha = helper + ok;\n',
      "apps/server/src/modules/beta/internal.ts": "export const helper = 1;\n",
      "apps/server/src/modules/beta/index.ts": "export const ok = 2;\n",
      "apps/web/src/features/one/index.ts": 'import { two } from "../two/index.js";\nexport const one = two;\n',
      "apps/web/src/features/two/index.ts": "export const two = 2;\n"
    });

    const { status, violations } = runDepcruiseOn(dir, ["packages/core/src", "apps/server/src", "apps/web/src"]);
    expect(status).not.toBe(0);
    const rules = new Set(violations.map((v) => v.rule.name));

    expect(rules.has("core-no-apps")).toBe(true);
    expect(rules.has("no-circular")).toBe(true);
    expect(rules.has("no-sqlite-outside-db")).toBe(true);
    expect(rules.has("server-module-no-cross-internal")).toBe(true);
    expect(rules.has("web-feature-no-peer-imports")).toBe(true);

    // Type-only node:sqlite import must NOT trigger no-sqlite-outside-db.
    expect(
      violations.some((v) => v.rule.name === "no-sqlite-outside-db" && v.from.endsWith("goodSqliteType.ts"))
    ).toBe(false);
    // Importing modules/beta/index.ts from modules/alpha/index.ts must NOT trigger server-module-no-cross-internal.
    expect(
      violations.some(
        (v) => v.rule.name === "server-module-no-cross-internal" && v.to.endsWith("modules/beta/index.ts")
      )
    ).toBe(false);
  });
});
