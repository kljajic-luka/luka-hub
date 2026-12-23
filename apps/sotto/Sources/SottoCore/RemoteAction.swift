import Foundation

/// Effects emitted by `RemoteConnectorRun` for the Mac process to execute.
///
/// Every run ticket, reading pass, and changing-call ticket comes exclusively from `ConnectorDeck`,
/// preserving every check of ADR 0085 on the Mac (ADR 0086 decision 7).
public enum RemoteConnectorEffect: Equatable {
  case start(ActionStartTicket)
  case write(card: Int, line: String)
  case pass(ActionPass)
  case allow(ActionTicket)
  case askAgain(card: Int, after: TimeInterval)
  case stop(card: Int)
  case say(RemoteLine)
}

/// Pure state machine driving a protocol v2 mail/calendar/files ask on the Mac.
///
/// Wraps `ConnectorDeck` directly so every allow-list, server-source, first-line, reply-verification,
/// amber-address, and call-immutability check stays in `ConnectorDeck`. Adds canonical SHA-256
/// digest verification against the phone's `hold` answer and strict once-per-take latching.
public struct RemoteConnectorRun {
  private var deck: ConnectorDeck
  private let ask: ConnectorAsk
  private let startedAt: TimeInterval
  private var cardId: Int = 0
  private var wireCardId: Int = 0
  private var heldAt: TimeInterval?
  private var heldSheet: ActionSheet?
  private var heldReadingMs: Int = RemoteProtocol.readForMs
  private var decided = false
  public private(set) var isEnded = false

  /// The current connector card, for inspection in tests and golden scoring.
  public var card: ConnectorCard? { deck.card(cardId) }

  /// Opens a connector run. Immediately refuses `needsScreen` or switched-off connectors before
  /// any CLI process is ever started.
  public static func open(
    ask: ConnectorAsk,
    accounts: [ActionServer: String],
    connectorsEnabled: Bool = true,
    date: Date,
    zone: TimeZone,
    trustedSource: String = ActionLaunch.connectorSource,
    at now: TimeInterval
  ) -> (run: RemoteConnectorRun, effects: [RemoteConnectorEffect]) {
    var run = RemoteConnectorRun(ask: ask, trustedSource: trustedSource, startedAt: now)
    if ask.needsScreen {
      run.isEnded = true
      run.decided = true
      return (run, [.say(.refused(.needsScreen))])
    }
    if !connectorsEnabled {
      run.isEnded = true
      run.decided = true
      return (run, [.say(.refused(.connectorsOff))])
    }
    _ = run.deck.open(take: "remote", ask: ask, context: nil, accounts: accounts, date: date, zone: zone, at: now)
    // The phone already waited the 1.5s undo window before sending.
    let effects = run.deck.tick(at: now + ConnectorDeck.undoWindow)
    guard let ticket = effects.compactMap({ effect -> ActionStartTicket? in
      if case .start(let ticket) = effect { return ticket } else { return nil }
    }).first else {
      run.isEnded = true
      run.decided = true
      return (run, [.say(.error(.failed, message: "Could not start the connector run"))])
    }
    run.cardId = ticket.card
    return (run, [.say(.actionStep(step: "looking", label: "Finding your connectors")), .start(ticket)])
  }

  private init(ask: ConnectorAsk, trustedSource: String, startedAt: TimeInterval) {
    self.ask = ask
    self.deck = ConnectorDeck(trustedSource: trustedSource)
    self.startedAt = startedAt
  }

  public mutating func started(at now: TimeInterval) -> [RemoteConnectorEffect] {
    guard !isEnded else { return [] }
    return translate(deck.started(card: cardId, at: now), at: now)
  }

  public mutating func startFailed(_ failure: ConnectorFailure, at now: TimeInterval) -> [RemoteConnectorEffect] {
    guard !isEnded else { return [] }
    return translate(deck.startFailed(card: cardId, failure, at: now), at: now)
  }

