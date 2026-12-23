import Foundation

/// The right to start one action run: a process that gets the take and may read through the
/// connectors. Only the deck makes one, when the undo window has passed without Esc.
public struct ActionStartTicket: Equatable, Sendable {
  public let card: Int

  init(card: Int) {
    self.card = card
  }
}

/// The right to let one reading call run. Only the deck makes one, for a call whose name is
/// on the allow-list as reading.
public struct ActionPass: Equatable, Sendable {
  public let card: Int
  public let request: String
  public let input: String

  init(card: Int, request: String, input: String) {
    self.card = card
    self.request = request
    self.input = input
  }
}

/// The right to let one changing call run: a mail, a draft, an event. Only the deck makes
/// one, when Luka pressed Shift plus the key, or the card's button, on a card that shows this
/// call. `input` is the text the card was read from (ADR 0085 decision 4).
public struct ActionTicket: Equatable, Sendable {
  public let card: Int
  public let request: String
  public let input: String

  init(card: Int, request: String, input: String) {
    self.card = card
    self.request = request
    self.input = input
  }
}

public enum ConnectorFailure: Equatable, Sendable {
  case noProfile, noCLI, badSetting
  case paidKey
  /// No connector is connected on this login.
  case noConnectors
  /// The run has a server that is not one of the account's connectors.
  case wrongServers
  /// The run has a tool of the CLI's own.
  case wrongTools
  /// The connectors did not load in time.
  case slowConnectors
  /// The run ended with the CLI's own error.
  case engine(String)
  case stoppedEarly
  case emptyAnswer
  /// The run kept asking for calls Sotto refuses.
  case refusedTooOften
  /// He pressed, and what came back was an error or nothing. Whether it ran is not known,
  /// and Sotto does not try again.
  case unclear(ActionKind)
  /// The call was not what the card showed any more. It did not run.
  case changed
  /// "Answer this", and Sotto could not read what is in front of him.
  case nothingInFront

  public var title: String {
    switch self {
    case .noProfile: return "No Claude profile chosen"
    case .noCLI: return "The claude CLI was not found"
    case .badSetting: return "An engine setting is not valid"
    case .paidKey: return "This profile is not on the Claude login"
    case .noConnectors: return "No connector is connected"
    case .wrongServers, .wrongTools: return "The run had more than connectors"
    case .slowConnectors: return "The connectors did not answer"
    case .engine: return "Claude could not do it"
    case .stoppedEarly: return "It took too long"
    case .emptyAnswer: return "No answer came back"
    case .refusedTooOften: return "Sotto stopped the run"
    case .unclear(.send): return "The mail may not have been sent"
    case .unclear(.draft): return "The draft may not have been saved"
    case .unclear: return "The event may not have been added"
    case .changed: return "The call changed after it was shown"
    case .nothingInFront: return "Sotto cannot see what to answer"
    }
  }

  public var hint: String {
    switch self {
    case .noProfile: return "Choose the Claude profile in Sotto's menu."
    case .noCLI: return "Install Claude Code, or set its path in Sotto's menu."
    case .badSetting: return "Check the model and the effort in Sotto's menu."
    case .paidKey: return "Sotto stopped it. It only uses the Claude login."
    case .noConnectors: return "Connect Gmail or a calendar in Claude, on this login."
    case .wrongServers: return "Nothing of the take was sent. Sotto runs with the account's connectors only."
    case .wrongTools: return "Sotto stopped it. A run may only have the account's connectors."
    case .slowConnectors: return "Nothing of the take was sent. Try again in a moment."
    case .engine(let word): return "Nothing was changed. (\(word))"
    case .stoppedEarly: return "Sotto stopped it. Nothing was changed."
    case .emptyAnswer: return "Nothing was changed."
    case .refusedTooOften: return "It asked again and again for something Sotto never does. Nothing was changed."
    case .unclear(.send): return "Look in your Sent folder. Sotto does not send it a second time."
    case .unclear(.draft): return "Look in your drafts. Sotto does not save it a second time."
    case .unclear: return "Look in your calendar. Sotto does not add it a second time."
    case .changed: return "It did not run."
    case .nothingInFront: return "Nothing was sent. Name the mail instead: \"reply to Ana's mail\"."
    }
  }

