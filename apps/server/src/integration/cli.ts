import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { parseArgs } from "node:util";
import { GitHubClient, isRepoSlug } from "../watch/github.js";
import type { WatchStore } from "../watch/store.js";
import { observeRepository } from "./observer.js";
import { ObservationStore } from "./store.js";
import type { CandidateIdentity, WorkContext } from "./model.js";

const sha = (value: unknown) => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);

function identity(value: unknown): boolean {
  if (value === null) return true;
  if (!value || typeof value !== "object") return false;
  const tuple = value as Partial<CandidateIdentity>;
  return sha(tuple.sha) && sha(tuple.headSha) && sha(tuple.baseSha);
}

function localContext(value: unknown): value is WorkContext {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<WorkContext>;
  return [row.goal, row.owner].every((field) => typeof field === "string" && field.trim()) &&
    [row.threadId, row.agent, row.worktree].every((field) => field === null || typeof field === "string") &&
    [row.modules, row.contracts].every((items) => Array.isArray(items) && items.every((id) => typeof id === "string" && id.length > 0)) &&
    Array.isArray(row.dependencies) && row.dependencies.every((id) => Number.isSafeInteger(id) && id > 0) &&
    ["routine", "credentials", "permissions", "data-loss", "merge-policy", "unknown"].includes(row.risk ?? "") &&
    typeof row.repairCount === "number" && Number.isSafeInteger(row.repairCount) && row.repairCount >= 0 &&
    typeof row.repairing === "boolean" && typeof row.recovery === "boolean" &&
    (row.confirmedBrokenBase === null || sha(row.confirmedBrokenBase)) &&
    identity(row.targetedVerification) && identity(row.approval);
}

async function contexts(file: string | undefined) {
  const entries = new Map<string, WorkContext>();
  if (!file) return entries;
  const rows: unknown = JSON.parse(await readFile(file, "utf8"));
  if (!Array.isArray(rows)) throw new Error("The context file must be an array.");
  for (const row of rows) {
    if (!row || typeof row.repo !== "string" || !isRepoSlug(row.repo) ||
        !Number.isSafeInteger(row.number) || row.number < 1 || !sha(row.headSha) || !localContext(row.context)) {
      throw new Error("Invalid local integration context record.");
    }
    const key = `${row.repo.toLowerCase()}#${row.number}@${row.headSha}`;
    if (entries.has(key)) throw new Error("Duplicate local integration context record.");
    entries.set(key, row.context);
  }
  return entries;
}

async function main() {
  const { values } = parseArgs({ options: {
    repo: { type: "string", default: "kljajic-luka/luka-hub" },
    branch: { type: "string", default: "main" },
    db: { type: "string", default: ".hub/integration/observer.sqlite" },
    context: { type: "string" },
    "every-seconds": { type: "string" },
    help: { type: "boolean" }
  } });
  if (values.help) {
    console.log("npm run integration:observe -- [--repo owner/name] [--branch main] [--db path] [--context path] [--every-seconds 120]");
    return;
  }
  const repo = values.repo.toLowerCase();
  const branch = values.branch;
  const every = Number(values["every-seconds"] ?? 0);
  if (!isRepoSlug(repo) || repo.split("/").some((part) => part === "." || part === "..") || !branch.trim() ||
    (values["every-seconds"] !== undefined && (!Number.isSafeInteger(every) || every < 30 || every > 86400))) {
    throw new Error("Invalid repository, branch or polling interval (30–86400 seconds).");
  }
  const token = process.env.HUB_GITHUB_READ_TOKEN;
  if (!token) throw new Error("Set HUB_GITHUB_READ_TOKEN to a read-only GitHub token.");
  const cache = new Map<string, NonNullable<ReturnType<WatchStore["getHttpCache"]>>>();
  const client = new GitHubClient({ token, store: {
    getHttpCache: (url) => cache.get(url) ?? null,
    putHttpCache: (url, etag, body) => {
      cache.delete(url);
      cache.set(url, { etag, body, fetchedAt: new Date().toISOString() });
      if (cache.size > 256) cache.delete(cache.keys().next().value!);
    }
  } });
  await mkdir(path.dirname(values.db), { recursive: true, mode: 0o700 });
  const store = new ObservationStore(values.db);
  const signal = new AbortController();
  const stop = () => signal.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    do {
      try {
        const metadata = await contexts(values.context);
        const result = await observeRepository(client, store, repo, branch, {
          context: (name, number, head) => metadata.get(`${name}#${number}@${head}`) ?? null
        });
        console.log(JSON.stringify(result));
      } catch (error) {
        if (!every) throw error;
        console.error(`Observation failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (every && !signal.signal.aborted) {
        await setTimeout(Math.max(every, client.stats.rateLimitRemaining === 0 ? 3600 : 0) * 1000, undefined,
          { signal: signal.signal }).catch((error: Error) => {
          if (error.name !== "AbortError") throw error;
        });
      }
    } while (every && !signal.signal.aborted);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    store.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