  public mutating func askAgain(at now: TimeInterval) -> [RemoteConnectorEffect] {
    guard !isEnded else { return [] }
    return translate(deck.askAgain(card: cardId), at: now)
  }

  public mutating func event(_ event: ActionEvent, at now: TimeInterval) -> [RemoteConnectorEffect] {
    guard !isEnded else { return [] }
    let previousState = deck.card(cardId)?.state
    let raw = deck.event(card: cardId, event, at: now)
    return translate(raw, previousState: previousState, at: now)
  }

  public mutating func ended(at now: TimeInterval) -> [RemoteConnectorEffect] {
    guard !isEnded else { return [] }
    return translate(deck.ended(card: cardId, at: now), at: now)
  }

  /// Handles a phone answer (`hold`, `cancel`, `pickFolder`). Once a final decision or terminal
  /// state is reached, any later answer is ignored and never sends again.
  public mutating func answer(_ answer: RemoteAnswer, at now: TimeInterval) -> [RemoteConnectorEffect] {
    guard !isEnded, !decided else { return [] }
    switch answer {
    case .cancel:
      decided = true
      isEnded = true
      let dropped = deck.drop(card: cardId, at: now)
      return forwardControl(dropped) + [.say(.refused(.cancelled))]

    case .pickFolder:
      decided = true
      isEnded = true
      let dropped = deck.drop(card: cardId, at: now)
      return forwardControl(dropped) + [.say(.error(.notAllowed, message: "Folder selection is not valid for this card"))]

    case .hold(let answerCardId, let digest):
      decided = true
      guard let currentCard = deck.card(cardId),
        case .held(let shown) = currentCard.state,
        let heldAt,
        let call = currentCard.call,
        answerCardId == wireCardId
      else {
        return rejectHold(.changed, message: "The card did not match. Nothing ran.", at: now)
      }
      // Enforce expiry before allowing.
      let expires = TimeInterval(RemoteProtocol.cardExpiresMs) / 1000.0
      if now >= heldAt + expires {
        isEnded = true
        let dropped = deck.drop(card: cardId, at: now)
        return forwardControl(dropped) + [.say(.refused(.expired))]
      }
      // Enforce reading time on the Mac as well as the phone.
      let reading = TimeInterval(heldReadingMs) / 1000.0
      if now < heldAt + reading {
        return rejectHold(.failed, message: "Hold came before reading time. Nothing ran.", at: now)
      }
      // Re-read the stored ActionCall from scratch and recompute its canonical SHA-256 digest.
      guard case .success(let freshSheet) = ActionSheet.read(call) else {
        return rejectHold(.changed, message: ConnectorFailure.changed.title, at: now)
      }
      let rebuilt = freshSheet
        .answering(currentCard.heldAnswers)
        .leaving(from: currentCard.accounts[call.server])
        .marking(known: currentCard.heldKnown)
      guard rebuilt == shown else {
        return rejectHold(.changed, message: ConnectorFailure.changed.title, at: now)
      }
      let freshPayload = Self.payload(from: rebuilt, cardId: wireCardId)
      guard ActionCardDigest.matches(digest, for: freshPayload) else {
        return rejectHold(.changed, message: ConnectorFailure.changed.title, at: now)
      }
      // Every check passed. Hand to ConnectorDeck.press so only ConnectorDeck creates the ActionTicket.
      // For drafts with recipients, RemoteConnectorRun already enforced 700ms (ADR 0085 / Kickoff D).
      let pressTime = rebuilt.kind == .draft ? max(now, currentCard.shownAt + ConnectorDeck.readTime(currentCard)) : now
      let pressed = deck.press(card: cardId, at: pressTime)
      let allowed = pressed.compactMap { effect -> ActionTicket? in
        if case .allow(let ticket) = effect { return ticket } else { return nil }
      }
      guard let ticket = allowed.first else {
        return rejectHold(.changed, message: ConnectorFailure.changed.title, at: now)
      }
      let stepLabel: String
      switch rebuilt.kind {
      case .send: stepLabel = "Sending"
      case .draft: stepLabel = "Saving the draft"
      case .event, .read: stepLabel = "Adding the event"
      }
      return [.say(.actionStep(step: "sending", label: stepLabel)), .allow(ticket)]
    }
  }

