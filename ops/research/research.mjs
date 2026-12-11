#!/usr/bin/env node
/* global console */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/**
 * Research library (ADR 0030): deep research reports in `docs/research/`, each with a
 * ledger that says what happened to every recommendation.
 *
 *   npm run research -- check                      ledgers still match the code
 *   npm run research -- brief ["the question"]     prompt for the next deep research
 *   npm run research -- add <file> --slug <area>-<topic> --title <title> [--date YYYY-MM-DD]
 *
 * Folders are named `<date>-<area>-<topic>` (ADR 0044). A report sent from a thread holds
 * `report.md` (the original and the searchable text at once) and `claims.json`; older ones
 * keep `report.pdf` or `report.md.gz` beside `text.md`.
 */

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const LIBRARY = "docs/research";
export const STATUSES = ["built", "partial", "open", "parked", "rejected"];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TICKED = /`([^`]+)`/g;
/** `path#text`: the file must exist and contain the text. */
const CODE_REF = /^((?:[\w.-]+\/)*[\w.-]*\.[A-Za-z0-9]+)#(.+)$/;
const REPO_PATH = /^(?:apps|packages|ops|docs|design|\.github)\/[\w./-]+$/;
/** `<date>-<area>-<topic>`: one area word, then a topic of at least two words. */
const FOLDER = /^(\d{4}-\d{2}-\d{2})-([a-z]+)-([a-z0-9]+(?:-[a-z0-9]+)+)$/;
export const MAX_FOLDER_CHARS = 60;
/** Ledger IDs: a 1–2 letter prefix that no other ledger uses, then two digits. */
export const LEDGER_ID = /^[A-Z]{1,2}\d{2}$/;

function read(file) {
  return fs.readFileSync(file, "utf8");
}

export function reportFolders(root = ROOT) {
  const dir = path.join(root, LIBRARY);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

/** Cells of one Markdown table row; `\|` stays a literal pipe. */
function cells(line) {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** The area words from the `| Area |` table in the library's README (ADR 0044). */
export function parseAreas(readme) {
  const areas = [];
  let inTable = false;
  for (const line of readme.split("\n")) {
    if (!line.startsWith("|")) {
      inTable = false;
      continue;
    }
    const row = cells(line);
    if (row[0] === "Area") {
      inTable = true;
      continue;
    }
    const area = inTable ? /^`([a-z]+)`$/.exec(row[0])?.[1] : undefined;
    if (area) areas.push(area);
  }
  return areas;
}

export function areaList(root = ROOT) {
  const file = path.join(root, LIBRARY, "README.md");
  return fs.existsSync(file) ? parseAreas(read(file)) : [];
}

/** Problems with a folder name; an empty area list skips the area check. */
export function checkFolderName(folder, areas = []) {
  const m = FOLDER.exec(folder);
  if (!m) return ["folder name must be <date>-<area>-<topic>, lowercase, with a topic of at least two words"];
  const problems = [];
  if (folder.length > MAX_FOLDER_CHARS) problems.push(`folder name is longer than ${MAX_FOLDER_CHARS} characters`);
  if (areas.length > 0 && !areas.includes(m[2])) problems.push(`area "${m[2]}" is not in the README's area list`);
  return problems;
}

/** `claims.json` as the hub writes it: `{ claims: [{ id, text, kind, confidence, sources }], recommendations }`. */
export function checkClaimsJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return ["claims.json is not valid JSON"];
  }
  if (!data || !Array.isArray(data.claims)) return ["claims.json has no claims list"];
  const problems = [];
  for (const [i, c] of data.claims.entries()) {
    if (typeof c?.id !== "string" || typeof c?.text !== "string" || !c.text.trim()) {
      problems.push(`claims.json: claim ${i + 1} needs an id and text`);
    }
  }
  if (data.recommendations !== undefined && !Array.isArray(data.recommendations)) {
    problems.push("claims.json: recommendations must be a list");
  }
  return problems;
}

export function parseLedger(text) {
  const title = /^# (.+)$/m.exec(text)?.[1]?.trim() ?? "";
  const claims = [];
  const facts = [];
  let section = "";
  for (const [index, line] of text.split("\n").entries()) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      section = heading[1].trim().toLowerCase();
      continue;
    }
    if (!line.startsWith("|") || /^\|[\s:|-]+\|?$/.test(line)) continue;
    const row = cells(line);
    if (section === "claims" && row[0] !== "ID") {
      const [id = "", claim = "", status = "", evidence = ""] = row;
      claims.push({ id, claim, status, evidence, columns: row.length, line: index + 1 });
    } else if (section === "facts that expire" && row[0] !== "Fact") {
      const [fact = "", asOf = "", recheck = ""] = row;
      facts.push({ fact, asOf, recheck, line: index + 1 });
    }
  }
  return { title, claims, facts };
}

