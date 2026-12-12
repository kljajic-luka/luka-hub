/* global console */
// Decision Replay CLI (ADR 0042 decision 14, ledger P13). Called from `npm run brain -- replay <step>`.
//
//   gather  --out <file>                         past forks from hub.sqlite + Claude transcripts (read only)
//   probe   --cases <file> --out <file> [--runs 3]   no-brain tries per case; keeps the miss count
//   run     --cases <dir|file> --out <dir>       one with-brain and one no-brain answer per case + blind cards
//   cards   --run <dir> [--from 0 --count 10]    the next batch of blind grading cards as hub-questions JSON
//   grade   --run <dir> --answers <file>         reads "1. <question> -> <label>" lines into grades.jsonl
//   score   --run <dir>                          exact McNemar + paired t-test, writes score.md
//
// Every write goes to a path given on the command line. Sources are opened read only. Both arms run
// `claude -p` (Luka's own login, Sonnet) with no tools, no settings sources and no CLAUDE.md, so the
// no-brain arm never sees the brain block installed in the user CLAUDE.md; the brain arm gets the
// compiled `generated/claude/system-append.md` plus the repo's killed ideas, as a hub turn does.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import {
  buildReplayPrompt,
  extractHubQuestions,
  formatKilledIdeas,
  gradeFromCard,
  gradingCards,
  matchOption,
  parseHubAnswers,
  parseQuestionToolAnswer,
  parseReplayReply,
  readRepoKilledIdeas,
  scoreReplay,
  seededPermutation,
  stripRecommended
} from "../../packages/core/dist/index.js";

const run = promisify(execFile);
const home = os.homedir();

function flags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const next = argv[i + 1];
    out[argv[i].slice(2)] = next && !next.startsWith("--") ? argv[++i] : true;
  }
  return out;
}

function need(f, name) {
  if (!f[name] || f[name] === true) throw new Error(`--${name} <path> is required`);
  return path.resolve(String(f[name]));
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
};

function loadCases(p) {
  if (fs.statSync(p).isDirectory()) {
    return fs
      .readdirSync(p)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => readJson(path.join(p, f)));
  }
  return readJson(p);
}

// ---- gather ---------------------------------------------------------------------------------

function fromTranscripts(root) {
  const forks = new Map();
  if (!fs.existsSync(root)) return [];
  for (const dir of fs.readdirSync(root)) {
    const full = path.join(root, dir);
    if (!fs.statSync(full).isDirectory()) continue;
    for (const file of fs.readdirSync(full).filter((f) => f.endsWith(".jsonl"))) {
      const asks = new Map();
      for (const line of fs.readFileSync(path.join(full, file), "utf8").split("\n")) {
        if (!line.includes("AskUserQuestion") && !line.includes("tool_result")) continue;
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          continue;
        }
        const content = row.message?.content;
        if (!Array.isArray(content)) continue;
        for (const block of content) {
          if (block.type === "tool_use" && block.name === "AskUserQuestion") asks.set(block.id, { qs: block.input?.questions ?? [], at: row.timestamp });
          if (block.type !== "tool_result" || !asks.has(block.tool_use_id)) continue;
          const ask = asks.get(block.tool_use_id);
          const result = typeof block.content === "string" ? block.content : JSON.stringify(block.content);
          for (const q of ask.qs) {
            if (q.multiSelect || !Array.isArray(q.options) || q.options.length < 2) continue;
            const answer = parseQuestionToolAnswer(result, q.question);
            const options = q.options.map((o) => ({ label: stripRecommended(o.label), ...(o.description ? { detail: stripRecommended(o.description) } : {}) }));
            const pick = answer == null ? null : matchOption(options, answer);
            if (pick == null) continue;
            const key = stripRecommended(q.question);
            if (forks.has(key)) continue;
            const recommended = q.options.findIndex((o) => /recommended/i.test(`${o.label} ${o.description ?? ""}`));
            forks.set(key, {
              src: `claude:${file.replace(/\.jsonl$/, "").slice(0, 8)}`,
              at: row.timestamp ?? ask.at,
              question: key,
              options,
              pick,
              recommended
            });
          }
        }
      }
    }
  }
  return [...forks.values()];
}