  /// Advances timers. Expires a held card after `RemoteProtocol.cardExpiresMs` and refuses the call.
  public mutating func tick(at now: TimeInterval) -> [RemoteConnectorEffect] {
    guard !isEnded else { return [] }
    if let heldAt, !decided, case .held = deck.card(cardId)?.state {
      let expires = TimeInterval(RemoteProtocol.cardExpiresMs) / 1000.0
      if now >= heldAt + expires {
        decided = true
        isEnded = true
        let dropped = deck.drop(card: cardId, at: now)
        return forwardControl(dropped) + [.say(.refused(.expired))]
      }
    }
    return translate(deck.tick(at: now), at: now)
  }

  /// Test-only seam (SottoCoreTests) to tamper with the stored ActionCall after the card was drawn.
  mutating func tamperStoredCall(input: String) {
    deck.alterCall(card: cardId, input: input)
  }

  // MARK: - Helpers

  private mutating func rejectHold(_ error: RemoteError, message: String, at now: TimeInterval) -> [RemoteConnectorEffect] {
    isEnded = true
    let dropped = deck.drop(card: cardId, at: now)
    return forwardControl(dropped) + [.say(.error(error, message: message))]
  }

  private func forwardControl(_ effects: [ConnectorEffect]) -> [RemoteConnectorEffect] {
    effects.compactMap { effect in
      switch effect {
      case .write(let card, let line): return .write(card: card, line: line)
      case .stop(let card): return .stop(card: card)
      default: return nil
      }
    }
  }

  private mutating func translate(_ effects: [ConnectorEffect], previousState: ConnectorState? = nil, at now: TimeInterval) -> [RemoteConnectorEffect] {
    var out: [RemoteConnectorEffect] = []
    var closedEnd: (ConnectorCard, ConnectorEnd)?
    for effect in effects {
      switch effect {
      case .start(let ticket): out.append(.start(ticket))
      case .write(let card, let line): out.append(.write(card: card, line: line))
      case .pass(let pass): out.append(.pass(pass))
      case .allow(let ticket): out.append(.allow(ticket))
      case .askAgain(let card, let after): out.append(.askAgain(card: card, after: after))
      case .stop(let card): out.append(.stop(card: card))
      case .closed(let card, let end): closedEnd = (card, end)
      case .land, .announce, .notice: break
      }
    }

    if let (_, end) = closedEnd {
      isEnded = true
      decided = true
      switch end {
      case .sent, .drafted, .added:
        let doneText = heldSheet?.done ?? (end == .sent ? "Mail sent" : end == .drafted ? "Draft saved" : "Event added")
        out.append(.say(.actionDone(done: doneText, ms: elapsedMs(at: now))))
      case .expired:
        out.append(.say(.refused(.expired)))
      case .dropped, .kept:
        out.append(.say(.refused(.cancelled)))
      case .answered, .landed, .failed:
        out.append(.say(.error(.failed, message: "The action ended unexpectedly")))
      }
      return out
    }

    guard let current = deck.card(cardId) else { return out }
    switch current.state {
    case .working:
      if case .connecting = previousState {
        out.append(.say(.actionStep(step: "looking", label: ask.topic.looking)))
      }
    case .held(let sheet):
      if heldSheet == nil {
        guard ConnectorDeck.canRun(current) else {
          // A mail to send from an account Sotto does not know cannot run.
          decided = true
          isEnded = true
          let dropped = deck.drop(card: cardId, at: now)
          return out + forwardControl(dropped) + [.say(.error(.noAccount, message: "Set this mail account's address in Sotto's menu on the Mac"))]
        }
        wireCardId = 1
        heldAt = now
        heldSheet = sheet
        let payload = Self.payload(from: sheet, cardId: wireCardId)
        heldReadingMs = payload.readingMs
        out.append(.say(.card(payload)))
      }
    case .answer(let text):
      isEnded = true
      decided = true
      let tried = current.fixes > 0 || !current.refused.isEmpty
      let notes = tried ? ["Nothing was sent or changed."] : []
      out.append(.say(.answer(text: text, notes: notes, ms: elapsedMs(at: now))))
    case .failed(let failure):
      isEnded = true
      decided = true
      out.append(.say(.error(Self.errorCode(for: failure), message: failure.title)))
    case .heard, .connecting, .doing:
      break
    }
    return out
  }

