#!/usr/bin/env node
/* global process, console, setTimeout */
import { execFileSync } from "node:child_process";
import fs from "node:fs";

/**
 * Sanitized `agy` CLI replay for the QA kit (ADR 0032 slice 4).
 *
 * Uses the existing `AGY_BIN` seam so the throwaway hub can drive `AntigravityAdapter`
 * through `/api/chat/stream` without a real model or network call.
 *
 * - `--help` / `--version` / `models` answer what `AntigravityAdapter` probes.
 * - Turn 1 replays `AGY_REPLAY_FILE` (NDJSON). If the fixture ends without a `result`
 *   event, this exits 1 so the hub exercises mid-stream interruption + error recovery.
 * - Turn 2+ emits a clean `SUCCESS` completion so a follow-up or retry finishes cleanly,
 *   unless the fixture's first line is `{"replay":{"everyTurn":true}}` (gallery shots that
 *   send one prompt per shot to the same hub).
 */

const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("-h")) {
  console.log(
    [
      "agy replay (QA fixture)",
      "  -p, --prompt <text>         run one non-interactive prompt",
      "  --model <id>                model id",
      "  --effort <level>            thinking effort",
      "  --mode <mode>               plan | accept-edits",
      "  --dangerously-skip-permissions",
      "  --output-format <fmt>       text | json | stream-json",
      "  --input-format <fmt>        text | stream-json",
      "  --conversation <id>         resume conversation",
      "  --add-dir <dir>             extra workspace dir"
    ].join("\n")
  );
  process.exit(0);
}

if (args.includes("--version")) {
  console.log("1.5.25");
  process.exit(0);
}

if (args[0] === "models") {
  console.log("gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)");
  process.exit(0);
}

if (args[0] === "usage") {
  console.log(JSON.stringify({ groups: [] }));
  process.exit(0);
}

if (!args.includes("-p") && !args.includes("--prompt")) {
  process.exit(0);
}

// Narrator / background ask calls use `--output-format json`; only `stream-json` turns advance the replay.
if (!args.includes("stream-json")) {
  console.log(JSON.stringify({ conversation_id: "conv-narrator", status: "SUCCESS", response: "Checking the streak helper.", usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } }));
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const step = (text_delta) =>
  console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: "conv-tidy", step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta } }));
const tidyStart = () => console.log(JSON.stringify({ event: "init", conversation_id: "conv-tidy", init: { model: "gemini-4-hydrogen", permission_mode: "plan" } }));
const tidyEnd = (response) =>
  console.log(JSON.stringify({ event: "result", result: { conversation_id: "conv-tidy", status: "SUCCESS", response, duration_seconds: 2, num_turns: 1, usage: { input_tokens: 900, output_tokens: 60, total_tokens: 960 } } }));
const rawMessage = (text) => text.slice(text.lastIndexOf("<raw_message>") + "<raw_message>".length, text.lastIndexOf("</raw_message>")).trim();
const prompt = args[args.findIndex((a) => a === "-p" || a === "--prompt") + 1] ?? "";

/**
 * Restructure (ADR 0061 decision 6): every sentence under a heading of its own, streamed a word
 * at a time. It has no trailer, and like the clean call it never advances the replay.
 */
if (prompt.includes("You reorganize a long message")) {
  const sentences = rawMessage(prompt).split(/(?<=[.!?])\s+/).filter(Boolean);
  const text = sentences.map((sentence, i) => `Point ${i + 1}:\n${sentence}`).join("\n\n");
  tidyStart();
  await sleep(2500);
  for (const word of text.match(/\S+\s*/g) ?? []) {
    step(word);
    await sleep(15);
  }
  tidyEnd(text);
  process.exit(0);
}

/**
 * Tidy up's clean call (ADR 0061): a rough clean-up of the message in code, streamed a word at
 * a time. Each sentence gets its own paragraph, as the model often does, so the tidied text
 * can need more lines than the raw one. It is a call beside the turns, so it never advances
 * the replay. A message about a "streak" also gets two questions, one that wants the practice
 * log in the cloud clashes with the sample project's ADR 0002, and a long one is streamed
 * without the pauses.
 */
if (prompt.includes("<<<TIDY_TRAILER>>>")) {
  const raw = rawMessage(prompt);
  const long = raw.split(/\s+/).length > 100;
  const questions = /\bstreak\b/i.test(raw)
    ? [
        { question: "Where should it show?", options: ["Home screen", "Settings"], default: 0 },
        { question: "Which sound?", options: ["Click", "Silent"], default: 1 }
      ]
    : [];
  const decided = /^(D\d+) \| ADR 0002 \|/m.exec(prompt)?.[1];
  const clashes = decided && /practice log to the cloud/i.test(raw) ? [{ said: "copy the practice log to the cloud", decision: decided }] : [];
  const words = raw.replace(/\b(um|uh|you know),?\s+/gi, "").replace(/\b(\w+)(\s+\1\b)+/gi, "$1").match(/\S+\s*/g) ?? [];
  const text = words
    .join("")
    .replace(/^\p{L}/u, (c) => c.toUpperCase())
    .replace(/([.!?])\s+(\p{L})/gu, (_, end, first) => `${end}\n\n${first.toUpperCase()}`);
  tidyStart();
  // Slow enough for XCTest, whose look at the screen can take two seconds: a wait before the
  // first word, after the first word of each new paragraph and before the last word.
  await sleep(2500);
  const out = text.match(/\S+\s*/g) ?? [];
  for (const [i, word] of out.entries()) {
    if (!long && i === out.length - 1 && out.length > 1) await sleep(4000);
    step(word);
    await sleep(long ? 15 : i > 0 && i < out.length - 1 && out[i - 1].endsWith("\n\n") ? 4000 : 150);
  }
  const trailer = `\n<<<TIDY_TRAILER>>>\n${JSON.stringify({ kind: "plan", ambition: "solid", refs: [], questions, clashes })}`;
  step(trailer);
  tidyEnd(text + trailer);
  process.exit(0);
}

