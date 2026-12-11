import fs from "node:fs";
import path from "node:path";
import { extractSourcesSection, parseClaims, type ClaimsFile, type ClaimsParse } from "./contract.js";
import type { ResearchAsset } from "./drop.js";
import type { ResearchRunRecord } from "./store.js";

/**
 * The library folder of one report (ADR 0044): `<date>-<area>-<topic>/` with `report.md`,
 * `plan.md`, `prompt.md`, `sources.md`, `assets/`, `claims.json`, `ledger.md` and `run.json`.
 * It is written to a staging folder first; slice 2's docs PR installs it into the repo.
 */

export const LIBRARY = "docs/research";
export const ENGINE = "gemini-app/deep-research via grok-gemini";

/** Report text is committed, so a key that slipped in is removed (as `research -- add` refuses one). */
const SECRETS = [
  /sk-ant-[\w-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /github_pat_\w{40,}/g,
  /\bAIza[\w-]{30,}/g,
  /\bxai-[A-Za-z0-9]{30,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
];

export function cleanReportText(text: string): { text: string; removedSecrets: number } {
  let removedSecrets = 0;
  let out = text.replace(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g, "data:image-removed");
  for (const re of SECRETS) {
    out = out.replace(re, () => {
      removedSecrets += 1;
      return "<removed secret>";
    });
  }
  return { text: out, removedSecrets };
}

function stripFrontmatter(text: string): string {
  return text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n+/, "");
}

export function reportFrontmatter(run: ResearchRunRecord, day: string): string {
  return [
    "---",
    `title: ${JSON.stringify(run.title)}`,
    `date: ${day}`,
    `area: ${run.area}`,
    `topic: ${run.topic}`,
    `depth: ${run.depth}`,
    `engine: ${ENGINE}`,
    `sent_by: ${run.sentBy}`,
    `thread: ${run.threadId ?? "none"}`,
    `parent: ${run.parent ?? "none"}`,
    "---",
    ""
  ].join("\n");
}

/** Every ledger ID prefix in a repo's library (`S` from `S01`, `UX` from `UX01`). */
export function ledgerPrefixesIn(repoRoot: string): string[] {
  const dir = path.join(repoRoot, LIBRARY);
  if (!fs.existsSync(dir)) return [];
  const out = new Set<string>();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name, "ledger.md");
    if (!entry.isDirectory() || !fs.existsSync(file)) continue;
    for (const m of fs.readFileSync(file, "utf8").matchAll(/^\|\s*([A-Z]{1,2})\d{2}\s*\|/gm)) out.add(m[1]);
  }
  return [...out];
}

/** True when the repo's library has at least one ledger, so a brief is worth sending. */
export function hasLedgers(repoRoot: string): boolean {
  const dir = path.join(repoRoot, LIBRARY);
  if (!fs.existsSync(dir)) return false;
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .some((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, "ledger.md")));
}

/**
 * A 1–2 letter prefix no other ledger uses: the topic's initial first, then the area's,
 * then the other words', then two-letter pairs, then any free letter.
 */
export function pickLedgerPrefix(taken: Iterable<string>, area: string, topic: string): string {
  const used = new Set([...taken].map((t) => t.toUpperCase()));
  const [first = "", ...rest] = topic.split("-");
  const initials = [first, area, ...rest].map((w) => w.charAt(0).toUpperCase()).filter((c) => /^[A-Z]$/.test(c));
  const singles = [...new Set(initials)];
  const pairs: string[] = [];
  for (let i = 0; i < initials.length; i += 1) {
    for (let j = 0; j < initials.length; j += 1) if (i !== j) pairs.push(`${initials[i]}${initials[j]}`);
  }
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  const candidates = [
    ...singles,
    ...pairs,
    ...letters,
    ...letters.flatMap((a) => letters.map((b) => `${a}${b}`))
  ];
  const free = candidates.find((c) => !used.has(c));
  if (!free) throw new Error("every ledger prefix is taken");
  return free;
}

function cell(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
}

export function formatLedger(
  run: ResearchRunRecord,
  opts: { day: string; prefix: string; claims: ClaimsParse }
): string {
  const rows = opts.claims.ok
    ? opts.claims.claims.map((c, i) => {
        const id = `${opts.prefix}${String(i + 1).padStart(2, "0")}`;
        const sources = c.sources.length ? `, sources ${c.sources.join(", ")}` : ", no sources";
        return `| ${id} | ${cell(c.text)} | open | Report ${c.id}: ${c.kind}, ${c.confidence} confidence${sources}. Not checked against the code yet. |`;
      })
    : [];
  return [
    `# ${run.title}`,
    "",
    `- Report date: ${opts.day}`,
    "- Checked against code: not yet",
    opts.claims.ok
      ? "- Drafted by the hub from claims.json. Every row starts as open until Luka decides."
      : `- The hub could not read the claims table (${opts.claims.reason}). The thread's agent drafts the rows by hand.`,
    "",
    "## Claims",
    "",
    "| ID | Recommendation | Status | Evidence / why |",
    "|---|---|---|---|",
    ...rows,
    "",
    "## Facts that expire",
    "",
    "| Fact | As of | Recheck by |",
    "|---|---|---|",
    ""
  ].join("\n");
}

