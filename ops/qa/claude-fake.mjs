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

const reply =
  images.length > 0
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