/**
 * A turn with files (ADR 0064) arrives on stdin. The answer names what this process really got,
 * so a script can check the whole way from the tile to the agent. It never advances the replay.
 * `[wait 8s]` in his words keeps the turn running that long, and `[fail-once x]` ends the first
 * turn with the same `x` in an error.
 */
if (args.includes("--input-format")) {
  const sent = JSON.parse(fs.readFileSync(0, "utf8")).message.content[0].text;
  const files = [...sent.matchAll(/<attachment [^>]*name="([^"]*)"[^>]*delivery="([^"]*)"/g)].map((m) => `${m[1]} (${m[2]})`);
  tidyStart();
  step("Reading. ");
  await sleep(1000 * Number(/\[wait (\d+)s\]/.exec(sent)?.[1] ?? 1.5));
  const fails = /\[fail-once ([\w-]+)\]/.exec(sent)?.[1];
  const failed = `${process.env.AGY_REPLAY_STATE}.${fails}`;
  if (fails && !fs.existsSync(failed)) {
    fs.writeFileSync(failed, "");
    process.stderr.write("Stream interrupted before final result.\n");
    process.exit(1);
  }
  tidyEnd(`Reading. I got ${files.length} file${files.length === 1 ? "" : "s"}: ${files.join(", ")}.`);
  process.exit(0);
}

const stateFile = process.env.AGY_REPLAY_STATE;
let count = 0;
if (stateFile) {
  try {
    count = Number(JSON.parse(fs.readFileSync(stateFile, "utf8")).count ?? 0);
  } catch {
    count = 0;
  }
  count += 1;
  fs.writeFileSync(stateFile, JSON.stringify({ count }));
} else {
  count = 1;
}

const replayFile = process.env.AGY_REPLAY_FILE;

const replayLines = replayFile && fs.existsSync(replayFile) ? fs.readFileSync(replayFile, "utf8").split("\n").filter((l) => l.trim()) : [];
const everyTurn = /"everyTurn"\s*:\s*true/.test(replayLines[0] ?? "");

if (replayLines.length && (count === 1 || everyTurn)) {
  const lines = everyTurn ? replayLines.slice(1) : replayLines;
  let hasResult = false;
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed.event === "result") hasResult = true;
      // `{"replay":{"sleep":ms}}` paces a long fixture stream (ADR 0048 C2) and is never printed.
      if (parsed.replay && typeof parsed.replay.sleep === "number") {
        await sleep(parsed.replay.sleep);
        continue;
      }
      // `{"replay":{"run":"sh"}}` edits the turn's checkout for real, like an agent's shell (ADR 0058).
      if (parsed.replay && typeof parsed.replay.run === "string") {
        execFileSync("/bin/sh", ["-ec", parsed.replay.run], { stdio: "ignore" });
        continue;
      }
    } catch {
      // Ignore malformed lines; pass through as raw.
    }
    process.stdout.write(`${line}\n`);
    await sleep(15);
  }
  if (!hasResult) {
    process.stderr.write("Stream interrupted before final result.\n");
    process.exit(1);
  }
  process.exit(0);
}

const convId = "conv-replay-1";
const doneLines = [
  JSON.stringify({ event: "init", conversation_id: convId, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } }),
  JSON.stringify({ event: "step_update", step_update: { conversation_id: convId, step_index: 0, state: "DONE", step_type: "user_input" } }),
  JSON.stringify({
    event: "step_update",
    step_update: {
      conversation_id: convId,
      step_index: 1,
      state: "DONE",
      step_type: "agent_response",
      text_delta: "Recovered cleanly on the follow-up turn.",
      usage: { input_tokens: 900, output_tokens: 24, thinking_tokens: 8, cache_read_tokens: 1200, total_tokens: 924 }
    }
  }),
  JSON.stringify({
    event: "result",
    result: {
      conversation_id: convId,
      status: "SUCCESS",
      response: "Recovered cleanly on the follow-up turn.",
      duration_seconds: 0.4,
      num_turns: 1,
      usage: { input_tokens: 900, output_tokens: 24, thinking_tokens: 8, cache_read_tokens: 1200, total_tokens: 924 }
    }
  })
];
for (const line of doneLines) {
  process.stdout.write(`${line}\n`);
  await sleep(10);
}
