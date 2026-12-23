#!/usr/bin/env node
/* global console, fetch, setTimeout, clearTimeout */
/**
 * Runs the iPhone app's simulator checks against a throwaway QA hub (ADR 0048 F4/F5).
 *
 *   node ops/qa/iphone-sim.mjs                       every UI test
 *   node ops/qa/iphone-sim.mjs --only ComposerUITests/test04_twentyKeyboardCyclesKeepTheThreadOnTheBar
 *   node ops/qa/iphone-sim.mjs --calm idle --appearance dark   legacy, idle, active or attention (ADR 0066, 0075)
 *   node ops/qa/iphone-sim.mjs --calm idle --only NavUITests/testNativeDestinations   one test on a fixture
 *   node ops/qa/iphone-sim.mjs --calm idle --boundary   the real 9:59 and 10:00 return, about 21 minutes
 *   node ops/qa/iphone-sim.mjs --unit                the unit tests only (no hub)
 *   node ops/qa/iphone-sim.mjs --claude-fake         pictures to a fake Claude (ADR 0064, PR 13)
 *   node ops/qa/iphone-sim.mjs --codex-fake          pictures to a fake Codex (ADR 0064, PR 14)
 *   node ops/qa/iphone-sim.mjs --agy-fake            pictures to a fake Antigravity (ADR 0064, PR 15), and
 *                                                    sent files across an engine switch and workspace copies
 *   node ops/qa/iphone-sim.mjs --reading follow       a resting finger mid-reply (11b, ReadingUITests); `words` for split words and a code fence
 *   node ops/qa/iphone-sim.mjs --finish               the wait, queue, finish and sheets of one replayed turn (session 12, WaitingUITests); --web as below
 *   node ops/qa/iphone-sim.mjs --reading follow --web /path/to/dist   the same page from another web build (before and after)
 *   node ops/qa/iphone-sim.mjs --hub-loss             losing the Mac (session 15, HubLossUITests): the tests pause and refuse the
 *                                                    throwaway hub through a control URL and count every send that reaches it
 *   node ops/qa/iphone-sim.mjs --recovery             recovery actions (session 16, RecoveryUITests): fake engine commands first in
 *                                                    PATH (Claude cannot run), a failing first Antigravity turn, a hub the tests
 *                                                    restart under a run, and a counting proxy; add --appearance, --content-size
 *   node ops/qa/iphone-sim.mjs --themes               themes and readable text (session 17, AppearanceUITests): the tests change
 *                                                    Dynamic Type and the appearance through the host, which records the screen
 *                                                    (rec-*.mp4 in --out); fake engine commands first in PATH; add --reduce-motion
 *   node ops/qa/iphone-sim.mjs --files                an open file under a finger (ADR 0082 slice 07, FilesUITests); add
 *                                                    --appearance, --content-size, --reduce-motion
 *   node ops/qa/iphone-sim.mjs --device "iPhone 17" --out /tmp/shots --appearance dark
 *
 * What it does: builds the web app if stale, boots this checkout's hub on a free port with
 * sample data and a replayed Antigravity stream (no real agent runs), builds the app for
 * testing, points the scratch build's own default address at a dead loopback port (every launch
 * passes -hubURL), lets the scratch build load plain http from this Mac (`NSAllowsLocalNetworking`,
 * never committed), and runs XCUITest on a simulator of its own. Screenshots land in --out.
 * It never touches the live hub or a real device.
 */
import { Buffer } from "node:buffer";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { nativeFixture } from "./craft/calmNative.mjs";
import { cleanGitEnv, liveHub } from "./changes/live.mjs";
import { bootHub, ensureBuild, ROOT } from "./hub.mjs";
import { writeLongStream, writeReadingStream } from "./fixtures/longStream.mjs";
import { writeFixture as writeFinishStream } from "./scripts/waiting-finish.mjs";
import { lossProxy, pauseHub, resumeHub } from "./lossProxy.mjs";
import { fakeEngines } from "./scripts/phonePage.mjs";
import http from "node:http";

const BUNDLE_ID = "com.kljajicluka.lukahub";
const DEFAULT_DEVICE = "LukaHub-QA";