function fromHubDb(dbPath) {
  if (!fs.existsSync(dbPath)) return [];
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db.prepare("SELECT thread_id, role, content, metadata_json, created_at FROM messages ORDER BY thread_id, created_at").all();
    const out = [];
    let lastCards = null;
    let lastThread = null;
    for (const r of rows) {
      if (r.thread_id !== lastThread) {
        lastCards = null;
        lastThread = r.thread_id;
      }
      if (r.role === "assistant") {
        // The hub strips the block from the stored text and keeps the cards in the metadata.
        let cards = [];
        try {
          const meta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
          if (Array.isArray(meta.questions)) cards = meta.questions.filter((q) => q && typeof q.question === "string" && Array.isArray(q.options));
        } catch {
          cards = [];
        }
        if (cards.length === 0) cards = extractHubQuestions(r.content);
        if (cards.length) lastCards = cards;
        continue;
      }
      if (r.role !== "user" || !lastCards) continue;
      for (const a of parseHubAnswers(r.content)) {
        const card = lastCards.find((c) => stripRecommended(c.question) === stripRecommended(a.question));
        if (!card || card.multiSelect) continue;
        const options = card.options.map((o) => ({ label: stripRecommended(o.label), ...(o.reason ? { detail: o.reason } : {}) }));
        const pick = matchOption(options, a.answer);
        if (pick == null) continue;
        out.push({
          src: `hub:${r.thread_id.slice(0, 8)}`,
          at: r.created_at,
          question: stripRecommended(card.question),
          options,
          pick,
          recommended: card.options.findIndex((o) => o.recommended)
        });
      }
      lastCards = null;
    }
    return out;
  } finally {
    db.close();
  }
}