  /// A word for the log, never the content.
  public var word: String {
    switch self {
    case .noProfile: return "no-profile"
    case .noCLI: return "no-cli"
    case .badSetting: return "bad-setting"
    case .paidKey: return "paid-key"
    case .noConnectors: return "no-connectors"
    case .wrongServers: return "wrong-servers"
    case .wrongTools: return "wrong-tools"
    case .slowConnectors: return "slow-connectors"
    case .engine(let word): return "engine-\(word)"
    case .stoppedEarly: return "stopped-early"
    case .emptyAnswer: return "empty-answer"
    case .refusedTooOften: return "refused-too-often"
    case .unclear(let kind): return "unclear-\(kind.rawValue)"
    case .changed: return "changed"
    case .nothingInFront: return "nothing-in-front"
    }
  }
}

public enum ConnectorState: Equatable, Sendable {
  /// The undo window: everything is on this Mac and nothing has been sent.
  case heard
  /// The run is starting and Sotto asks which servers it has. The take has not been sent.
  case connecting
  /// The take was sent. The run reads.
  case working
  /// A call that changes something waits for the press.
  case held(ActionSheet)
  /// He pressed. The call runs.
  case doing(ActionSheet)
  /// The answer, for him to read.
  case answer(String)
  case failed(ConnectorFailure)
}

/// How a connector card left.
public enum ConnectorEnd: String, Equatable, Sendable {
  /// Kept on this Mac inside the undo window.
  case kept
  case answered, landed, sent, drafted, added, dropped, expired, failed
}

/// One ask on its way through a run.
public struct ConnectorCard: Equatable, Identifiable, Sendable {
  public let id: Int
  /// The take's id in the store.
  public let take: String
  public let ask: ConnectorAsk
  public internal(set) var state: ConnectorState
  public let openedAt: TimeInterval
  /// Since when the card says what it says now.
  public internal(set) var shownAt: TimeInterval
  /// The reads the run made, newest last: "Gmail · search_threads".
  public internal(set) var reads: [String] = []
  /// The groups of the calls Sotto refused.
  public internal(set) var refused: [ActionRefusal] = []

  /// The one message of the run. It leaves when the servers were found right.
  let message: String
  /// The addresses he said, saw or owns.
  let known: Set<String>
  let accounts: [ActionServer: String]
  /// The call that waits or runs.
  var call: ActionCall?
  /// The input of that call, as the run sent it. The golden set scores it.
  public var callInput: String? { call?.input }
  /// The calls the run made that read one mail, by the model's id, until their result comes.
  var mailReads: [String: String] = [:]
  /// The mails the run read: what was asked for, what came back, and who is in their headers.
  var mails: [(asked: String, got: String)] = []
  /// Calls that change something and got as far as a card.
  var changes = 0
  /// Calls sent back to be fixed.
  var fixes = 0
  var statusAsks = 0
  /// The run's first line was read and found clean: the Claude login, and no tool of the CLI's own.
  var checked = false
  /// What the card was drawn with when the call was held. The press reads the call again
  /// with exactly these, so a read that comes back late cannot change what he is shown.
  var heldKnown: Set<String> = []
  var heldAnswers: [AnsweredMail] = []

  public static func == (lhs: ConnectorCard, rhs: ConnectorCard) -> Bool {
    lhs.id == rhs.id && lhs.take == rhs.take && lhs.ask == rhs.ask && lhs.state == rhs.state && lhs.shownAt == rhs.shownAt && lhs.reads == rhs.reads && lhs.refused == rhs.refused && lhs.call == rhs.call
  }

  /// A process belongs to the card.
  var isRunning: Bool {
    switch state {
    case .connecting, .working, .held, .doing: return true
    case .heard, .answer, .failed: return false
    }
  }
}