function parseArgs(argv) {
  const o = { only: [], unit: false, device: DEFAULT_DEVICE, out: null, derived: path.join(os.tmpdir(), "luka-hub-ios-dd") };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[(i += 1)];
    if (a === "--calm") o.calm = next();
    else if (a === "--only") o.only.push(next());
    else if (a === "--unit") o.unit = true;
    else if (a === "--reading") o.reading = next();
    else if (a === "--web") o.web = next();
    else if (a === "--finish") o.finish = true;
    else if (a === "--hub-loss") o.hubLoss = true;
    else if (a === "--recovery") o.recovery = true;
    else if (a === "--themes") o.themes = true;
    else if (a === "--files") o.files = true;
    else if (a === "--old-page") o.oldPage = true;
    else if (a === "--boundary") o.boundary = true;
    else if (a === "--content-size") o.contentSize = next();
    else if (a === "--reduce-motion") o.reduceMotion = true;
    else if (a === "--reduce-transparency") o.reduceTransparency = true;
    else if (a === "--claude-fake") o.claudeFake = true;
    else if (a === "--codex-fake") o.codexFake = true;
    else if (a === "--agy-fake") o.agyFake = true;
    else if (a === "--device") o.device = next();
    else if (a === "--out") o.out = path.resolve(next());
    else if (a === "--derived") o.derived = path.resolve(next());
    else if (a === "--appearance") o.appearance = next();
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new Error(`Unknown option ${a}`);
  }
  return o;
}

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
}

/** Runs a child asynchronously so an in-process QA auth proxy stays responsive while it runs. */
function spawnCapture(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    const out = [];
    const err = [];
    child.stdout?.on("data", (chunk) => out.push(chunk));
    child.stderr?.on("data", (chunk) => err.push(chunk));
    child.once("error", reject);
    child.once("close", (status) => {
      resolve({ status, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") });
    });
  });
}

/** The simulator's UDID: an existing device by name or UDID, else a new iPhone 17 named `name`. */
function ensureDevice(name) {
  const devices = Object.values(JSON.parse(sh("xcrun", ["simctl", "list", "devices", "available", "-j"])).devices).flat();
  const found = devices.find((d) => d.udid === name || d.name === name);
  if (found) return found.udid;
  if (name !== DEFAULT_DEVICE) throw new Error(`No available simulator named ${name}.`);
  return sh("xcrun", ["simctl", "create", name, "iPhone 17"]).trim();
}

/**
 * Dynamic Type, Reduce Motion and Reduce Transparency for this run. Every run sets all three,
 * so a later run without the options puts the simulator back. The two switches need a reboot.
 */
function applyAccessibility(udid, o) {
  spawnSync("xcrun", ["simctl", "ui", udid, "content_size", o.contentSize ?? "large"]);
  const want = { ReduceMotionEnabled: Boolean(o.reduceMotion), EnhancedBackgroundContrastEnabled: Boolean(o.reduceTransparency) };
  let changed = false;
  for (const [key, on] of Object.entries(want)) {
    const read = spawnSync("xcrun", ["simctl", "spawn", udid, "defaults", "read", "com.apple.Accessibility", key], { encoding: "utf8" });
    if ((read.stdout ?? "").trim() === (on ? "1" : "0") || (!on && read.status !== 0)) continue;
    spawnSync("xcrun", ["simctl", "spawn", udid, "defaults", "write", "com.apple.Accessibility", key, "-bool", on ? "YES" : "NO"]);
    changed = true;
  }
  if (!changed) return;
  spawnSync("xcrun", ["simctl", "shutdown", udid]);
  spawnSync("xcrun", ["simctl", "boot", udid]);
  sh("xcrun", ["simctl", "bootstatus", udid, "-b"]);
}

// The built app's own address when a launch carries no -hubURL: a loopback port nothing answers,
// on every launch, so no run can reach a live hub (iPhone audit isolation). Tests pass -hubURL.
const DEAD_DEFAULT_URL = "http://127.0.0.1:9";

function patchForLocalHttp(app, base) {
  const plist = path.join(app, "Info.plist");
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error("Expected a local QA hub");
  const fallback = DEAD_DEFAULT_URL;
  sh("/usr/libexec/PlistBuddy", ["-c", `Set :LukaHubDefaultURL ${fallback}`, plist]);
  const buddy = (c) => spawnSync("/usr/libexec/PlistBuddy", ["-c", c, plist]);
  buddy("Add :NSAppTransportSecurity dict");
  buddy("Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true");
  const widget = path.join(app, "PlugIns", "LukaHubWidget.appex");
  if (fs.existsSync(widget)) sh("codesign", ["-f", "-s", "-", widget]);
  sh("codesign", ["-f", "-s", "-", app]);
  const set = sh("/usr/libexec/PlistBuddy", ["-c", "Print :LukaHubDefaultURL", plist]).trim();
  if (set !== fallback) throw new Error(`LukaHubDefaultURL is ${set}, not ${fallback}`);
  console.log(`iphone-sim: LukaHubDefaultURL ${set} (verified, re-signed)`);
}

