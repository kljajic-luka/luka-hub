/* global process */
/**
 * The speech models Sotto's bake-off can run (ADR 0083, slice 01). Each one is opened once,
 * the way the key would hold it, and then reads many takes.
 *
 * A model is `{ id, label, missing(), open() }`. `open()` resolves to
 * `{ transcribe(wavBuffer, wavPath) -> text, pid(), close() }`. Lesson of 2026-12-11: measure
 * with the exact binary and flags that will ship, so the whisper rows go through the hub's own
 * transcriber class instead of a second copy of its flags.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** A sentence in the hub's own hint style that carries the name, for the rows that may use a hint. */
export const NAME_HINT = "Sotto, make this tighter. Sotto, look this up.";

async function hubWhisper({ modelFile, nameHint }) {
  const { loadConfig } = await import("../../apps/server/dist/config.js");
  const { WhisperServerTranscriber } = await import("../../apps/server/dist/transcribe.js");
  const config = loadConfig(os.tmpdir());
  const modelPath = path.join(path.dirname(config.whisperModel), modelFile);
  let child;
  const transcriber = new WhisperServerTranscriber({
    bin: config.whisperBin,
    modelPath,
    vadModelPath: config.whisperVadModel,
    language: config.whisperLanguage,
    socketPath: path.join(os.tmpdir(), `sotto-bakeoff-${process.pid}-${modelFile}.sock`),
    prompt: nameHint ? `${config.whisperPrompt} ${NAME_HINT}` : config.whisperPrompt,
    idleMs: 0,
    spawnFn: (...args) => (child = spawn(...args))
  });
  await transcriber.warm();
  return {
    transcribe: async (wav) => (await transcriber.transcribe(wav)).text,
    pid: () => child?.pid,
    close: () => transcriber.close()
  };
}

function whisperModel(id, label, modelFile, nameHint) {
  const file = path.join(os.homedir(), ".local", "share", "whisper", modelFile);
  return {
    id,
    label,
    missing: () => (fs.existsSync(file) ? null : `${file} is not on this Mac`),
    open: () => hubWhisper({ modelFile, nameHint })
  };
}

export const MODELS = [
  whisperModel("whisper-medium-en", "Whisper medium.en (the hub today)", "ggml-medium.en.bin", false),
  whisperModel("whisper-medium-en-hint", "Whisper medium.en + name hint", "ggml-medium.en.bin", true),
  whisperModel("whisper-turbo", "Whisper large-v3-turbo", "ggml-large-v3-turbo.bin", false),
  whisperModel("whisper-turbo-hint", "Whisper large-v3-turbo + name hint", "ggml-large-v3-turbo.bin", true)
];
