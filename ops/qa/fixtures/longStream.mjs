/**
 * A long agy replay stream (ADR 0048 C2/C3): prose deltas with a tool call now and then,
 * spaced by `{"replay":{"sleep":ms}}` lines that `agy-replay.mjs` waits on and never prints.
 *
 *   writeLongStream(file, { seconds: 120, wordsPerSecond: 30 })
 */
import fs from "node:fs";

const WORDS = (
  "The cache key hashes the whole repository so any commit invalidates it and every run starts cold. " +
  "Hashing only the lockfile keeps the key stable until a dependency changes, and the restore keys still give a partial hit. " +
  "Tests and lint pass after the change, and the next run should restore the cache in a few seconds. "
).split(" ").filter(Boolean);

/**
 * `edits` makes every third tool an edit of a new file and every fifth a thinking step, so
 * rows above the prose (edit chips, the thought row) keep growing: what `stream-shift` needs.
 * `leadMs` keeps the model silent that long before the first word.
 */
export function longStreamLines({ seconds = 120, wordsPerSecond = 30, chunkWords = 3, toolEvery = 40, edits = false, leadMs = 0 } = {}) {
  const conv = "conv-long-1";
  const lines = [
    { replay: { everyTurn: true } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } }
  ];
  // A silent start: what Calm UI's wait is measured on (the ribbed line shows at 3 s).
  if (leadMs > 0) lines.push({ replay: { sleep: leadMs } });
  const chunks = Math.round((seconds * wordsPerSecond) / chunkWords);
  const gap = Math.round((chunkWords / wordsPerSecond) * 1000);
  let step = 1;
  let w = 0;
  let text = "";
  for (let i = 0; i < chunks; i += 1) {
    if (i > 0 && i % toolEvery === 0) {
      const n = i / toolEvery;
      step += 1;
      if (edits && n % 5 === 0) {
        lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: step, state: "ACTIVE", step_type: "thinking", thinking_delta: `Checking module ${n} against the cache key before the next edit.` } });
      } else {
        const tool = edits && n % 3 === 0 ? "write_to_file" : "read_file";
        const p = tool === "write_to_file" ? { TargetFile: `src/feature/module-${n}.ts` } : { Path: `src/module${i}.ts` };
        lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: step, state: "ACTIVE", step_type: "tool", tool_name: tool, tool_info: { name: tool, parameters: p } } });
        lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: step, state: "DONE", step_type: "tool", tool_name: tool, tool_info: { name: tool, parameters: p, output: "12 lines" }, duration_seconds: 0.1 } });
      }
      step += 1;
    }
    let delta = "";
    for (let k = 0; k < chunkWords; k += 1) {
      delta += `${WORDS[w % WORDS.length]} `;
      w += 1;
    }
    // A paragraph break every ~60 words, so the text has many blocks.
    if (i % 20 === 19) delta += "\n\n";
    text += delta;
    lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: step, state: "ACTIVE", step_type: "agent_response", text_delta: delta } });
    // agy-replay already waits 15 ms after every printed line.
    lines.push({ replay: { sleep: Math.max(0, gap - 15) } });
  }
  lines.push({ event: "result", result: { conversation_id: conv, status: "SUCCESS", response: text, duration_seconds: seconds, num_turns: 1, usage: { input_tokens: 1000, output_tokens: w, total_tokens: 1000 + w } } });
  return lines;
}

export function writeLongStream(file, opts) {
  fs.writeFileSync(file, `${longStreamLines(opts).map((l) => JSON.stringify(l)).join("\n")}\n`);
  return file;
}

/** A Markdown-heavy answer (heading, list, code, table) for mid-stream gallery shots. */
export const MARKDOWN_ANSWER = [
  "## Why the cache misses",
  "The cache key hashes the **whole repository**, so any commit changes it and every run starts cold.",
  "- `actions/cache` restores nothing when the key is new\n- the restore keys never match a partial prefix\n- the install step then takes 2m 40s",
  "```yaml\n- uses: actions/cache@v4\n  with:\n    path: ~/.npm\n    key: npm-${{ hashFiles('package-lock.json') }}\n    restore-keys: npm-\n```",
  "| Run | Before | After |\n|---|---|---|\n| Cold | 2m 40s | 2m 38s |\n| Warm | 2m 40s | 0m 21s |",
  "Hashing only the lockfile keeps the key stable until a dependency changes, and the restore keys still give a partial hit when it does. Tests and lint pass after the change."
].join("\n\n");

/** Streams MARKDOWN_ANSWER a few characters at a time over `seconds`, on every turn. */
export function writeMarkdownStream(file, { seconds = 30 } = {}) {
  const conv = "conv-md-1";
  const text = MARKDOWN_ANSWER;
  const lines = [
    { replay: { everyTurn: true } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } }
  ];
  const size = 6;
  const chunks = Math.ceil(text.length / size);
  const gap = Math.max(0, Math.round((seconds * 1000) / chunks) - 15);
  for (let i = 0; i < text.length; i += size) {
    lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: text.slice(i, i + size) } });
    lines.push({ replay: { sleep: gap } });
  }
  lines.push({ event: "result", result: { conversation_id: conv, status: "SUCCESS", response: text, duration_seconds: seconds, num_turns: 1, usage: { input_tokens: 1000, output_tokens: 400, total_tokens: 1400 } } });
  fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
  return file;
}

/**
 * Session 11b (ADR 0073 F04, audit S07): long paragraphs, words split across deltas, a code
 * fence whose language arrives as "```y" then "aml", and a last word with no space after it.
 */
export const READING_ANSWER = [
  Array.from({ length: 4 }, () => WORDS.join(" ")).join(" "),
  "```yaml\n- uses: actions/cache@v4\n  with:\n    path: ~/.npm\n    key: npm-${{ hashFiles('package-lock.json') }}\n```",
  Array.from({ length: 3 }, () => WORDS.join(" ")).join(" ") + " The final fragment arrives without a trailing space, so it must still be flushed at the end of the stream"
].join("\n\n");

/** Uneven deltas (5, 7, 3, 9, 4 characters), with a cut forced right after "```y". */
export function readingStreamChunks(text = READING_ANSWER) {
  const fence = text.indexOf("```y") + 4;
  const sizes = [5, 7, 3, 9, 4];
  const chunks = [];
  for (const [from, to] of [[0, fence], [fence, text.length]]) {
    for (let i = from, k = 0; i < to; k += 1) {
      const next = Math.min(to, i + sizes[k % sizes.length]);
      chunks.push(text.slice(i, next));
      i = next;
    }
  }
  return chunks;
}

/** `fenceHoldMs` pauses right after "```y", so a recording at a few frames a second can show the label. */
export function writeReadingStream(file, { seconds = 24, leadMs = 0, fenceHoldMs = 0 } = {}) {
  const conv = "conv-reading-1";
  const chunks = readingStreamChunks();
  const gap = Math.max(0, Math.round((seconds * 1000) / chunks.length) - 15);
  const lines = [
    { replay: { everyTurn: true } },
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } }
  ];
  if (leadMs > 0) lines.push({ replay: { sleep: leadMs } });
  for (const delta of chunks) {
    lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: delta } });
    lines.push({ replay: { sleep: gap + (delta.endsWith("`y") ? fenceHoldMs : 0) } });
  }
  lines.push({ event: "result", result: { conversation_id: conv, status: "SUCCESS", response: READING_ANSWER, duration_seconds: seconds, num_turns: 1, usage: { input_tokens: 1000, output_tokens: 600, total_tokens: 1600 } } });
  fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
  return file;
}