/**
 * Session 15: the UI tests lose the Mac on purpose through this URL. Only the throwaway hub's
 * own process is paused; "refuse" closes the counting proxy's port as a stopped hub would.
 */
async function lossControl(hub, proxy, extra = {}) {
  const server = http.createServer(async (req, res) => {
    const action = (req.url ?? "").replace(/^\//, "").split("?")[0];
    try {
      if (extra[action]) await extra[action]();
      else if (action === "pause") pauseHub(hub.child);
      else if (action === "resume") resumeHub(hub.child);
      else if (action === "refuse") await proxy.refuse();
      else if (action === "open") await proxy.open();
      else if (action !== "counts") return res.writeHead(404).end();
      console.log(`iphone-sim: control ${action}`);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...proxy.counts, refusing: proxy.refusing }));
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/**
 * Session 17: the UI tests change the simulator's text size and appearance, and record its
 * screen, through this URL. Only this run's own simulator is touched; `size-<simctl name>`,
 * `appearance-light|dark`, `record-start-<name>` and `record-stop`.
 */
async function simControl(udid, out, appearance) {
  let recording = null;
  const stopRecording = async () => {
    if (!recording) return;
    const { child, file } = recording;
    recording = null;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGINT");
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 8000))]);
    console.log(`iphone-sim: recorded ${file}`);
  };
  const server = http.createServer(async (req, res) => {
    const action = (req.url ?? "").replace(/^\//, "").split("?")[0];
    try {
      let m;
      if ((m = /^size-([a-z-]+)$/.exec(action))) sh("xcrun", ["simctl", "ui", udid, "content_size", m[1]]);
      else if ((m = /^appearance-(light|dark)$/.exec(action))) sh("xcrun", ["simctl", "ui", udid, "appearance", m[1]]);
      else if ((m = /^record-start-([a-z0-9-]+)$/.exec(action))) {
        await stopRecording();
        const file = path.join(out, `rec-${m[1]}.mp4`);
        const child = spawn("xcrun", ["simctl", "io", udid, "recordVideo", "--codec=h264", "--force", file], { stdio: ["ignore", "pipe", "pipe"] });
        // recordVideo says "Recording started" on stderr once frames are being written.
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 4000);
          child.stderr.on("data", (d) => { if (/Recording started/i.test(String(d))) { clearTimeout(timer); resolve(); } });
        });
        recording = { child, file };
      } else if (action === "record-stop") await stopRecording();
      else return res.writeHead(404).end();
      console.log(`iphone-sim: control ${action}`);
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  // A test that stops halfway leaves the size or appearance it set: put back the default size
  // and the run's appearance, so the next run (or person) starts from them.
  const close = async () => {
    await stopRecording();
    server.close();
    sh("xcrun", ["simctl", "ui", udid, "content_size", "large"]);
    sh("xcrun", ["simctl", "ui", udid, "appearance", appearance === "dark" ? "dark" : "light"]);
  };
  return { url: `http://127.0.0.1:${server.address().port}`, close };
}