export function formatPromptFile(run: ResearchRunRecord): string {
  return [
    "# Prompt",
    "",
    `- Sent: ${run.startedAt ?? run.createdAt} by ${run.sentBy}, depth ${run.depth}`,
    `- Attached: nothing${run.briefIncluded ? ". The library brief is inside the prompt, under \"What earlier research already settled\"" : ""}`,
    "",
    "---",
    "",
    run.sentPrompt.trim(),
    ""
  ].join("\n");
}

export interface LandInput {
  run: ResearchRunRecord;
  /** The day the report landed (`YYYY-MM-DD`): the folder date. */
  day: string;
  report: string;
  plan: string | null;
  sources: string | null;
  assets: ResearchAsset[];
  assetsSkipped: string[];
  ledgerPrefix: string;
  finishedAt: string;
  dropRepo: string;
}

export interface LandResult {
  folder: string;
  /** Absolute path of the written folder. */
  dir: string;
  claims: ClaimsParse;
  files: string[];
}

/** Writes the whole folder under `parentDir`. Fails when the folder already exists. */
export function writeReportFolder(parentDir: string, input: LandInput): LandResult {
  const { run, day } = input;
  const folder = `${day}-${run.area}-${run.topic}`;
  const dir = path.join(parentDir, folder);
  if (fs.existsSync(dir)) throw new Error(`${dir} already exists`);
  fs.mkdirSync(dir, { recursive: true });

  const cleaned = cleanReportText(stripFrontmatter(input.report));
  const claims = parseClaims(cleaned.text);
  const files: string[] = [];
  const write = (name: string, content: string | Buffer) => {
    fs.writeFileSync(path.join(dir, name), content);
    files.push(name);
  };

  write("report.md", `${reportFrontmatter(run, day)}\n${cleaned.text.trim()}\n`);
  write("plan.md", input.plan?.trim() ? `${input.plan.trim()}\n` : "# Research plan\n\nThe Grok Bot saved no plan for this run.\n");
  write("prompt.md", formatPromptFile(run));
  const sources = input.sources?.trim() ? `${input.sources.trim()}\n` : extractSourcesSection(cleaned.text);
  write("sources.md", sources ?? "# Sources\n\nThe report has no source list.\n");
  if (input.assets.length > 0) {
    fs.mkdirSync(path.join(dir, "assets"));
    for (const asset of input.assets) write(path.join("assets", path.basename(asset.name)), asset.bytes);
  }
  if (claims.ok) {
    const file: ClaimsFile = { claims: claims.claims, recommendations: claims.recommendations, skipped: claims.skipped };
    write("claims.json", `${JSON.stringify(file, null, 2)}\n`);
  }
  write("ledger.md", formatLedger(run, { day, prefix: input.ledgerPrefix, claims }));
  write(
    "run.json",
    `${JSON.stringify(
      {
        id: run.id,
        request_id: run.id,
        title: run.title,
        area: run.area,
        topic: run.topic,
        depth: run.depth,
        parent: run.parent,
        sent_by: run.sentBy,
        thread_id: run.threadId,
        workspace_id: run.workspaceId,
        chat_url: run.chatUrl,
        drop_repo: input.dropRepo,
        request_path: `research/${run.id}/request.md`,
        wakes: run.wakes,
        brief_included: run.briefIncluded,
        started_at: run.startedAt,
        research_seen_at: run.researchSeenAt,
        finished_at: input.finishedAt,
        ledger_prefix: input.ledgerPrefix,
        claims: claims.ok
          ? { count: claims.claims.length, recommendations: claims.recommendations.length, skipped: claims.skipped }
          : { count: 0, error: claims.reason },
        assets_skipped: input.assetsSkipped,
        secrets_removed: cleaned.removedSecrets
      },
      null,
      2
    )}\n`
  );
  return { folder, dir, claims, files };
}

/** One row of the README's report index: `| Report | Date | Area | Depth | About |`. */
export function indexRowFor(run: Pick<ResearchRunRecord, "title" | "area" | "depth">, folder: string, day: string): string {
  const about = run.title.includes(": ") ? run.title.slice(run.title.indexOf(": ") + 2) : run.title;
  return `| [${cell(run.title)}](${folder}/ledger.md) | ${day} | ${run.area} | ${run.depth} | ${cell(about)} |`;
}

/**
 * Copies a landed folder into a repo's library and lists it at the end of the report
 * index (the table headed `| Report |`). Slice 2 calls this on a docs branch.
 */
export function installReportFolder(repoRoot: string, stagedDir: string, row: string): string {
  const folder = path.basename(stagedDir);
  const target = path.join(repoRoot, LIBRARY, folder);
  if (fs.existsSync(target)) throw new Error(`${LIBRARY}/${folder} already exists`);
  const readmeFile = path.join(repoRoot, LIBRARY, "README.md");
  if (!fs.existsSync(readmeFile)) throw new Error(`${LIBRARY}/README.md is missing; the first report drafts it`);
  const lines = fs.readFileSync(readmeFile, "utf8").split("\n");
  const header = lines.findIndex((l) => /^\|\s*Report\s*\|/.test(l));
  if (header < 0) throw new Error(`${LIBRARY}/README.md has no report index (a table headed "| Report |")`);
  let last = header;
  while (last + 1 < lines.length && lines[last + 1].startsWith("|")) last += 1;
  lines.splice(last + 1, 0, row);
  fs.cpSync(stagedDir, target, { recursive: true });
  fs.writeFileSync(readmeFile, lines.join("\n"));
  return folder;
}