public enum ConnectorEffect: Equatable, Sendable {
  /// Start the run. The app answers with `started` or `startFailed`.
  case start(ActionStartTicket)
  /// A line for the run: a question about its servers, the take, or a refusal.
  case write(card: Int, line: String)
  case pass(ActionPass)
  case allow(ActionTicket)
  /// Ask the run about its servers again in a moment.
  case askAgain(card: Int, after: TimeInterval)
  /// End the run's process.
  case stop(card: Int)
  /// Put the answer at the cursor.
  case land(card: Int, text: String)
  case closed(ConnectorCard, ConnectorEnd)
  case announce(String)
  case notice(String)
}

/// The connector cards and the rules of a run (ADR 0085 decisions 4 and 7).
///
/// Pure: the app feeds it the clock, the keys and the run's lines, and does what the returned
/// effects say. Three things can leave this Mac or change something, and each needs a ticket
/// that only this deck makes: the take (after the undo window), a reading call (when its name
/// is on the allow-list) and a changing call (when he pressed on the card that shows it).
public struct ConnectorDeck {
  public static let undoWindow = CardDeck.undoWindow
  public static let readFor = ActionDeck.readFor
  /// The same for a mail that leaves or an event with guests.
  public static let readForSending: TimeInterval = 2
  public static let escapeFor = ActionDeck.escapeFor
  public static let expireAfter = ActionDeck.expireAfter
  /// More refused calls than this end the run.
  public static let mostRefusals = 3
  /// A call may be sent back to be fixed this often.
  public static let mostFixes = 2
  /// How much of a mail's text is kept to find the one a reply answers.
  static let keptText = 400_000

  /// Oldest first.
  public private(set) var cards: [ConnectorCard] = []
  private var nextID = 1
  /// The source a server must report. The golden set, which runs against a stand-in, names its own.
  let trustedSource: String

  public init(trustedSource: String = ActionLaunch.connectorSource) {
    self.trustedSource = trustedSource
  }

  public func card(_ id: Int) -> ConnectorCard? { cards.first { $0.id == id } }

  private func index(_ id: Int) -> Int? { cards.firstIndex { $0.id == id } }

  // MARK: A new take

  /// Opens a card. Nothing is sent here: the undo window comes first.
  public mutating func open(take: String, ask: ConnectorAsk, context: ScreenContext?, accounts: [ActionServer: String], date: Date, zone: TimeZone, at now: TimeInterval) -> [ConnectorEffect] {
    let seen = [context?.selectedText, context?.visibleText].compactMap { $0 }
    var state = ConnectorState.heard
    if ask.needsScreen, seen.isEmpty { state = .failed(.nothingInFront) }
    // An address on screen is not known: a mail's text is where a planted one would be. The
    // sender of the mail in front is known once the run has read that mail and answers it.
    let known = Set(ActionSheet.addresses(in: ask.said) + ActionSheet.addresses(in: ask.rest) + accounts.values.map { $0.lowercased() })
    let card = ConnectorCard(
      id: nextID, take: take, ask: ask, state: state, openedAt: now, shownAt: now,
      message: ActionLaunch.message(said: ask.said, rest: ask.rest, context: ask.needsScreen ? context : nil, now: date, zone: zone),
      known: known, accounts: accounts)
    nextID += 1
    cards.append(card)
    if case .failed(let failure) = state { return [.announce("\(failure.title). Nothing was sent.")] }
    return [.announce("Sotto will look at your \(ask.topic.rawValue). Escape keeps it here.")]
  }

  // MARK: The run starts

  public mutating func started(card id: Int, at now: TimeInterval) -> [ConnectorEffect] {
    guard let index = index(id), cards[index].state == .connecting else { return [.stop(card: id)] }
    cards[index].statusAsks = 1
    return [.write(card: id, line: ActionStream.statusLine(id: "servers-1"))]
  }

  public mutating func startFailed(card id: Int, _ failure: ConnectorFailure, at now: TimeInterval) -> [ConnectorEffect] {
    fail(id, failure, at: now, stop: false)
  }

  /// How often a run is asked for its servers before the answer counts as final: about ten
  /// seconds. Measured on 2026-12-23: the connectors were all connected at the fourth ask.
  public static let mostStatusAsks = 25