const FAKE_ENGINES = [
  { option: "claudeFake", env: "TEST_RUNNER_QA_CLAUDE_FAKE", tests: ["ComposerUITests/test14_claudeGetsThePictureItself"] },
  { option: "codexFake", env: "TEST_RUNNER_QA_CODEX_FAKE", tests: ["ComposerUITests/test15_codexGetsThePictureItself"] },
  {
    option: "agyFake",
    env: "TEST_RUNNER_QA_AGY_FAKE",
    tests: [
      "ComposerUITests/test16_antigravityGetsThePictureItself",
      "ComposerUITests/test17_sentFilesFollowAnEngineSwitch",
      "ComposerUITests/test18_addAttachmentToWorkspace",
    ],
    // Its tests run one at a time when --only names one.
    keepOnly: true,
  },
];

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) {
    console.log(fs.readFileSync(import.meta.filename, "utf8").split("*/")[0]);
    return 0;
  }
  const out = o.out ?? fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-iphone-sim-"));
  fs.mkdirSync(out, { recursive: true });
  const udid = ensureDevice(o.device);
  const project = path.join(ROOT, "apps", "ios", "LukaHub.xcodeproj");
  const xcode = (args) =>
    spawnSync("xcodebuild", ["-project", project, "-scheme", "LukaHub", "-destination", `id=${udid}`, "-derivedDataPath", o.derived, ...args], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      env: process.env
    });

  console.log(`iphone-sim: simulator ${udid}, proof in ${out}`);
  const build = xcode(["build-for-testing"]);
  fs.writeFileSync(path.join(out, "xcodebuild-build.log"), `${build.stdout}\n${build.stderr}`);
  if (build.status !== 0) {
    console.error(build.stdout.split("\n").filter((l) => /error:|BUILD FAILED/.test(l)).slice(0, 30).join("\n"));
    throw new Error(`The iPhone build failed; see ${path.join(out, "xcodebuild-build.log")}`);
  }
  console.log("iphone-sim: app and tests built");

  let hub = null;
  let scratch;
  let loss = null;
  let control = null;
  const env = { ...process.env };
  const only = [...o.only];
  if (o.unit) {
    only.push("LukaHubTests");
    // The unit tests run inside the app, which loads its default address at launch: never the live hub.
    patchForLocalHttp(path.join(o.derived, "Build", "Products", "Debug-iphonesimulator", "Luka Hub.app"), DEAD_DEFAULT_URL);
    // The unit tests cannot start in the app that a UI run left behind ("No such process").
    spawnSync("xcrun", ["simctl", "boot", udid]);
    sh("xcrun", ["simctl", "bootstatus", udid, "-b"]);
    spawnSync("xcrun", ["simctl", "uninstall", udid, BUNDLE_ID]);
  } else {
    console.log(`iphone-sim: web build ${ensureBuild(out)}`);
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-iphone-qa-"));
    if (o.reading && !["follow", "words"].includes(o.reading)) throw new Error("--reading needs follow or words");
    const agyReplay = o.reading === "words"
      ? writeReadingStream(path.join(scratch, "reading-stream.jsonl"), { seconds: 45, fenceHoldMs: 1500 })
      : writeLongStream(path.join(scratch, "long-stream.jsonl"), { seconds: 900, wordsPerSecond: o.reading === "follow" ? 24 : 8 });
    if (o.reading && only.length === 0) {
      only.push(`ReadingUITests/${o.reading === "follow" ? "testRestingFingerHoldsTheLineUntilJumpToLatest" : "testStreamedWordsCodeLabelAndLastFragment"}`);
    }
    if (o.finish && only.length === 0) only.push("WaitingUITests");
    if (o.hubLoss && only.length === 0) only.push("HubLossUITests");
    if (o.recovery && only.length === 0) only.push("RecoveryUITests");
    if (o.themes && only.length === 0) only.push("AppearanceUITests");
    if (o.files && only.length === 0) only.push("FilesUITests");
    cleanGitEnv();
    if (o.calm) {
      if (!["legacy", "idle", "active", "attention"].includes(o.calm)) throw new Error("--calm needs legacy, idle, active or attention");
      // Attention (ADR 0075 F65): a replayed Antigravity run that a test starts and watches from Home.
      const replay = o.calm === "attention" ? { agyReplay: writeLongStream(path.join(scratch, "attention-stream.jsonl"), { seconds: 600, wordsPerSecond: 4, toolEvery: 6, edits: true }) } : {};
      hub = await bootHub(scratch, { ...nativeFixture(ROOT, scratch, o.calm, true), ...replay, ...(o.web ? { webDist: o.web } : {}) });
      env.TEST_RUNNER_QA_CALM = o.calm;
      // `--only` with `--calm` runs just those tests on the fixture.
      if (only.length === 0) {
        only.push("HomeUITests/testCalmControls");
        if (o.calm === "active") only.push("HomeUITests/testCalmRoutes");
        if (o.calm === "attention") only.splice(0, only.length, "HomeUITests/testHomeAttention");
        else only.push("HomeUITests/testCalmRotation");
        if (o.calm === "idle") only.push("HomeUITests/testPhoneBEditingKeepsDestinationAndNewline", "NavUITests/testNativeDestinations", "NavUITests/testOlderBridgeKeepsThePagesOwnNavigation");
      }
      if (o.boundary) {
        // The real ten-minute rule on a suspended app: about 21 minutes, so only when asked.
        env.TEST_RUNNER_QA_BOUNDARY = "1";
        only.splice(0, only.length, "HomeUITests/testCalmReturnBoundary");
      }
    } else if (FAKE_ENGINES.some((f) => o[f.option])) {
      // A fake engine's hub has no replayed Antigravity, so only its own picture tests can run on it.
      const fake = FAKE_ENGINES.find((f) => o[f.option]);
      process.env.HUB_ATTACHMENTS_TEST_ONLY = "on";
      hub = await liveHub(scratch, { [fake.option]: true, realImages: true });
      env[fake.env] = "1";
      if (!(fake.keepOnly && only.length > 0)) only.splice(0, only.length, ...fake.tests);
    } else if (o.hubLoss) {
      // A long replayed run, its own connection per request (a paused hub drops idle kept-alive ones).
      const replay = writeLongStream(path.join(scratch, "loss-stream.jsonl"), { seconds: 120, wordsPerSecond: 5, toolEvery: 4, edits: true });
      hub = await liveHub(scratch, { agyReplay: replay, freshConnections: true, ...(o.web ? { webDist: o.web } : {}) });
      loss = await lossProxy(hub.base);
      control = await lossControl(hub, loss);
      env.TEST_RUNNER_QA_CONTROL_URL = control.url;
      // With --web pointing at a build from before session 15: the older page's own fallback.
      if (o.oldPage) env.TEST_RUNNER_QA_OLD_PAGE = "1";
    } else if (o.recovery) {
      // Session 16: nothing real can run. Claude refuses (no personal config folder), the first
      // Antigravity turn of a round fails, later ones succeed; the tests drive it through the control URL.
      fakeEngines(scratch);
      const replay = path.join(scratch, "recovery-stream.jsonl");
      const conv = "conv-recovery-1";
      fs.writeFileSync(replay, [
        { event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen", permission_mode: "plan" } },
        { event: "step_update", step_update: { conversation_id: conv, step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "Looking at the sync. " } },
        { replay: { sleep: 4000 } }
      ].map((l) => JSON.stringify(l)).join("\n") + "\n");
      const state = path.join(scratch, "agy-replay-state.json");
      hub = await liveHub(scratch, { agyReplay: replay, freshConnections: true, ...(o.web ? { webDist: o.web } : {}) });
      loss = await lossProxy(hub.base);
      const { threads: list } = await (await fetch(`${hub.base}/api/threads`)).json();
      const find = (title) => list.find((t) => t.title === title);
      const direct = (t, agent, prompt) => fetch(`${hub.base}/api/chat/stream`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ agent, explicitTarget: true, prompt, threadId: t.id, workspaceId: t.workspaceId, mode: t.mode })
      });
      const turn = (n) => fs.writeFileSync(state, JSON.stringify({ count: n - 1 }));
      control = await lossControl(hub, loss, {
        // A real failed Claude turn in the Onboarding thread.
        "fail-claude": async () => { await (await direct(find("Onboarding copy for the first lesson"), "claude", "Write the lesson two intro")).text(); },
        // The next Antigravity turn succeeds.
        "turn-ok": async () => turn(2),
        // The hub dies right after a send, before it saved a reply, and starts again (F47).
        held: async () => {
          const t = find("Practice streaks on the home screen");
          for (const delay of [150, 220, 300, 120, 400]) {
            turn(1);
            void direct(t, "antigravity", "Rebuild the streak cache").then((r) => r.text()).catch(() => undefined);
            await new Promise((r) => setTimeout(r, delay));
            const next = await hub.restart();
            hub.child = next.child;
            hub.base = next.base;
            loss.retarget(next.base);
            await new Promise((r) => setTimeout(r, 1200));
            const data = await (await fetch(`${hub.base}/api/threads/${t.id}`)).json();
            if (data.messages.at(-1)?.role === "user") return;
          }
          throw new Error("no failure without a saved reply");
        }
      });
      env.TEST_RUNNER_QA_CONTROL_URL = control.url;
    } else if (o.themes) {
      // Session 17: nothing real can run (fake engine commands first in PATH); the sample
      // threads hold the plan card, a question, a failure and a replayed Antigravity reply.
      fakeEngines(scratch);
      hub = await liveHub(scratch, { agyReplay, ...(o.web ? { webDist: o.web } : {}) });
      control = await simControl(udid, out, o.appearance);
      env.TEST_RUNNER_QA_CONTROL_URL = control.url;
      env.TEST_RUNNER_QA_THEMES = "1";
    } else if (o.files) {
      // A reply with a picture, a page, a report and a picture, from a fake Claude.
      process.env.HUB_FILES_IN_REPLY = "on";
      hub = await liveHub(scratch, { claudeFake: true, realImages: true, ...(o.web ? { webDist: o.web } : {}) });
      const { threads: list } = await (await fetch(`${hub.base}/api/threads`)).json();
      const { id: threadId, workspaceId, mode } = list.find((t) => t.title === "Onboarding copy for the first lesson");
      await (await fetch(`${hub.base}/api/chat/stream`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ agent: "claude", explicitTarget: true, prompt: "qa-files-touch", threadId, workspaceId, mode })
      })).text();
      env.TEST_RUNNER_QA_FILES = "1";
    } else if (o.finish) {
      // One turn with a read, an edit and the tests, slow enough to queue a follow-up by hand.
      const replay = path.join(scratch, "finish-stream.jsonl");
      writeFinishStream(replay, { pace: 4 });
      hub = await liveHub(scratch, { agyReplay: replay, autoRuns: true, ...(o.web ? { webDist: o.web } : {}) });
      env.TEST_RUNNER_QA_FINISH = "1";
    } else hub = await liveHub(scratch, { agyReplay, ...(o.web ? { webDist: o.web } : {}) });
    const { threads } = await (await fetch(`${hub.base}/api/threads`)).json();
    const base = loss ? loss.url : hub.base;
    patchForLocalHttp(path.join(o.derived, "Build", "Products", "Debug-iphonesimulator", "Luka Hub.app"), base);
    spawnSync("xcrun", ["simctl", "boot", udid]);
    sh("xcrun", ["simctl", "bootstatus", udid, "-b"]);
    spawnSync("xcrun", ["simctl", "ui", udid, "appearance", o.appearance === "dark" ? "dark" : "light"]);
    applyAccessibility(udid, o);
    // A clean app each run: no drafts or last thread from an earlier run.
    spawnSync("xcrun", ["simctl", "uninstall", udid, BUNDLE_ID]);
    env.TEST_RUNNER_QA_HUB_URL = base;
    env.TEST_RUNNER_QA_THREADS = threads.map((t) => `${t.title}=${t.id}`).join("|");
    env.TEST_RUNNER_QA_SHOTS_DIR = out;
    env.TEST_RUNNER_QA_APPEARANCE = o.appearance === "dark" ? "dark" : "light";
    // The sample thread's own folder: the Changes tests edit files there, as an agent would.
    if (!o.calm) env.TEST_RUNNER_QA_FOLDER = hub.threads.A.cwd;
    console.log(`iphone-sim: QA hub at ${base}`);
  }

  try {
    const args = ["test-without-building", "-parallel-testing-enabled", "NO"];
    for (const t of only) args.push("-only-testing", t.startsWith("LukaHub") ? t : `LukaHubUITests/${t}`);
    if (!o.unit && only.length === 0) args.push("-only-testing", "LukaHubUITests");
    const run = await spawnCapture(
      "xcodebuild",
      ["-project", project, "-scheme", "LukaHub", "-destination", `id=${udid}`, "-derivedDataPath", o.derived, ...args],
      { env }
    );
    const log = `${run.stdout}\n${run.stderr}`;
    fs.writeFileSync(path.join(out, "xcodebuild-test.log"), log);
    const lines = log.split("\n").filter((l) => /Test Case .*(passed|failed)|error:|(F[45]|S4|CALM|NAV|LOSS|RECOVERY|TYPE|THEME|FILES)-PROOF|XCTAssert|timed out|Executed \d+ tests/.test(l));
    console.log(lines.join("\n"));
    console.log(run.status === 0 ? "iphone-sim: PASS" : `iphone-sim: FAIL (see ${path.join(out, "xcodebuild-test.log")})`);
    return run.status ?? 1;
  } finally {
    if (hub) resumeHub(hub.child);
    try {
      await control?.close();
    } finally {
      loss?.close();
      hub?.child.kill("SIGKILL");
      if (o.calm && scratch) fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 4 });
    }
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err.message);
    process.exit(1);
  }
);
