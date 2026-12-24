#!/usr/bin/env node
/* global console */
/**
 * Tests Sotto's iPhone app in a simulator of its own (ADR 0086, slice 13).
 *
 *   node apps/sotto/ios/sim.mjs                     the unit tests and every UI test
 *   node apps/sotto/ios/sim.mjs --only PhoneUITests/test02_aHeldTakeLandsAtTheCursor
 *   node apps/sotto/ios/sim.mjs --appearance dark --out /tmp/shots
 *   node apps/sotto/ios/sim.mjs --keep              leaves the simulator, to look around; --device UDID uses it again
 *
 * A simulator hears nothing. A synthetic voice (`say`, made-up sentences) stands in for the
 * microphone and takes the real way from there: recorder, shared files, keyboard, speech model,
 * text field. The speech model is copied from this Mac (--model), so nothing is downloaded.
 * It never touches a real iPhone and needs no signing team.
 *
 * Takes with a direction go to `standin.mjs`: the hub's real relay on this Mac, with made-up answers.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = "dev.lukakljajic.sotto.phone";
/** Made up. `thursday` holds something taken back, `long` is about half a minute. `ask` and
 * `only` are directions, by voices whose "Sotto" the speech model writes as the name. */
const VOICES = {
  late: "Running ten minutes late, start without me.",
  thursday: "Let us meet on Thursday, actually Friday.",
  long: "The garden needs water twice a week in summer. The tomatoes stand by the wall, and the beans climb along the fence. Please close the small gate, because the neighbour's dog likes to visit. The key for the shed hangs behind the door. On Sunday we can pick the first plums, and then I will bake a cake for everyone. Bring a basket and an old shirt, it gets messy. If it rains, we stay inside and play cards until it stops.",
  ask: ["Tessa", "The tram was late and I missed the start of the play. Sotto make this friendlier."],
  only: ["Karen", "Sotto make this shorter."],
  // For the Ask button, which needs no name.
  shorter: "Make this shorter.",
  list: ["Karen", "Turn this into a list."],
  serbian: ["Moira", "Put this in Serbian."],
};

function parse(argv) {
  const o = { only: [], derived: path.join(os.tmpdir(), "sotto-phone-dd"), model: path.join(os.homedir(), "Library/Application Support/FluidAudio/Models/parakeet-ultra"), appearance: "light" };
  for (let i = 0; i < argv.length; i += 1) {
    const next = () => argv[(i += 1)];
    const a = argv[i];
    if (a === "--only") o.only.push(next());
    else if (a === "--out") o.out = path.resolve(next());
    else if (a === "--derived") o.derived = path.resolve(next());
    else if (a === "--device") o.device = next();
    else if (a === "--model") o.model = path.resolve(next());
    else if (a === "--appearance") o.appearance = next();
    else if (a === "--content-size") o.contentSize = next();
    else if (a === "--keep") o.keep = true;
    else throw new Error(`Unknown option ${a}`);
  }
  return o;
}

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 ** 2, ...opts });
const sim = (...args) => sh("xcrun", ["simctl", ...args]).trim();

function xcodebuild(args, log, env = {}) {
  const file = fs.openSync(log, "w");
  const run = spawnSync("xcodebuild", ["-project", "SottoPhone.xcodeproj", "-scheme", "SottoPhone", ...args], { cwd: HERE, stdio: ["ignore", file, file], env: { ...process.env, ...env } });
  fs.closeSync(file);
  return run.status;
}

