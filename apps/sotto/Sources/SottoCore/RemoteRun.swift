import Foundation

/// One line of the answer, in the form `RemoteProtocol` describes.
public enum RemoteLine: Equatable {
  case ready
  case step(RunStep)
  case actionStep(step: String, label: String)
  case card(RemoteCardPayload)
  case result(Card, lost: Int)
  case answer(text: String, notes: [String], ms: Int)
  case actionDone(done: String, ms: Int)
  case agentStarted(sessionId: String, sessionName: String, folderName: String, ms: Int)
  case refused(RemoteRefusal)
  case error(RemoteError, message: String)

  /// The line ends the take.
  public var isLast: Bool {
    switch self {
    case .ready, .step, .actionStep, .card: return false
    case .result, .answer, .actionDone, .agentStarted, .refused, .error: return true
    }
  }

  func fields(version: Int) -> [String: Any] {
    switch self {
    case .ready:
      return ["type": "ready", "v": RemoteProtocol.version, "versions": [RemoteProtocol.version, RemoteProtocol.actionsVersion]]
    case .step(let step):
      var fields: [String: Any] = ["v": version, "type": "step", "step": step.word.lowercased(), "label": step.label]
      if case .reading(let pages) = step { fields["pages"] = pages }
      return fields
    case .actionStep(let step, let label):
      return ["v": RemoteProtocol.actionsVersion, "type": "step", "step": step, "label": label]
    case .card(let payload):
      var fields: [String: Any] = [
        "v": RemoteProtocol.actionsVersion,
        "type": "card",
        "cardId": payload.cardId,
        "kind": payload.kind.rawValue,
        "title": payload.title,
        "verb": payload.verb,
        "readingMs": payload.readingMs,
        "expiresInMs": payload.expiresInMs,
        "lines": payload.lines.map { ["label": $0.label, "value": $0.value, "amber": $0.amber] as [String: Any] },
        "body": payload.body,
        "notes": payload.notes,
      ]
      if let session = payload.session {
        var sessionFields: [String: Any] = [
          "name": session.name,
          "prompt": session.prompt,
          "choices": session.choices.map { ["name": $0.name, "path": $0.path] as [String: Any] },
        ]
        if let folder = session.folder { sessionFields["folder"] = folder }
        if let folderName = session.folderName { sessionFields["folderName"] = folderName }
        if let folderSource = session.folderSource { sessionFields["folderSource"] = folderSource }
        fields["session"] = sessionFields
      }
      return fields
    case .result(let card, let lost):
      var fields: [String: Any] = [
        "v": version,
        "type": "result",
        "text": card.landingText,
        "changed": card.landsFromEngine,
        "lost": lost,
        "linksRemoved": card.linksRemoved,
        "ms": card.runMs ?? 0,
        "directions": card.outcomes.map { outcome -> [String: Any] in
          var fields: [String: Any] = ["done": outcome.done]
          if let reason = outcome.reason { fields["reason"] = reason }
          return fields
        },
        "blocks": card.extras.map { ["direction": $0.direction, "kind": $0.kind, "title": $0.title, "text": $0.block, "sources": $0.sources] as [String: Any] },
      ]
      if version >= RemoteProtocol.actionsVersion { fields["kind"] = "rewrite" }
      return fields
    case .answer(let text, let notes, let ms):
      return ["v": RemoteProtocol.actionsVersion, "type": "result", "kind": "answer", "text": text, "notes": notes, "ms": ms]
    case .actionDone(let done, let ms):
      return ["v": RemoteProtocol.actionsVersion, "type": "result", "kind": "done", "done": done, "ms": ms]
    case .agentStarted(let sessionId, let sessionName, let folderName, let ms):
      return [
        "v": RemoteProtocol.actionsVersion,
        "type": "result",
        "kind": "agentStarted",
        "sessionId": sessionId,
        "sessionName": sessionName,
        "folderName": folderName,
        "ms": ms,
      ]
    case .refused(let refusal):
      return ["v": version, "type": "refused", "code": refusal.rawValue, "message": refusal.message]
    case .error(let error, let message):
      return ["v": version, "type": "error", "code": error.rawValue, "message": message]
    }
  }

  /// The bytes that go out, line break included, using protocol version 1 (for v1 callers and tests).
  public var data: Data { data(version: RemoteProtocol.version) }

  /// The bytes that go out for a specific protocol version, line break included. JSON escapes every
  /// line break inside a text, so one line is always one answer.
  public func data(version: Int) -> Data {
    let object = fields(version: version)
    let fallback = Data(#"{"code":"failed","message":"The run failed","type":"error","v":1}"#.utf8)
    let json = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])) ?? fallback
    return json + Data("\n".utf8)
  }
}

/// A rewrite or research take from the phone on its way through the deck.
///
/// It holds no rule about text of its own. The mask, the message, the choice of tools, the second
/// run for the web, the guards and what lands are the deck's, as for a take spoken on this Mac.
public struct RemoteRun {
  public enum Next: Equatable {
    /// The deck wants one more run: a direction turned out to need the web.
    case start(RunTicket)
    case say(RemoteLine)
  }

  public let version: Int
  private var deck = CardDeck()
  private let placeholders: Set<Int>
  private var step: RunStep = .sent

  /// Opens the card and hands out the ticket for its run. The undo window was the phone's: it
  /// waited before it sent, so the deck's clock is moved past its own at once.
  public static func open(_ take: RemoteTake) -> (run: RemoteRun, ticket: RunTicket)? {
    guard take.kind == .rewrite else { return nil }
    var run = RemoteRun(take)
    var split = TakeSplit(text: take.text, directions: take.directions)
    if !take.material.isEmpty { split.screen = ScreenContext(selectedText: take.material) }
    _ = run.deck.open(take: "remote", transcript: take.text, split: split, at: 0)
    guard let ticket = Self.ticket(in: run.deck.tick(at: CardDeck.undoWindow)) else { return nil }
    return (run, ticket)
  }

  private init(_ take: RemoteTake) {
    version = take.version
    placeholders = take.placeholders
  }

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
