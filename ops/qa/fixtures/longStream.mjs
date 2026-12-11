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

export function longStreamLines({ seconds = 120, wordsPerSecond = 30, chunkWords = 3, toolEvery = 40 } = {}) {
  const conv = "conv-long-1";
  const lines = [
    { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
    { event: "step_update", step_update: { conversation_id: conv, step_index: 0, state: "DONE", step_type: "user_input" } }
  ];
  const chunks = Math.round((seconds * wordsPerSecond) / chunkWords);
  const gap = Math.round((chunkWords / wordsPerSecond) * 1000);
  let step = 1;
  let w = 0;
  let text = "";
  for (let i = 0; i < chunks; i += 1) {
    if (i > 0 && i % toolEvery === 0) {
      step += 1;
      const p = { Path: `src/module${i}.ts` };
      lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: step, state: "ACTIVE", step_type: "tool", tool_name: "read_file", tool_info: { name: "read_file", parameters: p } } });
      lines.push({ event: "step_update", step_update: { conversation_id: conv, step_index: step, state: "DONE", step_type: "tool", tool_name: "read_file", tool_info: { name: "read_file", parameters: p, output: "12 lines" }, duration_seconds: 0.1 } });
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