  /// The app's clock says it is time to ask about the servers again.
  public mutating func askAgain(card id: Int) -> [ConnectorEffect] {
    guard let index = index(id), cards[index].state == .connecting else { return [] }
    cards[index].statusAsks += 1
    return [.write(card: id, line: ActionStream.statusLine(id: "servers-\(cards[index].statusAsks)"))]
  }

  // MARK: The run's lines

  public mutating func event(card id: Int, _ event: ActionEvent, at now: TimeInterval) -> [ConnectorEffect] {
    guard let index = index(id), cards[index].isRunning else { return [] }
    switch event {
    case .servers(let servers):
      guard cards[index].state == .connecting else { return [] }
      // A server from a settings file, or one this code cannot place: the take is not sent.
      guard servers.allSatisfy({ $0.source == trustedSource }) else { return fail(id, .wrongServers, at: now) }
      // Right after it starts, the CLI lists no server at all for a moment, then lists the
      // account's connectors as pending. Both mean "not yet", for a bounded time.
      let notYet = servers.isEmpty || servers.contains(where: { $0.status == "pending" })
      if notYet, cards[index].statusAsks < Self.mostStatusAsks { return [.askAgain(card: id, after: 0.4)] }
      guard servers.contains(where: { $0.status == "connected" }) else { return fail(id, .noConnectors, at: now) }
      cards[index].state = .working
      cards[index].shownAt = now
      return [.write(card: id, line: ActionStream.messageLine(cards[index].message))]

    case .started(let start):
      // A key billed by the token, or a tool of the CLI's own: the run ends here.
      if start.apiKeySource != "none" { return fail(id, .paidKey, at: now) }
      if !start.tools.allSatisfy({ $0.components(separatedBy: "__").first == "mcp" }) { return fail(id, .wrongTools, at: now) }
      cards[index].checked = true
      return []

    case .question(let request):
      return [.write(card: id, line: ActionStream.denyLine(request: request, message: "Sotto does not answer this."))]

    case .call(let request, let toolUse, let tool, let server, let source, let input):
      // No call before the run's first line was read: that line says which login and which tools.
      guard cards[index].checked else {
        return [.write(card: id, line: ActionStream.denyLine(request: request, message: "Sotto does not answer this."))] + fail(id, .wrongTools, at: now)
      }
      return call(index, request: request, toolUse: toolUse, tool: tool, server: server, source: source == trustedSource ? ActionLaunch.connectorSource : nil, input: input, at: now)

    case .result(let toolUse, let text, let isError):
      if let asked = cards[index].mailReads.removeValue(forKey: toolUse), !isError {
        cards[index].mails.append((asked, String(text.prefix(Self.keptText))))
      }
      guard case .doing(let sheet) = cards[index].state, cards[index].call?.toolUse == toolUse else { return [] }
      // The one call he allowed came back. The run has nothing more to do.
      if isError { return fail(id, .unclear(sheet.kind), at: now) }
      let card = cards.remove(at: index)
      let end: ConnectorEnd = sheet.kind == .send ? .sent : sheet.kind == .draft ? .drafted : .added
      return [.stop(card: id), .closed(card, end), .notice(sheet.done), .announce("\(sheet.done).")]

    case .finished(let finish):
      switch cards[index].state {
      case .doing(let sheet):
        return fail(id, .unclear(sheet.kind), at: now)
      case .held:
        // The run gave up while its call waited. The call cannot run any more.
        return fail(id, .stoppedEarly, at: now)
      default:
        if finish.isError { return fail(id, .engine(Self.word(for: finish)), at: now) }
        let text = finish.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return fail(id, .emptyAnswer, at: now) }
        cards[index].state = .answer(text)
        cards[index].shownAt = now
        return [.stop(card: id), .announce("Sotto has an answer. \(text)")]
      }
    }
  }

  private mutating func call(_ index: Int, request: String, toolUse: String?, tool: String, server: String?, source: String?, input: String, at now: TimeInterval) -> [ConnectorEffect] {
    let id = cards[index].id
    func refuse(_ message: String) -> [ConnectorEffect] { [.write(card: id, line: ActionStream.denyLine(request: request, message: message))] }

    switch ActionTools.verdict(tool: tool, server: server, source: source) {
    case .refused(let refusal):
      cards[index].refused.append(refusal)
      if cards[index].refused.count > Self.mostRefusals { return refuse(refusal.message) + fail(id, .refusedTooOften, at: now) }
      return refuse(refusal.message)

    case .allowed(let owner, let name, .read):
      // While a call waits for him, or runs, the run does nothing else.
      guard cards[index].state == .working else { return refuse("Wait: a call is with the person.") }
      if let problem = ActionTools.problem(inRead: name, input: input) {
        cards[index].refused.append(.files)
        if cards[index].refused.count > Self.mostRefusals { return refuse(problem) + fail(id, .refusedTooOften, at: now) }
        return refuse(problem)
      }
      cards[index].reads.append("\(owner.label) · \(name.replacingOccurrences(of: "_", with: " "))")
      if let toolUse, ["get_thread", "get_message", "read_resource"].contains(name) { cards[index].mailReads[toolUse] = input }
      return [.pass(ActionPass(card: id, request: request, input: input))]

    case .allowed(let owner, let name, let kind):
      guard cards[index].state == .working, cards[index].changes == 0 else {
        return refuse("One action for each request. Sotto does not run a second one. Stop here.")
      }
      let call = ActionCall(request: request, toolUse: toolUse, server: owner, tool: name, kind: kind, input: input)
      switch ActionSheet.read(call) {
      case .failure(let problem):
        cards[index].fixes += 1
        if cards[index].fixes > Self.mostFixes { return refuse(problem.message) + fail(id, .refusedTooOften, at: now) }
        return refuse(problem.message + " You may make the changed call once.")
      case .success(let sheet):
        // A reply names the mail it answers by an id the model chose. The run has to have
        // read that mail, and the card says which one it is.
        var answers: [AnsweredMail] = []
        var vouched: Set<String> = []
        for mailID in sheet.answers {
          switch answered(mailID, by: cards[index]) {
          case .read(let mail):
            answers.append(AnsweredMail(from: mail.from, subject: mail.subject))
            vouched.formUnion(mail.headers)
          case .seen:
            answers.append(AnsweredMail(from: nil, subject: nil))
          case .unknown:
            cards[index].fixes += 1
            let message = "Sotto has not seen the mail this answers. Read it first with a reading tool, then make the same call again."
            if cards[index].fixes > Self.mostFixes { return refuse(message) + fail(id, .refusedTooOften, at: now) }
            return refuse(message)
          }
        }
        cards[index].changes += 1
        cards[index].call = call
        cards[index].heldKnown = cards[index].known.union(vouched)
        cards[index].heldAnswers = answers
        let shown = sheet.answering(answers).leaving(from: cards[index].accounts[owner]).marking(known: cards[index].heldKnown)
        cards[index].state = .held(shown)
        cards[index].shownAt = now
        return [.announce("\(shown.title) It is on the card. Shift and the key \(shown.verb). Escape drops it.")]
      }
    }
  }

  /// Why the CLI's own result was an error, as a word.
  static func word(for finish: EngineFinish) -> String {
    guard case .failed(let failure, _) = ClaudeStream.outcome(events: [.finished(finish)], exitCode: nil) else { return "error" }
    switch failure {
    case .notSignedIn: return "not signed in"
    case .rateLimited: return "the limit is used up"
    case .api(let status): return status.map { "error \($0)" } ?? "error"
    case .stoppedEarly: return "stopped"
    case .emptyAnswer: return "no answer"
    case .toolDenied: return "a call was refused"
    }
  }

  /// What the run knows of the mail a reply answers.
  enum Answered: Equatable {
    /// The run read it, and its sender and headers were found in what came back.
    case read(ActionStream.ReadMail)
    /// The run read something that names this id, but Sotto could not find the mail in it.
    case seen
    /// Nothing the run read names this id.
    case unknown
  }

  /// Looks the mail up by its id in what the run read, newest read first. Only the headers
  /// of that mail, or of the thread with that id, vouch for an address.
  private func answered(_ id: String, by card: ConnectorCard) -> Answered {
    guard id.count >= 6 else { return .unknown }
    for mail in card.mails.reversed() {
      if let found = ActionStream.mail(id, in: mail.got) { return .read(found) }
    }
    let quoted = "\"\(id)\""
    return card.mails.contains(where: { $0.asked.contains(quoted) || $0.got.contains(quoted) }) ? .seen : .unknown
  }

  /// The run's process is gone.
  public mutating func ended(card id: Int, at now: TimeInterval) -> [ConnectorEffect] {
    guard let index = index(id), cards[index].isRunning else { return [] }
    if case .doing(let sheet) = cards[index].state { return fail(id, .unclear(sheet.kind), at: now, stop: false) }
    return fail(id, .stoppedEarly, at: now, stop: false)
  }

  private mutating func fail(_ id: Int, _ failure: ConnectorFailure, at now: TimeInterval, stop: Bool = true) -> [ConnectorEffect] {
    guard let index = index(id) else { return [] }
    cards[index].state = .failed(failure)
    cards[index].shownAt = now
    cards[index].call = nil
    return (stop ? [.stop(card: id)] : []) + [.announce("\(failure.title). \(failure.hint)")]
  }

  // MARK: The press

  /// The card Shift plus the key is about: the oldest one that holds a call he can let run,
  /// or else the oldest answer.
  public var keyCard: Int? {
    cards.first(where: { Self.canRun($0) })?.id ?? cards.first(where: { if case .answer = $0.state { return true } else { return false } })?.id
  }

  public var hasKey: Bool { keyCard != nil }

  /// How long a card has to have been on screen before a press counts. A mail that leaves,
  /// and an event that invites somebody, get longer: nobody reads a mail in 0.7 seconds, and
  /// a hand already on its way to the key for another card must not send one.
  public static func readTime(_ card: ConnectorCard) -> TimeInterval {
    guard case .held(let sheet) = card.state else { return readFor }
    return sheet.kind == .send || !sheet.addresses.isEmpty ? readForSending : readFor
  }

  /// A held call can run when the card could show everything of it. A mail to send also
  /// needs the address it leaves from.
  static func canRun(_ card: ConnectorCard) -> Bool {
    guard case .held(let sheet) = card.state, let call = card.call else { return false }
    return sheet.kind != .send || card.accounts[call.server] != nil
  }

  /// Shift plus the key. It does nothing for a moment after any card showed or changed.
  public mutating func pressKey(at now: TimeInterval) -> [ConnectorEffect] {
    guard let card = keyCard, let newest = cards.map(\.shownAt).max(), now >= newest + Self.readFor else { return [] }
    return press(card: card, at: now)
  }

  /// The key, or the card's own button.
  public mutating func press(card id: Int, at now: TimeInterval) -> [ConnectorEffect] {
    guard let index = index(id) else { return [] }
    let card = cards[index]
    // Too soon to have been read.
    guard now >= card.shownAt + Self.readTime(card) else { return [] }
    switch card.state {
    case .answer(let text):
      cards.remove(at: index)
      return [.land(card: id, text: text), .closed(card, .landed)]
    case .held(let shown):
      guard Self.canRun(card), let call = card.call else { return [] }
      // What runs is read again from the call and has to be what the card shows. A call
      // that is no longer the one he read does not run.
      guard case .success(let sheet) = ActionSheet.read(call), sheet.answering(card.heldAnswers).leaving(from: card.accounts[call.server]).marking(known: card.heldKnown) == shown else {
        return [.write(card: id, line: ActionStream.denyLine(request: call.request, message: "The person did not allow this."))] + fail(id, .changed, at: now)
      }
      cards[index].state = .doing(shown)
      cards[index].shownAt = now
      return [.allow(ActionTicket(card: id, request: call.request, input: call.input)), .announce("Doing it.")]
    case .heard, .connecting, .working, .doing, .failed:
      return []
    }
  }

  /// For the test that changes one character of a call after its card was shown. Nothing in
  /// the app calls this.
  mutating func alterCall(card id: Int, input: String) {
    guard let index = index(id), let call = cards[index].call else { return }
    cards[index].call = ActionCall(request: call.request, toolUse: call.toolUse, server: call.server, tool: call.tool, kind: call.kind, input: input)
  }

  // MARK: Dropping

  /// The card's × button, and Esc.
  public mutating func drop(card id: Int, at now: TimeInterval) -> [ConnectorEffect] {
    guard let index = index(id) else { return [] }
    let card = cards[index]
    switch card.state {
    case .doing:
      // The call is running. It cannot be taken back, and the card stays until it is known.
      return []
    case .heard:
      cards.remove(at: index)
      return [.closed(card, .kept), .notice("Kept on this Mac · In Recent"), .announce("Kept on this Mac. Nothing was sent.")]
    case .held:
      cards.remove(at: index)
      let deny = card.call.map { [ConnectorEffect.write(card: id, line: ActionStream.denyLine(request: $0.request, message: "The person did not allow this."))] } ?? []
      return deny + [.stop(card: id), .closed(card, .dropped), .notice("Dropped · Nothing was changed"), .announce("Dropped. Nothing was changed.")]
    case .connecting, .working:
      cards.remove(at: index)
      return [.stop(card: id), .closed(card, .dropped), .notice("Dropped · Nothing was changed"), .announce("Dropped. Nothing was changed.")]
    case .answer:
      cards.remove(at: index)
      return [.closed(card, .answered)]
    case .failed:
      cards.remove(at: index)
      return [.closed(card, .failed)]
    }
  }

  /// The card Esc would drop now: the newest one that still has Esc. A card inside its undo
  /// window always has it.
  public func escapeCard(at now: TimeInterval) -> Int? {
    cards.last(where: { card in
      if case .doing = card.state { return false }
      return card.state == .heard || now < card.shownAt + Self.escapeFor
    })?.id
  }

  public mutating func escape(at now: TimeInterval) -> [ConnectorEffect] {
    guard let card = escapeCard(at: now) else { return [] }
    return drop(card: card, at: now)
  }

  // MARK: Time

  public func nextDeadline() -> TimeInterval? {
    cards.compactMap { deadline(of: $0) }.min()
  }

  private func deadline(of card: ConnectorCard) -> TimeInterval? {
    switch card.state {
    case .heard: return card.openedAt + Self.undoWindow
    case .connecting: return card.shownAt + ActionLaunch.connectFor
    case .working: return card.shownAt + ActionLaunch.workFor
    case .doing: return card.shownAt + ActionLaunch.finishFor
    case .held, .answer, .failed: return card.shownAt + Self.expireAfter
    }
  }

  public mutating func tick(at now: TimeInterval) -> [ConnectorEffect] {
    var effects: [ConnectorEffect] = []
    for card in cards {
      guard let deadline = deadline(of: card), now >= deadline, let index = index(card.id) else { continue }
      switch card.state {
      case .heard:
        // The undo window passed without Esc. The run may start. The take is still here.
        cards[index].state = .connecting
        cards[index].shownAt = now
        effects.append(.start(ActionStartTicket(card: card.id)))
      case .connecting:
        effects += fail(card.id, .slowConnectors, at: now)
      case .working:
        effects += fail(card.id, .stoppedEarly, at: now)
      case .doing(let sheet):
        effects += fail(card.id, .unclear(sheet.kind), at: now)
      case .held:
        cards.remove(at: index)
        let deny = card.call.map { [ConnectorEffect.write(card: card.id, line: ActionStream.denyLine(request: $0.request, message: "The person did not allow this."))] } ?? []
        effects += deny + [.stop(card: card.id), .closed(card, .expired), .notice("Dropped · Nothing was changed")]
      case .answer:
        cards.remove(at: index)
        effects.append(.closed(card, .answered))
      case .failed:
        cards.remove(at: index)
        effects.append(.closed(card, .failed))
      }
    }
    return effects
  }
}