function refsIn(text) {
  return [...text.matchAll(TICKED)].map((m) => m[1]);
}

function checkClaim(root, claim, files) {
  const problems = [];
  if (claim.columns !== 4) problems.push("needs exactly 4 columns (escape a pipe as \\|)");
  if (!LEDGER_ID.test(claim.id)) problems.push("ID must be one or two capital letters and two digits");
  if (!claim.claim) problems.push("has no recommendation text");
  if (!STATUSES.includes(claim.status)) problems.push(`status "${claim.status}" is not one of ${STATUSES.join(", ")}`);

  let codeRefs = 0;
  for (const token of refsIn(claim.evidence)) {
    const ref = CODE_REF.exec(token);
    if (ref) {
      const [, file, needle] = ref;
      const full = path.join(root, file);
      if (!fs.existsSync(full)) problems.push(`${file} no longer exists`);
      else {
        if (!files.has(full)) files.set(full, read(full));
        if (!files.get(full).includes(needle)) problems.push(`${file} no longer contains "${needle}"`);
        else if (!file.startsWith(`${LIBRARY}/`)) codeRefs += 1;
      }
    } else if (REPO_PATH.test(token) && !fs.existsSync(path.join(root, token))) {
      problems.push(`${token} does not exist`);
    }
  }

  const adrDir = path.join(root, "docs/adr");
  for (const [, number] of claim.evidence.matchAll(/ADR (\d{4})/g)) {
    if (!fs.existsSync(adrDir) || !fs.readdirSync(adrDir).some((f) => f.startsWith(`${number}-`))) {
      problems.push(`ADR ${number} does not exist`);
    }
  }

  if ((claim.status === "built" || claim.status === "partial") && codeRefs === 0) {
    problems.push(`${claim.status} needs a \`path#text\` reference to what was built`);
  }
  if (claim.status === "partial" && !claim.evidence.includes("Missing:")) problems.push('partial needs "Missing: …"');
  if (claim.status === "parked" && !claim.evidence.includes("Reopen when:")) problems.push('parked needs "Reopen when: …"');
  if (claim.status === "rejected" && claim.evidence.length < 10) problems.push("rejected needs a reason");
  return problems;
}

/** Every problem in the library, one readable line each. Dates never fail the check. */
export function checkLibrary(root = ROOT) {
  const problems = [];
  const indexFile = path.join(root, LIBRARY, "README.md");
  const index = fs.existsSync(indexFile) ? read(indexFile) : "";
  const areas = parseAreas(index);
  const ids = new Map();
  const files = new Map();
  for (const folder of reportFolders(root)) {
    const dir = path.join(root, LIBRARY, folder);
    const where = `${LIBRARY}/${folder}`;
    for (const p of checkFolderName(folder, areas)) problems.push(`${where}: ${p}`);
    if (!index.includes(`](${folder}/ledger.md)`)) problems.push(`${where}: not listed in ${LIBRARY}/README.md`);
    const names = fs.readdirSync(dir);
    if (!names.some((f) => f.startsWith("report."))) problems.push(`${where}: the original report is missing`);
    // `report.md` is the original and the searchable text at once (ADR 0044).
    if (!names.includes("text.md") && !names.includes("report.md")) problems.push(`${where}: text.md is missing`);
    if (names.includes("claims.json")) {
      for (const p of checkClaimsJson(read(path.join(dir, "claims.json")))) problems.push(`${where}/${p}`);
    }
    const ledgerFile = path.join(dir, "ledger.md");
    if (!fs.existsSync(ledgerFile)) {
      problems.push(`${where}: ledger.md is missing`);
      continue;
    }
    const ledger = parseLedger(read(ledgerFile));
    if (ledger.claims.length === 0) problems.push(`${where}/ledger.md: no claims yet`);
    for (const claim of ledger.claims) {
      const at = `${where}/ledger.md:${claim.line} ${claim.id}`;
      if (ids.has(claim.id)) problems.push(`${at}: ID already used in ${ids.get(claim.id)}`);
      ids.set(claim.id, folder);
      for (const p of checkClaim(root, claim, files)) problems.push(`${at}: ${p}`);
    }
    for (const f of ledger.facts) {
      if (!ISO_DATE.test(f.asOf) || !ISO_DATE.test(f.recheck)) {
        problems.push(`${where}/ledger.md:${f.line}: a fact needs two YYYY-MM-DD dates`);
      }
    }
  }
  return problems;
}

