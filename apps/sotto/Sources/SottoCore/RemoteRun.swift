import Foundation

/// One line of the answer, in the form `RemoteProtocol` describes.
public enum RemoteLine: Equatable {
  case ready
  case step(RunStep)
  case result(Card, lost: Int)
  case refused(RemoteRefusal)
  case error(RemoteError, message: String)

  /// The line ends the take.
  public var isLast: Bool {
    switch self {
    case .ready, .step: return false
    case .result, .refused, .error: return true
    }
  }

  var fields: [String: Any] {
    switch self {
    case .ready: return ["type": "ready"]
    case .step(let step):
      var fields: [String: Any] = ["type": "step", "step": step.word.lowercased(), "label": step.label]
      if case .reading(let pages) = step { fields["pages"] = pages }
      return fields
    case .result(let card, let lost):
      return [
        "type": "result", "text": card.landingText, "changed": card.landsFromEngine, "lost": lost, "linksRemoved": card.linksRemoved, "ms": card.runMs ?? 0,
        "directions": card.outcomes.map { outcome -> [String: Any] in
          var fields: [String: Any] = ["done": outcome.done]
          if let reason = outcome.reason { fields["reason"] = reason }
          return fields
        },
        "blocks": card.extras.map { ["direction": $0.direction, "kind": $0.kind, "title": $0.title, "text": $0.block, "sources": $0.sources] as [String: Any] },
      ]
    case .refused(let refusal): return ["type": "refused", "code": refusal.rawValue, "message": refusal.message]
    case .error(let error, let message): return ["type": "error", "code": error.rawValue, "message": message]
    }
  }

  /// The bytes that go out, line break included. JSON escapes every line break inside a text, so
  /// one line is always one answer.
  public var data: Data {
    var fields = fields
    fields["v"] = RemoteProtocol.version
    let json = (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data(#"{"code":"failed","message":"The run failed","type":"error","v":1}"#.utf8)
    return json + Data("\n".utf8)
  }
}

/// A take from the phone on its way through the deck.
///
/// It holds no rule about text of its own. The mask, the message, the choice of tools, the second
/// run for the web, the guards and what lands are the deck's, as for a take spoken on this Mac.
public struct RemoteRun {
  public enum Next: Equatable {
    /// The deck wants one more run: a direction turned out to need the web.
    case start(RunTicket)
    case say(RemoteLine)
  }

  private var deck = CardDeck()
  private let placeholders: Set<Int>
  private var step: RunStep = .sent

  /// Opens the card and hands out the ticket for its run. The undo window was the phone's: it
  /// waited before it sent, so the deck's clock is moved past its own at once.
  public static func open(_ take: RemoteTake) -> (run: RemoteRun, ticket: RunTicket)? {
    var run = RemoteRun(take)
    var split = TakeSplit(text: take.text, directions: take.directions)
    if !take.material.isEmpty { split.screen = ScreenContext(selectedText: take.material) }
    _ = run.deck.open(take: "remote", transcript: take.text, split: split, at: 0)
    guard let ticket = Self.ticket(in: run.deck.tick(at: CardDeck.undoWindow)) else { return nil }
    return (run, ticket)
  }

  private init(_ take: RemoteTake) { placeholders = take.placeholders }

  /// A step line when the step is a new one. A word of the answer is not a step of its own.
  public mutating func engine(_ event: EngineEvent, card id: Int) -> RemoteLine? {
    deck.engine(event, card: id)
    guard let now = deck.card(id)?.step, now != step else { return nil }
    step = now
    return .step(now)
  }

  /// `seconds` is how long this run took and `limit` how long it was given: the engine reports a
  /// run that was stopped at its limit like any other that ended early.
  public mutating func finished(card id: Int, _ outcome: EngineOutcome, seconds: TimeInterval, limit: TimeInterval) -> Next {
    if case .failed(.stoppedEarly, _) = outcome, seconds >= limit {
      return .say(.error(.timedOut, message: "Claude took too long"))
    }
    let effects = deck.finished(card: id, outcome, at: CardDeck.undoWindow)
    if let again = Self.ticket(in: effects) {
      step = .sent
      return .start(again)
    }
    return .say(last(id))
  }

  public mutating func startFailed(card id: Int, _ failure: CardFailure) -> RemoteLine {
    _ = deck.startFailed(card: id, failure, at: CardDeck.undoWindow)
    return last(id)
  }

  private func last(_ id: Int) -> RemoteLine {
    guard let card = deck.card(id) else { return .error(.failed, message: "The run failed") }
    guard card.state == .ready else { return .error(Self.code(for: card.failure), message: card.failure?.title ?? "The run failed") }
    // The deck knows the placeholders it handed out itself. One the phone never wrote is the
    // engine's invention, and the phone would type it or put the wrong value in its place.
    let invented = RemoteTake.placeholders(in: card.landingText).subtracting(placeholders)
    return .result(card, lost: card.lostCount + invented.count)
  }

  static func code(for failure: CardFailure?) -> RemoteError {
    switch failure {
    case .noProfile, .noCLI, .badSetting: return .notSetUp
    case .wrongTools, .paidKey: return .notAllowed
    case .engine(.notSignedIn): return .notSignedIn
    case .engine(.rateLimited): return .atLimit
    case .engine(.api), .engine(.stoppedEarly), .engine(.emptyAnswer), .engine(.toolDenied), nil: return .failed
    }
  }

  private static func ticket(in effects: [DeckEffect]) -> RunTicket? {
    effects.compactMap { effect -> RunTicket? in if case .start(let ticket) = effect { return ticket } else { return nil } }.first
  }
}
