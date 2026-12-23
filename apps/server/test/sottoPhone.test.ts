import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error untyped .mjs
import { APP_ID, BUNDLE_IDS, HOLD_MINUTES } from "../../../ops/sotto-iphone-install.mjs";

/** Sotto on the iPhone (ADR 0086). The rules are table-tested in Swift. Here: what the sources may not do. */
const sotto = path.resolve(__dirname, "../../../apps/sotto");
const phone = path.join(sotto, "ios");
const filesIn = (dir: string, ending: RegExp): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (/\.xcodeproj$|^\.build$/.test(entry.name)) return [];
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? filesIn(file, ending) : ending.test(entry.name) ? [file] : [];
  });
// A "//" after a colon is the middle of an address, not the start of a comment.
const withoutComments = (text: string) => text.replace(/(?<!:)\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const read = (...parts: string[]) => withoutComments(fs.readFileSync(path.join(...parts), "utf8"));
const swift = (dir: string) => filesIn(dir, /\.(swift|h|m)$/);
const name = (file: string) => path.relative(sotto, file);

/** Ways a file could reach the network by itself. */
const NETWORK = /\b(URLSession\w*|URLRequest|NSURLConnection|NW\w+|CFStream\w*|CFSocket\w*|CFHTTP\w*|WKWebView|SFSafariViewController|AVPlayer|AsyncImage|MultipeerConnectivity|GKSession|import\s+Network|getaddrinfo|socket\s*\()|https?:\/\/|contentsOf:\s*URL\(string:/;
/** Ways to the model's download, which is inside FluidAudio. */
const DOWNLOAD = /\b(downloadAndLoad|ModelHub|ModelDownload|AssetDownloader|loadFromCache|loadWithAutoRecovery|fetchFile|AsrModels\s*\.\s*(?:load|download)\s*\()|\.download\s*\(/;

/** What an iPhone compiles of a file the two apps share. */
const onPhone = (text: string) => text.replace(/#if os\(macOS\)[\s\S]*?#endif/g, "");

const shared = swift(path.join(sotto, "Sources", "SottoModels"));
const core = swift(path.join(sotto, "Sources", "SottoCore"));
const keyboardPath = [...swift(path.join(phone, "Keyboard")), ...swift(path.join(phone, "Shared")), ...shared, ...core];

describe("Sotto on the iPhone: a take makes no network call (ADR 0086)", () => {
  it("has no network code of its own in the app, the keyboard or what they share", () => {
    const files = [...swift(phone), ...shared];
    expect(files.length).toBeGreaterThan(15);
    for (const file of files) expect(NETWORK.exec(read(file))?.[0], name(file)).toBeUndefined();
  });

  it("catches a planted call, however it is made", () => {
    const writer = read(phone, "Shared", "TakeWriter.swift");
    for (const call of ["URLSession.shared.data(from: hub)", "NWConnection(host: hub, port: 443, using: .tls)", "try Data(contentsOf: URL(string: hub)!)", 'let hub = "https://example.com"']) {
      const planted = writer.replace("let began = Place.now", `${call}\n    let began = Place.now`);
      expect(planted).not.toBe(writer);
      expect(NETWORK.test(planted), call).toBe(true);
    }
  });

  it("downloads the speech model in one place, which the keyboard is built without", () => {
    const downloads = (files: string[]) => files.filter((file) => DOWNLOAD.test(onPhone(read(file)))).map(name);
    expect(downloads(keyboardPath)).toEqual([]);
    const app = swift(path.join(phone, "App")).filter((file) => /\bModelHub\b/.test(read(file))).map(name);
    expect(app).toEqual(["ios/App/ModelDownload.swift"]);
    const project = fs.readFileSync(path.join(phone, "project.yml"), "utf8");
    const keyboard = project.split("  SottoKeyboard:")[1].split("  SottoPhoneTests:")[0];
    expect([...keyboard.matchAll(/- path: (\S+)/g)].map((m) => m[1])).toEqual(["Keyboard", "Shared"]);
  });

  it("catches a planted download on the keyboard's path", () => {
    const model = read(phone, "Keyboard", "KeyboardModel.swift");
    const planted = model.replace("try? await speech.load(from: folder)", "try? await ModelHub.download(.parakeetUltra, to: folder)");
    expect(planted).not.toBe(model);
    expect(DOWNLOAD.test(onPhone(planted))).toBe(true);
    // The Mac's own way to load fetches the model. Without the condition around it the keyboard would have it too.
    const speech = read(sotto, "Sources", "SottoModels", "Speech.swift");
    expect(DOWNLOAD.test(onPhone(speech))).toBe(false);
    expect(DOWNLOAD.test(onPhone(speech.replace("#if os(macOS)", "#if true")))).toBe(true);
    expect(DOWNLOAD.test("AsrModels.loadLocal(from: folder, version: .ultra)")).toBe(false);
  });

  it("starts the download only from the button that says its size", () => {
    const callers = swift(path.join(phone, "App")).filter((file) => /download\.start\b/.test(read(file))).map(name);
    expect(callers).toEqual(["ios/App/SetupView.swift"]);
    const view = read(phone, "App", "SetupView.swift");
    expect(view.match(/download\.start\b/g)).toHaveLength(1);
    expect(view).toMatch(/button: "Download", label: "[^"]*\\\(ModelDownload\.size\)", action: home\.download\.start/);
  });
});

describe("Sotto on the iPhone: what it types and keeps", () => {
  it("presses return only for the return key", () => {
    const returns = (files: string[]) => files.flatMap((file) => [...read(file).matchAll(/insertText\((?!landing\))[^)]*\)/g)].map((m) => `${path.basename(file)} ${m[0]}`));
    const keyboard = swift(path.join(phone, "Keyboard"));
    expect(returns(keyboard)).toEqual(['KeyboardModel.swift insertText("\\n")']);
    expect(read(phone, "Keyboard", "KeyboardModel.swift")).toMatch(/func pressReturn\(\) \{ proxy\?\.insertText\("\\n"\) \}/);
    expect(keyboard.flatMap((file) => read(file).match(/model\.pressReturn/g) ?? [])).toHaveLength(1);
    // The words themselves are trimmed by the rule, so they cannot carry a return at the end.
    expect(read(phone, "Keyboard", "KeyboardModel.swift")).toMatch(/let landing = Landing\.text\(text,[^\n]*\n\s*proxy\.insertText\(landing\)/);
  });

  it("throws a piece of audio away before anything else when no take runs", () => {
    const microphone = read(phone, "App", "Microphone.swift");
    const safe = (source: string) => {
      const body = source.split("func arrived(")[1]?.split("private func converted(")[0] ?? "";
      const guard = body.indexOf("guard keeping,");
      return guard > 0 && ["converted(buffer)", "kept.feed(", "rms(", "Gauge.level.write("].every((use) => body.indexOf(use) > guard);
    };
    expect(safe(microphone)).toBe(true);
    expect(safe(microphone.replace("guard keeping, let piece", "guard let piece"))).toBe(false);
    expect(safe(microphone.replace("let keeping = kept.isKeeping", "Gauge.level.write(.init(at: 0, level: InputEnvelope.rms(raw(buffer))))\n    let keeping = kept.isKeeping"))).toBe(false);
  });

  it("writes the take to disk before the keyboard hears of it", () => {
    const holder = read(phone, "App", "Holder.swift");
    const save = holder.split("private func save(")[1].split("private func tell(")[0];
    expect(save.indexOf("store.save(")).toBeGreaterThan(0);
    expect(save.indexOf("store.save(")).toBeLessThan(save.indexOf("desk.saved("));
    expect(save.slice(0, save.indexOf("store.save("))).not.toMatch(/tell\(|Signal\.post|Wire\.tell/);
  });

  it("has one speech model in the keyboard's process, however often it is shown", () => {
    const safe = (source: string) => {
      const made = [...source.matchAll(/^.*\bSpeech\(\).*$/gm)].map((m) => m[0]);
      return made.length === 1 && /\bstatic let\b/.test(made[0]) && /static let model = OneModel\(/.test(source);
    };
    const model = read(phone, "Keyboard", "KeyboardModel.swift");
    expect(safe(model)).toBe(true);
    // Planted: one for each showing, as it was. iOS shows the new keyboard before the old one is gone.
    expect(safe(model.replace("private nonisolated static let speech", "private let speech"))).toBe(false);
  });

  it("looks for a lost signal as often as the rules say, on both sides", () => {
    expect(read(phone, "Keyboard", "KeyboardModel.swift")).toMatch(/now - lastLook >= row\.lookEvery \{ look\(\) \}/);
    expect(read(phone, "App", "Holder.swift")).toMatch(/let interval = desk\.lookEvery\n/);
  });

  it("keeps the simulator's stand-ins out of an app for a phone", () => {
    for (const file of ["App/VoiceFile.swift", "Keyboard/Shown.swift"]) {
      expect(fs.readFileSync(path.join(phone, file), "utf8"), file).toMatch(/^#if targetEnvironment\(simulator\)\n[\s\S]*#endif\n$/);
    }
    const users = swift(phone).filter((file) => !/UITests|VoiceFile|Shown/.test(file));
    for (const file of users) {
      const real = read(file).replace(/#if targetEnvironment\(simulator\)[\s\S]*?#endif/g, "");
      expect(/\bVoiceFile\b|\bShown\b|SOTTO_VOICE|SOTTO_SHOW/.exec(real)?.[0], name(file)).toBeUndefined();
    }
  });
});

describe("Sotto on the iPhone: the project", () => {
  const project = fs.readFileSync(path.join(phone, "project.yml"), "utf8");
  const plist = (target: string, file: string) => fs.readFileSync(path.join(phone, target, file), "utf8");

  it("keeps the names the install script and the free signing rely on", () => {
    expect(project).toMatch(/^name: SottoPhone$/m);
    expect(project).toContain("PRODUCT_NAME: Sotto\n");
    const ids = [...project.matchAll(/PRODUCT_BUNDLE_IDENTIFIER: (\S+)/g)].map((m) => m[1]);
    expect(ids.slice(0, 2)).toEqual(["dev.lukakljajic.sotto.phone", "dev.lukakljajic.sotto.phone.keyboard"]);
    for (const target of ["App", "Keyboard"]) expect(plist(target, `${target}.entitlements`)).toContain("<string>group.dev.lukakljajic.sotto</string>");
    // What the nightly install looks for is what this project makes.
    const script = fs.readFileSync(path.join(sotto, "../../ops/sotto-iphone-install.mjs"), "utf8");
    expect(BUNDLE_IDS).toEqual(ids.slice(0, 2));
    expect(APP_ID).toBe(ids[0]);
    for (const used of ['"SottoPhone.xcodeproj", "-scheme", "SottoPhone"', '"Release-iphoneos", "Sotto.app"', 'APP_GROUP = "group.dev.lukakljajic.sotto"', "env.SOTTO_TEAM = team"]) expect(script).toContain(used);
  });

  it("closes the microphone before the nightly install takes the phone for free", () => {
    const choices = /choices = \[([\d, ]+)\]/.exec(read(sotto, "Sources", "SottoCore", "PhoneHold.swift"))?.[1].split(",").map(Number) ?? [];
    expect(choices.length).toBeGreaterThan(0);
    expect(Math.max(...choices)).toBeLessThan(HOLD_MINUTES);
  });

  it("has no signing team in the repository, and catches one", () => {
    const team = (text: string) => /DEVELOPMENT_TEAM\s*[:=]\s*"?([A-Z0-9]{10})\b/.exec(text)?.[1];
    for (const file of filesIn(phone, /\.(yml|plist|entitlements|swift|mjs|json)$/)) expect(team(fs.readFileSync(file, "utf8")), name(file)).toBeUndefined();
    expect(project).toContain("DEVELOPMENT_TEAM: ${SOTTO_TEAM}");
    expect(team(project.replace("${SOTTO_TEAM}", "ABCDE12345"))).toBe("ABCDE12345");
    expect(fs.readFileSync(path.join(phone, ".gitignore"), "utf8")).toContain("SottoPhone.xcodeproj/");
  });

  it("asks for the microphone and goes on in the background, and nothing else", () => {
    const app = plist("App", "Info.plist");
    expect(app).toMatch(/<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
    expect(app).toMatch(/<key>UIBackgroundModes<\/key>\s*<array>\s*<string>audio<\/string>\s*<\/array>/);
    expect(app.match(/<key>NS\w+UsageDescription<\/key>/g)).toHaveLength(1);
    expect(plist("Keyboard", "Info.plist")).toMatch(/<key>RequestsOpenAccess<\/key>\s*<true\/>/);
  });

  it("says everything in plain words, with no em or en dash", () => {
    for (const file of [...swift(phone), path.join(sotto, "Sources", "SottoCore", "PhoneRow.swift")]) {
      expect(/[\u2013\u2014]/.test(fs.readFileSync(file, "utf8")), name(file)).toBe(false);
    }
  });
});