  private func elapsedMs(at now: TimeInterval) -> Int {
    max(0, Int((now - startedAt) * 1000))
  }

  /// Reading time in milliseconds: 2000 ms for mail that leaves and events with guests;
  /// 700 ms for drafts and events without guests (ADR 0085, Kickoff D).
  public static func readingMs(for sheet: ActionSheet) -> Int {
    switch sheet.kind {
    case .send: return RemoteProtocol.readForSendingMs
    case .event: return sheet.addresses.isEmpty ? RemoteProtocol.readForMs : RemoteProtocol.readForSendingMs
    case .draft, .read: return RemoteProtocol.readForMs
    }
  }

  /// Builds the wire `RemoteCardPayload` from an `ActionSheet`, ordering amber warning lines
  /// first so the Mac's digest matches the phone's rendered order (including replies whose
  /// `Answers` line is amber).
  public static func payload(from sheet: ActionSheet, cardId: Int) -> RemoteCardPayload {
    let kind: RemoteCardKind
    let verb: String
    switch sheet.kind {
    case .send:
      kind = .send
      verb = "Send"
    case .draft:
      kind = .draft
      verb = "Save"
    case .event, .read:
      kind = .event
      verb = "Add"
    }
    let orderedLines = sheet.lines.filter(\.amber) + sheet.lines.filter { !$0.amber }
    return RemoteCardPayload(
      cardId: cardId,
      kind: kind,
      title: sheet.title,
      verb: verb,
      readingMs: readingMs(for: sheet),
      expiresInMs: RemoteProtocol.cardExpiresMs,
      lines: orderedLines.map { RemoteCardLine(label: $0.label, value: $0.value, amber: $0.amber) },
      body: sheet.body,
      notes: sheet.notes,
      session: nil
    )
  }

  static func errorCode(for failure: ConnectorFailure) -> RemoteError {
    switch failure {
    case .noProfile, .noCLI, .badSetting: return .notSetUp
    case .paidKey, .wrongServers, .wrongTools, .refusedTooOften: return .notAllowed
    case .noConnectors: return .noConnectors
    case .slowConnectors: return .timedOut
    case .engine(let word):
      if word == "not signed in" { return .notSignedIn }
      if word == "the limit is used up" { return .atLimit }
      return .failed
    case .stoppedEarly, .emptyAnswer, .nothingInFront: return .failed
    case .unclear: return .unclear
    case .changed: return .changed
    }
  }
}

/// Effects emitted by `RemoteAgentRun` for the Mac process to execute.
public enum RemoteAgentEffect: Equatable {
  case startAgent(AgentTicket)
  case say(RemoteLine)
}

/// Pure state machine driving a protocol v2 Claude session ask on the Mac (ADR 0086 decision 10).
///
/// Wraps `ActionDeck` directly using its default press-required mode — the Mac's auto-start switch
/// is never consulted on the phone, so a remote Claude session ALWAYS requires an explicit hold
/// with a matching canonical SHA-256 digest. Never guesses a folder: when no spoken project matches,
/// emits `agentAskFolder` and waits for `pickFolder` followed by a fresh hold on the updated card.
public struct RemoteAgentRun {
  private var deck = ActionDeck()
  private let projects: [AgentProject]
  private let startedAt: TimeInterval
  private var cardId: Int = 0
  private var wireCardId: Int = 0
  private var shownAt: TimeInterval
  private var decided = false
  public private(set) var isEnded = false

