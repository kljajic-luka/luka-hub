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
const PROCESS_STARTERS = ["EngineClient.swift", "AgentClient.swift"];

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
    // Key code 36 is Return, 76 is Enter. Only V (9, for paste) and the no-key carrier (0) are posted.
    const posted = [...inserter.matchAll(/post\(key: (\d+)/g)].map((m) => Number(m[1]));
    expect(posted.sort()).toEqual([0, 9]);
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
    // The golden runner is the one other caller: it runs made-up cases from a file and no take.
    for (const file of appFiles()) {
      if (!PROCESS_STARTERS.includes(file.name)) expect(file.text, file.name).not.toMatch(/\bProcess\(\)|NSTask|posix_spawn|\bexecv/);
      if (file.name === "GoldenRun.swift") expect(engineStarts(file.text), file.name).toHaveLength(1);
      else if (file.name !== "App.swift") expect(engineStarts(file.text), file.name).toHaveLength(0);
    }
    const golden = read("Sotto", "GoldenRun.swift");
    expect(golden).not.toMatch(/TakeStore|TakeRecord|Recorder|speech\./);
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
    hold("a take that arrives starts nothing", !/begin\(|\.launch\(|press/.test(opening(desk)) && opening(desk).includes("deck.open(take: take, ask: ask"));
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
    hold("the desk presses in one place", (desk.match(/pressKey\(/g) ?? []).length === 2 && desk.includes("func pressKey() -> Bool {\n    guard deck.hasKey else { return false }\n    run(deck.pressKey(at: now))"));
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

  it("starts a process in two files only, and opens a session only through a script it wrote", () => {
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
    expect(preview.match(/pressKey\(\)/g)).toHaveLength(1);
    expect(preview).toMatch(/#if DEBUG\n(?:(?!#endif)[\s\S])*desk\.pressKey\(\)(?:(?!#if)[\s\S])*#endif/);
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
    expect(changes).toEqual(["actionFailure", "actionMs", "actionOutcome", "outcome"]);
    const app = read("Sotto", "App.swift");
    expect(app).toContain('return close(.recorded) { ($0.text, $0.action) = (text, "agent") }');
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
    const model = read("Sotto/TakeBackModel");
    const store = read("SottoCore/TakeStore");
    expect(app).toMatch(/TakeBackModel\.edit\(original,[\s\S]*?Directions\.split\(text,/);
    expect(model).toContain("SystemLanguageModel.default.isAvailable");
    expect(model).toMatch(/TakeBack\.detected\(text\)[\s\S]*?LocalEditor.shared.answer/);
    const guarded = (source: string) => source.match(/output\.yield\(.*/g);
    expect(guarded(model)).toEqual([
      "output.yield(TakeBack.checked(scope.prefix + scope.input, original: text, spellings: spellings))",
      "output.yield(TakeBack.checked(joined, original: text, spellings: spellings))",
    ]);
    expect(guarded(model.replace("TakeBack.checked(joined, original: text, spellings: spellings)", "joined"))).not.toEqual(guarded(model));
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
    for (const file of swiftFiles(sources).filter((file) => path.basename(file) !== "App.swift")) {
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