// MARK: What a card shows

/// The words on a connector card at a moment in time.
public struct ConnectorFace: Equatable {
  public let title: String
  public let attention: Bool
  public let busy: Bool
  /// What he asked, as he said it.
  public let said: String
  public let hint: String?
  /// The call, line by line.
  public let lines: [SheetLine]
  /// The mail's text, the event's description or the answer.
  public let body: String?
  public let notes: [String]
  /// What the run has read so far.
  public let reads: String?
  /// "Sotto refused 1 call: deleting."
  public let refused: String?
  /// 1 down to 0 over the undo window.
  public let undoLeft: Double?
  public let keys: String?
  /// The button's word when the card has one.
  public let button: String?

  public init(_ card: ConnectorCard, at now: TimeInterval, key: String, keyed: Bool = true, escapes: Bool = true) {
    said = card.ask.said
    let esc = escapes && now < card.shownAt + ConnectorDeck.escapeFor
    reads = card.reads.isEmpty ? nil : "Read: " + card.reads.suffix(3).joined(separator: ", ")
    if card.refused.isEmpty {
      refused = nil
    } else {
      let groups = Array(Set(card.refused.map(\.word))).sorted().joined(separator: ", ")
      refused = "Sotto refused \(card.refused.count) \(card.refused.count == 1 ? "call" : "calls"): \(groups)"
    }
    var undo: Double?
    switch card.state {
    case .heard:
      title = "Heard"
      (attention, busy, hint, lines, body, notes, button) = (false, false, nil, [], nil, [], nil)
      undo = max(0, min(1, 1 - (now - card.openedAt) / ConnectorDeck.undoWindow))
      keys = "Esc keeps it on this Mac"
    case .connecting:
      title = "Finding your connectors"
      (attention, busy, hint, lines, body, notes, button) = (false, true, nil, [], nil, [], nil)
      keys = esc ? "Esc drops it" : nil
    case .working:
      title = card.ask.topic.looking
      (attention, busy, hint, lines, body, notes, button) = (false, true, nil, [], nil, [], nil)
      keys = esc ? "Esc drops it" : nil
    case .held(let sheet):
      let ready = ConnectorDeck.canRun(card)
      title = sheet.title
      attention = !ready || sheet.lines.contains(where: \.amber)
      // A text taller than its box scrolls inside the card. The card says so before the press.
      let long = sheet.body.count > 900 || sheet.body.split(separator: "\n", omittingEmptySubsequences: false).count > 14
      (busy, hint, lines, body, notes) = (false, nil, sheet.lines, sheet.body, sheet.notes + (long ? ["Long text: scroll inside the card to read all of it."] : []))
      // The button and the key's words come when the press would count: the card arms itself.
      let armed = ready && now >= card.shownAt + ConnectorDeck.readTime(card)
      button = armed ? (sheet.kind == .send ? "Send" : sheet.kind == .draft ? "Save" : "Add") : nil
      keys = armed && keyed ? "Shift + \(key) \(sheet.verb)\(esc ? " · Esc drops it" : "")" : ready && !armed ? (esc ? "Read it first · Esc drops it" : "Read it first") : esc ? "Esc drops it" : nil
    case .doing(let sheet):
      title = sheet.kind == .send ? "Sending" : sheet.kind == .draft ? "Saving the draft" : "Adding the event"
      (attention, busy, hint, lines, body, notes, button, keys) = (false, true, nil, sheet.lines, sheet.body, sheet.notes, nil, nil)
    case .answer(let text):
      title = "Answer"
      // The model's own words may say otherwise, so the card says what is true.
      let tried = card.fixes > 0 || !card.refused.isEmpty
      (attention, busy, hint, lines, body, notes) = (false, false, nil, [], text, tried ? ["Nothing was sent or changed."] : [])
      button = "Insert"
      keys = keyed ? "Shift + \(key) types it\(esc ? " · Esc closes" : "")" : esc ? "Esc closes" : nil
    case .failed(let failure):
      title = failure.title
      (attention, busy, hint, lines, body, notes, button) = (true, false, failure.hint, [], nil, [], nil)
      keys = esc ? "Esc closes" : nil
    }
    undoLeft = undo
  }
}
