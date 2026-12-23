import Foundation
import SottoCore
import SottoModels

/// `Sotto --golden <cases.json>`: runs made-up takes through the real path (the split, the deck,
/// the mask, the CLI, the guard) and scores what comes back. `npm run sotto:golden` wraps it and
/// is run before the prompt, the model or the effort changes (the plan, "Prompt changes are gated").
///
/// The cases are synthetic, so their text may be printed with `--show`. The score itself is
/// counts and times.
enum GoldenRun {
  struct Case: Decodable {
    let id: String
    /// What was "said", directions included.
    let take: String
    let selection: String?
    let visible: String?
    /// Strings the result must still hold.
    let keep: [String]?
    /// Strings the result must not hold.
    let avoid: [String]?
    /// The result's length as a share of his words: at most, at least.
    let maxRatio: Double?
    let minRatio: Double?
    /// How many directions the engine should report as failed. Default 0.
    let failed: Int?
    /// "web" or "none": the tools code should pick for the first run. Not checked when absent.
    let tools: String?
    /// How many runs the take should need. Two when the first has to ask for the web.
    let runs: Int?
    /// At least this many blocks from a look-up or research, and sources in them that the run saw.
    let minBlocks: Int?
    let minSources: Int?
    /// At least this many searches and pages read: the answer came from the web and not from
    /// memory.
    let minSearches: Int?
    let minPages: Int?
    /// Strings some block must hold.
    let found: [String]?
  }

  /// A selection must survive silence, Esc, and a later direction. No ticket
  /// is made for local dictation, even when Accessibility cannot supply a range.
  private static func checkConfirmation() {
    for length: Int? in [nil, 0, 12] {
      var deck = CardDeck()
      let target = InsertionTarget(process: 1, field: 2, location: 3, length: length)
      let first = deck.confirmInsertion(take: "local", text: "Draft", target: target, at: 0)
      if length == 0 {
        guard first.isEmpty, deck.cards.isEmpty else { exit(65) }
        continue
      }
      guard let card = deck.visible.first, card.screen == nil, card.directions.isEmpty,
        card.state == .ready, deck.tick(at: 5).isEmpty,
        deck.landKey() == [.land(card: card.id, text: "Draft")] else { exit(65) }
      for effect in first + deck.escape(at: 6) {
        switch effect {
        case .land, .start, .landPlain: exit(65)
        default: break
        }
      }
      guard deck.cards.isEmpty else { exit(65) }
      _ = deck.confirmInsertion(take: "other", text: "Draft", target: target, at: 7)
      let ask = "Sotto, shorten this."
      _ = deck.open(take: "edit", transcript: ask, split: Directions.split(ask), at: 8)
      guard deck.landKey().isEmpty else { exit(65) }
    }
  }

  private static func scoreEdits(_ path: String) async {
    struct Cases: Decodable {
      let correct: [[String]]
      let keep: [String]
    }
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
      let cases = try? JSONDecoder().decode(Cases.self, from: data),
      cases.correct.count == 20, cases.keep.count == 20 else { exit(66) }
    let sample = "Send tea, no wait, coffee."
    for bad in ["Send more coffee.", "Coffee send.", "Send coffees.", "Sotto, send coffee.", ""] {
      guard TakeBack.checked(bad, original: sample) == sample else { exit(65) }
    }
    let named = "I told Sotto, make tea, no wait, coffee."
    for bad in ["I told coffee.", "Sotto, make coffee."] {
      guard TakeBack.checked(bad, original: named) == named else { exit(65) }
    }
    guard cases.correct.allSatisfy({ $0.count == 2 && TakeBack.detected($0[0]) && TakeBack.checked($0[1], original: $0[0]) == $0[1] }),
      cases.keep.allSatisfy({ !TakeBack.detected($0) }) else { exit(65) }
    let ask = "Sotto, make this shorter, no wait, make it a prompt."
    let scope = TakeBack.scope(ask, spellings: [])
    guard Directions.split(scope.prefix + scope.input).directions == [Direction(said: "make it a prompt")] else { exit(65) }
    let restarts = [
      ("Can we ship in April? No no no, not that, in July, actually.", "Can we ship in July?"),
      ("Arrive at eight, no, no, no, not that, at nine.", "Arrive at nine."),
      ("Call on Friday. No no no, on Sunday.", "Call on Sunday."),
      ("Can we launch Monday? No no, actually Friday.", "Can we launch Friday?"),
      ("The shop opens on Sunday. No, no, actually, Saturday.", "The shop opens on Saturday."),
      ("Deliver today, no no no, tomorrow.", "Deliver tomorrow."),
      ("Visit Saturday, no no Sunday.", "Visit Sunday.")
    ]
    for (input, expected) in restarts {
      guard await TakeBackModel.edit(input, spellings: []) == expected else { exit(65) }
    }
    guard !TakeBack.detected("She said no no actually that was fine."), !TakeBack.detected("They said no no yesterday.") else { exit(65) }
    checkConfirmation()
    TakeBackModel.warm()
    // As in the app, where the first take comes long after the start. A second was too short for
    // the first line on a busy Mac.
    try? await Task.sleep(for: .seconds(4))
    var times = [Int]()
    var right = 0, unchanged = 0
    for pair in cases.correct {
      let start = ProcessInfo.processInfo.systemUptime
      let result = await TakeBackModel.edit(pair[0], spellings: [])
      times.append(Int((ProcessInfo.processInfo.systemUptime - start) * 1000))
      if result == pair[1] { right += 1 }
      else { emit(["miss": times.count, "fallback": result == pair[0]]) }
    }
    for line in cases.keep {
      if await TakeBackModel.edit(line, spellings: []) == line { unchanged += 1 }
    }
    emit(["correct": right, "unchanged": unchanged, "medianMs": times.sorted()[10], "maxMs": times.max() ?? 0])
    exit(right >= 18 && unchanged == 20 ? 0 : 1)
  }

