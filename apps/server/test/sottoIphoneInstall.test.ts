import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  APP_ID,
  BUNDLE_IDS,
  buildErrors,
  isFresh,
  main,
  newestChange,
  nightEnd,
  pickPhone,
  readProfile,
  sottoRuns,
  takeState
  // @ts-expect-error untyped .mjs
} from "../../../ops/sotto-iphone-install.mjs";

const TEAM = "MADEUPTEAM";
const PHONE = "00000000-MADE-UP00-0000-000000000001";
/** What Xcode prints of an account, a certificate and a phone. All made up, in the real shapes. */
const ADDRESS = "made.up@example.invalid";
const CERTIFICATE = "Z9Y8X7W6V5";
const FINGERPRINT = "0123456789ABCDEF0123456789ABCDEF01234567";
const PROFILE_ID = "0a1b2c3d-0000-4000-8000-00000000abcd";
const UDID = "00008150-000A1B2C3D4E5F60";
const SECRETS = [TEAM, PHONE, ADDRESS, CERTIFICATE, FINGERPRINT, PROFILE_ID, UDID, "Mara's iPhone"];
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** 03:30 on a made-up night. */
const NIGHT = new Date(2027, 0, 12, 3, 30).getTime();

const profile = (id: string, expires: number) =>
  `\x30\x82binary<?xml version="1.0"?><plist><dict><key>Entitlements</key><dict>\n<key>application-identifier</key>\n\t<string>${TEAM}.${id}</string></dict>` +
  `<key>ExpirationDate</key>\n<date>${new Date(expires).toISOString().replace(/\.\d+Z/, "Z")}</date></dict></plist>\x00\xff`;

const device = (over: Record<string, unknown> = {}, link: Record<string, unknown> = {}) => ({
  identifier: PHONE,
  hardwareProperties: { productFamily: "iPhone", reality: "physical", udid: "MADE-UP-UDID", ...over },
  connectionProperties: { pairingState: "paired", tunnelState: "disconnected", transportType: "localNetwork", ...link }
});
const devices = (...list: unknown[]) => ({ result: { devices: list } });
const processes = (...paths: string[]) => ({ result: { runningProcesses: [{ processIdentifier: 1, executable: "file:///sbin/launchd" }, ...paths.map((p, i) => ({ processIdentifier: i + 2, executable: p }))] } });
const SOTTO = "file:///private/var/containers/Bundle/Application/X/Sotto.app/Sotto";

/** What the stand-ins answer. A list is one answer per call, the last one repeated. */
interface World {
  devices: unknown[];
  processes: unknown[];
  changed: (number | null)[];
  build: "ok" | "fails" | "no signature" | "keychain" | "old signature";
  install: number;
  keychain: number;
  xcodegen: number;
}

const ALWAYS_SAID = [
  `    Signing Identity:     "Apple Development: ${ADDRESS} (${CERTIFICATE})"`,
  `    Provisioning Profile: "iOS Team Provisioning Profile: ${APP_ID}"`,
  `                          (${PROFILE_ID})`,
  `    /usr/bin/codesign --force --sign ${FINGERPRINT} /made/up/failed/Sotto.app`
].join("\n");
const SAID_ON_FAILURE = [
  "/made/up/Sotto.swift:3:1: error: cannot find 'x' in scope",
  `error: No Account for Team "${TEAM}" (in target SottoPhone)`,
  `error: Apple Development: ${ADDRESS} (${CERTIFICATE}): signing failed with ${FINGERPRINT}`,
  `error: profile ${PROFILE_ID} does not include the device "Mara's iPhone" (${UDID})`,
  "** BUILD FAILED **"
].join("\n");

