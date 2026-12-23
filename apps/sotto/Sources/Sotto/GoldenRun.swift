import Foundation
import SottoCore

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
    /// Strings the result must still hold.
    let keep: [String]?
    /// Strings the result must not hold.
    let avoid: [String]?
    /// The result's length as a share of his words: at most, at least.
    let maxRatio: Double?
    let minRatio: Double?
    /// How many directions the engine should report as failed. Default 0.
    let failed: Int?
  }

  private static func emit(_ fields: [String: Any]) {
    let data = (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data + Data("\n".utf8))
  }

  /// Never returns: the engine answers on the main queue, so the main queue has to run.
  static func run(path: String, show: Bool) -> Never {
    // A made-up token, built here so that no file in the repository looks like a real key.
    let token = "ghp_" + String(repeating: "a1B2", count: 9)
    let file = (try? String(contentsOfFile: path, encoding: .utf8))?.replacingOccurrences(of: "{{GH_TOKEN}}", with: token)
    guard let data = file?.data(using: .utf8), let cases = try? JSONDecoder().decode([Case].self, from: data) else {
      emit(["error": "could not read the cases at \(path)"])
      exit(66)
    }
    let settings = Settings.engine
    let client = EngineClient(workFolder: Settings.support.appendingPathComponent("engine", isDirectory: true))
    var deck = CardDeck()
    var index = 0
    var started = Date()
    var passed = 0

    func next() {
      guard index < cases.count else {
        emit(["done": true, "cases": cases.count, "passed": passed, "model": settings.model, "effort": settings.effort, "prompt": SottoPrompt.version])
        exit(passed == cases.count ? 0 : 1)
      }
      let item = cases[index]
      let split = Directions.split(item.take)
      let effects = deck.open(take: item.id, transcript: item.take, split: split, at: 0) + deck.tick(at: CardDeck.undoWindow)
      guard let ticket = effects.compactMap({ effect -> RunTicket? in if case .start(let ticket) = effect { return ticket } else { return nil } }).first else {
        emit(["id": item.id, "pass": false, "why": "no direction found"])
        index += 1
        return next()
      }
      started = Date()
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
      let ratio = card.text.isEmpty ? 1 : Double(result.count) / Double(card.text.count)
      if let most = item.maxRatio, ratio > most { why.append("too long") }
      if let least = item.minRatio, ratio < least { why.append("too short") }
      if why.isEmpty { passed += 1 }
      var line: [String: Any] = [
        "id": item.id, "pass": why.isEmpty, "why": why, "ms": Int(Date().timeIntervalSince(started) * 1000),
        "runMs": card.finish?.durationMs ?? 0, "outputTokens": card.finish?.usage.outputTokens ?? 0,
        "inputTokens": card.finish.map { $0.usage.inputTokens + $0.usage.cacheReadTokens + $0.usage.cacheCreationTokens } ?? 0,
        "ratio": (ratio * 100).rounded() / 100, "losses": card.lostCount, "failedDirections": card.failedDirections
      ]
      if let failure = card.failure { line["failure"] = failure.title }
      if show { line["result"] = result }
      emit(line)
    }

    func settle(_ id: Int, _ effects: [DeckEffect]) {
      if let card = deck.card(id) { score(card) }
      _ = deck.drop(card: id)
      index += 1
      next()
    }
    client.onDone = { id, outcome in settle(id, deck.finished(card: id, outcome, at: 3)) }
    client.onStartFailed = { id, failure in settle(id, deck.startFailed(card: id, failure, at: 3)) }
    DispatchQueue.main.async { next() }
    dispatchMain()
  }
}