  /// The soft cues (slice 12): "correct" lines lose what was taken back, "keep" lines use a cue
  /// word plainly. The gate asks for every plain line as it was and 26 of 30 corrections. The
  /// second set, written after the review, asks the same of its plain lines and only reports its
  /// corrections: one that is missed lands as he said it. The tuning file has no gate.
  private static func scoreSoftCues(_ path: String, show: Bool) async {
    struct Cases: Decodable {
      let correct: [[String]]
      let keep: [String]
    }
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
      let cases = try? JSONDecoder().decode(Cases.self, from: data),
      cases.correct.allSatisfy({ $0.count == 2 && TakeBack.checked($0[1], original: $0[0]) == $0[1] }) else { exit(66) }
    let tuning = path.hasSuffix("/tuning-soft-cues.json")
    let second = path.hasSuffix("/golden-soft-cues-2.json")
    guard tuning || (cases.correct.count == 30 && cases.keep.count == (second ? 40 : 30)) else { exit(66) }
    TakeBackModel.warm()
    try? await Task.sleep(for: .seconds(4))
    var times = [Int]()
    var right = 0, unchanged = 0, asked = 0
    for (index, line) in (cases.correct + cases.keep.map { [$0, $0] }).enumerated() {
      let plain = index >= cases.correct.count
      if TakeBack.wakes(line[0]) { asked += 1 }
      let start = ProcessInfo.processInfo.systemUptime
      let result = await TakeBackModel.edit(line[0], spellings: [])
      if TakeBack.wakes(line[0]) {
        times.append(Int((ProcessInfo.processInfo.systemUptime - start) * 1000))
        // Two takes never come in the same instant: the next session gets ready in between.
        try? await Task.sleep(for: .milliseconds(400))
      }
      if result == line[1] {
        if plain { unchanged += 1 } else { right += 1 }
      } else {
        var miss: [String: Any] = ["miss": plain ? index - cases.correct.count + 1 : index + 1, "plain": plain, "asSaid": result == line[0]]
        if show { miss["result"] = result }
        emit(miss)
      }
    }
    times.sort()
    emit([
      "correct": right, "of": cases.correct.count, "unchanged": unchanged, "plainLines": cases.keep.count, "asked": asked,
      "medianMs": times.isEmpty ? 0 : times[times.count / 2], "maxMs": times.last ?? 0
    ])
    exit(tuning || ((second || right >= 26) && unchanged == cases.keep.count) ? 0 : 1)
  }

  private static func emit(_ fields: [String: Any]) {
    let data = (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data + Data("\n".utf8))
  }