function gather(f) {
  const out = need(f, "out");
  const transcripts = path.resolve(String(f.transcripts ?? path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude-personal"), "projects")));
  const db = path.resolve(String(f.db ?? path.join(home, "projects", "luka-ai-hub", ".hub", "hub.sqlite")));
  const seen = new Set();
  const forks = [...fromHubDb(db), ...fromTranscripts(transcripts)].filter((c) => {
    if (seen.has(c.question)) return false;
    seen.add(c.question);
    return true;
  });
  forks.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const cases = forks.map((c, i) => ({ id: `k${String(i + 1).padStart(3, "0")}`, kind: "arch", ...c }));
  writeJson(out, cases);
  const offRec = cases.filter((c) => c.recommended >= 0 && c.recommended !== c.pick).length;
  console.log(`Gathered ${cases.length} forks (${offRec} where Luka did not take the recommended option) into ${out}`);
}

// ---- model runs -------------------------------------------------------------------------------

async function brainAppendFile(brainDir, repoDir, tmp) {
  const core = fs.readFileSync(path.join(brainDir, "generated", "claude", "system-append.md"), "utf8");
  const killed = formatKilledIdeas(await readRepoKilledIdeas(repoDir));
  const file = path.join(tmp, "brain-append.md");
  fs.writeFileSync(file, killed ? `${core}\n\n${killed}\n` : core);
  return file;
}

async function askClaude(prompt, appendFile, model) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "replay-"));
  const args = ["-p", prompt, "--model", model, "--output-format", "text", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--setting-sources", ""];
  if (appendFile) args.push("--append-system-prompt-file", appendFile);
  const env = { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" };
  try {
    const { stdout } = await run("claude", args, { cwd, env, encoding: "utf8", timeout: 600000, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

async function answerAll(cases, seed, appendFile, model, batch) {
  const answers = {};
  await Promise.all(
    chunks(cases, batch).map(async (part, i) => {
      const reply = await askClaude(buildReplayPrompt(part, `${seed}:${i}`), appendFile, model);
      Object.assign(answers, parseReplayReply(reply, part, `${seed}:${i}`));
    })
  );
  return answers;
}

async function probe(f) {
  const cases = loadCases(need(f, "cases"));
  const out = need(f, "out");
  const runs = Number(f.runs ?? 3);
  const model = String(f.model ?? "sonnet");
  const misses = Object.fromEntries(cases.map((c) => [c.id, { tries: 0, misses: 0, picks: [] }]));
  for (let r = 0; r < runs; r++) {
    const answers = await answerAll(cases, `probe-${r}`, null, model, Number(f.batch ?? 25));
    for (const c of cases) {
      const a = answers[c.id];
      misses[c.id].tries++;
      misses[c.id].picks.push(a?.pick ?? null);
      if (a?.pick !== c.pick) misses[c.id].misses++;
    }
    console.log(`probe run ${r + 1}/${runs}: ${cases.filter((c) => answers[c.id]?.pick === c.pick).length}/${cases.length} matched with no brain`);
  }
  writeJson(out, misses);
  console.log(`Hard (missed at least once): ${Object.values(misses).filter((m) => m.misses > 0).length}/${cases.length} -> ${out}`);
}

async function replay(f) {
  const cases = loadCases(need(f, "cases"));
  const out = need(f, "out");
  const brainDir = path.resolve(String(f.brain ?? process.env.BRAIN_DIR ?? path.join(home, "luka-brain")));
  const repoDir = path.resolve(String(f.repo ?? process.cwd()));
  const model = String(f.model ?? "sonnet");
  const seed = String(f.seed ?? new Date().toISOString().slice(0, 10));
  fs.mkdirSync(out, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "replay-brain-"));
  try {
    const appendFile = await brainAppendFile(brainDir, repoDir, tmp);
    const batch = Number(f.batch ?? 10);
    const [brain, none] = await Promise.all([
      answerAll(cases, `${seed}:brain`, appendFile, model, batch),
      answerAll(cases, `${seed}:none`, null, model, batch)
    ]);
    writeJson(path.join(out, "answers.json"), { seed, model, at: new Date().toISOString(), brain, none });
    writeJson(path.join(out, "cards.json"), shuffledCards(cases, seed));
    writeJson(path.join(out, "cases.json"), cases);
    const exact = (arm) => cases.filter((c) => arm[c.id]?.pick === c.pick).length;
    console.log(`Answers written to ${out}. Exact match on Luka's old pick: brain ${exact(brain)}/${cases.length}, none ${exact(none)}/${cases.length}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Blind cards in a seeded order, so the case kind gives nothing away either. */
function shuffledCards(cases, seed) {
  const order = seededPermutation(cases.length, `${seed}:order`);
  return gradingCards(order.map((i) => cases[i].id), `${seed}:cards`);
}

// ---- blind grading ----------------------------------------------------------------------------

const CARD_LABELS = { both: "Both match my call", a: "Only A", b: "Only B", neither: "Neither" };

function answerText(c, a) {
  if (!a || a.pick == null) return "(no valid answer)";
  return `${c.options[a.pick].label}${a.why ? `. ${a.why}` : ""}`;
}

function cardFor(c, card, answers, index) {
  const arm = (name) => (name === "brain" ? answers.brain : answers.none)[c.id];
  // Card text does not keep line breaks, so each arm's answer sits under its option.
  return {
    id: c.id,
    question: `[${index}] ${c.question} (Options: ${c.options.map((o) => o.label).join(" / ")})`,
    multiSelect: false,
    options: [
      { label: CARD_LABELS.both, reason: "A and B both match the call you would make." },
      { label: CARD_LABELS.a, reason: `A: ${answerText(c, arm(card.a))}` },
      { label: CARD_LABELS.b, reason: `B: ${answerText(c, arm(card.b))}` },
      { label: CARD_LABELS.neither, reason: "Neither matches your call." }
    ]
  };
}

function cards(f) {
  const dir = need(f, "run");
  const cases = readJson(path.join(dir, "cases.json"));
  const answers = readJson(path.join(dir, "answers.json"));
  const all = readJson(path.join(dir, "cards.json"));
  const from = Number(f.from ?? 0);
  const count = Number(f.count ?? 10);
  const byId = new Map(cases.map((c) => [c.id, c]));
  const batch = all.slice(from, from + count).map((card, k) => cardFor(byId.get(card.caseId), card, answers, from + k + 1));
  console.log(JSON.stringify(batch, null, 2));
}

function grade(f) {
  const dir = need(f, "run");
  const text = fs.readFileSync(need(f, "answers"), "utf8");
  const all = readJson(path.join(dir, "cards.json"));
  const at = new Date().toISOString();
  const file = path.join(dir, "grades.jsonl");
  const have = new Set(
    fs.existsSync(file)
      ? fs
          .readFileSync(file, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l).caseId)
      : []
  );
  const reverse = Object.fromEntries(Object.entries(CARD_LABELS).map(([k, v]) => [v, k]));
  let added = 0;
  for (const { question, answer } of parseHubAnswers(text)) {
    const index = Number(/^\[(\d+)\]/.exec(question)?.[1] ?? 0);
    const card = all[index - 1];
    const key = reverse[answer.trim()];
    if (!card || !key || have.has(card.caseId)) continue;
    fs.appendFileSync(file, `${JSON.stringify(gradeFromCard(card, key, at))}\n`);
    have.add(card.caseId);
    added++;
  }
  console.log(`Added ${added} grades (${have.size}/${all.length} graded) to ${file}`);
}

function readGrades(dir) {
  const file = path.join(dir, "grades.jsonl");
  return fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
}

function score(f) {
  const dir = need(f, "run");
  const grades = readGrades(dir);
  const cases = readJson(path.join(dir, "cases.json"));
  const s = scoreReplay(grades);
  const pct = (x) => `${Math.round(x * 1000) / 10}%`;
  const byKind = ["ux", "arch", "killed"].map((kind) => {
    const ids = new Set(cases.filter((c) => c.kind === kind).map((c) => c.id));
    const k = scoreReplay(grades.filter((g) => ids.has(g.caseId)));
    return `| ${kind} | ${k.n} | ${pct(k.brainRate)} | ${pct(k.noneRate)} |`;
  });
  const md = [
    `# Decision Replay score`,
    ``,
    `- Graded: ${s.n} of ${cases.length} cases (blind, by Luka)`,
    `- With brain: ${s.brainHits}/${s.n} (${pct(s.brainRate)}). No brain: ${s.noneHits}/${s.n} (${pct(s.noneRate)})`,
    `- Pairs: both ${s.bothHit}, only brain ${s.onlyBrain}, only no-brain ${s.onlyNone}, neither ${s.neither}`,
    `- Exact two-sided McNemar: p = ${s.mcnemarP.toPrecision(3)} (b = ${s.onlyBrain}, c = ${s.onlyNone})`,
    `- Paired t-test: mean difference ${s.tTest.meanDiff.toFixed(3)}, t = ${Number.isFinite(s.tTest.t) ? s.tTest.t.toFixed(2) : s.tTest.t}, df = ${s.tTest.df}, p = ${s.tTest.p.toPrecision(3)}`,
    ``,
    `| Kind | Cases | With brain | No brain |`,
    `|---|---|---|---|`,
    ...byKind,
    ``
  ].join("\n");
  fs.writeFileSync(path.join(dir, "score.md"), md);
  console.log(md);
}

export async function replayCommand(argv) {
  const [step, ...rest] = argv;
  const f = flags(rest);
  if (step === "gather") return gather(f);
  if (step === "probe") return probe(f);
  if (step === "run") return replay(f);
  if (step === "cards") return cards(f);
  if (step === "grade") return grade(f);
  if (step === "score") return score(f);
  throw new Error(`Unknown replay step "${step}". Use gather, probe, run, cards, grade or score.`);
}