const STAND_IN = `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const root = path.dirname(__dirname), name = path.basename(process.argv[1]), args = process.argv.slice(2);
const world = JSON.parse(fs.readFileSync(path.join(root, "world.json"), "utf8"));
const calls = path.join(root, "calls.log");
const before = fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").split("\\n") : [];
const what = name === "xcrun" ? args.slice(1, args[1] === "list" ? 3 : 4).join(" ") : name;
const nth = (list) => list[Math.min(before.filter((l) => l.split("|")[0] === what).length, list.length - 1)];
fs.appendFileSync(calls, what + "|" + JSON.stringify({ args, team: process.env.SOTTO_TEAM, secret: process.env.SECRET_KEY, cwd: process.cwd() }) + "\\n");
const answer = (value) => value === null ? process.exit(1) : fs.writeFileSync(args[args.indexOf("--json-output") + 1], JSON.stringify(value));
if (what === "list devices") answer(nth(world.devices));
if (what === "device info processes") answer(nth(world.processes));
if (what === "device info files") { const at = nth(world.changed); answer(at === null ? null : { result: { files: [{ name: "made-up", metadata: { modificationDate: new Date(at).toISOString() } }] } }); }
if (what === "device install app") process.exit(world.install);
if (name === "security") process.exit(world.keychain);
if (name === "xcodegen") process.exit(world.xcodegen);
if (name === "xcodebuild") {
  console.log("DEVELOPMENT_TEAM = " + process.env.SOTTO_TEAM);
  console.log(${JSON.stringify(ALWAYS_SAID)});
  if (world.build !== "ok") console.log(${JSON.stringify(SAID_ON_FAILURE)});
  const kept = fs.readdirSync(path.join(root, "profiles"));
  if (world.build === "keychain") { console.error("errSecInternalComponent"); process.exit(65); }
  if (world.build === "no signature") { console.error("error: No profiles for 'x' were found"); process.exit(65); }
  if (world.build === "fails") process.exit(65);
  const app = path.join(args[args.indexOf("-derivedDataPath") + 1], "Build/Products/Release-iphoneos/Sotto.app");
  const fresh = JSON.parse(fs.readFileSync(path.join(root, "fresh.json"), "utf8"));
  for (const [id, text] of Object.entries(fresh)) {
    // As Xcode does: a valid profile that is still in the folder is kept, whatever its age.
    const old = world.build === "old signature" ? fs.readFileSync(path.join(root, "work/set-aside", "old-" + id + ".mobileprovision"), "latin1") : kept.map((f) => fs.readFileSync(path.join(root, "profiles", f), "latin1")).find((t) => t.includes("." + id + "<"));
    const used = old ?? text;
    if (!old) fs.writeFileSync(path.join(root, "profiles", "new-" + id + ".mobileprovision"), text, "latin1");
    const bundle = id.endsWith("keyboard") ? path.join(app, "PlugIns", "Keyboard.appex") : app;
    fs.mkdirSync(bundle, { recursive: true });
    fs.writeFileSync(path.join(bundle, "embedded.mobileprovision"), used, "latin1");
  }
}
`;