function main() {
  const o = parse(process.argv.slice(2));
  const out = o.out ?? fs.mkdtempSync(path.join(os.tmpdir(), "sotto-phone-"));
  fs.mkdirSync(out, { recursive: true });
  if (!fs.existsSync(path.join(o.model, "Encoder.mlmodelc"))) throw new Error("The speech model is not on this Mac. Name its folder with --model.");

  sh("xcodegen", ["generate", "--quiet"], { cwd: HERE });
  const log = path.join(out, "build.log");
  if (xcodebuild(["-configuration", "Debug", "-destination", "generic/platform=iOS Simulator", "-derivedDataPath", o.derived, "ARCHS=arm64", "build-for-testing"], log) !== 0) throw new Error(`The build failed: ${log}`);
  console.log("sotto-sim: built");

  const voices = path.join(out, "voices");
  fs.mkdirSync(voices, { recursive: true });
  for (const [name, said] of Object.entries(VOICES)) {
    const [voice, text] = Array.isArray(said) ? said : ["Samantha", said];
    sh("say", ["-v", voice, "-o", path.join(voices, `${name}.wav`), "--data-format=LEI16@16000", text]);
  }
  const standin = spawn(process.execPath, ["--experimental-transform-types", "--no-warnings", path.join(HERE, "standin.mjs")], { stdio: ["ignore", fs.openSync(path.join(out, "standin.log"), "w"), "inherit"] });

  const device = o.device ?? sim("create", `sotto-phone-${process.pid}`, "iPhone 17");
  let status = 1;
  try {
    spawnSync("xcrun", ["simctl", "boot", device]);
    sim("bootstatus", device, "-b");
    sim("ui", device, "appearance", o.appearance);
    sim("ui", device, "content_size", o.contentSize ?? "large");
    sim("install", device, path.join(o.derived, "Build/Products/Debug-iphonesimulator/Sotto.app"));
    sim("privacy", device, "grant", "microphone", APP);
    const group = sim("get_app_container", device, APP, "groups").split(/\s+/).find((part) => part.startsWith("/"));
    const models = path.join(group, "models");
    if (!fs.existsSync(path.join(models, "parakeet-ultra"))) {
      fs.mkdirSync(models, { recursive: true });
      sh("cp", ["-Rc", o.model, path.join(models, "parakeet-ultra")]);
    }
    console.log("sotto-sim: simulator ready");
    const result = path.join(out, "result.xcresult");
    fs.rmSync(result, { recursive: true, force: true });
    const only = o.only.map((name) => `-only-testing:${name.startsWith("PhoneParts") ? "SottoPhoneTests" : "SottoPhoneUITests"}/${name}`);
    const testLog = path.join(out, "test.log");
    status = xcodebuild(["-destination", `platform=iOS Simulator,id=${device}`, "-derivedDataPath", o.derived, "-resultBundlePath", result, "-parallel-testing-enabled", "NO", "test-without-building", ...only], testLog, { TEST_RUNNER_SOTTO_VOICES: voices }) ?? 1;
    for (const line of fs.readFileSync(testLog, "utf8").split("\n")) if (/^LANDED|error:|' (passed|failed) \(/.test(line)) console.log(line.slice(0, 400));
    pictures(result, out, o.appearance);
    times(path.join(group, "takes"));
  } finally {
    standin.kill();
    if (!o.device && !o.keep) {
      spawnSync("xcrun", ["simctl", "shutdown", device]);
      sim("delete", device);
    } else console.log(`sotto-sim: simulator kept, ${device}`);
  }
  console.log(`sotto-sim: ${status === 0 ? "passed" : "FAILED"}, pictures and logs in ${out}`);
  process.exitCode = status;
}

/** From the end of a take to its words in the field, by the takes' own rows. Numbers only. */
function times(folder) {
  if (!fs.existsSync(folder)) return;
  for (const name of fs.readdirSync(folder).filter((file) => file.endsWith(".json")).sort()) {
    const take = JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
    console.log(`sotto-sim: take of ${take.seconds.toFixed(1)} s, ${take.mode}, ${take.outcome}, ${take.landMs ?? "-"} ms, ${take.directions ? `answer after ${take.readyMs ?? "-"} ms, ` : ""}${take.words ?? 0} words${take.times ? ` ${JSON.stringify(take.times)}` : ""}${take.takenBack ? `, taken back in ${take.takeBackMs} ms` : ""}`);
  }
}

/** Every picture the tests took, named `<state>-<appearance>.png`. */
function pictures(result, out, appearance) {
  const raw = path.join(out, "raw");
  fs.rmSync(raw, { recursive: true, force: true });
  spawnSync("xcrun", ["xcresulttool", "export", "attachments", "--path", result, "--output-path", raw]);
  const manifest = path.join(raw, "manifest.json");
  if (!fs.existsSync(manifest)) return;
  for (const test of JSON.parse(fs.readFileSync(manifest, "utf8"))) {
    for (const file of test.attachments) {
      if (!file.exportedFileName.endsWith(".png")) continue;
      fs.copyFileSync(path.join(raw, file.exportedFileName), path.join(out, `${file.suggestedHumanReadableName.split("_")[0]}-${appearance}.png`));
    }
  }
}

main();