  /// The current action card, for inspection in tests.
  public var card: ActionCard? { deck.card(cardId) }

  public static func open(
    ask: AgentAsk,
    projects: [AgentProject],
    stamp: Int,
    at now: TimeInterval
  ) -> (run: RemoteAgentRun, effects: [RemoteAgentEffect]) {
    var run = RemoteAgentRun(projects: projects, startedAt: now)
    // Omit `starts:` so ActionDeck always opens in its default press-required mode,
    // regardless of the Mac's menu switch. `windowTitle: nil` because the phone has no Mac window.
    _ = run.deck.open(take: "remote", ask: ask, projects: projects, windowTitle: nil, stamp: stamp, at: now)
    guard let card = run.deck.cards.first else {
      run.isEnded = true
      run.decided = true
      return (run, [.say(.error(.failed, message: "Could not prepare the session card"))])
    }
    run.cardId = card.id
    if case .failed(.noProjects) = card.state {
      run.isEnded = true
      run.decided = true
      return (run, [.say(.error(.noProjects, message: ActionFailure.noProjects.title))])
    }
    run.wireCardId = 1
    run.shownAt = now
    let payload = Self.payload(from: card, cardId: run.wireCardId)
    return (run, [.say(.card(payload))])
  }

  private init(projects: [AgentProject], startedAt: TimeInterval) {
    self.projects = projects
    self.startedAt = startedAt
    self.shownAt = startedAt
  }

  /// Handles `pickFolder`, `hold`, or `cancel` from the phone.
  public mutating func answer(_ answer: RemoteAnswer, at now: TimeInterval) -> [RemoteAgentEffect] {
    guard !isEnded, !decided else { return [] }
    switch answer {
    case .cancel:
      decided = true
      isEnded = true
      _ = deck.drop(card: cardId)
      return [.say(.refused(.cancelled))]

    case .pickFolder(let answerCardId, let folderPath):
      guard let current = deck.card(cardId), current.state == .asking, answerCardId == wireCardId else {
        decided = true
        isEnded = true
        _ = deck.drop(card: cardId)
        return [.say(.error(.changed, message: "The card did not match. Nothing started."))]
      }
      // Folder MUST be one of the configured projects on the Mac.
      guard let project = projects.first(where: { $0.path == folderPath }) else {
        decided = true
        isEnded = true
        _ = deck.drop(card: cardId)
        return [.say(.error(.notAllowed, message: "That folder is not in Sotto's projects on the Mac"))]
      }
      deck.pick(card: cardId, folder: project, at: now)
      guard let updated = deck.card(cardId), updated.state == .waiting, updated.folder == project else {
        decided = true
        isEnded = true
        _ = deck.drop(card: cardId)
        return [.say(.error(.notAllowed, message: "That folder could not be selected"))]
      }
      wireCardId += 1
      shownAt = now
      return [.say(.card(Self.payload(from: updated, cardId: wireCardId)))]

    case .hold(let answerCardId, let digest):
      decided = true
      guard let current = deck.card(cardId),
        current.state == .waiting,
        current.folder != nil,
        answerCardId == wireCardId
      else {
        isEnded = true
        _ = deck.drop(card: cardId)
        return [.say(.error(.changed, message: "The card did not match. Nothing started."))]
      }
      let expires = TimeInterval(RemoteProtocol.cardExpiresMs) / 1000.0
      if now >= shownAt + expires {
        isEnded = true
        _ = deck.drop(card: cardId)
        return [.say(.refused(.expired))]
      }
      let reading = TimeInterval(RemoteProtocol.readForMs) / 1000.0
      if now < shownAt + reading {
        isEnded = true
        _ = deck.drop(card: cardId)
        return [.say(.error(.failed, message: "Hold came before reading time. Nothing started."))]
      }
      let freshPayload = Self.payload(from: current, cardId: wireCardId)
      guard ActionCardDigest.matches(digest, for: freshPayload) else {
        isEnded = true
        _ = deck.drop(card: cardId)
        return [.say(.error(.changed, message: "The card changed after it was shown. Nothing started."))]
      }
      let pressed = deck.press(card: cardId, at: now)
      let ticket = pressed.compactMap { effect -> AgentTicket? in
        if case .startAgent(let ticket) = effect { return ticket } else { return nil }
      }.first
      guard let ticket else {
        isEnded = true
        _ = deck.drop(card: cardId)
        return [.say(.error(.failed, message: "Could not start the session"))]
      }
      return [.say(.actionStep(step: "sending", label: "Starting the session")), .startAgent(ticket)]
    }
  }