// Every stand-in is a process of its own, which takes its time on a busy Mac.
describe("the nightly renewal of Sotto on the iPhone", { timeout: 30_000 }, () => {
  let root: string;
  let now: number;
  let said: string[];
  let waits: number;
  const at = (...parts: string[]) => path.join(root, ...parts);
  const read = (file: string) => (fs.existsSync(at(file)) ? fs.readFileSync(at(file), "utf8") : "");
  const calls = () => read("calls.log").split("\n").filter(Boolean).map((l) => ({ what: l.slice(0, l.indexOf("|")), ...JSON.parse(l.slice(l.indexOf("|") + 1)) }));
  const count = (what: string) => calls().filter((c) => c.what === what).length;
  const log = () => read("install.log").split("\n").filter(Boolean);
  const state = () => JSON.parse(read("work/state.json") || "{}");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "core.hooksPath=/dev/null", "-C", at("origin"), ...args], {
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" }
    });
  const push = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(at("origin", file)), { recursive: true });
    fs.writeFileSync(at("origin", file), text);
    git("add", "-A");
    git("commit", "-qm", "change");
  };
  const world = (over: Partial<World> = {}) =>
    fs.writeFileSync(
      at("world.json"),
      JSON.stringify({ devices: [devices(device())], processes: [processes()], changed: [NIGHT - 5 * 60 * MINUTE], build: "ok", install: 0, keychain: 0, xcodegen: 0, ...over })
    );
  const oldProfiles = (days: number) => BUNDLE_IDS.forEach((id: string) => fs.writeFileSync(at("profiles", `old-${id}.mobileprovision`), profile(id, now + days * DAY), "latin1"));
  const paths = () => ["--work-dir", at("work"), "--hub-dir", at("hub"), "--log", at("install.log"), "--profiles-dir", at("profiles"), "--agents-dir", at("agents"), "--remote", at("origin")];
  const run = (args: string[] = ["--nightly"], env: Record<string, string> = { SOTTO_TEAM: TEAM }) => {
    // Apple's answer for a profile that is asked for at this moment.
    fs.writeFileSync(at("fresh.json"), JSON.stringify(Object.fromEntries(BUNDLE_IDS.map((id: string) => [id, profile(id, now + 7 * DAY)]))));
    return main([...paths(), ...args], {
      env: { HOME: root, PATH: `${at("bin")}:${process.env.PATH}`, SECRET_KEY: "made-up", ...env },
      now: () => now,
      sleep: async (ms: number) => void ((now += ms), (waits += 1)),
      out: (line: string) => said.push(line)
    });
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "sotto-install-"));
    [now, said, waits] = [NIGHT, [], 0];
    for (const dir of ["bin", "profiles", "origin", "hub"]) fs.mkdirSync(at(dir));
    // Every program that could reach the phone, Apple or the screen has a stand-in. Only git is real.
    for (const name of ["xcrun", "xcodebuild", "xcodegen", "security", "codesign", "osascript"]) fs.writeFileSync(at("bin", name), STAND_IN, { mode: 0o755 });
    // It outlives the call that started it, so it must not write into a folder that is being removed.
    fs.writeFileSync(at("bin/caffeinate"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    git("init", "-qb", "main");
    push("apps/sotto/ios/project.yml", "name: SottoPhone\n");
    world();
  });
  afterEach(() => {
    // Whatever the test was about: no team, phone, account or certificate may be said or logged.
    for (const text of [said.join("\n"), read("install.log"), read("work/state.json"), read("work/last-build.log")]) {
      for (const secret of SECRETS) expect(text).not.toContain(secret);
    }
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("builds main in a folder of its own, installs it and writes one line", async () => {
    expect(await run()).toBe(0);
    const [install] = calls().filter((c) => c.what === "device install app");
    expect(install.args).toEqual(["devicectl", "device", "install", "app", "--device", PHONE, at("work/derived/Build/Products/Release-iphoneos/Sotto.app")]);
    const [build] = calls().filter((c) => c.what === "xcodebuild");
    expect(fs.realpathSync(build.cwd)).toBe(fs.realpathSync(at("work/checkout/apps/sotto/ios")));
    expect(build.args).toEqual(expect.arrayContaining(["SottoPhone.xcodeproj", "Release", "generic/platform=iOS", "-allowProvisioningUpdates"]));
    expect(build.args.join(" ")).not.toContain(TEAM);
    expect(build).toMatchObject({ team: TEAM });
    expect(build.secret).toBeUndefined();
    expect(log()).toEqual(["2027-01-12 03:30  installed (build 0 s, install 0 s)"]);
    expect(state()).toMatchObject({ missedNights: 0, signedUntil: new Date(NIGHT + 7 * DAY).toISOString() });
  });

  it("takes the team and the phone from .hub, and refuses without a team", async () => {
    expect(await run(["--nightly"], {})).toBe(1);
    expect(log()[0]).toContain("failed: no signing team is set");
    // A value that would be read as an option is no team.
    expect(await run(["--nightly"], { SOTTO_TEAM: "--sdk=evil" })).toBe(1);
    fs.writeFileSync(at("hub/sotto-iphone.json"), JSON.stringify({ team: TEAM, phone: "MADE-UP-UDID" }));
    expect(await run(["--nightly"], {})).toBe(0);
  });

  it("skips the night while the signature is fresh and Sotto's code is the installed one", async () => {
    // The first run ended a few minutes after 03:30, so a day later six days are left.
    now = NIGHT + 5 * MINUTE;
    await run();
    push("docs/other.md", "not Sotto\n");
    now = NIGHT + DAY;
    expect(await run()).toBe(0);
    expect(log()[1]).toContain("skipped: the installed app is still fresh");
    expect(count("xcodebuild")).toBe(1);
    // Not even the phone was asked.
    expect(count("list devices")).toBe(2);
    expect(await run(["--force"])).toBe(0);
    expect(count("device install app")).toBe(2);
  });

  it("installs when Sotto changed on main, and when fewer than six days are left", async () => {
    now = NIGHT + 5 * MINUTE;
    await run();
    now = NIGHT + DAY;
    push("apps/sotto/Sources/New.swift", "// new\n");
    expect(await run()).toBe(0);
    expect(count("device install app")).toBe(2);
    expect(fs.existsSync(at("work/checkout/apps/sotto/Sources/New.swift"))).toBe(true);
    now += 2 * DAY;
    expect(await run()).toBe(0);
    expect(count("device install app")).toBe(3);
    expect(Date.parse(state().signedUntil)).toBe(now + 7 * DAY);
  });

  it("builds only what main holds: what was left in the folder is gone", async () => {
    await run();
    fs.writeFileSync(at("work/checkout/apps/sotto/ios/project.yml"), "changed by the last build\n");
    fs.writeFileSync(at("work/checkout/apps/sotto/ios/Left.swift"), "");
    await run(["--force"]);
    expect(read("work/checkout/apps/sotto/ios/project.yml")).toBe("name: SottoPhone\n");
    expect(fs.existsSync(at("work/checkout/apps/sotto/ios/Left.swift"))).toBe(false);
  });

  it("never cleans a repository around its folder", async () => {
    // Planted: a broken .git in its folder, inside a checkout with unsaved work. Git without
    // named paths climbs to that checkout, and `checkout --force` throws the work away.
    fs.mkdirSync(at("origin/work/checkout/.git"), { recursive: true });
    fs.writeFileSync(at("origin/apps/sotto/ios/project.yml"), "unsaved work\n");
    fs.writeFileSync(at("origin/unsaved.txt"), "");
    expect(await run(["--nightly", "--work-dir", at("origin/work")])).toBe(0);
    expect(read("origin/apps/sotto/ios/project.yml")).toBe("unsaved work\n");
    expect(fs.existsSync(at("origin/unsaved.txt"))).toBe(true);
    // The checkout the script itself is in is refused outright.
    expect(await run(["--repo", root])).toBe(2);
    expect(said.at(-1)).toContain("--work-dir must be outside this checkout");
  });

  it("sets an old profile aside, so the build gets a new one, and keeps a young one", async () => {
    oldProfiles(4);
    fs.writeFileSync(at("profiles/other.mobileprovision"), profile("com.example.other", now + DAY), "latin1");
    expect(await run()).toBe(0);
    expect(fs.readdirSync(at("profiles")).sort()).toEqual([...BUNDLE_IDS.map((id: string) => `new-${id}.mobileprovision`), "other.mobileprovision"].sort());
    expect(fs.readdirSync(at("work/set-aside"))).toEqual([]);
    const young = fs.statSync(at("profiles", `new-${APP_ID}.mobileprovision`)).mtimeMs;
    expect(await run(["--force"])).toBe(0);
    expect(fs.statSync(at("profiles", `new-${APP_ID}.mobileprovision`)).mtimeMs).toBe(young);
  });

  it("puts the profiles back when the build fails, and leaves the installed app alone", async () => {
    for (const [build, words] of [
      ["fails", "failed: the build did not pass"],
      ["no signature", "failed: Apple gave no signature"],
      ["keychain", "failed: the login keychain did not let Xcode sign"]
    ] as const) {
      oldProfiles(4);
      world({ build });
      expect(await run()).toBe(1);
      expect(log().at(-1)).toContain(words);
      expect(fs.readdirSync(at("profiles")).sort()).toEqual(BUNDLE_IDS.map((id: string) => `old-${id}.mobileprovision`).sort());
    }
    expect(count("device install app")).toBe(0);
    // What went wrong is still readable, and nothing else is there.
    expect(read("work/last-build.log").split("\n")).toEqual(
      expect.arrayContaining(["/made/up/Sotto.swift:3:1: error: cannot find 'x' in scope", 'error: No Account for Team "<team>" (in target SottoPhone)', "** BUILD FAILED **"])
    );
    expect(read("work/last-build.log")).not.toMatch(/Signing Identity|codesign/);
    expect(fs.statSync(at("work/last-build.log")).mode & 0o777).toBe(0o600);
  });

  it("keeps nothing of what Xcode said about a good build", async () => {
    expect(await run()).toBe(0);
    expect(fs.existsSync(at("work/last-build.log"))).toBe(false);
  });

  it("takes every name and id out of the lines it keeps", () => {
    const lines = [
      `error: Signing with "Apple Development: ${ADDRESS} (${CERTIFICATE})" failed`,
      `error: Apple Development: Mara Example (${CERTIFICATE}) is not valid`,
      `error: write to ${ADDRESS}`,
      `error: team ${CERTIFICATE}, profile ${PROFILE_ID}, certificate ${FINGERPRINT}`,
      `error: the device "Mara's iPhone" (${UDID}) is not registered`
    ];
    // Planted: without the masks each of these lines says something it must not.
    for (const line of lines) expect([...SECRETS, "Mara"].some((secret) => line.includes(secret)), line).toBe(true);
    const kept = buildErrors(lines.join("\n"));
    expect(kept.split("\n")).toHaveLength(lines.length);
    for (const secret of [...SECRETS, "Mara"]) expect(kept).not.toContain(secret);
    expect(buildErrors("note: fine\nerror: ABCDEFGHIJ is a word")).toBe("error: ABCDEFGHIJ is a word");
  });

  it("never installs the app of an earlier build after a failed one", async () => {
    await run();
    world({ xcodegen: 1 });
    expect(await run(["--force"])).toBe(1);
    expect(fs.existsSync(at("work/derived/Build/Products/Release-iphoneos/Sotto.app"))).toBe(false);
    expect(count("device install app")).toBe(1);
  });

  it("does not install an app that would soon stop opening", async () => {
    oldProfiles(4);
    world({ build: "old signature" });
    expect(await run()).toBe(1);
    expect(log()[0]).toContain("failed: the build has no fresh signature");
    expect(count("device install app")).toBe(0);
    expect(fs.readdirSync(at("profiles"))).toHaveLength(2);
  });

  it("puts profiles back that a crash left aside", async () => {
    fs.mkdirSync(at("work/set-aside"), { recursive: true });
    fs.writeFileSync(at("work/set-aside/old.mobileprovision"), profile(APP_ID, now + 3 * DAY), "latin1");
    fs.writeFileSync(at("work/lock"), JSON.stringify({ pid: 2 ** 30, at: now - MINUTE }));
    world({ devices: [devices()] });
    expect(await run([])).toBe(1);
    expect(fs.existsSync(at("profiles/old.mobileprovision"))).toBe(true);
  });

  it("refuses while the phone may hold a take, before the build and again right before the install", async () => {
    // He dictated ten minutes ago: the app may hold the microphone until an hour after that.
    world({ processes: [processes(SOTTO)], changed: [now - 10 * MINUTE] });
    expect(await run([])).toBe(1);
    expect(log()[0]).toContain("skipped: Sotto was in use on the iPhone");
    expect(count("xcodebuild")).toBe(0);
    // He starts a take while the build runs.
    fs.rmSync(at("calls.log"));
    world({ processes: [processes(), processes(SOTTO)], changed: [now] });
    expect(await run([])).toBe(1);
    expect(count("xcodebuild")).toBe(1);
    expect(count("device install app")).toBe(0);
    expect(state().commit).toBeUndefined();
  });

  it("waits at night until the hold is over, then installs", async () => {
    world({ processes: [processes(SOTTO)], changed: [now - 55 * MINUTE] });
    expect(await run()).toBe(0);
    expect(waits).toBe(4);
    expect(log()).toEqual(["2027-01-12 03:50  installed (build 0 s, install 0 s)"]);
  });

  it("treats a phone that does not answer as one in use", async () => {
    for (const silent of [{ processes: [null] }, { processes: [{ result: { runningProcesses: [{ processIdentifier: 7 }] } }] }, { processes: [processes(SOTTO)], changed: [null] }]) {
      world(silent);
      expect(await run([])).toBe(1);
      expect(log().at(-1)).toContain("skipped: the iPhone did not say whether Sotto was in use");
    }
    expect(count("device install app")).toBe(0);
  });

  it("says plainly that the phone was not there, and waits for one that comes home", async () => {
    world({ devices: [devices(device({}, { tunnelState: "unavailable" }))] });
    expect(await run()).toBe(1);
    expect(log()).toEqual(["2027-01-12 05:00  skipped: the iPhone was not there"]);
    now = NIGHT;
    fs.rmSync(at("calls.log"));
    world({ devices: [devices(), devices(), devices(device())] });
    expect(await run()).toBe(0);
    expect(log()[1]).toContain("2027-01-12 03:40  installed");
  });

  it("leaves a night the Mac slept through, unless the app is about to stop opening", async () => {
    await run();
    // Fresh still: nothing was missed.
    now = NIGHT + 6 * 60 * MINUTE;
    expect(await run()).toBe(0);
    now = new Date(2027, 0, 15, 9, 0).getTime();
    expect(await run()).toBe(1);
    expect(log()[2]).toContain("skipped: the Mac was asleep at the hour");
    now = new Date(2027, 0, 17, 9, 0).getTime();
    expect(await run()).toBe(0);
    expect(log()[3]).toContain("2027-01-17 09:00  installed");
  });

  it("does not move a profile while the login keychain is locked", async () => {
    oldProfiles(2);
    world({ keychain: 36 });
    expect(await run()).toBe(1);
    expect(log()[0]).toContain("failed: the login keychain is locked");
    expect(count("xcodebuild")).toBe(0);
    expect(fs.readdirSync(at("profiles"))).toHaveLength(2);
  });

  it("does not count an install the phone refused", async () => {
    world({ install: 1 });
    expect(await run()).toBe(1);
    expect(log()[0]).toContain("failed: the iPhone did not take the app");
    expect(state().signedUntil).toBeUndefined();
  });

  it("tells Luka on the second missed night in a row, once and with no details", async () => {
    world({ build: "fails" });
    await run();
    expect(count("osascript")).toBe(0);
    for (const night of [1, 2]) {
      now = NIGHT + night * DAY;
      await run();
      expect(count("osascript")).toBe(1);
    }
    expect(calls().find((c) => c.what === "osascript").args[1]).toBe('display notification "The iPhone app was not renewed two nights in a row." with title "Sotto"');
    expect(log()).toHaveLength(3);
    world();
    await run();
    expect(state().missedNights).toBe(0);
  });

  it("does not run twice at once", async () => {
    fs.mkdirSync(at("work"));
    fs.writeFileSync(at("work/lock"), JSON.stringify({ pid: process.pid, at: now - MINUTE }));
    expect(await run()).toBe(1);
    expect(calls()).toEqual([]);
    expect(fs.existsSync(at("work/lock"))).toBe(true);
  });

  it("fails plainly when main cannot be reached or has no iPhone app yet", async () => {
    expect(await run(["--nightly", "--remote", at("nowhere")])).toBe(1);
    expect(log()[0]).toContain("failed: could not get main from GitHub");
    git("rm", "-rq", "apps");
    push("README.md", "no app\n");
    expect(await run()).toBe(1);
    expect(log()[1]).toContain("failed: the iPhone app is not on main");
  });

  it("shows on a dry run what it would do, and does none of it", async () => {
    oldProfiles(4);
    expect(await run(["--dry-run"])).toBe(0);
    const text = said.join("\n");
    expect(text).toContain("Signing team: set");
    expect(text).toContain("iPhone: there");
    expect(text).toContain("Signing profiles to set aside: 2");
    expect(text).toContain("--device <iphone>");
    expect(calls().map((c) => c.what)).toEqual(["list devices"]);
    expect(["work", "install.log", "agents"].filter((f) => fs.existsSync(at(f)))).toEqual([]);
    world({ processes: [processes(SOTTO)], changed: [now] });
    await run(["--dry-run", "--ask-phone"]);
    expect(said.join("\n")).toContain("Sotto on it: in use, a run would wait");
  });

  it("writes the nightly job for Luka to start, with no team and no phone in it", async () => {
    fs.mkdirSync(at("checkout/.git"), { recursive: true });
    const write = ["--launchd", "--write", "--repo", at("checkout")];
    expect(await run(write, {})).toBe(1);
    expect(fs.existsSync(at("agents"))).toBe(false);
    expect(await run(write, { SOTTO_TEAM: TEAM, SOTTO_PHONE: PHONE })).toBe(0);
    const plist = read("agents/com.luka.sotto-iphone.plist");
    expect(plist).toContain(`<string>${at("checkout/ops/sotto-iphone-install.mjs")}</string>\n      <string>--nightly</string>`);
    expect(plist).toMatch(/<key>Hour<\/key>\s*<integer>3<\/integer>\s*<key>Minute<\/key>\s*<integer>30<\/integer>/);
    expect(plist).not.toMatch(new RegExp(`${TEAM}|${PHONE}|RunAtLoad`));
    // launchd knows nothing of the shell, so the job finds both in .hub.
    expect(JSON.parse(read("hub/sotto-iphone.json"))).toEqual({ team: TEAM, phone: PHONE });
    expect(fs.statSync(at("hub/sotto-iphone.json")).mode & 0o777).toBe(0o600);
    // Only written: no program was started, launchctl least of all.
    expect(calls()).toEqual([]);
    expect(said.join("\n")).toContain("It is not loaded.");
  });

  it("writes no job that points into a worktree", async () => {
    fs.mkdirSync(at("tree"));
    fs.writeFileSync(at("tree/.git"), "gitdir: elsewhere\n");
    expect(await run(["--launchd", "--write", "--repo", at("tree")])).toBe(1);
    expect(fs.existsSync(at("agents"))).toBe(false);
  });
});

