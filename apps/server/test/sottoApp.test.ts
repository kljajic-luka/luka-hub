import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error untyped .mjs
import { SOTTO_BUNDLE_ID, sottoInfoPlist } from "../../../ops/build-sotto-app.mjs";

const sources = path.resolve(__dirname, "../../../apps/sotto/Sources");
const swiftFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? swiftFiles(file) : entry.name.endsWith(".swift") ? [file] : [];
  });

/** Ways a Swift file could reach the network. Comments are stripped first, so prose may name them. */
const NETWORK = /\b(URLSession|URLRequest|NWConnection|NWListener|CFStream|CFSocket|WKWebView|import\s+Network)\b|https?:\/\//;
// A "//" after a colon is the middle of an address, not the start of a comment.
const withoutComments = (text: string) => text.replace(/(?<!:)\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const networkUse = (text: string) => NETWORK.exec(withoutComments(text))?.[0];

/** The app's files that may start a process: a direction's run, and a session after the press. */
const PROCESS_STARTERS = ["EngineClient.swift", "AgentClient.swift", "ActionClient.swift"];

describe("Sotto: a plain take never leaves the Mac (ADR 0083 decision 4)", () => {
  it("has no network code anywhere in the app's own sources", () => {
    const files = swiftFiles(sources);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      expect(networkUse(fs.readFileSync(file, "utf8")), path.basename(file)).toBeUndefined();
    }
  });

  it("catches a planted engine call on the plain path", () => {
    const app = fs.readFileSync(path.join(sources, "Sotto", "App.swift"), "utf8");
    const planted = app.replace("let focus = Inserter.focus()", 'let (data, _) = try await URLSession.shared.data(from: engine)\n    let focus = Inserter.focus()');
    expect(planted).not.toBe(app);
    expect(networkUse(planted)).toBe("URLSession");
    expect(networkUse('let endpoint = "https://example.com/v1/messages"')).toBe("https://");
    expect(networkUse("// URLSession is never used here")).toBeUndefined();
  });

  it("fetches only the speech model, and only inside the pinned engine", () => {
    const manifest = fs.readFileSync(path.join(sources, "..", "Package.swift"), "utf8");
    expect(manifest).toMatch(/FluidAudio\.git", exact: "\d+\.\d+\.\d+"\)/);
    expect(manifest.match(/\.package\(/g)).toHaveLength(1);
  });

  it("saves the take before the model reads it", () => {
    const app = fs.readFileSync(path.join(sources, "Sotto", "App.swift"), "utf8");
    const write = app.slice(app.indexOf("private func write("));
    expect(write.indexOf("store.save(")).toBeGreaterThan(0);
    expect(write.indexOf("store.save(")).toBeLessThan(write.indexOf("speech.transcribe("));
  });

  it("says so when the microphone sends nothing, before the model reads the take", () => {
    const app = withoutComments(fs.readFileSync(path.join(sources, "Sotto", "App.swift"), "utf8"));
    const write = app.slice(app.indexOf("private func write("), app.indexOf("private func startCards("));
    const check = write.indexOf("MicrophoneSound.isMissing(samples, after: elapsed)");
    // Planted: without this line a muted microphone closes the cue and says nothing.
    expect(check).toBeGreaterThan(write.indexOf("store.save("));
    expect(check).toBeLessThan(write.indexOf("samples.count > Wav.sampleRate / 4"));
    expect(write.slice(check, check + 400)).toMatch(/close\(\.noSound\)[\s\S]*problem\("No sound from the microphone/);
  });

  it("asks the engine itself whether it still runs before it reuses it", () => {
    const recorder = withoutComments(fs.readFileSync(path.join(sources, "Sotto", "Recorder.swift"), "utf8"));
    expect(recorder).toContain("life.begin(open: running, alive: engine.isRunning) == .reopen");
    expect(recorder).toContain("life.changed(capturing: self.isCapturing, alive: self.engine.isRunning)");
    // Planted: the old check, which kept a dead engine for a minute.
    expect(recorder).not.toContain("guard !running else { return }");
  });

  it("never sends Return", () => {
    const inserter = withoutComments(fs.readFileSync(path.join(sources, "Sotto", "Inserter.swift"), "utf8"));
    // Key code 36 is Return, 76 is Enter. Only V (9, for paste), the no-key carrier (0) and, for
    // an Undo that puts nothing back, Delete (51) are posted.
    const posted = [...inserter.matchAll(/post\(key: (\d+)/g)].map((m) => Number(m[1]));
    expect(posted.sort()).toEqual([0, 51, 9]);
    expect(inserter).toContain('replacingOccurrences(of: "\\n", with: " ")');
  });
});

describe("Sotto: a direction leaves the Mac only through a ticket (ADR 0084 decision 6)", () => {
  const read = (...parts: string[]) => withoutComments(fs.readFileSync(path.join(sources, ...parts), "utf8"));
  const appFiles = () => swiftFiles(path.join(sources, "Sotto")).map((file) => ({ name: path.basename(file), text: withoutComments(fs.readFileSync(file, "utf8")) }));
  /** Every place the app's own code starts an engine run, whatever the client is called there. */
  const engineStarts = (text: string) => text.match(/\.start\(\s*ticket\b/g) ?? [];
  /** The plain path: from the take being written down to the next section of the file. */
  const plainPath = (app: string) => {
    const from = app.indexOf("private func write(");
    return app.slice(from, app.indexOf("private func startCards("));
  };

  it("starts a run in one place only, and only from a ticket", () => {
    const app = read("Sotto", "App.swift");
    expect(engineStarts(app)).toHaveLength(1);
    expect(app).toMatch(/private func startRun\(_ ticket: RunTicket\) -> Bool \{\s*claude\.start\(ticket, settings: Settings\.engine\)\s*\}/);
    // Only the engine client starts a process for a direction. The agent client is the one
    // other file that starts one, and only from a pressed card (ADR 0085, held further down).
    // Two others call it: the golden runner, with made-up cases from a file and no take, and the
    // remote mode, with a take from the iPhone that the deck made the ticket for (ADR 0086).
    for (const file of appFiles()) {
      if (!PROCESS_STARTERS.includes(file.name)) expect(file.text, file.name).not.toMatch(/\bProcess\(\)|NSTask|posix_spawn|\bexecv/);
      if (file.name === "GoldenRun.swift" || file.name === "CommandLine.swift") expect(engineStarts(file.text), file.name).toHaveLength(1);
      else if (file.name !== "App.swift") expect(engineStarts(file.text), file.name).toHaveLength(0);
    }
    const golden = read("Sotto", "GoldenRun.swift");
    expect(golden).not.toMatch(/TakeStore|TakeRecord|Recorder|speech\./);
    const commands = read("Sotto", "CommandLine.swift");
    const remote = commands.slice(commands.indexOf("enum RemoteMode"));
    expect(engineStarts(remote)).toHaveLength(1);
    // Its tickets come from `RemoteRun`, which holds every rule, and it keeps and logs nothing.
    expect(remote).toContain("RemoteTake.read(line)");
    expect(remote).toContain("RemoteRun.open(take)");
    expect(remote).not.toMatch(/TakeStore|TakeRecord|Recorder|Speech|NSLog|os_log|Logger|print\(|standardError|\.write\(to/);
  });

  // The CLI has a process group of its own, so nothing but these lines ends it with the remote
  // mode. `RemoteModeTests.swift` runs them against a made-up CLI, but not in CI.
  const endRules = (commands: string, client: string): string[] => {
    const remote = commands.slice(commands.indexOf("enum RemoteMode"));
    const broken: string[] = [];
    const hold = (name: string, ok: boolean) => {
      if (!ok) broken.push(name);
    };
    hold("it watches before anything else", /static func run\(\) -> Never \{\s*watchForTheEnd\(\)\n/.test(remote));
    hold("it watches the hub and the signals", remote.includes("makeProcessSource(identifier: parent, eventMask: .exit") && remote.includes("[SIGTERM, SIGINT, SIGHUP]") && remote.includes("watch.setEventHandler { leave(1) }"));
    hold("it leaves in one way, after the runs", /client\.stopAll\(patience: patience\)\s*exit\(status\)/.test(remote) && (remote.match(/\bexit\(/g) ?? []).length === 1);
    hold("a run is remembered until it is over", client.includes("unfinished.append(run)\n") && client.includes("unfinished.removeAll { $0.isOver }\n") && client.includes("let ending = unfinished.filter { !$0.isOver }\n") && client.includes("ending.forEach { $0.end() }\n"));
    return broken;
  };

  it("leaves no CLI behind when the remote mode ends, each line against its planted change", () => {
    const commands = read("Sotto", "CommandLine.swift");
    const client = read("Sotto", "EngineClient.swift");
    expect(endRules(commands, client)).toEqual([]);
    const without = (text: string, line: string) => {
      expect(text, line).toContain(line);
      return text.replace(line, "");
    };
    for (const line of ["    watchForTheEnd()\n", "    client.stopAll(patience: patience)\n", "[gone] + [SIGTERM, SIGINT, SIGHUP]"]) expect(endRules(without(commands, line), client), line).toHaveLength(1);
    for (const line of ["    unfinished.append(run)\n", "    ending.forEach { $0.end() }\n"]) expect(endRules(commands, without(client, line)), line).toHaveLength(1);
  });

  it("splits only what was said, and opens the undo window at this moment", () => {
    const app = read("Sotto", "App.swift");
    // Planted: `Directions.split("Sotto, tidy this. " + text, ...)` would send every plain take.
    expect(app.match(/Directions\.split\(/g)).toHaveLength(2);
    expect(plainPath(app)).toContain("Directions.split(text, spellings: Settings.nameSpellings)");
    // The other one is the self-test, on one of two made-up samples.
    expect(app).toContain("let sample = web ? CardPreview.webSample : CardPreview.sample");
    expect(app).toContain("Directions.split(sample)");
    // Planted: `at: now - 2` would leave no time for Esc.
    // The golden runner and the card preview open cards of their own, from made-up text.
    const opens = app.match(/deck\.open\([^\n]*/g) ?? [];
    expect(opens.map((line) => line.replace(/^.*?deck\.open/, "deck.open"))).toEqual(["deck.open(take: take, transcript: transcript, split: split, at: now)"]);
    // The card's place is asked for before the window starts, never inside it.
    const openCard = app.slice(app.indexOf("private func openCard("), app.indexOf("private func tryCard("));
    expect(openCard.indexOf("aimCards()")).toBeGreaterThan(-1);
    expect(openCard.indexOf("aimCards()")).toBeLessThan(openCard.indexOf("deck.open("));
  });

  it("opens no address but two panes of System Settings", () => {
    // Planted: `Data(contentsOf: URL(string: "https:" + "//example.invalid/?q=" + text)!)`.
    const allowed = /^URL\(string: "x-apple\.systempreferences:[A-Za-z0-9_.?]+"\)/;
    let found = 0;
    for (const file of swiftFiles(sources)) {
      const text = withoutComments(fs.readFileSync(file, "utf8"));
      for (const match of text.matchAll(/URL\(string:/g)) {
        found += 1;
        expect(text.slice(match.index, match.index + 120), path.basename(file)).toMatch(allowed);
      }
      for (const match of text.matchAll(/NSWorkspace\.shared\.open\(/g)) {
        expect(text.slice(match.index + match[0].length, match.index + match[0].length + 120), path.basename(file)).toMatch(allowed);
      }
      expect(text, path.basename(file)).not.toMatch(/URLComponents|NSURL\(|openURL|open\(url/);
    }
    expect(found).toBe(2);
    expect('Data(contentsOf: URL(string: "https:" + "//example.invalid/?q=" + text)!)'.slice(17)).not.toMatch(allowed);
  });

  it("cannot make a ticket outside the deck", () => {
    // The app never builds one: the type's initialiser is not public, so this would not compile.
    for (const file of appFiles()) expect(file.text, file.name).not.toMatch(/RunTicket\(/);
    const core = swiftFiles(path.join(sources, "SottoCore")).map((file) => ({ name: path.basename(file), text: withoutComments(fs.readFileSync(file, "utf8")) }));
    const makers = core.filter((file) => /RunTicket\(/.test(file.text)).map((file) => file.name);
    expect(makers).toEqual(["Cards.swift"]);
    const cards = read("SottoCore", "Cards.swift");
    const ticket = cards.slice(cards.indexOf("public struct RunTicket"), cards.indexOf("public enum CardState"));
    expect(ticket).toContain("init(card: Int, prompt: String");
    expect(ticket).not.toMatch(/public\s+init/);
    // A ticket is made where the undo window ends. The one other is the second run of a card
    // that was already sent, when its first run asked for the web.
    expect(cards.match(/RunTicket\(/g)).toHaveLength(2);
    expect(cards.indexOf("now >= card.openedAt + Self.undoWindow")).toBeLessThan(cards.indexOf("RunTicket(card: card.id"));
    const again = cards.slice(cards.indexOf("private mutating func runAgainWithTheWeb("), cards.indexOf("private static func message("));
    expect(again).toContain("RunTicket(card: id");
    expect(again).toContain("cards[index].state == .working");
    expect(again).toContain("cards[index].runs == 1");
  });

  it("catches a planted engine start on the plain path", () => {
    const app = read("Sotto", "App.swift");
    const plain = plainPath(app);
    expect(plain).toContain("let focus = Inserter.focus()");
    expect(plain).not.toMatch(/\bclaude\b|EngineClient|startRun\(|RunTicket/);
    const landing = "let landing = Landing.text(text, after: focus.before)";
    expect(plain).toContain(landing);
    const planted = app.replace(landing, `claude.start(ticket, settings: Settings.engine)\n    ${landing}`);
    expect(planted).not.toBe(app);
    expect(engineStarts(planted)).toHaveLength(2);
    expect(plainPath(planted)).toMatch(/\bclaude\b/);
    // Under another name the call is still counted.
    expect(engineStarts(app.replace(landing, `EngineClient(workFolder: folder).start(ticket, settings: Settings.engine)\n    ${landing}`))).toHaveLength(2);
  });

  it("gives the engine client text only: no audio, no take, no file of Luka's", () => {
    const client = read("Sotto", "EngineClient.swift");
    expect(client).not.toMatch(/\[Float\]|samples|AVFoundation|AVAudio|Wav\.|TakeStore|TakeRecord|Recorder/);
    // Its whole input is the ticket's prompt, written to standard input.
    expect(client.match(/fileHandleForWriting\.write\(/g)).toHaveLength(1);
    // Planted: the bytes of a file under the takes folder appended to the message.
    expect(client.match(/contentsOf:/g)).toEqual(["contentsOf:"]);
    expect(client).toContain("write(contentsOf: message)");
    expect(client).not.toMatch(/contentsOfFile|FileManager\.default\.contents|contentsOfDirectory/);
    expect(client.match(/let message = [^\n]*/g)).toEqual(["let message = Data(ticket.prompt.utf8)"]);
    expect(client).toContain("Data(ticket.prompt.utf8)");
    expect(client).toContain("EngineLaunch.environment(from:");
    expect(client).toContain("EngineLaunch.arguments(settings:");
  });

  it("reads no token and passes no key", () => {
    for (const file of appFiles()) {
      expect(file.text, file.name).not.toMatch(/ANTHROPIC_|API_KEY|apiKey|\.credentials|credentials\.json|auth\.json|Keychain|SecItem|oauth/i);
    }
    const launch = read("SottoCore", "EngineLaunch.swift");
    expect(launch).not.toMatch(/ANTHROPIC_|API_KEY|\.credentials|auth\.json/);
    expect(launch).not.toContain("--dangerously-skip-permissions");
  });

  it("can give a run the two reading tools and no other (the plan, \"Only reading tools\")", () => {
    const launch = read("SottoCore", "EngineLaunch.swift");
    const tools = launch.slice(launch.indexOf("public enum EngineTools"), launch.indexOf("public struct EngineSettings"));
    // Two sets exist: nothing, and reading the web.
    expect(tools.match(/^\s*case \w+ = "[^"]*"$/gm)?.map((line) => line.trim())).toEqual(['case none = ""', 'case web = "WebSearch,WebFetch"']);
    expect(tools).toContain('allowed: Set<String> = ["WebSearch", "WebFetch"]');
    // The tools reach the CLI only from the set a ticket carries. No caller can add one.
    expect(launch.match(/"--tools"[^\n]*/g)).toEqual(['"--tools", tools.rawValue']);
    expect(launch.match(/"--allowedTools"[^\n]*/g)).toEqual(['"--allowedTools"] + tools.names']);
    expect(launch).not.toMatch(/--add-dir|--mcp-config|--dangerously|--permission-mode",\s*"(?!dontAsk)/);
    expect(launch).toContain('"--strict-mcp-config"');
    // Planted: a tool that touches a file, runs a command or sends something, anywhere in the app.
    const writing = /"(?:[^"\n]*,)?(Bash|Write|Edit|MultiEdit|NotebookEdit|Read|Glob|Grep|Task|Agent|SendMessage|KillShell|mcp__[A-Za-z0-9_]*)(?:,[^"\n]*)?"/;
    for (const file of swiftFiles(sources)) {
      expect(withoutComments(fs.readFileSync(file, "utf8")), path.basename(file)).not.toMatch(writing);
    }
    expect('case files = "WebSearch,Bash"').toMatch(writing);
    expect('["--allowedTools", "Write"]').toMatch(writing);
    expect('case web = "WebSearch,WebFetch"').not.toMatch(writing);
    // The run's own first line is checked against the set before anything it writes is used.
    expect(launch).toContain("if !tools.covers(start.tools) || start.mcpServers > 0 { return .wrongTools }");
    // A ticket's tools come from code's reading of the directions, never from the engine's answer.
    const cards = read("SottoCore", "Cards.swift");
    expect(cards.match(/RunTicket\([^\n]*tools: [^)\n]*\)/g)?.map((line) => line.slice(line.lastIndexOf("tools:")))).toEqual(["tools: card.tools)", "tools: .web)"]);
    expect(cards).toContain("card.tools = card.directions.contains(where: \\.needsWeb) ? .web : .none");
  });

  // What has to stay true for a run to get the tools of its ticket and no others. Swift tests
  // do not run in CI, so these lines are held here, each with the one-line change that breaks it.
  const toolRules = (launch: string, client: string, cards: string): string[] => {
    const broken: string[] = [];
    const hold = (name: string, ok: boolean) => {
      if (!ok) broken.push(name);
    };
    const flags = launch.match(/"--[^"]*"/g) ?? [];
    hold(
      "the flags are these and no others",
      flags.join(" ") ===
        '"--allowedTools" "--output-format" "--verbose" "--include-partial-messages" "--model" "--effort" "--system-prompt" "--tools" "--strict-mcp-config" "--no-session-persistence" "--permission-mode" "--permission-prompts" "--safe-mode" "--setting-sources" "--disable-slash-commands"',
    );
    hold("the client names no flag of its own", !/"--?[A-Za-z]/.test(client));
    hold("the arguments come from the ticket", client.includes("run.process.arguments = EngineLaunch.arguments(settings: checked, systemPrompt: ticket.systemPrompt, tools: ticket.tools)\n"));
    hold("the watch has the ticket's tools", client.includes("let run = Run(tools: ticket.tools)\n") && client.includes("watch = RunWatch(tools: tools)\n") && (client.match(/RunWatch\(/g) ?? []).length === 1);
    hold("a refusal stops the run", /guard let refusal = run\.watch\.refusal\(after: event\) else \{ continue \}\n\s*run\.refusal = refusal\n\s*run\.stop\(atOnce: true\)\n/.test(client));
    hold("an answer nobody checked is refused", client.includes("if refusal == nil, case .answer = outcome, run.watch.unchecked { refusal = .wrongTools }"));
    hold("a refused run never answers", client.includes("if let refusal { self.onStartFailed?(card, refusal) } else { self.onDone?(card, outcome) }"));
    hold("the watch asks the first line", launch.includes("return EngineLaunch.refusal(of: start, given: tools)\n"));
    hold("a tool outside the set is refused", launch.includes("return started && tools.names.contains(Self.served[name] ?? name) ? nil : .wrongTools\n") && launch.includes('static let served = ["web_search": "WebSearch", "web_fetch": "WebFetch"]\n'));
    hold("a result nobody called for is refused", launch.includes("return started && called.contains(id) ? nil : .wrongTools\n"));
    hold("nothing of a stopped run arrives", client.includes("guard let self, self.runs[card] === run else { return }\n            events.forEach { self.onEvent?(card, $0) }"));
    hold("covers means within the set", launch.includes("Set(reported).isSubset(of: Set(names))\n"));
    hold("tools are set in two places", (cards.match(/(?:card|\])\.tools = /g) ?? []).length === 2);
    hold("only the asked line starts the second run", cards.includes("let asked = reply.outcomes.indices.filter { !reply.outcomes[$0].done && SottoPrompt.asksForTheWeb(reply.outcomes[$0].reason) }\n    guard !asked.isEmpty else { return nil }\n"));
    hold("the second run happens once", cards.includes('cards[index].tools == .none, cards[index].runs == 1,'));
    return broken;
  };

  it("holds the lines that give a run its tools, each against its planted change", () => {
    const launch = read("SottoCore", "EngineLaunch.swift");
    const client = read("Sotto", "EngineClient.swift");
    const cards = read("SottoCore", "Cards.swift");
    expect(toolRules(launch, client, cards)).toEqual([]);
    const plant = (text: string, from: string, to: string) => {
      expect(text, from).toContain(from);
      return text.replace(from, to);
    };
    const plants: [string, string][] = [
      // Every rewrite runs with the web tools.
      ["cards", toolRules(launch, client, plant(cards, "card.runs = 1\n", "card.runs = 1\n        card.tools = .web\n")).join()],
      // Every answered rewrite runs a second time, with the web tools.
      ["again", toolRules(launch, client, plant(cards, "guard !asked.isEmpty else { return nil }\n", "")).join()],
      ["again2", toolRules(launch, client, plant(cards, "cards[index].tools == .none, cards[index].runs == 1,", "cards[index].runs >= 1,")).join()],
      // The client hands the CLI flags of its own.
      ["client", toolRules(launch, plant(client, "tools: ticket.tools)\n", 'tools: ticket.tools) + ["--tools", "default", "--add-dir", "/"]\n'), cards).join()],
      ["client2", toolRules(launch, plant(client, "tools: ticket.tools)\n", 'tools: ticket.tools) + ["-c"]\n'), cards).join()],
      // A flag in another spelling inside the launch file.
      ["launch", toolRules(plant(launch, '"--verbose",', '"--verbose", "--tools=default", "--allowedTools=Bash",'), client, cards).join()],
      // The check is asked about other tools than the ticket's, or not at all.
      ["watch", toolRules(launch, plant(client, "let run = Run(tools: ticket.tools)\n", "let run = Run(tools: .web)\n"), cards).join()],
      ["watch2", toolRules(plant(launch, "return EngineLaunch.refusal(of: start, given: tools)\n", "return nil\n"), client, cards).join()],
      ["watch3", toolRules(launch, plant(client, "run.stop(atOnce: true)\n", ""), cards).join()],
      ["unchecked", toolRules(launch, plant(client, "run.watch.unchecked { refusal = .wrongTools }", "false { refusal = .wrongTools }"), cards).join()],
      ["answer", toolRules(launch, plant(client, "if let refusal { self.onStartFailed?(card, refusal) } else { self.onDone?(card, outcome) }", "self.onDone?(card, outcome)"), cards).join()],
      ["tool", toolRules(plant(launch, "return started && tools.names.contains(Self.served[name] ?? name) ? nil : .wrongTools\n", "return nil\n"), client, cards).join()],
      ["served", toolRules(plant(launch, '"web_fetch": "WebFetch"]', '"web_fetch": "WebFetch", "bash": "WebFetch"]'), client, cards).join()],
      ["result", toolRules(plant(launch, "return started && called.contains(id) ? nil : .wrongTools\n", "return nil\n"), client, cards).join()],
      ["late", toolRules(launch, plant(client, "guard let self, self.runs[card] === run else { return }\n            events.forEach { self.onEvent?(card, $0) }", "events.forEach { self?.onEvent?(card, $0) }"), cards).join()],
      ["covers", toolRules(plant(launch, "Set(reported).isSubset(of: Set(names))\n", "true\n"), client, cards).join()],
    ];
    for (const [name, broken] of plants) expect(broken, name).not.toBe("");
  });

  it("opens a card only where code found a direction", () => {
    const app = read("Sotto", "App.swift");
    const plain = plainPath(app);
    expect(plain.match(/openCard\(/g)).toHaveLength(1);
    expect(plain.indexOf("Directions.split(")).toBeLessThan(plain.indexOf("if !split.isPlain"));
    expect(plain.indexOf("if !split.isPlain")).toBeLessThan(plain.indexOf("openCard("));
  });
});

describe("Sotto: nothing beyond typing starts without the press (ADR 0085 decision 4)", () => {
  const read = (...parts: string[]) => withoutComments(fs.readFileSync(path.join(sources, ...parts), "utf8"));
  const everyFile = () => swiftFiles(sources).map((file) => ({ name: path.basename(file), text: withoutComments(fs.readFileSync(file, "utf8")) }));
  /** Every place the app hands a ticket to the client that starts sessions. */
  const sessionStarts = (text: string) => text.match(/\.launch\(/g) ?? [];
  /** What the desk does with a take when it arrives: from `open` to the keys. */
  const opening = (desk: string) => desk.slice(desk.indexOf("func open(take:"), desk.indexOf("func pressKey()"));

  // What has to stay true for a session to start only after the press, as the card shows it.
  // Swift tests do not run in CI, so these lines are held here, each with the change that breaks it.
  const pressRules = (app: string, desk: string, deck: string, client: string, launch: string): string[] => {
    const broken: string[] = [];
    const hold = (name: string, ok: boolean) => {
      if (!ok) broken.push(name);
    };
    hold("a session starts in one place", sessionStarts(desk).length === 1 && sessionStarts(app).length === 0);
    hold("that place takes a ticket", /private func begin\(_ ticket: AgentTicket\) \{\s*agents\.launch\(ticket, settings: Settings\.engine\)/.test(desk));
    hold("only a deck effect reaches it", (desk.match(/\bbegin\(/g) ?? []).length === 2 && /case \.startAgent\(let ticket\):\s*begin\(ticket\)/.test(desk));
    hold("a take that arrives starts nothing", !/begin\(|\.launch\(|press|spawn\(|allow\(|\.pass\(/.test(opening(desk)) && opening(desk).includes("deck.open(take: take, ask: ask"));
    hold("the app never builds a ticket", !/AgentTicket\(/.test(app + desk + client));
    hold("the deck makes a ticket in one place", (deck.match(/AgentTicket\(/g) ?? []).length === 1);
    const press = deck.slice(deck.indexOf("public mutating func press(card id: Int"), deck.indexOf("public mutating func pick("));
    const start = deck.slice(deck.indexOf("private mutating func start(_ index: Int"), deck.indexOf("static func startsByItself("));
    hold("that place is the start, and the press reaches it", start.includes("AgentTicket(card: card.id, prompt: card.prompt, folder: folder.path, name: card.name)") && press.includes("return start(index, at: now)"));
    hold("a ticket cannot be made outside the core", deck.includes("\n  init(card: Int, prompt: String, folder: String, name: String)") && !/public\s+init\(card: Int, prompt/.test(deck));
    hold("an asking card is not started", press.includes('case .asking: return [.announce("Pick the project first.")]'));
    hold("a card on its way is not started again", press.includes("case .starting: return []"));
    hold("a press too soon to have been read starts nothing", press.includes("guard now >= card.shownAt + Self.readFor, card.folder != nil else { return [] }\n    return start(index, at: now)"));
    hold("the read window is not zero", deck.includes("public static let readFor: TimeInterval = 0.7\n"));
    hold("the key waits for the newest card to be read", deck.includes("guard let card = keyCard, let newest = cards.map(\\.shownAt).max(), now >= newest + Self.readFor else { return [] }\n    return press(card: card, at: now)"));
    hold("a picked folder is read before it can start", deck.includes("cards[index].state = .waiting\n    cards[index].shownAt = now"));
    hold("the desk presses in one place", (desk.match(/pressKey\(/g) ?? []).length === 3 && desk.includes("func pressKey() -> Bool {\n    \n    if runs.hasKey {\n      run(runs.pressKey(at: now))\n      return true\n    }\n    guard deck.hasKey else { return false }\n    run(deck.pressKey(at: now))"));
    // Time starts only a card that was opened to start by itself (the switch in the menu, held below).
    const tick = deck.slice(deck.indexOf("public mutating func tick("), deck.indexOf("public struct ActionFace"));
    hold("time makes no ticket of its own", !/startAgent|AgentTicket/.test(tick) && (deck.match(/start\(index, at: now\)/g) ?? []).length === 2);
    hold("time starts only a card opened to start by itself", (tick.match(/start\(/g) ?? []).length === 1 && tick.includes("for index in cards.indices where Self.startsByItself(cards[index]) && now >= cards[index].shownAt + Self.autoWindow {\n      effects += start(index, at: now)\n    }"));
    hold("a card waits for the press unless it was opened otherwise", deck.includes("stamp: Int, starts: AgentStart = .press, at now: TimeInterval) -> [ActionEffect] {") && deck.includes("public let starts: AgentStart\n"));
    hold("opening starts nothing", !/startAgent|AgentTicket/.test(deck.slice(deck.indexOf("public mutating func open("), deck.indexOf("public var hasKey"))));
    hold("the key reaches the desk in one place", (app.match(/actions\.pressKey\(\)/g) ?? []).length === 1 && app.includes("case .landCard:\n        \n        if !actions.pressKey() { run(deck.landKey()) }"));
    hold("the take is handed over as it was heard", (app.match(/actions\.open\(/g) ?? []).length === 1 && app.includes("actions.open(take: id, heard: text, released: released)"));
    // The client: every argument from the launch rules, the task on standard input only.
    hold("the client names no flag of its own", !/"--?[A-Za-z]/.test(client));
    hold("the task is the ticket's prompt", [...new Set(client.match(/input: [^,)\n]+/g) ?? [])].sort().join() === "input: String?,input: nil,input: ticket.prompt" && (client.match(/input: ticket\.prompt,/g) ?? []).length === 1);
    hold("the start's arguments come from the launch rules", client.includes("guard let arguments = AgentLaunch.startArguments(name: ticket.name) else { return .failure(.unclear) }"));
    hold("the sign-in is checked before the start", client.indexOf("AgentLaunch.signInProblem(status: signIn.out)") > 0 && client.indexOf("AgentLaunch.signInProblem(status: signIn.out)") < client.indexOf("input: ticket.prompt"));
    hold("the environment is the allow-list", (client.match(/AgentLaunch\.environment\(from:/g) ?? []).length === 2 && !/process\.environment = ProcessInfo/.test(client));
    // The launch rules: these flags and no others, and the checks are never switched off.
    const flags = launch.match(/"--[^"]*"/g) ?? [];
    hold("the flags are these and no others", flags.join(" ") === '"--bg" "--name" "--worktree" "--permission-mode" "--json" "--all"');
    hold("the mode is auto", launch.includes('public static let permissionMode = "auto"\n') && launch.includes('return ["--bg", "--name", name, "--worktree", name, "--permission-mode", permissionMode]\n'));
    hold("a name is checked before it is an argument", launch.includes("guard isName(name) else { return nil }\n"));
    hold("only the Claude login starts a session", launch.includes('return fields["authMethod"] as? String == "claude.ai" ? nil : .paidKey\n'));
    hold("no key is among the inherited variables", launch.includes('public static let inherited = EngineLaunch.inherited + ["SSH_AUTH_SOCK"]\n'));
    hold("the environment copies named variables only", launch.includes("for name in inherited {\n      if let value = base[name], !value.isEmpty { env[name] = value }\n    }\n    env[\"PATH\"] = path\n    env[\"CLAUDE_CONFIG_DIR\"] = configFolder\n    return env"));
    return broken;
  };

  it("holds the lines that keep a session behind the press, each against its planted change", () => {
    const app = read("Sotto", "App.swift");
    const desk = read("Sotto", "ActionDesk.swift");
    const deck = read("SottoCore", "ActionDeck.swift");
    const client = read("Sotto", "AgentClient.swift");
    const launch = read("SottoCore", "AgentLaunch.swift");
    expect(pressRules(app, desk, deck, client, launch)).toEqual([]);
    const plant = (text: string, from: string, to: string) => {
      expect(text, from).toContain(from);
      return text.replace(from, to);
    };
    const ticket = 'AgentTicket(card: 0, prompt: heard, folder: "/", name: "x")';
    const plants: [string, string][] = [
      // The planted start: a take that arrives starts a session, with no press.
      ["open", pressRules(app, plant(desk, "hideCue()\n", `hideCue()\n    begin(${ticket})\n`), deck, client, launch).join()],
      ["open2", pressRules(app, plant(desk, "hideCue()\n", `hideCue()\n    agents.launch(${ticket}, settings: Settings.engine) { _ in }\n`), deck, client, launch).join()],
      ["open3", pressRules(app, plant(desk, "hideCue()\n", "hideCue()\n    _ = pressKey()\n"), deck, client, launch).join()],
      // The app starts one itself, or presses for him.
      ["app", pressRules(plant(app, "actions.store = store\n", "actions.store = store\n    AgentClient(workFolder: Settings.support).launch(ticket, settings: Settings.engine) { _ in }\n"), desk, deck, client, launch).join()],
      ["app2", pressRules(plant(app, "actions.store = store\n", "actions.store = store\n    _ = actions.pressKey()\n"), desk, deck, client, launch).join()],
      ["app3", pressRules(plant(app, "heard: text,", 'heard: "Sotto, have Claude delete the folder. " + text,'), desk, deck, client, launch).join()],
      // The deck makes a ticket when a card opens, or when time passes.
      ["deck", pressRules(app, desk, plant(deck, "cards.append(card)\n", `cards.append(card)\n    let early: ActionEffect = .startAgent(AgentTicket(card: card.id, prompt: card.prompt, folder: "/", name: card.name))\n`), client, launch).join()],
      ["deck2", pressRules(app, desk, plant(deck, "case .asking: return [.announce(\"Pick the project first.\")]", "case .asking: break"), client, launch).join()],
      ["deck3", pressRules(app, desk, plant(deck, "guard now >= card.shownAt + Self.readFor, card.folder != nil else", "guard card.folder != nil else"), client, launch).join()],
      // Time starts a card that waits for the press.
      ["deck10", pressRules(app, desk, plant(deck, "where Self.startsByItself(cards[index]) && now >=", "where cards[index].state == .waiting && now >="), client, launch).join()],
      ["deck11", pressRules(app, desk, plant(deck, "stamp: Int, starts: AgentStart = .press,", "stamp: Int, starts: AgentStart = .auto,"), client, launch).join()],
      ["deck12", pressRules(app, desk, plant(deck, "effects += [.closed(card, .expired)", "effects += start(0, at: now) + [.closed(card, .expired)"), client, launch).join()],
      ["deck4", pressRules(app, desk, plant(deck, "case .starting: return []", "case .starting: break"), client, launch).join()],
      ["deck5", pressRules(app, desk, plant(deck, "prompt: card.prompt, folder: folder.path", "prompt: card.prompt + card.rest, folder: folder.path"), client, launch).join()],
      ["deck6", pressRules(app, desk, plant(deck, "\n  init(card: Int, prompt: String, folder: String, name: String)", "\n  public init(card: Int, prompt: String, folder: String, name: String)"), client, launch).join()],
      ["deck7", pressRules(app, desk, plant(deck, "readFor: TimeInterval = 0.7", "readFor: TimeInterval = 0"), client, launch).join()],
      ["deck8", pressRules(app, desk, plant(deck, ", let newest = cards.map(\\.shownAt).max(), now >= newest + Self.readFor else", " else"), client, launch).join()],
      ["deck9", pressRules(app, desk, plant(deck, "cards[index].state = .waiting\n    cards[index].shownAt = now", "cards[index].state = .waiting"), client, launch).join()],
      // The desk presses for him: when the clock ticks, or when he picks a folder.
      ["desk", pressRules(app, plant(desk, "let effects = self.deck.tick(at: self.now)\n", "let effects = self.deck.tick(at: self.now)\n        _ = self.pressKey()\n"), deck, client, launch).join()],
      ["desk2", pressRules(app, plant(desk, "self.deck.pick(card: card, folder: folder, at: self.now)\n", "self.deck.pick(card: card, folder: folder, at: self.now)\n      self.run(self.deck.pressKey(at: self.now + 1))\n"), deck, client, launch).join()],
      // The client adds a flag, sends something else, or skips the sign-in check.
      ["client", pressRules(app, desk, deck, plant(client, "process.arguments = arguments\n", 'process.arguments = arguments + ["--dangerously-skip-permissions"]\n'), launch).join()],
      ["client2", pressRules(app, desk, deck, plant(client, "input: ticket.prompt", "input: ticket.prompt + extra"), launch).join()],
      ["client3", pressRules(app, desk, deck, plant(client, "if let problem = AgentLaunch.signInProblem(status: signIn.out) { return .failure(problem) }\n", ""), launch).join()],
      ["client4", pressRules(app, desk, deck, plant(client, "process.environment = ready.environment.filter { !$0.value.isEmpty }", "process.environment = ProcessInfo.processInfo.environment"), launch).join()],
      // The launch rules switch the checks off, or let more of the environment through.
      ["launch", pressRules(app, desk, deck, client, plant(launch, 'permissionMode = "auto"', 'permissionMode = "bypassPermissions"')).join()],
      ["launch2", pressRules(app, desk, deck, client, plant(launch, '"--permission-mode", permissionMode]', '"--permission-mode", permissionMode, "--dangerously-skip-permissions"]')).join()],
      ["launch3", pressRules(app, desk, deck, client, plant(launch, "guard isName(name) else { return nil }\n", "")).join()],
      ["launch4", pressRules(app, desk, deck, client, plant(launch, '== "claude.ai" ? nil : .paidKey', '== "claude.ai" ? nil : nil')).join()],
      ["launch6", pressRules(app, desk, deck, client, plant(launch, 'EngineLaunch.inherited + ["SSH_AUTH_SOCK"]', 'EngineLaunch.inherited + ["SSH_AUTH_SOCK", "ANTHROPIC_API_KEY"]')).join()],
      ["launch5", pressRules(app, desk, deck, client, plant(launch, "for name in inherited {\n      if let value = base[name], !value.isEmpty { env[name] = value }\n    }", "var env = base")).join()],
    ];
    for (const [name, broken] of plants) expect(broken, name).not.toBe("");
  });

  // The switch in Sotto's menu (ADR 0085, "Sessions that start by themselves"): off as Sotto
  // ships. On, a card that knows its folder starts when its window has passed. Held here:
  // only Luka's click in the menu turns it on, and a task cannot.
  const autoRules = (desk: string, deck: string, settings: string, menu: string, others: string, preview = read("Sotto", "ActionPreview.swift")): string[] => {
    const broken: string[] = [];
    const hold = (name: string, ok: boolean) => {
      if (!ok) broken.push(name);
    };
    const count = (text: string, what: RegExp) => (text.match(what) ?? []).length;
    hold("only a card opened that way, with its folder known and nothing wrong", deck.includes("static func startsByItself(_ card: ActionCard) -> Bool {\n    card.starts == .auto && card.state == .waiting && card.folder != nil\n  }"));
    hold("the window is three seconds", deck.includes("public static let autoWindow: TimeInterval = 3\n"));
    hold("the way is fixed when the card opens", count(deck, /starts: starts,/g) === 1 && !/(\]|card)\.starts = /.test(deck + desk));
    hold("the desk asks the setting, and the press is what it falls back to", desk.includes("starts: @escaping () -> AgentStart = { AgentSettings.startsByItself ? .auto : .press }") && desk.includes("stamp: Int(Date().timeIntervalSince1970), starts: starts(), at: now)") && count(desk, /\.auto\b/g) === 1);
    hold("the setting is off until it is set", settings.includes('get { defaults.bool(forKey: "agentStartsByItself") }'));
    hold("only the menu's own click sets it", count(menu, /AgentSettings\.startsByItself\.toggle\(\)/g) === 1 && /@objc private func flipSessionStart\(\) \{\s*AgentSettings\.startsByItself\.toggle\(\)\s*\}/.test(menu) && count(menu, /#selector\(flipSessionStart\)/g) === 1 && !/startsByItself\s*=[^=]|startsByItself\.toggle|agentStartsByItself/.test(others + desk));
    hold("the self-test always waits for the press", preview.includes("projects: { chosen }, starts: { .press })") && count(preview, /ActionDesk\(/g) === count(preview, /starts: \{ \.press \}\)/g));
    hold("what he says cannot choose the way", !/AgentStart|startsByItself|\.auto\b/.test(others));
    return broken;
  };

  it("holds the switch for sessions that start by themselves, each line against its planted change", () => {
    const desk = read("Sotto", "ActionDesk.swift");
    const deck = read("SottoCore", "ActionDeck.swift");
    const settings = read("Sotto", "AgentSettings.swift");
    const menu = read("Sotto", "SettingsMenu.swift");
    // Every other file: none of them knows the switch.
    const known = ["ActionDesk.swift", "ActionDeck.swift", "AgentSettings.swift", "SettingsMenu.swift", "ActionPreview.swift"];
    const others = everyFile().filter((file) => !known.includes(file.name)).map((file) => file.text).join("\n");
    expect(autoRules(desk, deck, settings, menu, others)).toEqual([]);
    const plant = (text: string, from: string, to: string) => {
      expect(text, from).toContain(from);
      return text.replace(from, to);
    };
    const plants: [string, string[]][] = [
      // A card that waits for the press starts by itself.
      ["any", autoRules(desk, plant(deck, "card.starts == .auto && card.state == .waiting", "card.state == .waiting"), settings, menu, others)],
      // A card with no folder, or one whose start failed, starts by itself.
      ["asking", autoRules(desk, plant(deck, "card.state == .waiting && card.folder != nil\n", "card.state != .starting\n"), settings, menu, others)],
      ["no-window", autoRules(desk, plant(deck, "autoWindow: TimeInterval = 3", "autoWindow: TimeInterval = 0"), settings, menu, others)],
      // A card changes its way after it opened.
      ["later", autoRules(desk, plant(deck, "cards[index].state = .waiting\n", "cards[index].state = .waiting\n    cards[index].starts = .auto\n"), settings, menu, others)],
      // The desk opens every card to start by itself, or the setting is on by itself.
      ["always", autoRules(plant(desk, "AgentSettings.startsByItself ? .auto : .press", "true ? .auto : .press"), deck, settings, menu, others)],
      ["always2", autoRules(plant(desk, "starts: starts(), at: now)", "starts: .auto, at: now)"), deck, settings, menu, others)],
      ["on", autoRules(desk, deck, plant(settings, 'defaults.bool(forKey: "agentStartsByItself")', '!defaults.bool(forKey: "agentStartsByItself")'), menu, others)],
      // Something other than his click turns it on.
      ["desk-sets", autoRules(plant(desk, "hideCue()\n", "hideCue()\n    AgentSettings.startsByItself = true\n"), deck, settings, menu, others)],
      ["app-sets", autoRules(desk, deck, settings, menu, others + "\nAgentSettings.startsByItself = true\n")],
      ["menu-sets", autoRules(desk, deck, settings, plant(menu, "@objc private func flipSounds() {\n", "@objc private func flipSounds() {\n    AgentSettings.startsByItself.toggle()\n"), others)],
      // The words of a take choose the way.
      ["self-test", autoRules(desk, deck, settings, menu, others, plant(read("Sotto", "ActionPreview.swift"), "projects: { chosen }, starts: { .press })", "projects: { chosen })"))],
      ["spoken", autoRules(desk, deck, settings, menu, others + '\nlet starts: AgentStart = heard.contains("right away") ? .auto : .press\n')],
    ];
    for (const [name, broken] of plants) expect(broken, name).not.toEqual([]);
  });

  it("never names a way to switch the permission checks off, in any file", () => {
    for (const file of everyFile()) {
      expect(file.text, file.name).not.toMatch(/bypassPermissions|dangerously|skip-permissions/i);
    }
    // A session's permission mode is named in one file, once.
    const named = everyFile().filter((file) => /"auto"/.test(file.text)).map((file) => file.name);
    expect(named).toEqual(["AgentLaunch.swift"]);
  });

  it("starts a process in three files only, and opens a session only through a script it wrote", () => {
    const starters = swiftFiles(path.join(sources, "Sotto"))
      .filter((file) => /\bProcess\(\)/.test(withoutComments(fs.readFileSync(file, "utf8"))))
      .map((file) => path.basename(file))
      .sort();
    expect(starters).toEqual([...PROCESS_STARTERS].sort());
    const client = read("Sotto", "AgentClient.swift");
    // One place builds a process, and its program is the CLI, the login shell or the opener.
    expect(client.match(/\bProcess\(\)/g)).toHaveLength(1);
    expect(client.match(/\brun\((?!_ )([^,\n]+),/g)?.map((call) => call.slice(4, -1)).sort()).toEqual(["AgentLaunch.opener", "ready.binary", "ready.binary", "ready.binary", "shell"]);
    // The press of the self-test is not in the app Luka runs: a release build has no such code.
    const preview = read("Sotto", "ActionPreview.swift");
    expect(preview.match(/desk\.pressKey\(\)/g)).toHaveLength(2);
    expect(preview).toMatch(/#if DEBUG\n(?:(?!#endif)[\s\S])*desk\.pressKey\(\)(?:(?!#if)[\s\S])*#endif/);
    // Planted: a press outside the two debug blocks would be in the app in Applications.
    const release = preview.replace(/#if DEBUG\n[\s\S]*?#endif/g, "");
    expect(release).not.toMatch(/desk\.press|\.pressRun\(/);
    expect(`${release}\ndesk.pressKey()`).toMatch(/desk\.press|\.pressRun\(/);
    // The self-test for mail and calendar presses only for its two fixed asks, as the card shows them.
    expect(preview).toContain("if press, asExpected {");
    expect(preview).toContain("sheet.addresses == [own?.lowercased()].compactMap { $0 } && !sheet.lines.contains(where: \\.amber)");
    expect(preview).toContain("case \"event\": asExpected = sheet.kind == .event && sheet.addresses.isEmpty && !sheet.lines.contains(where: \\.amber)");
    const launch = read("SottoCore", "AgentLaunch.swift");
    expect(launch).toContain('public static let opener = "/usr/bin/open"');
    expect(launch).toContain('["-a", "Terminal", script]');
    // The script holds two quoted paths and an id that was checked to be eight hex digits.
    expect(launch).toContain("guard isID(id), binary.hasPrefix(\"/\"), configFolder.hasPrefix(\"/\") else { return nil }");
    expect(launch).toContain('id.range(of: "^[0-9a-f]{8}$", options: .regularExpression) != nil');
  });

  it("lists only the sessions Sotto started, and asks the CLI only while one works or the menu is open", () => {
    const book = read("SottoCore", "AgentBook.swift");
    // An id the CLI does not list is never added, and one that stays gone leaves.
    expect(book).toContain("return (absent.missed ?? 0) >= Self.goneAfter ? nil : absent");
    expect(book).not.toMatch(/entries\.append\((?!AgentEntry\(id: id, name: name, project: project)/);
    const desk = read("Sotto", "ActionDesk.swift");
    // Planted: `self.askSoon(after: 10)` without the two conditions polls for ever.
    expect(desk).toContain("if self.menuOpen { self.askSoon(after: max(3, self.unanswered == 0 ? 3 : wait)) } else if self.book.hasWork { self.askSoon(after: wait) }");
    // A CLI that gives no list is asked less often each time, up to five minutes apart.
    expect(desk).toContain("let wait = min(300, 10 * pow(2, Double(min(self.unanswered, 5))))");
    expect(desk).toContain("if !book.hasWork {\n      poll?.invalidate()");
    expect(desk.match(/askSoon\(after:/g)).toHaveLength(4);
    expect(desk).toContain("if book.hasWork { askSoon(after: 2) }");
    expect(desk).toContain("guard !asking, !book.entries.isEmpty else { return }");
  });

  it("keeps a take on this Mac before it drops an action card, and shows all of what a session is told", () => {
    const app = read("Sotto", "App.swift");
    const handle = app.slice(app.indexOf("private func handle(_ event: GestureEvent)"), app.indexOf("private func apply("));
    // Planted: `actions.escape()` first would send a rewrite he meant to keep here.
    expect(handle.indexOf("deck.escape(at: now)")).toBeGreaterThan(0);
    expect(handle.indexOf("deck.escape(at: now)")).toBeLessThan(handle.indexOf("gesture.handle(event, at: now)"));
    expect(handle.indexOf("gesture.handle(event, at: now)")).toBeLessThan(handle.indexOf("actions.escape()"));
    // The card cuts nothing off: what it cannot show in full is never a task.
    const panel = read("Sotto", "ActionPanel.swift");
    const words = panel.slice(panel.indexOf("Text(card.task)"), panel.indexOf("if card.state == .asking"));
    expect(words).toContain("Text(card.rest)");
    expect(words).not.toContain("lineLimit(");
    const ask = read("SottoCore", "AgentAsk.swift");
    expect(ask).toContain("guard task.count <= longestTask, others.count <= longestRest else { return nil }");
  });

  it("keeps the window's title and the task out of every file it writes", () => {
    const desk = read("Sotto", "ActionDesk.swift");
    // The title is read in one place and goes to the folder match only.
    expect(desk.match(/frontWindowTitle\(\)/g)).toHaveLength(2);
    expect(desk).toContain("windowTitle: Self.frontWindowTitle(), stamp:");
    // What the store gets from a card: fixed words and a time.
    const changes = [...desk.matchAll(/\$0\.(\w+) = /g)].map((match) => match[1]).sort();
    expect([...new Set(changes)]).toEqual(["actionAmber", "actionFailure", "actionMs", "actionOutcome", "actionReads", "actionRefused", "outcome"]);
    // The word for the take's row is one of two fixed ones.
    const opened = desk.slice(desk.indexOf("func open(take:"), desk.indexOf("private func openRun("));
    expect(opened.match(/return [^\n]+/g)).toEqual(['return openRun(take: take, heard: heard, released: released) ? "connector" : nil }', 'return "agent"']);
    const app = read("Sotto", "App.swift");
    expect(app).toContain("return close(.recorded) { ($0.text, $0.action) = (text, kind) }");
  });
});

describe("Sotto: a call that changes something runs only after the press (ADR 0085 decision 7)", () => {
  const read = (...parts: string[]) => withoutComments(fs.readFileSync(path.join(sources, ...parts), "utf8"));
  const appFiles = () => swiftFiles(path.join(sources, "Sotto")).map((file) => ({ name: path.basename(file), text: withoutComments(fs.readFileSync(file, "utf8")) }));
  const opening = (desk: string) => desk.slice(desk.indexOf("func open(take:"), desk.indexOf("func pressKey()"));
  interface Sources {
    desk: string;
    runs: string;
    client: string;
    launch: string;
    stream: string;
    tools: string;
    call: string;
  }
  const now = (): Sources => ({
    desk: read("Sotto", "ActionDesk.swift"),
    runs: read("SottoCore", "ActionRuns.swift"),
    client: read("Sotto", "ActionClient.swift"),
    launch: read("SottoCore", "ActionLaunch.swift"),
    stream: read("SottoCore", "ActionStream.swift"),
    tools: read("SottoCore", "ActionTools.swift"),
    call: read("SottoCore", "ActionCall.swift"),
  });

  // What has to stay true for a mail, a draft or an event to happen only after the press, as
  // the card shows it. Swift tests do not run in CI, so the lines are held here, each with the
  // change that breaks it.
  const callRules = ({ desk, runs, client, launch, stream, tools, call }: Sources): string[] => {
    const broken: string[] = [];
    const hold = (name: string, ok: boolean) => {
      if (!ok) broken.push(name);
    };
    const count = (text: string, what: RegExp) => (text.match(what) ?? []).length;
    // The desk: three lines reach the run, each with what the deck made for it.
    hold("a run starts in one place, from a ticket", count(desk, /connectors\.spawn\(/g) === 1 && /case \.start\(let ticket\):\s*connectors\.spawn\(ticket, settings: Settings\.engine\)/.test(desk));
    hold("a call is allowed in one place, from a ticket", count(desk, /connectors\.allow\(/g) === 1 && /case \.allow\(let ticket\):\s*if !connectors\.allow\(ticket\)/.test(desk));
    hold("a read is passed in one place, from a pass", count(desk, /connectors\.pass\(/g) === 1 && /case \.pass\(let pass\):\s*connectors\.pass\(pass\)/.test(desk));
    hold("a take that arrives starts nothing", !/spawn\(|allow\(|\.pass\(|press/.test(opening(desk)) && opening(desk).includes("let effects = runs.open(take: take, ask: ask, context: context, accounts: accounts(), date: date, zone: zone, at: now)"));
    hold("only an ask about what is in front gets the screen's text", opening(desk).includes("guard ask.needsScreen else {\n      place(take: take, ask: ask, context: nil, released: released)\n      return true\n    }") && count(desk, /place\(take: take, ask: ask, context: /g) === 3);
    hold("switched off, no take reaches a connector", desk.includes("guard connectorsOn(), let ask = ActionAsks.find(in: heard, spellings: Settings.nameSpellings) else { return false }") && desk.includes("var connectorsOn: () -> Bool = { ActionSettings.connectors }"));
    hold("the key is the deck's press", desk.includes("if runs.hasKey {\n      run(runs.pressKey(at: now))") && count(desk, /runs\.press(Key)?\(/g) === 2 && desk.includes("self.run(self.runs.press(card: card, at: self.now))"));
    // The deck: the only maker of the three, and the press is where a call's ticket is made.
    hold("a ticket for a call is made in one place", count(runs, /ActionTicket\(/g) === 1 && count(runs, /ActionPass\(/g) === 1 && count(runs, /ActionStartTicket\(/g) === 1);
    hold("no ticket can be made outside the core", count(runs, /\n {2}init\(card: Int, request: String, input: String\)/g) === 2 && /\n {2}init\(card: Int\) \{/.test(runs) && !/public\s+init\(card: Int/.test(runs));
    const press = runs.slice(runs.indexOf("public mutating func press(card id: Int"), runs.indexOf("mutating func alterCall("));
    hold("that place is the press", press.includes('return [.allow(ActionTicket(card: id, request: call.request, input: call.input)), .announce("Doing it.")]'));
    hold("a press too soon to have been read runs nothing", press.includes("guard now >= card.shownAt + Self.readTime(card) else { return [] }") && runs.includes("public static let readFor = ActionDeck.readFor\n"));
    hold("a mail that leaves needs longer than a glance", runs.includes("public static let readForSending: TimeInterval = 2\n") && runs.includes("return sheet.kind == .send || !sheet.addresses.isEmpty ? readForSending : readFor\n"));
    hold(
      "what runs is what the card shows",
      press.includes("guard case .success(let sheet) = ActionSheet.read(call), sheet.answering(card.heldAnswers).leaving(from: card.accounts[call.server]).marking(known: card.heldKnown) == shown else {\n        return [.write(card: id, line: ActionStream.denyLine(request: call.request"),
    );
    hold("a card that is doing, done or failed is not pressed again", press.includes("case .heard, .connecting, .working, .doing, .failed:\n      return []"));
    hold("a mail is not sent from an account Sotto does not know", press.includes("guard Self.canRun(card), let call = card.call else { return [] }") && runs.includes("return sheet.kind != .send || card.accounts[call.server] != nil\n"));
    const calling = runs.slice(runs.indexOf("private mutating func call("), runs.indexOf("static func word(for finish"));
    hold("a call that changes something is held, not run", !/ActionTicket\(|\.allow\(/.test(calling) && calling.includes("cards[index].state = .held(shown)"));
    // What the review of this slice found, each held with its planted change below.
    hold("only a preview makes a first line of its own", !/cleanStart/.test(desk + client));
    hold("no call before the run's first line was read", runs.includes("guard cards[index].checked else {\n        return [.write(card: id, line: ActionStream.denyLine(") && count(runs, /\.checked = true/g) === 1 && runs.indexOf(".checked = true") > runs.indexOf("return fail(id, .wrongTools, at: now) }"));
    hold("a reply to a mail the run never read goes back", calling.includes("case .unknown:\n            cards[index].fixes += 1") && runs.includes("guard id.count >= 6 else { return .unknown }") && runs.includes("if let found = ActionStream.mail(id, in: mail.got) { return .read(found) }"));
    hold("the mail a reply answers is named on the card", calling.includes("let shown = sheet.answering(answers).leaving(from: cards[index].accounts[owner]).marking(known: cards[index].heldKnown)") && call.includes('return SheetLine("Answers", "\\(from) · \\(mail.subject ?? "(no subject)")")'));
    hold("an address on screen does not vouch for itself", !/seen\.flatMap|formUnion\(seen/.test(runs) && runs.includes("let known = Set(ActionSheet.addresses(in: ask.said) + ActionSheet.addresses(in: ask.rest) + accounts.values.map { $0.lowercased() })"));
    hold("a read may not save a file or open another mailbox", calling.includes("if let problem = ActionTools.problem(inRead: name, input: input) {") && calling.indexOf("ActionTools.problem(inRead:") < calling.indexOf("ActionPass(") && tools.includes('guard !["?", "&", "#", "%3f", "%26", "%23", "%3d"].contains(where: { lower.contains($0) }) else {') && tools.includes('let kinds = ["mail" + root + "messages/", "mail" + root + "folders/", "calendar" + root, "file" + root, "drive" + root]'));
    hold("text the card cannot show does not run", call.includes("if let problem = ActionSheet.problem(inShown: text, key: key, limit: limit) { throw problem }") && call.includes("case .control, .format, .privateUse, .surrogate, .unassigned, .lineSeparator, .paragraphSeparator: hidden = true") && call.includes("if empty > 2 { return SheetProblem(") && call.includes("if text.count > limit {"));
    hold("a guest is an address and nothing else", call.includes('try guest.never("displayName", "Give only the guest\'s address.")') && call.includes('try guest.never("name", "Give only the guest\'s address.")'));
    hold("an answer after a refused call says that nothing was sent", runs.includes('(false, false, nil, [], text, tried ? ["Nothing was sent or changed."] : [])') && runs.includes("let tried = card.fixes > 0 || !card.refused.isEmpty"));
    hold("one action for each request", calling.includes("guard cards[index].state == .working, cards[index].changes == 0 else {\n        return refuse("));
    hold("only a reading call on the list is passed", /case \.allowed\(let owner, let name, \.read\):\s*guard cards\[index\]\.state == \.working else \{ return refuse\("Wait: a call is with the person\."\) \}/.test(calling) && calling.indexOf("ActionPass(") > calling.indexOf(".allowed(let owner, let name, .read)") && calling.indexOf("ActionPass(") < calling.indexOf("case .allowed(let owner, let name, let kind)"));
    hold("a refused call is answered with a refusal", calling.includes("case .refused(let refusal):\n      cards[index].refused.append(refusal)") && calling.includes("return refuse(refusal.message)\n"));
    hold("the list decides, with what the CLI says about the server", calling.includes("switch ActionTools.verdict(tool: tool, server: server, source: source) {"));
    hold("a server from elsewhere counts as no connector", runs.includes("source: source == trustedSource ? ActionLaunch.connectorSource : nil, input: input, at: now)") && runs.includes("public init(trustedSource: String = ActionLaunch.connectorSource) {"));
    const tick = runs.slice(runs.indexOf("public mutating func tick("), runs.indexOf("public struct ConnectorFace"));
    hold("time runs no call", !/ActionTicket\(|ActionPass\(|\.allow\(|\.pass\(/.test(tick));
    hold("the run starts when the undo window has passed", tick.indexOf("case .heard:") < tick.indexOf("ActionStartTicket(card: card.id)") && tick.indexOf("ActionStartTicket(card: card.id)") < tick.indexOf("case .connecting:") && runs.includes("case .heard: return card.openedAt + Self.undoWindow\n") && runs.includes("public static let undoWindow = CardDeck.undoWindow\n"));
    hold("a held call that nobody pressed is refused", /case \.held:\s*cards\.remove\(at: index\)\s*let deny = card\.call\.map/.test(tick));
    hold("the take is sent once, after the servers were checked", count(runs, /messageLine\(/g) === 1 && runs.indexOf("guard servers.allSatisfy({ $0.source == trustedSource }) else { return fail(id, .wrongServers, at: now) }") > 0 && runs.indexOf("guard servers.allSatisfy({ $0.source == trustedSource })") < runs.indexOf("messageLine("));
    hold("a tool of the CLI's own ends the run", runs.includes('if !start.tools.allSatisfy({ $0.components(separatedBy: "__").first == "mcp" }) { return fail(id, .wrongTools, at: now) }'));
    hold("a call that did not come back clean is unclear, and the card ends", runs.includes("if isError { return fail(id, .unclear(sheet.kind), at: now) }") && /case \.doing\(let sheet\):\s*return fail\(id, \.unclear\(sheet\.kind\), at: now\)/.test(runs) && /case \.doing\(let sheet\):\s*effects \+= fail\(card\.id, \.unclear\(sheet\.kind\), at: now\)/.test(runs));
    hold("a question Sotto does not know is refused", /case \.question\(let request\):\s*return \[\.write\(card: id, line: ActionStream\.denyLine\(/.test(runs));
    // The client: it writes the allowing line only from a pass or a ticket.
    hold("the client names no flag of its own", !/"--?[A-Za-z]/.test(client));
    hold("the allowing line comes from a pass or a ticket", count(client, /allowLine\(/g) === 2 && client.includes("ActionStream.allowLine(request: pass.request, input: pass.input)") && client.includes("ActionStream.allowLine(request: ticket.request, input: ticket.input)") && count(stream + desk + runs, /allowLine\(/g) === 1);
    hold("the client takes a ticket to start", client.includes("func spawn(_ ticket: ActionStartTicket, settings: EngineSettings) {") && client.includes("func allow(_ ticket: ActionTicket) -> Bool {") && client.includes("func pass(_ pass: ActionPass) {"));
    hold("the arguments are the launch rules", client.includes("run.process.arguments = ActionLaunch.arguments(settings: checked, systemPrompt: ActionLaunch.systemPrompt)\n") && count(client, /\.arguments = /g) === 2 && client.includes("if let standIn {\n      run.process.arguments = ActionLaunch.goldenArguments("));
    hold("the environment is the allow-list", client.includes("run.process.environment = EngineLaunch.environment(from: ProcessInfo.processInfo.environment, configFolder: checked.configFolder)\n") && count(client, /\.environment = /g) === 1);
    hold("nothing of a stopped run arrives", client.includes("guard let self, self.runs[card] === run else { return }\n          events.forEach { self.onEvent?(card, $0) }"));
    // The launch rules: these flags and no others, nothing allowed ahead of time, no tool of the CLI's.
    const flags = launch.match(/"--?[a-z][^"]*"/g) ?? [];
    hold(
      "the flags are these and no others",
      flags.join(" ") ===
        '"-p" "--input-format" "--output-format" "--verbose" "--model" "--effort" "--system-prompt" "--tools" "--no-session-persistence" "--permission-mode" "--permission-prompts" "--permission-prompt-tool" "--setting-sources" "--disable-slash-commands" "--strict-mcp-config" "--mcp-config"',
    );
    hold("nothing is allowed ahead of time", launch.includes('"--permission-mode", "manual",') && launch.includes('"--permission-prompts", "host",') && launch.includes('"--permission-prompt-tool", "stdio",'));
    hold("the run has no tool of the CLI's own", launch.includes('"--tools", "",') && launch.includes('"--setting-sources", "",'));
    hold("a connector is a server of the Claude account", launch.includes('public static let connectorSource = "claudeai"\n'));
    hold("the allowing line carries the input it was given", stream.includes('"response": ["behavior": "allow", "updatedInput": object]]])') && stream.includes("guard let data = input.data(using: .utf8), let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }"));
    // The list: by exact name, and only with the server the CLI reports.
    hold("a tool runs only by its exact name", tools.includes('guard let (owner, name) = parts(of: tool), source == "claudeai", server == owner.reported else { return .refused(.notAConnector) }\n    if let kind = allowed[owner]?[name] { return .allowed(owner, tool: name, kind) }\n    return .refused(group(of: name))'));
    return broken;
  };

  it("holds the lines that keep a call behind the press, each against its planted change", () => {
    const s = now();
    expect(callRules(s)).toEqual([]);
    const plant = (text: string, from: string, to: string) => {
      expect(text, from).toContain(from);
      return text.replace(from, to);
    };
    const plants: [string, string[]][] = [
      // A held call is let through when it arrives, without a press.
      ["held", callRules({ ...s, runs: plant(s.runs, "cards[index].state = .held(shown)\n        cards[index].shownAt = now\n        return [", "cards[index].state = .doing(shown)\n        return [.allow(ActionTicket(card: id, request: request, input: input)), ") })],
      // The undo window's end, or the card's expiry, lets the call run.
      ["tick", callRules({ ...s, runs: plant(s.runs, "effects += deny + [.stop(card: card.id), .closed(card, .expired)", "effects += [.allow(ActionTicket(card: card.id, request: card.call?.request ?? \"\", input: card.call?.input ?? \"\")), .closed(card, .expired)") })],
      // The press runs the call without reading it again.
      ["shown", callRules({ ...s, runs: plant(s.runs, ".marking(known: card.heldKnown) == shown else {", ".marking(known: card.heldKnown) != nil else {") })],
      // The press reads the call with what the run knows now, so a late read changes the card under his hand.
      ["late-read", callRules({ ...s, runs: plant(s.runs, "sheet.answering(card.heldAnswers).leaving(from: card.accounts[call.server]).marking(known: card.heldKnown) == shown", "sheet.answering(card.heldAnswers).leaving(from: card.accounts[call.server]).marking(known: card.known) == shown") })],
      // The press runs at once, before he could read the card.
      ["soon", callRules({ ...s, runs: plant(s.runs, "guard now >= card.shownAt + Self.readTime(card) else { return [] }", "") })],
      ["glance", callRules({ ...s, runs: plant(s.runs, "? readForSending : readFor\n", "? readFor : readFor\n") })],
      // A call is passed before the login and the tools were looked at.
      ["unchecked", callRules({ ...s, runs: plant(s.runs, "guard cards[index].checked else {", "guard cards[index].checked || true else {") })],
      // A reply to a mail nobody read gets a card.
      ["unread", callRules({ ...s, runs: plant(s.runs, "case .unknown:\n            cards[index].fixes += 1", "case .unknown:\n            answers.append(AnsweredMail(from: nil, subject: nil))\n            continue\n            cards[index].fixes += 1") })],
      ["any-id", callRules({ ...s, runs: plant(s.runs, "if let found = ActionStream.mail(id, in: mail.got) { return .read(found) }", "if mail.got.contains(id) { return .seen }") })],
      // The card no longer says which mail a reply answers.
      ["unnamed", callRules({ ...s, runs: plant(s.runs, "let shown = sheet.answering(answers).leaving(", "let shown = sheet.leaving(") })],
      // An address in the text in front counts as known.
      ["on-screen", callRules({ ...s, runs: plant(s.runs, "let known = Set(ActionSheet.addresses(in: ask.said)", "let known = Set(seen.flatMap(ActionSheet.addresses) + ActionSheet.addresses(in: ask.said)") })],
      // A read saves a file on this Mac, or opens somebody else's mailbox.
      ["read-input", callRules({ ...s, runs: plant(s.runs, "if let problem = ActionTools.problem(inRead: name, input: input) {", "if let problem = ActionTools.problem(inRead: \"\", input: input) {") })],
      ["as-file", callRules({ ...s, tools: plant(s.tools, '["?", "&", "#", "%3f", "%26", "%23", "%3d"].contains(', '["#"].contains(') })],
      ["any-resource", callRules({ ...s, tools: plant(s.tools, '"file" + root, "drive" + root]', '"file" + root, "drive" + root, ""]') })],
      // A character that does not draw, a run of empty lines or an endless subject runs.
      ["hidden", callRules({ ...s, call: plant(s.call, "if let problem = ActionSheet.problem(inShown: text, key: key, limit: limit) { throw problem }", "") })],
      ["format", callRules({ ...s, call: plant(s.call, "case .control, .format, .privateUse,", "case .control, .privateUse,") })],
      ["empty-lines", callRules({ ...s, call: plant(s.call, "if empty > 2 { return SheetProblem(", "if empty > 200 { return SheetProblem(") })],
      ["long", callRules({ ...s, call: plant(s.call, "if text.count > limit {", "if false {") })],
      // A guest's name the card does not show.
      ["guest-name", callRules({ ...s, call: plant(s.call, 'try guest.never("displayName", "Give only the guest\'s address.")', '_ = try guest.text("displayName")') })],
      // The model's own words stand alone after a refused call.
      ["claimed", callRules({ ...s, runs: plant(s.runs, 'tried ? ["Nothing was sent or changed."] : []', "[]") })],
      // A second changing call gets its own card after the first.
      ["second", callRules({ ...s, runs: plant(s.runs, "guard cards[index].state == .working, cards[index].changes == 0 else {", "guard cards[index].state == .working else {") })],
      // A failed send is pressed again.
      ["again", callRules({ ...s, runs: plant(s.runs, "case .heard, .connecting, .working, .doing, .failed:\n      return []", "case .heard, .connecting, .working, .doing:\n      return []\n    case .failed:\n      return [.allow(ActionTicket(card: id, request: card.call?.request ?? \"\", input: card.call?.input ?? \"\"))]") })],
      ["unclear", callRules({ ...s, runs: plant(s.runs, "if isError { return fail(id, .unclear(sheet.kind), at: now) }", "if isError { cards[index].state = .held(sheet); return [] }") })],
      // A mail leaves from an account the card could not name.
      ["account", callRules({ ...s, runs: plant(s.runs, "return sheet.kind != .send || card.accounts[call.server] != nil\n", "return true\n") })],
      // The take is sent before the servers were looked at.
      ["servers", callRules({ ...s, runs: plant(s.runs, "guard servers.allSatisfy({ $0.source == trustedSource }) else { return fail(id, .wrongServers, at: now) }", "") })],
      ["source", callRules({ ...s, runs: plant(s.runs, "source: source == trustedSource ? ActionLaunch.connectorSource : nil, input:", "source: ActionLaunch.connectorSource, input:") })],
      ["tools", callRules({ ...s, runs: plant(s.runs, 'if !start.tools.allSatisfy({ $0.components(separatedBy: "__").first == "mcp" }) { return fail(id, .wrongTools, at: now) }', "") })],
      // A refused tool is passed like a read.
      ["refused", callRules({ ...s, runs: plant(s.runs, "return refuse(refusal.message)\n", "return [.pass(ActionPass(card: id, request: request, input: input))]\n") })],
      ["question", callRules({ ...s, runs: plant(s.runs, 'return [.write(card: id, line: ActionStream.denyLine(request: request, message: "Sotto does not answer this."))]', "return [.pass(ActionPass(card: id, request: request, input: \"{}\"))]") })],
      // A ticket anybody can make.
      ["public", callRules({ ...s, runs: plant(s.runs, "\n  init(card: Int, request: String, input: String)", "\n  public init(card: Int, request: String, input: String)") })],
      // The desk allows by itself, or starts a run when the take arrives.
      ["desk", callRules({ ...s, desk: plant(s.desk, "case .pass(let pass):\n        connectors.pass(pass)", "case .pass(let pass):\n        connectors.pass(pass)\n        connectors.allow(held)") })],
      ["opening", callRules({ ...s, desk: plant(s.desk, "let effects = runs.open(take: take, ask: ask, context:", "connectors.spawn(start, settings: Settings.engine)\n    let effects = runs.open(take: take, ask: ask, context:") })],
      ["off", callRules({ ...s, desk: plant(s.desk, "guard connectorsOn(), let ask = ActionAsks.find(", "guard let ask = ActionAsks.find(") })],
      ["screen", callRules({ ...s, desk: plant(s.desk, "guard ask.needsScreen else {\n      place(take: take, ask: ask, context: nil, released: released)", "guard ask.needsScreen, false else {\n      place(take: take, ask: ask, context: screen?(), released: released)") })],
      // The client allows on its own, with an input of its own, or with flags of its own.
      ["client", callRules({ ...s, client: plant(s.client, "func write(card: Int, line: String) {", 'func yes(card: Int, request: String) {\n    runs[card]?.write(ActionStream.allowLine(request: request, input: "{}") ?? "")\n  }\n\n  func write(card: Int, line: String) {') })],
      ["input", callRules({ ...s, client: plant(s.client, "ActionStream.allowLine(request: ticket.request, input: ticket.input)", "ActionStream.allowLine(request: ticket.request, input: latest)") })],
      ["flags", callRules({ ...s, client: plant(s.client, "systemPrompt: ActionLaunch.systemPrompt)\n", 'systemPrompt: ActionLaunch.systemPrompt) + ["--permission-mode", "auto"]\n') })],
      ["env", callRules({ ...s, client: plant(s.client, "run.process.environment = EngineLaunch.environment(from: ProcessInfo.processInfo.environment, configFolder: checked.configFolder)", "run.process.environment = ProcessInfo.processInfo.environment") })],
      ["late", callRules({ ...s, client: plant(s.client, "guard let self, self.runs[card] === run else { return }\n          events.forEach { self.onEvent?(card, $0) }", "events.forEach { self?.onEvent?(card, $0) }") })],
      // The launch: calls allowed ahead of time, or tools of the CLI's own.
      ["mode", callRules({ ...s, launch: plant(s.launch, '"--permission-mode", "manual",', '"--permission-mode", "auto",') })],
      ["allowed", callRules({ ...s, launch: plant(s.launch, '"--verbose",', '"--verbose", "--allowedTools", "mcp__claude_ai_Gmail",') })],
      ["builtin", callRules({ ...s, launch: plant(s.launch, '"--tools", "",', '"--tools", "default",') })],
      ["settings", callRules({ ...s, launch: plant(s.launch, '"--setting-sources", "",', '"--setting-sources", "user",') })],
      ["updated", callRules({ ...s, stream: plant(s.stream, '"updatedInput": object]]])', '"updatedInput": [:]]]])') })],
      // The list lets a tool through that only looks like a connector's, or one it does not name.
      ["server", callRules({ ...s, tools: plant(s.tools, 'source == "claudeai", server == owner.reported else {', "true else {") })],
      ["unlisted", callRules({ ...s, tools: plant(s.tools, "return .refused(group(of: name))", "return .allowed(owner, tool: name, .read)") })],
    ];
    for (const [name, broken] of plants) expect(broken, name).not.toEqual([]);
  });

  /** The allow-list as the source has it: server, tool, kind. */
  const listed = (tools: string) => {
    const table = tools.slice(tools.indexOf("static let allowed: [ActionServer: [String: ActionKind]] = ["), tools.indexOf("public static func name(of tool"));
    return [...table.matchAll(/"([a-z_]+)": \.(read|draft|event|send)/g)].map((match) => ({ tool: match[1], kind: match[2] }));
  };
  /** Why a list is wrong, by group: the plan's "never" list, held by tool name. */
  const listProblems = (tools: string): string[] => {
    const list = listed(tools);
    const names = list.map((entry) => entry.tool);
    const out: string[] = [];
    const never: [string, RegExp][] = [
      ["deleting", /delete|trash|clear|remove/],
      ["sharing", /share(?!point)|permission|access/],
      ["mail rules or filters", /^(?!list_labels$).*(label|filter|rule|spam|sensitive)/],
      ["files", /upload|download|create_file|update_file|copy|move|rename|folder$|create_folder|values$(?<!get_values)|formulas|dimension|attachment/],
      ["changing what exists", /update|modify|forward|respond|send_draft/],
      ["a shell or the Mac's files", /bash|shell|exec|read_file$|write|edit|glob|grep/i],
    ];
    for (const [group, pattern] of never) {
      const hits = names.filter((name) => pattern.test(name));
      if (hits.length) out.push(`${group}: ${hits.join(" ")}`);
    }
    const changing = list.filter((entry) => entry.kind !== "read").map((entry) => `${entry.tool}:${entry.kind}`).sort();
    const wanted = ["create_draft:draft", "create_event:event", "outlook_create_draft:draft", "outlook_create_event:event", "outlook_create_reply_draft:draft", "outlook_send_mail:send", "reply:send", "send_message:send"];
    if (changing.join() !== wanted.join()) out.push(`the calls that change something are ${changing.join(" ")}`);
    const reading = list.filter((entry) => entry.kind === "read" && !/^(get|list|search|read|suggest|outlook_(email|calendar)_search|sharepoint(_folder)?_search)/.test(entry.tool)).map((entry) => entry.tool);
    if (reading.length) out.push(`not a reading name: ${reading.join(" ")}`);
    return out;
  };

  it("allows by tool name: reading, drafts, events, sending and inviting, and no other group", () => {
    const tools = read("SottoCore", "ActionTools.swift");
    expect(listed(tools).length).toBeGreaterThan(25);
    expect(listProblems(tools)).toEqual([]);
    const add = (entry: string) => tools.replace('"create_draft": .draft,', `"create_draft": .draft, ${entry},`);
    // One planted tool for each group the plan says never.
    expect(listProblems(add('"trash_thread": .read'))[0]).toMatch(/^deleting/);
    expect(listProblems(add('"delete_event": .event'))[0]).toMatch(/^deleting/);
    expect(listProblems(add('"share_file": .send'))[0]).toMatch(/^sharing/);
    expect(listProblems(add('"create_label": .draft'))[0]).toMatch(/^mail rules/);
    expect(listProblems(add('"update_file": .draft'))[0]).toMatch(/^files/);
    expect(listProblems(add('"update_values": .read'))[0]).toMatch(/^files/);
    expect(listProblems(add('"forward": .send'))[0]).toMatch(/^changing what exists/);
    expect(listProblems(add('"update_event": .event'))[0]).toMatch(/^changing what exists/);
    expect(listProblems(add('"bash": .read'))[0]).toMatch(/^a shell/);
    // A sending tool listed as a read would run without a press.
    expect(listProblems(tools.replace('"send_message": .send', '"send_message": .read')).join()).toMatch(/the calls that change something|not a reading name/);
    expect(listProblems(add('"create_event": .read')).join()).toMatch(/not a reading name/);
  });

  it("builds no ticket in the app, and gives a run stand-in servers only in the golden mode", () => {
    for (const file of appFiles()) expect(file.text, file.name).not.toMatch(/Action(Start)?Ticket\(|ActionPass\(/);
    // The app's own desk is made without stand-in servers: its runs see the account's connectors.
    const app = read("Sotto", "App.swift");
    expect(app.match(/ActionDesk\(/g)).toHaveLength(1);
    expect(app).toContain('actions = ActionDesk(support: support.appendingPathComponent("Sotto", isDirectory: true))');
    const withStandIn = appFiles().filter((file) => /standIn/.test(file.text)).map((file) => file.name).sort();
    expect(withStandIn).toEqual(["ActionClient.swift", "ActionDesk.swift", "ActionGolden.swift"]);
    // The golden mode never presses and never allows: it reads the card and drops it.
    const golden = read("Sotto", "ActionGolden.swift");
    expect(golden).not.toMatch(/press|allow\(/);
    expect(golden).toContain("made_desk.dropRuns()");
    // The test seam that changes a call after its card was shown is not reachable from the app.
    const runs = read("SottoCore", "ActionRuns.swift");
    expect(runs).toContain("\n  mutating func alterCall(card id: Int, input: String) {");
    for (const file of appFiles()) expect(file.text, file.name).not.toContain("alterCall");
  });

  it("shows the whole call on the card: nothing cut off, every address, the whole text", () => {
    const panel = read("Sotto", "ActionPanel.swift");
    const card = panel.slice(panel.indexOf("private struct ConnectorCardView"), panel.indexOf("struct ActionStackView"));
    // A value and the text wrap and scroll. Only the title, the list of reads and the key hint are one line.
    const row = card.slice(card.indexOf("private func row(_ line: SheetLine)"), card.indexOf("private var footer"));
    expect(row).not.toContain("lineLimit(");
    expect(row).not.toContain("truncationMode");
    expect(row).toContain("Text(line.value)");
    expect(row).toContain("ScrollView(.vertical) { label }");
    // The sheet refuses what it has no line for, so the card cannot be shown without it.
    const call = read("SottoCore", "ActionCall.swift");
    expect(call).toMatch(/htmlBody/);
    expect(call).toMatch(/attachments/);
  });

  it("keeps a connector card's words out of the take's row", () => {
    const desk = read("Sotto", "ActionDesk.swift");
    const closing = desk.slice(desk.indexOf("case .closed(let card, let end):\n        let since = releasedRun"), desk.indexOf("private func land(_ text: String)"));
    const kept = [...closing.matchAll(/\$0\.(\w+) = ([^\n]+)/g)].map((match) => `${match[1]}=${match[2].trim()}`).sort();
    expect(kept).toEqual(["actionAmber=amber", "actionFailure=failure", "actionMs=since", "actionOutcome=end.rawValue", "actionReads=card.reads.count", "actionRefused=card.refused.count", "outcome=.dropped }"]);
    expect(closing).toContain("if case .failed(let why) = card.state { failure = why.word }");
  });
});

describe("Sotto.app", () => {
  it("is a menu bar app that says why it wants the microphone", () => {
    const plist = sottoInfoPlist("1.2.3") as string;
    expect(plist).toContain(`<string>${SOTTO_BUNDLE_ID}</string>`);
    expect(plist).toMatch(/<key>LSUIElement<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
    expect(plist).toContain("<string>1.2.3</string>");
  });
});

describe("Sotto take-backs (ADR 0085)", () => {
  it("guards the local edit before splitting, and prunes the original with the audio", () => {
    const read = (file: string) => withoutComments(fs.readFileSync(path.join(sources, file + ".swift"), "utf8"));
    const app = read("Sotto/App");
    const model = read("SottoModels/TakeBackModel");
    const store = read("SottoCore/TakeStore");
    expect(app).toMatch(/TakeBackModel\.edit\(original,[\s\S]*?Directions\.split\(text,/);
    expect(model).toContain("SystemLanguageModel.default.isAvailable");
    expect(model).toMatch(/TakeBack\.wakes\(text, spellings: spellings\) else \{ return text \}[\s\S]*?LocalEditor\.takeBacks\.answer/);
    // Every text the model had a part in is his own words with some removed, or it does not land.
    const unguarded = (source: string) => {
      const edit = source.split("static func edit(")[1].split("private actor LocalEditor")[0];
      return [...edit.matchAll(/^\s*(?:current|let settled) = (.*)$/gm)].map((m) => m[1]).filter((value) => !value.includes("TakeBack.checked(") && value !== "settled");
    };
    expect(model.match(/output\.yield\(.*/g)).toEqual(["output.yield(current)", "output.yield(current)"]);
    expect(unguarded(model)).toEqual([]);
    expect(unguarded(model.replace("TakeBack.checked(edited, original: text, spellings: spellings)", "edited"))).toEqual(["edited"]);
    expect(unguarded(model.replace(/\.map \{ TakeBack\.checked\([^}]*\}/, ""))).toHaveLength(1);
    expect(store).toMatch(/numbers\.kept = nil\s+numbers\.original = nil/);
    expect(app).toContain('action("    Copy original", #selector(copyTake(_:)), original)');
  });
});

describe("Sotto screen access (ADR 0085)", () => {
  const read = (file: string) => withoutComments(fs.readFileSync(path.join(sources, file + ".swift"), "utf8"));
  it("keeps the only screen read inside the direction branch and catches a planted plain read", () => {
    const app = read("Sotto/App");
    const reads = (source: string) => source.match(/ScreenReader\.read\(/g)?.length ?? 0;
    const safe = (source: string) => reads(source) === 1 && /if !split\.isPlain, let id = record\?\.id \{\s*split\.screen = await ScreenReader\.read\(\)/.test(source);
    expect(safe(app)).toBe(true);
    expect(safe(app.replace("let focus = Inserter.focus()", "let _ = ScreenReader.read()\n    let focus = Inserter.focus()"))).toBe(false);
    // The second read, for "Sotto, answer this" (slice 11, Luka's yes on 2026-12-23): only an
    // ask about what is in front reaches it, and no other file reads the screen.
    const desk = read("Sotto/ActionDesk");
    const answers = (source: string) =>
      reads(source) === 1 &&
      /guard ask\.needsScreen else \{\s*place\(take: take, ask: ask, context: nil, released: released\)\s*return true\s*\}[\s\S]*?let context = await ScreenReader\.read\(\)/.test(source) &&
      source.indexOf("ScreenReader.read(") > source.indexOf("guard connectorsOn(), let ask = ActionAsks.find(");
    expect(answers(desk)).toBe(true);
    expect(answers(desk.replace("guard ask.needsScreen else {", "guard ask.needsScreen, false else {"))).toBe(false);
    expect(answers(desk.replace("guard ask.needsScreen else {\n      place(take: take, ask: ask, context: nil, released: released)\n      return true\n    }", ""))).toBe(false);
    expect(answers(desk.replace("hideCue()\n    guard ask.needsScreen", "Task { _ = await ScreenReader.read() }\n    hideCue()\n    guard ask.needsScreen"))).toBe(false);
    for (const file of swiftFiles(sources).filter((file) => !["App.swift", "ActionDesk.swift"].includes(path.basename(file)))) {
      expect(reads(withoutComments(fs.readFileSync(file, "utf8"))), file).toBe(0);
    }
  });

  it("checks the field before reading text and rechecks the selection before insertion", () => {
    const reader = read("Sotto/ScreenReader");
    const safe = (source: string) => source.includes('subrole != "AXSecureTextField"') && /let field = focused, safe\(field\)[\s\S]*?kAXSelectedTextAttribute/.test(source);
    expect(safe(reader)).toBe(true);
    expect(safe(reader.replace(", safe(field)", ""))).toBe(false);
    expect(reader).toContain("current.utf16.elementsEqual(selected.utf16)");
    const land = read("Sotto/App").split("private func land(card")[1].split("private func landPlain")[0];
    expect(land).toMatch(/!ScreenReader\.matches[\s\S]*?return\s*\}[\s\S]*?Inserter\.insert/);
  });
});

describe("Sotto protects selected text from plain dictation", () => {
  const read = (file: string) => withoutComments(fs.readFileSync(path.join(sources, file + ".swift"), "utf8"));
  it("stops before insertion, including when Esc keeps a take local", () => {
    const app = read("Sotto/App");
    const safe = (source: string) => {
      const write = source.split("private func write(")[1].split("private func startCards(")[0];
      const undo = source.split("private func landPlain(")[1].split("private func syncCards(")[0];
      return /target\.needsConfirmation[\s\S]*?deck\.confirmInsertion[\s\S]*?return\s*\}/.test(write.split("Inserter.insert(")[0]) &&
        /needsConfirmation == true[\s\S]*?return\s*\}/.test(undo.split("Inserter.insert(")[0]) &&
        source.includes("if let target = card.confirmation, target != focus.insertionTarget");
    };
    expect(safe(app)).toBe(true);
    for (const check of ["target.needsConfirmation", "needsConfirmation == true", "target != focus.insertionTarget"]) {
      expect(safe(app.replace(check, "false"))).toBe(false);
    }
  });

  it("opens ready on the Mac, with no undo timer that could issue a ticket", () => {
    const cards = read("SottoCore/Cards");
    const local = cards.split("public mutating func confirmInsertion(")[1].split("public func nextDeadline")[0];
    expect(local).toContain("card.state = .ready");
    expect(local).not.toMatch(/\.heard|\.start\(|\.land\(|RunTicket|ScreenReader/);
    expect(cards).toContain("var needsConfirmation: Bool { length != 0 }");
  });
});

describe("SottoCore on two systems (ADR 0086)", () => {
  const imports = (text: string) =>
    [...withoutComments(text).matchAll(/^\s*(?:@\w+\s+)*(?:(?:public|internal|package|private|fileprivate)\s+)?import\s+(?:(?:struct|class|enum|protocol|func|var|let|typealias)\s+)?(\w+)/gm)].map((match) => match[1]);

  it("imports only Foundation, so the iPhone compiles the same rules", () => {
    const files = swiftFiles(path.join(sources, "SottoCore"));
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const foreign = imports(fs.readFileSync(file, "utf8")).filter((name) => name !== "Foundation");
      expect(foreign, `${path.basename(file)}: code that needs another framework belongs in SottoModels`).toEqual([]);
    }
  });

  it("catches a planted framework, however it is imported", () => {
    expect(imports("import Foundation\nimport AppKit\n")).toEqual(["Foundation", "AppKit"]);
    expect(imports("@preconcurrency import FluidAudio")).toEqual(["FluidAudio"]);
    expect(imports("public import struct FoundationModels.Prompt")).toEqual(["FoundationModels"]);
    expect(imports("#if canImport(UIKit)\n  import UIKit\n#endif")).toEqual(["UIKit"]);
    expect(imports("// import AppKit is not used here")).toEqual([]);
  });

  it("is a library both apps can take, next to one target for Apple's frameworks", () => {
    const manifest = fs.readFileSync(path.join(sources, "..", "Package.swift"), "utf8");
    expect(manifest).toMatch(/platforms: \[\.macOS\([^)]+\), \.iOS\("[\d.]+"\)\]/);
    expect(manifest).toContain('.library(name: "SottoCore", targets: ["SottoCore"])');
    expect(manifest).toContain('.target(name: "SottoCore", swiftSettings:');
  });
});
