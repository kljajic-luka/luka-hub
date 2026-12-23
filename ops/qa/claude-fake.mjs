#!/usr/bin/env node
/* global Buffer, console */
/**
 * Stateful fake `claude` CLI for PR 13 browser QA checks: proves `--version`, `--help`,
 * NDJSON stdin image delivery (`--input-format stream-json`), zero base64 in argv/logs,
 * and `--resume` without re-sending pictures.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { streamFilesForTouch, streamFilesInWords } from "./filesInWords.mjs";
import { streamFilesWhileWorking } from "./filesWhileWorking.mjs";
import { writeLivePictures } from "./live-pictures.mjs";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("2.1.340 (Claude Code)");
  process.exit(0);
}
if (args.includes("--help")) {
  console.log("Usage: claude [options]\n  --input-format <f>\n  --output-format <f>");
  process.exit(0);
}

let rawStdin = "";
if (args.includes("--input-format")) {
  for await (const chunk of process.stdin) {
    rawStdin += Buffer.from(chunk).toString("utf8");
  }
}

let content = [];
if (rawStdin.trim()) {
  try {
    const parsed = JSON.parse(rawStdin.trim().split("\n").pop() || "{}");
    if (Array.isArray(parsed?.message?.content)) {
      content = parsed.message.content;
    }
  } catch {
    content = [];
  }
}

const images = content.filter((block) => block?.type === "image");
const imageTypes = images.map((block) => String(block?.source?.media_type ?? "unknown"));
const firstText =
  content.find((block) => block?.type === "text")?.text ??
  args[args.length - 1] ??
  "";
const resumeIndex = args.indexOf("--resume");
const hasResume = resumeIndex >= 0 && Boolean(args[resumeIndex + 1]);

const logFile =
  process.env.CLAUDE_FAKE_LOG ||
  (process.env.CLAUDE_CONFIG_DIR
    ? path.join(path.dirname(process.env.CLAUDE_CONFIG_DIR), "claude-fake-calls.json")
    : "");
if (logFile) {
  const existing = fs.existsSync(logFile)
    ? JSON.parse(fs.readFileSync(logFile, "utf8"))
    : [];
  existing.push({
    args,
    imageCount: images.length,
    imageTypes,
    firstText,
    hasResume
  });
  fs.writeFileSync(logFile, `${JSON.stringify(existing, null, 2)}\n`);
}

/**
 * `qa-reply-files` in a message (ADR 0082): writes a 106-file handoff into the run's outputs
 * folder, 50 names of which sort before the page the reply opens with, and links to it in every
 * way a reply does. `qa-reply-files 520` writes that many files instead.
 */
function writeHandoff(dir, total) {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const zip = Buffer.from("504b0506000000000000000000000000000000000000", "hex");
  const page = (name) => `<!doctype html><title>${name}</title><h1>${name}</h1>`;
  const some = (n, name) => Array.from({ length: n }, (_, i) => name(i + 1));
  const files = [
    "Start-Here.html", "Handoff.zip", "Overview.md", "Overnight.html",
    ...["RESET.md", "SESSIONS.md", "RUNBOOK.md", "notes.txt"].map((name) => `Plan/${name}`),
    ...some(7, (i) => `Plan/decision-${i}.md`), ...some(8, (i) => `Plan/briefs/brief-${i}.md`),
    ...some(20, (i) => `Plan/sessions/S${i}.md`), ...some(18, (i) => `Plan/studies/study-${i}.html`),
    ...some(36, (i) => `Plan/captures/home ${i}.png`), ...some(9, (i) => `Plan/clips/clip-${i}.mp4`),
    ...some(Math.max(0, total - 106), (i) => `Extra/file-${i}.txt`)
  ];
  for (const rel of files) {
    const abs = path.join(dir, rel);
    const name = path.basename(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, /\.png$/.test(rel) ? png : /\.zip$/.test(rel) ? zip : /\.html$/.test(rel) ? page(name) : `# ${name}\n\nBody of ${rel}.\n`);
  }
  const link = (label, rel) => `[${label}](file://${encodeURI(path.join(dir, rel))})`;
  return [
    "**Your handoff is ready.**",
    `${link("**Open the handoff**", "Start-Here.html")} · ${link("Download the package", "Handoff.zip")}`,
    [
      `- ${link("Reset prompt", "Plan/RESET.md")}`,
      `- ${link("First session", "Plan/sessions/S1.md")}`,
      `- ${link("Full sequence", "Plan/SESSIONS.md")}`,
      `- ${link("Merge rules", "Plan/RUNBOOK.md")}`,
      `- [Home at night](<${path.join(dir, "Plan/captures/home 12.png")}>)`,
      `- [Clip](.hub/runs/${path.basename(path.dirname(dir))}/outputs/Plan/clips/clip-2.mp4)`,
      `- \`${path.join(dir, "Plan/studies/study-3.html")}\``
    ].join("\n")
  ].join("\n\n");
}

// A text turn carries its request in the arguments, a picture turn in stdin.
const asked = [firstText, ...args].join("\n");
const wantsFiles = [...asked.matchAll(/\bqa-reply-files\b(?: (\d+))?/g)].at(-1);
// `qa-live-pictures <rounds>`: three pictures written over and over while the run works.
const wantsPictures = [...asked.matchAll(/\bqa-live-pictures (\d+)/g)].at(-1);
const outputsDir = /save them inside: (.+)/.exec(asked)?.[1]?.trim();

const working = [...asked.matchAll(/\bqa-files-while-working (done|stopped|failed|document)/g)].at(-1)?.[1];
const reply = working && outputsDir
  ? await streamFilesWhileWorking(outputsDir, working)
  : /\bqa-files-touch\b/.test(asked) && outputsDir
  ? await streamFilesForTouch(outputsDir)
  : /\bqa-files-in-words\b/.test(asked) && outputsDir
  ? await streamFilesInWords(outputsDir)
  : wantsPictures && outputsDir
  ? await writeLivePictures(outputsDir, Number(wantsPictures[1]), path.join(path.dirname(logFile), "live-pictures.json"))
  : wantsFiles && outputsDir
  ? writeHandoff(outputsDir, Number(wantsFiles[1] ?? 106))
  : images.length > 0
    ? `I saw ${images.length} picture${images.length === 1 ? "" : "s"} (${imageTypes.join(", ")}) natively over stdin.`
    : hasResume
      ? `Resumed session ${args[resumeIndex + 1]} with 0 pictures re-sent.`
      : "Received text turn with 0 pictures.";

console.log(
  JSON.stringify({
    type: "system",
    subtype: "init",
    session_id: "qa-claude-sess-1",
    claude_code_version: "2.1.340",
    model: "claude-opus-5-5"
  })
);
console.log(
  JSON.stringify({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text: reply }]
    }
  })
);
console.log(
  JSON.stringify({
    type: "result",
    subtype: "success",
    session_id: "qa-claude-sess-1",
    is_error: false
  })
);
