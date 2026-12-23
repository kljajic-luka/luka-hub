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
import { fileURLToPath } from "node:url";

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

/**
 * The model the key ships with, through Sotto's own binary (`apps/sotto`): the same code,
 * model and settings as a real take. One process, model held open, one path in and one line out.
 */
/** The Sotto build the bake-off measures: this checkout's release build, else the installed app. */
export function sottoBinary() {
  const built = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "sotto", ".build", "release", "Sotto");
  return [built, "/Applications/Sotto.app/Contents/MacOS/Sotto"].find((file) => fs.existsSync(file));
}

function sottoApp({ id = "sotto-parakeet-ultra", label = "Parakeet Ultra (what the key runs)", args = [] } = {}) {
  const bin = sottoBinary();
  return {
    id,
    label,
    missing: () => (bin ? null : "Sotto is not built: node ops/build-sotto-app.mjs"),
    open: () =>
      new Promise((resolve, reject) => {
        const child = spawn(bin, ["--serve", ...args], { stdio: ["pipe", "pipe", "ignore"] });
        const waiting = [];
        let buffer = "";
        let ready = false;
        child.once("error", reject);
        child.once("exit", (code) => {
          const error = new Error(`Sotto stopped (code ${code ?? "?"})`);
          if (!ready) reject(error);
          for (const w of waiting.splice(0)) w.reject(error);
        });
        child.stdout.on("data", (chunk) => {
          buffer += chunk.toString("utf8");
          for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
            const line = JSON.parse(buffer.slice(0, at));
            buffer = buffer.slice(at + 1);
            if (!ready) {
              if (!line.ready) return reject(new Error(line.error ?? "Sotto did not start"));
              ready = true;
              resolve({
                transcribe: (_wav, file) =>
                  new Promise((done, fail) => {
                    waiting.push({ resolve: done, reject: fail });
                    child.stdin.write(`${file}\n`);
                  }),
                pid: () => child.pid,
                close: () => child.stdin.end()
              });
            } else {
              const next = waiting.shift();
              if (line.error) next?.reject(new Error(line.error));
              else next?.resolve(line.text);
            }
          }
        });
      })
  };
}

export const MODELS = [
  sottoApp(),
  // The same binary with the word nudge off, to see what the nudge changes on the same takes.
  sottoApp({ id: "sotto-parakeet-ultra-no-words", label: "Parakeet Ultra, no word nudge", args: ["--words", ""] }),
  whisperModel("whisper-medium-en", "Whisper medium.en (the hub today)", "ggml-medium.en.bin", false),
  whisperModel("whisper-medium-en-hint", "Whisper medium.en + name hint", "ggml-medium.en.bin", true),
  whisperModel("whisper-turbo", "Whisper large-v3-turbo", "ggml-large-v3-turbo.bin", false),
  whisperModel("whisper-turbo-hint", "Whisper large-v3-turbo + name hint", "ggml-large-v3-turbo.bin", true)
];
