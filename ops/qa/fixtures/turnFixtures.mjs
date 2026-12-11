/**
 * Long-turn fixtures for the thread (ADR 0048 Phase C). Used by the web tests and by the
 * QA hub's sample data, so the gallery and the tests look at the same turn.
 */

/** A finished turn with 40 tool calls: reads, searches, commands and edits, plus thinking. */
export function fortyToolActivity() {
  const activity = [
    { kind: "thinking", title: "The cache key probably hashes too much. Check the workflow first.", startedAt: 0, durationMs: 7_400 }
  ];
  const files = ["package.json", ".github/workflows/ci.yml", "src/cache.ts", "src/hash.ts", "src/config.ts", "README.md", "src/index.ts", "test/cache.test.ts"];
  let n = 0;
  const tool = (title, detail, extra = {}) => activity.push({ id: `t${++n}`, kind: "tool", title, detail, status: "done", durationMs: 120 + n * 7, ...extra });
  for (const f of files) tool("Read", f);
  for (let i = 0; i < 10; i += 1) tool("Grep", `cacheKey|hashFiles ${i}`);
  for (let i = 0; i < 8; i += 1) tool("Read", `src/module${i}.ts`);
  activity.push({ kind: "thinking", title: "The key includes every file. Hash only the lockfile.", startedAt: 0, durationMs: 4_600 });
  tool("Edit", ".github/workflows/ci.yml");
  tool("Edit", "src/cache.ts");
  for (let i = 0; i < 6; i += 1) tool("Bash", i === 2 ? "npm test" : `npm run lint -- --quiet ${i}`);
  for (let i = 0; i < 6; i += 1) tool("Glob", `src/**/*${i}.ts`);
  return activity;
}

export const FORTY_TOOL_PROSE = [
  "The cache key hashes the whole repository, so any commit invalidates it.",
  "I changed it to hash only the lockfile, and kept the restore keys so a partial hit still helps.",
  "Tests and lint pass. The next CI run should hit the cache."
];

export const FORTY_TOOL_FILES = [
  { path: ".github/workflows/ci.yml", status: "M", staged: false, unstaged: true, untracked: false, additions: 12, deletions: 3 },
  { path: "src/cache.ts", status: "M", staged: false, unstaged: true, untracked: false, additions: 40, deletions: 8 }
];

/** Metadata for the saved reply of the 40-tool turn. */
export function fortyToolMetadata() {
  return {
    model: "claude-opus-5-5",
    durationMs: 252_000,
    activity: fortyToolActivity(),
    changedFiles: FORTY_TOOL_FILES,
    runSummary: {
      summary: "Hash only the lockfile so CI hits the cache.",
      source: "rules",
      files: FORTY_TOOL_FILES.map(({ path, additions, deletions }) => ({ path, additions, deletions })),
      checks: [{ label: "tests", status: "passed" }],
      stepCount: 40
    }
  };
}