describe("the rules of the renewal", () => {
  const now = NIGHT;

  it("picks the one paired iPhone and never guesses", () => {
    expect(pickPhone(devices(device()))).toEqual({ state: "there", id: PHONE });
    expect(pickPhone(devices(device({ reality: "simulated" })))).toEqual({ state: "away" });
    expect(pickPhone(devices(device({}, { transportType: "sameMachine" })))).toEqual({ state: "away" });
    expect(pickPhone(devices(device({ productFamily: "iPad" })))).toEqual({ state: "away" });
    expect(pickPhone(devices(device({}, { pairingState: "unpaired" })))).toEqual({ state: "away" });
    const second = { ...device(), identifier: "second" };
    expect(pickPhone(devices(device(), second))).toEqual({ state: "several" });
    expect(pickPhone(devices(device(), second), "second")).toEqual({ state: "there", id: "second" });
    expect(pickPhone(devices(device()), "another")).toEqual({ state: "away" });
    expect(pickPhone(null)).toEqual({ state: "away" });
  });

  it("knows a take may be held until 70 minutes after the last change", () => {
    const at = (minutes: number) => now - minutes * MINUTE;
    for (const [runs, changed, state] of [
      [false, null, "free"],
      [false, at(1), "free"],
      // Asleep since the evening, and still in the list of processes.
      [true, at(600), "free"],
      [true, at(71), "free"],
      [true, at(70), "in use"],
      [true, at(59), "in use"],
      [true, at(-3), "in use"],
      [true, null, "unknown"],
      [null, at(600), "unknown"]
    ] as const)
      expect(takeState({ runs, changed, now }), `${runs} ${changed}`).toBe(state);
  });

  it("reads the processes and the dates, whatever is around them", () => {
    expect(sottoRuns(processes(SOTTO))).toBe(true);
    expect(sottoRuns(processes("file:///x/Sotto.app/PlugIns/Keyboard.appex/Keyboard"))).toBe(true);
    expect(sottoRuns(processes("file:///x/NotSotto.app/NotSotto"))).toBe(false);
    expect(sottoRuns(null)).toBeNull();
    expect(newestChange({ result: { files: [{ lastModDate: "2027-01-01T00:00:00Z" }, { metadata: { modificationDate: "2027-01-02T00:00:00Z" } }] } })).toBe(Date.parse("2027-01-02T00:00:00Z"));
    expect(newestChange({ result: { files: [{ modificationDate: Date.parse("2027-01-02T00:00:00Z") / 1000 - 978_307_200 }] } })).toBe(Date.parse("2027-01-02T00:00:00Z"));
    expect(newestChange({ result: { files: [{ creationDate: "2027-01-01T00:00:00Z" }] } })).toBeNull();
    expect(newestChange(null)).toBeNull();
  });

  it("reads a profile out of its signed file and calls six days fresh", () => {
    expect(readProfile(Buffer.from(profile(APP_ID, now), "latin1"))).toEqual({ id: APP_ID, expires: now });
    expect(readProfile(Buffer.from("not a profile"))).toBeNull();
    expect(isFresh(now + 6 * DAY, now)).toBe(true);
    expect(isFresh(now + 6 * DAY - 1, now)).toBe(false);
    expect(isFresh(NaN, now)).toBe(false);
  });

  it("knows the night, across midnight too", () => {
    const clock = (h: number, m: number) => new Date(2027, 0, 12, h, m).getTime();
    expect(nightEnd({ hour: 3, minute: 30 }, clock(3, 30))).toBe(clock(6, 0));
    expect(nightEnd({ hour: 3, minute: 30 }, clock(6, 0))).toBeNull();
    expect(nightEnd({ hour: 3, minute: 30 }, clock(2, 0))).toBeNull();
    expect(nightEnd({ hour: 23, minute: 30 }, clock(0, 30))).toBe(clock(2, 0));
  });
});