export function loadLibrary(root = ROOT) {
  return reportFolders(root)
    .map((folder) => ({ folder, file: path.join(root, LIBRARY, folder, "ledger.md") }))
    .filter((r) => fs.existsSync(r.file))
    .map((r) => ({ folder: r.folder, ...parseLedger(read(r.file)) }));
}

/** The brief leaves the machine, so names, addresses, paths and code references stay behind. */
export function scrub(text) {
  return text
    .replace(TICKED, (_, token) => (CODE_REF.test(token) || REPO_PATH.test(token) ? "" : token))
    // Decision numbers mean nothing outside: ledgers write them as "(ADR 0014)" or "ADR 0014: …".
    .replace(/\s*\(ADR \d{4}(?:, ADR \d{4})*\)/g, "")
    .replace(/(^|\. )ADR \d{4}: /g, "$1")
    .replace(/\bADR \d{4}\b/g, "an earlier decision")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>")
    .replace(/\/(?:Users|home)\/[^\s`),]+/g, "<path>")
    .replace(/\b[\w-]+(?:\.[\w-]+)*\.ts\.net\b/gi, "<private host>")
    .replace(/\bkljajic[\w/-]*/gi, "<account>")
    .replace(/\b(?:luka-brain)\b/gi, "the shared notes repo")
    .replace(/\b(?:the )?(?:luka-ai-hub|luka-hub|Luka AI Hub|Luka Hub)\b/gi, "the hub")
    .replace(/\b(?:Mali ?Ritam|Rhythm)\b/g, "the owner's app project")
    .replace(/\bLuka\b/g, "the owner")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,;:])/g, "$1")
    .trim()
    .replace(/[,;:]$/, "");
}

function section(evidence, label) {
  const at = evidence.indexOf(label);
  return at < 0 ? "" : evidence.slice(at + label.length).trim();
}

export function buildBrief(root = ROOT, { question = "", today = new Date().toISOString().slice(0, 10) } = {}) {
  const library = loadLibrary(root);
  const claims = library.flatMap((r) => r.claims);
  const of = (status) => claims.filter((c) => c.status === status);
  const list = (rows, line) => (rows.length ? rows.map((c) => `- ${line(c)}`).join("\n") : "- (none)");
  const aboutFile = path.join(root, LIBRARY, "constraints.md");
  const about = fs.existsSync(aboutFile) ? read(aboutFile).replace(/^# .*\n+/, "").trim() : "";
  const facts = library
    .flatMap((r) => r.facts)
    .sort((a, b) => a.recheck.localeCompare(b.recheck))
    .map((f) => `- ${f.recheck <= today ? "**Overdue.** " : ""}${scrub(f.fact)} (as of ${f.asOf})`);
  const claim = (c) => scrub(c.claim).replace(/\.$/, "");

  return `# Research brief (${today})

## What to research

${question.trim() ? scrub(question) : "The next improvements worth making to the system below, ranked by what they save the person using it every day."}

## The system

${scrub(about)}

## Already built (do not recommend these again)

${list(of("built"), claim)}

## Partly built (deeper advice on the missing part is welcome)

${list(of("partial"), (c) => `${claim(c)}. Missing: ${scrub(section(c.evidence, "Missing:"))}`)}

## Rejected (re-suggest only with new evidence, and say what changed)

${list(of("rejected"), (c) => `${claim(c)}: ${scrub(c.evidence)}`)}

## Parked until a trigger

${list(of("parked"), (c) => `${claim(c)}. Reopen when: ${scrub(section(c.evidence, "Reopen when:"))}`)}

## Suggested before, not decided yet

${list(of("open"), claim)}

## Facts to re-check (they came from earlier research and expire)

${facts.length ? facts.join("\n") : "- (none)"}

## How to report back

- Answer the question first, then re-check the facts above and say which ones no longer hold.
- Number every recommendation (R1, R2, …), one change each, so it can be tracked.
- For each, give: what it saves or protects, effort, the smallest version worth building, and one question that can be answered by reading the code ("does X already do Y?").
- Prefer primary sources with dates. Mark vendor claims, benchmarks, prices and anything you could not open yourself.
- End with what you would not build, and why.
`;
}

/** Report text is stored and committed, so a pasted key must stop the import. */
const SECRETS = [/sk-ant-[\w-]{20,}/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /github_pat_\w{40,}/, /\bAIza[\w-]{30,}/, /\bxai-[A-Za-z0-9]{30,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];

export function stripInlineImages(text) {
  return text.replace(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g, "data:image-removed");
}

/** One row of the README's report index: `| Report | Date | Area | Depth | About |`. */
export function indexRow({ title, folder, date, area, depth = "—", about = "" }) {
  const esc = (v) => String(v).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();
  return `| [${esc(title)}](${folder}/ledger.md) | ${date} | ${area} | ${depth} | ${esc(about)} |`.replace(/ {2}\|$/, " |");
}

/** Puts `row` at the end of the report index (the table headed `| Report |`), not after the last table. */
export function insertIndexRow(readme, row) {
  const lines = readme.split("\n");
  const header = lines.findIndex((l) => /^\|\s*Report\s*\|/.test(l));
  if (header < 0) throw new Error(`${LIBRARY}/README.md has no report index (a table headed "| Report |")`);
  let last = header;
  while (last + 1 < lines.length && lines[last + 1].startsWith("|")) last += 1;
  lines.splice(last + 1, 0, row);
  return lines.join("\n");
}

export function addReport(root, { file, slug, title, date }) {
  if (!file || !fs.existsSync(file)) throw new Error(`No such file: ${file}`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug ?? "")) throw new Error("--slug must be kebab-case");
  if (!title?.trim()) throw new Error("--title is required");
  const day = date ?? new Date().toISOString().slice(0, 10);
  if (!ISO_DATE.test(day)) throw new Error("--date must be YYYY-MM-DD");
  const folder = `${day}-${slug}`;
  const naming = checkFolderName(folder, areaList(root));
  if (naming.length) throw new Error(`--slug must be <area>-<topic> (ADR 0044): ${naming.join("; ")}`);
  const dir = path.join(root, LIBRARY, folder);
  if (fs.existsSync(dir)) throw new Error(`${LIBRARY}/${folder} already exists`);

  const ext = path.extname(file).toLowerCase();
  let text;
  if (ext === ".pdf") {
    const swift = path.join(import.meta.dirname, "pdftext.swift");
    text = execFileSync("/usr/bin/swift", [swift, path.resolve(file)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } else if (ext === ".md" || ext === ".txt") {
    text = stripInlineImages(read(file));
  } else {
    throw new Error("Only .pdf, .md and .txt reports are supported");
  }
  if (SECRETS.some((re) => re.test(text))) throw new Error("The report seems to contain a secret key. Remove it before adding.");

  fs.mkdirSync(dir, { recursive: true });
  if (ext === ".pdf") fs.copyFileSync(file, path.join(dir, "report.pdf"));
  else fs.writeFileSync(path.join(dir, `report${ext}.gz`), gzipSync(fs.readFileSync(file)));
  fs.writeFileSync(path.join(dir, "text.md"), text.endsWith("\n") ? text : `${text}\n`);
  fs.writeFileSync(
    path.join(dir, "ledger.md"),
    `# ${title.trim()}

- Report date: ${day}
- Checked against code: not yet

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
`
  );
  const indexFile = path.join(root, LIBRARY, "README.md");
  const area = FOLDER.exec(folder)[2];
  fs.writeFileSync(indexFile, insertIndexRow(read(indexFile), indexRow({ title: title.trim(), folder, date: day, area })));
  return folder;
}

function flag(argv, name) {
  const at = argv.indexOf(`--${name}`);
  return at < 0 ? undefined : argv[at + 1];
}

function main([command, ...argv]) {
  if (command === "check") {
    const problems = checkLibrary();
    for (const p of problems) console.log(p);
    for (const r of loadLibrary()) {
      const counts = STATUSES.map((s) => `${r.claims.filter((c) => c.status === s).length} ${s}`).join(", ");
      console.log(`${r.folder}: ${counts}`);
    }
    return problems.length ? 1 : 0;
  }
  if (command === "brief") {
    console.log(buildBrief(ROOT, { question: argv.join(" ") }));
    return 0;
  }
  if (command === "add") {
    const folder = addReport(ROOT, { file: argv[0], slug: flag(argv, "slug"), title: flag(argv, "title"), date: flag(argv, "date") });
    console.log(`Added ${LIBRARY}/${folder}. Now fill ledger.md, checking each claim against the code, then run: npm run research -- check`);
    return 0;
  }
  console.log('Usage: npm run research -- check | brief ["question"] | add <file> --slug <area>-<topic> --title <title> [--date YYYY-MM-DD]');
  return command ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