  public mutating func started(sessionId: String, at now: TimeInterval) -> [RemoteAgentEffect] {
    guard !isEnded, let current = deck.card(cardId), current.state == .starting else { return [] }
    let folderName = current.folder?.name ?? ""
    let sessionName = current.name
    _ = deck.started(card: cardId)
    isEnded = true
    return [.say(.agentStarted(sessionId: sessionId, sessionName: sessionName, folderName: folderName, ms: max(0, Int((now - startedAt) * 1000))))]
  }

  public mutating func startFailed(_ failure: ActionFailure, at now: TimeInterval) -> [RemoteAgentEffect] {
    guard !isEnded else { return [] }
    _ = deck.startFailed(card: cardId, failure, at: now)
    isEnded = true
    return [.say(.error(Self.errorCode(for: failure), message: failure.title))]
  }

  /// Advances timers. Never starts a session on its own; expires unanswered cards after `cardExpiresMs`.
  public mutating func tick(at now: TimeInterval) -> [RemoteAgentEffect] {
    guard !isEnded else { return [] }
    // Run deck.tick too so tests prove ActionDeck never auto-starts a phone card.
    _ = deck.tick(at: now)
    let expires = TimeInterval(RemoteProtocol.cardExpiresMs) / 1000.0
    if !decided, now >= shownAt + expires {
      decided = true
      isEnded = true
      _ = deck.drop(card: cardId)
      return [.say(.refused(.expired))]
    }
    return []
  }

  /// Builds the wire `RemoteCardPayload` from an `ActionCard`.
  public static func payload(from card: ActionCard, cardId: Int) -> RemoteCardPayload {
    let choices = card.choices.map { RemoteFolderChoice(name: $0.name, path: $0.path) }
    var lines = [RemoteCardLine(label: "Session", value: card.name)]
    if let folder = card.folder {
      let sourceNote = card.folderFrom?.note
      let folderLabel = sourceNote.map { "\(folder.name) (\($0))" } ?? folder.name
      lines.append(RemoteCardLine(label: "Folder", value: folderLabel))
      return RemoteCardPayload(
        cardId: cardId,
        kind: .agent,
        title: "Start a Claude session?",
        verb: "Start",
        readingMs: RemoteProtocol.readForMs,
        expiresInMs: RemoteProtocol.cardExpiresMs,
        lines: lines,
        body: card.prompt,
        notes: [],
        session: RemoteCardSession(
          name: card.name,
          prompt: card.prompt,
          folder: folder.path,
          folderName: folder.name,
          folderSource: card.folderFrom?.rawValue,
          choices: choices
        )
      )
    }
    return RemoteCardPayload(
      cardId: cardId,
      kind: .agentAskFolder,
      title: "Which project?",
      verb: "Start",
      readingMs: 0,
      expiresInMs: RemoteProtocol.cardExpiresMs,
      lines: lines,
      body: card.prompt,
      notes: [],
      session: RemoteCardSession(
        name: card.name,
        prompt: card.prompt,
        folder: nil,
        folderName: nil,
        folderSource: nil,
        choices: choices
      )
    )
  }

  static func errorCode(for failure: ActionFailure) -> RemoteError {
    switch failure {
    case .noProjects: return .noProjects
    case .noProfile, .noCLI, .noFolder: return .notSetUp
    case .paidKey: return .notAllowed
    case .notSignedIn: return .notSignedIn
    case .notTrusted: return .notTrusted
    case .unclear: return .unclear
    }
  }
}