  /// Never returns: the engine answers on the main queue, so the main queue has to run.
  static func run(path: String, show: Bool, model: String? = nil) -> Never {
    if path.hasSuffix("/golden-takebacks.json") {
      Task { await scoreEdits(path) }
      dispatchMain()
    }
    if path.hasSuffix("-soft-cues.json") || path.hasSuffix("-soft-cues-2.json") {
      Task { await scoreSoftCues(path, show: show) }
      dispatchMain()
    }
    // A made-up token, built here so that no file in the repository looks like a real key.
    let token = "ghp_" + String(repeating: "a1B2", count: 9)
    let file = (try? String(contentsOfFile: path, encoding: .utf8))?.replacingOccurrences(of: "{{GH_TOKEN}}", with: token)
    guard let data = file?.data(using: .utf8), let cases = try? JSONDecoder().decode([Case].self, from: data) else {
      emit(["error": "could not read the cases at \(path)"])
      exit(66)
    }
    var settings = Settings.engine
    // Scoring another model for the menu changes nothing in Luka's own settings.
    if let model { settings.model = model }
    let client = EngineClient(workFolder: Settings.support.appendingPathComponent("engine", isDirectory: true))
    var deck = CardDeck()
    var index = 0
    var started = Date()
    var passed = 0
    var firstTools = ""

    func next() {
      guard index < cases.count else {
        emit(["done": true, "cases": cases.count, "passed": passed, "model": settings.model, "effort": settings.effort, "prompt": SottoPrompt.version])
        exit(passed == cases.count ? 0 : 1)
      }
      let item = cases[index]
      var split = Directions.split(item.take)
      if item.selection != nil || item.visible != nil {
        split.screen = ScreenContext(selectedText: item.selection, visibleText: item.visible)
      }
      let early = deck.open(take: item.id, transcript: item.take, split: split, at: 0) + deck.tick(at: CardDeck.undoWindow - 0.01)
      for effect in early { if case .start = effect { exit(65) } }
      let effects = deck.tick(at: CardDeck.undoWindow)
      guard let ticket = effects.compactMap({ effect -> RunTicket? in if case .start(let ticket) = effect { return ticket } else { return nil } }).first else {
        emit(["id": item.id, "pass": false, "why": "no direction found"])
        index += 1
        return next()
      }
      guard !ticket.prompt.contains(token), ticket.prompt.components(separatedBy: "<directions>").count == 2 else { exit(65) }
      started = Date()
      firstTools = ticket.tools == .web ? "web" : "none"
      client.start(ticket, settings: settings)
    }

    func score(_ card: Card) {
      let item = cases[index]
      let result = card.landingText
      var why: [String] = []
      if card.state != .ready { why.append("state \(card.state.rawValue)") }
      if card.failedDirections != (item.failed ?? 0) { why.append("failed directions \(card.failedDirections)") }
      if card.lostCount > 0 { why.append("guard losses \(card.lostCount)") }
      for word in item.keep ?? [] where !result.contains(word) { why.append("lost a kept string") }
      for word in item.avoid ?? [] where result.localizedCaseInsensitiveContains(word) { why.append("holds an avoided string") }
      if let tools = item.tools, tools != firstTools { why.append("started with tools: \(firstTools)") }
      if let runs = item.runs, runs != card.runs { why.append("runs \(card.runs)") }
      if card.extras.count < (item.minBlocks ?? 0) { why.append("blocks \(card.extras.count)") }
      let sources = card.extras.map(\.sources).reduce(0, +)
      if sources < (item.minSources ?? 0) { why.append("sources \(sources)") }
      if card.searches < (item.minSearches ?? 0) { why.append("searches \(card.searches)") }
      if card.pages < (item.minPages ?? 0) { why.append("pages \(card.pages)") }
      for word in item.found ?? [] where !card.extras.contains(where: { $0.text.localizedCaseInsensitiveContains(word) }) { why.append("a block lacks a string") }
      // The length rule is about his text and its second version, not about what was found.
      let base = card.hasRewrite ? (card.rewrite ?? card.text) : card.text
      let ratio = card.text.isEmpty ? 1 : Double(base.count) / Double(card.text.count)
      if let most = item.maxRatio, ratio > most { why.append("too long") }
      if let least = item.minRatio, ratio < least { why.append("too short") }
      if why.isEmpty { passed += 1 }
      var line: [String: Any] = [
        "id": item.id, "pass": why.isEmpty, "why": why, "ms": Int(Date().timeIntervalSince(started) * 1000),
        "runMs": card.runMs ?? 0, "outputTokens": card.outputTokens ?? 0, "inputTokens": card.inputTokens ?? 0,
        "ratio": (ratio * 100).rounded() / 100, "losses": card.lostCount, "failedDirections": card.failedDirections,
        "tools": firstTools, "runs": card.runs, "searches": card.searches, "pages": card.pages, "blocks": card.extras.count, "sources": sources, "linksRemoved": card.linksRemoved
      ]
      if let failure = card.failure { line["failure"] = failure.title }
      if show { line["result"] = result }
      emit(line)
    }

    func settle(_ id: Int, _ effects: [DeckEffect]) {
      // The first run asked for the web: the deck hands out a second ticket and the case goes on.
      if let again = effects.compactMap({ effect -> RunTicket? in if case .start(let ticket) = effect { return ticket } else { return nil } }).first {
        client.start(again, settings: settings)
        return
      }
      if let card = deck.card(id) { score(card) }
      _ = deck.drop(card: id)
      index += 1
      next()
    }
    client.onEvent = { id, event in deck.engine(event, card: id) }
    client.onDone = { id, outcome in settle(id, deck.finished(card: id, outcome, at: 3)) }
    client.onStartFailed = { id, failure in settle(id, deck.startFailed(card: id, failure, at: 3)) }
    DispatchQueue.main.async { next() }
    dispatchMain()
  }
}
