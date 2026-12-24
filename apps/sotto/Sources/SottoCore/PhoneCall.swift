import Foundation

/// Why a direction from the iPhone gave no result. The raw word is what the take's record keeps.
public enum PhoneFault: String, Error, CaseIterable, Sendable {
  // Found on the phone, before anything is sent.
  case laterTask, laterMail, needsScreen, tooLong, nothing, partly, picture, unclear, noAsk, notOne, noAddress
  // The way to the Mac.
  case offline, wrongAddress, silent, lost, notKnown
  // What the hub and Sotto on the Mac answer.
  case switchedOff, busy, mismatch, notSignedIn, notSetUp, atLimit, timedOut, notAllowed, failed
  // Protocol v2 action outcomes and setup checks.
  case cancelled, expired, connectorsOff, changed, unclearOutcome, noProjects, noConnectors, notTrusted, noAccount
  /// He pressed the ×, or the keyboard went away.
  case stopped

  public var text: String {
    switch self {
    case .laterTask: "Tasks for Claude come later."
    case .laterMail: "Mail, calendar and files come later."
    case .needsScreen: "A keyboard cannot see what is in front of you."
    case .tooLong: "Too long to send."
    case .nothing: "There is no text to work on."
    case .partly: "iOS shows only part of the selection."
    case .picture: "There is a picture in the text."
    case .unclear: "The direction was not clear."
    case .noAsk: "No direction was heard."
    case .notOne: "Ask for one thing at a time."
    case .noAddress: "Set your Mac's address in Sotto."
    case .offline: "Your Mac cannot be reached."
    case .wrongAddress: "No Sotto at this address."
    case .silent: "Your Mac did not answer."
    case .lost: "The connection broke off."
    case .notKnown: "Your Mac does not know this iPhone."
    case .switchedOff: "Directions are off on your Mac."
    case .busy: "Your Mac is busy with other takes."
    case .mismatch: "Sotto on the Mac has another version."
    case .notSignedIn: "Sign in to Claude on your Mac."
    case .notSetUp: "Sotto on the Mac is not set up."
    case .atLimit: "Claude is at its limit."
    case .timedOut: "Claude took too long."
    case .notAllowed: "Your Mac stopped the run."
    case .failed: "That did not work."
    case .cancelled: "Cancelled. Nothing was changed."
    case .expired: "Timed out. Nothing was changed."
    case .connectorsOff: "Mail, calendar and files are off on your Mac."
    case .changed: "The card changed before it ran. Nothing was sent."
    case .unclearOutcome: "What happened was not clear. Check your Mac before trying again."
    case .noProjects: "Add a project folder in Sotto on your Mac."
    case .noConnectors: "Connect mail or calendar in Claude on your Mac."
    case .notTrusted: "Open Claude in that project on your Mac first."
    case .noAccount: "Pick a sending address in Sotto on your Mac."
    case .stopped: "Stopped."
    }
  }

  /// The same take could work another time.
  public var canTryAgain: Bool {
    switch self {
    case .laterTask, .laterMail, .needsScreen, .tooLong, .nothing, .partly, .picture, .unclear, .noAsk, .notOne,
      .cancelled, .expired, .connectorsOff, .changed, .unclearOutcome, .noProjects, .noConnectors, .notTrusted, .noAccount:
      false
    default:
      true
    }
  }

  init(_ refusal: RemoteRefusal) {
    switch refusal {
    case .unreadable, .noDirection: self = .failed
    case .wrongVersion: self = .mismatch
    case .tooLong: self = .tooLong
    case .badSplit: self = .unclear
    case .agentTask: self = .laterTask
    case .connectorAsk: self = .laterMail
    case .needsScreen: self = .needsScreen
    case .cancelled: self = .cancelled
    case .expired: self = .expired
    case .connectorsOff: self = .connectorsOff
    }
  }

  init(_ error: RemoteError) {
    switch error {
    case .notSignedIn: self = .notSignedIn
    case .notSetUp: self = .notSetUp
    case .atLimit: self = .atLimit
    case .timedOut: self = .timedOut
    case .notAllowed: self = .notAllowed
    case .failed: self = .failed
    case .busy: self = .busy
    case .switchedOff: self = .switchedOff
    case .changed: self = .changed
    case .unclear: self = .unclearOutcome
    case .noProjects: self = .noProjects
    case .noConnectors: self = .noConnectors
    case .notTrusted: self = .notTrusted
    case .noAccount: self = .noAccount
    }
  }

  /// An error of the system's network code, by its number (`NSURLError...`).
  public init(network code: Int) {
    switch code {
    // The address itself, its certificate, or http where https is needed.
    case -1000, -1002, -1022, -1206 ... -1200: self = .wrongAddress
    // A name that is not found is most often a phone whose Tailscale is off.
    default: self = .offline
    }
  }
}

/// A take with a direction, ready to go to the Mac: chosen, masked and measured. Making one sends
/// nothing.
public struct PhoneRequest: Equatable, Sendable {
  /// What the direction works on, in the order they are looked for.
  public enum Work: Equatable, Sendable {
    /// His other words of the take.
    case words(String)
    /// The selection, or else the text before the cursor, as iOS shows it, spaces included.
    case selection(String)
    case before(String)
    /// "Write a birthday wish": there is no text yet.
    case nothing
  }

  public let work: Work
  /// What is asked, as it is sent but not masked.
  public let asked: [String]
  /// The one JSON object `RemoteProtocol` describes. Secrets are masked in it.
  public let body: Data
  /// What the placeholders stand for. It stays in memory.
  private let secrets: [String]
  /// The placeholders that stand in the text and have to come back.
  private let owed: Set<Int>

  /// The text from the field, for another try in the app.
  public var material: String? {
    switch work {
    case .selection(let text), .before(let text): text
    case .words, .nothing: nil
    }
  }

  /// Whether this request asks the Mac for a mail, calendar, files or Claude action rather than
  /// a text rewrite.
  public var isAction: Bool {
    asked.count == 1 && PhoneDirection.isAction(asked[0])
  }

  /// - Returns: nil for a plain take. A fault means his words land as he said them and nothing is sent.
  public static func make(_ transcript: String, selected: String, before: String) -> Result<PhoneRequest, PhoneFault>? {
    make(transcript) { shown(selected: selected, before: before) }
  }

  /// A take from the Ask button: all of it is the direction. A fault means nothing is sent and
  /// nothing is typed.
  public static func ask(_ transcript: String, selected: String, before: String) -> Result<PhoneRequest, PhoneFault> {
    PhoneDirection.read(transcript).flatMap { said in
      if PhoneDirection.isAction(said) {
        return make(.nothing, asked: [said])
      }
      return shown(selected: selected, before: before).flatMap { make(field: $0, asked: [said]) }
    }
  }

  private static func shown(selected: String, before: String) -> Result<Work, PhoneFault> {
    if hasWords(selected) {
      // The answer would replace all of it, with words nobody but he has seen.
      return PhoneSpot.isWhole(selected) ? .success(.selection(selected)) : .failure(.partly)
    }
    return .success(hasWords(before) ? .before(wholeWords(before)) : .nothing)
  }

  /// "Try again" in the app. The text of the field is what was sent the first time, so the rules
  /// about what iOS shows are not asked again: they would refuse two spaces of his own.
  public static func again(_ take: TakeRecord) -> Result<PhoneRequest, PhoneFault> {
    let field = take.material.map(Work.before) ?? .nothing
    if take.asked == true {
      return PhoneDirection.read(take.text ?? "").flatMap { said in
        PhoneDirection.isAction(said) ? make(.nothing, asked: [said]) : make(field: field, asked: [said])
      }
    }
    return make(take.text ?? "") { .success(field) } ?? .failure(.unclear)
  }

  /// - Parameter field: the text to work on when his own words are only the direction.
  private static func make(_ transcript: String, field: () -> Result<Work, PhoneFault>) -> Result<PhoneRequest, PhoneFault>? {
    let names = Set(Directions.accepted())
    var actionAsk: String?
    var rest: [String] = []
    var otherDirections = 0
    for piece in Directions.sentences(transcript) {
      guard let said = AgentAsks.addressed(piece.sentence, names: names) else {
        rest.append(piece.sentence)
        continue
      }
      if AgentAsks.task(in: said) != nil {
        guard actionAsk == nil else { return .failure(.notOne) }
        actionAsk = trimDot(said)
        continue
      }
      if let found = ActionAsks.kind(of: said) {
        if found.needsScreen { return .failure(.needsScreen) }
        guard actionAsk == nil else { return .failure(.notOne) }
        actionAsk = trimDot(said)
        continue
      }
      // Behind a comma or colon ("Atlas, okay, mail Petra...", "Atlas, mailed Petra..."),
      // small words or past-form verbs normalize into an action ask. Without punctuation
      // ("Atlas mailed Petra..."), a sentence about Atlas stays plain text.
      if hasPunctuationAfterName(piece.sentence, names: names), let matched = PhoneDirection.action(in: said) {
        switch matched {
        case .failure(let fault): return .failure(fault)
        case .success(let normalized):
          guard actionAsk == nil else { return .failure(.notOne) }
          actionAsk = normalized
          continue
        }
      }
      if Directions.direction(in: piece.sentence, names: names) != nil {
        otherDirections += 1
      }
      rest.append(piece.sentence)
    }
    if let actionAsk {
      // An agent task or connector ask must stand alone (no mixed rewrite direction).
      guard otherDirections == 0 else { return .failure(.notOne) }
      let context = rest.joined(separator: " ")
      return make(hasWords(context) ? .words(context) : .nothing, asked: [actionAsk])
    }

    let split = Directions.split(transcript)
    guard !split.isPlain else { return nil }
    let asked = split.directions.map(\.said)
    if let fault = asked.lazy.compactMap({ said -> PhoneFault? in
      if case .failure(let f) = PhoneDirection.action(in: said) { return f }
      return nil
    }).first {
      return .failure(fault)
    }

    if hasWords(split.text) { return make(.words(split.text), asked: asked) }
    return field().flatMap { make(field: $0, asked: asked) }
  }

  private static func hasPunctuationAfterName(_ sentence: String, names: Set<String>) -> Bool {
    let start = sentence.drop { !$0.isLetter && !$0.isNumber }
    let word = start.prefix { $0.isLetter }
    guard names.contains(word.lowercased()) else { return false }
    let next = start.dropFirst(word.count).first
    return next == "," || next == ":"
  }

  private static func trimDot(_ said: String) -> String {
    var out = said.trimmingCharacters(in: .whitespacesAndNewlines)
    while out.hasSuffix(".") { out.removeLast() }
    let trimmed = out.trimmingCharacters(in: .whitespacesAndNewlines)
    return PhoneDirection.isAction(trimmed) ? trimmed : said
  }

  private static func make(field: Work, asked: [String]) -> Result<PhoneRequest, PhoneFault> {
    if asked.count == 1, PhoneDirection.isAction(asked[0]) {
      return make(.nothing, asked: asked)
    }
    // One that makes a text is enough: "write a wish" and then "more formal".
    let goes = field != .nothing || (asked.contains(where: makesText) && !asked.contains(where: needsText))
    return goes ? make(field, asked: asked) : .failure(.nothing)
  }

  static func make(_ work: Work, asked: [String]) -> Result<PhoneRequest, PhoneFault> {
    let actionRequest = asked.count == 1 && PhoneDirection.isAction(asked[0])
    var fields: [String: Any] = ["v": actionRequest ? RemoteProtocol.actionsVersion : RemoteProtocol.version]
    let effectiveWork: Work
    if actionRequest, case .selection = work {
      effectiveWork = .nothing
    } else if actionRequest, case .before = work {
      effectiveWork = .nothing
    } else {
      effectiveWork = work
    }
    let text: String
    switch effectiveWork {
    case .words(let words): text = words
    case .selection(let shown), .before(let shown):
      // iOS shows a picture as this one character. Undo has only the text and could not bring it back.
      guard !shown.contains("\u{FFFC}") else { return .failure(.picture) }
      text = shown.trimmingCharacters(in: .whitespacesAndNewlines)
    case .nothing: text = ""
    }
    // One list for all of it: the same value has the same number in his words and in the direction.
    let masked = SecretsMask.mask([text] + asked)
    fields["directions"] = masked.dropFirst().map(\.text)
    switch effectiveWork {
    case .words: fields["text"] = masked[0].text
    case .selection, .before: fields["material"] = masked[0].text
    case .nothing: break
    }
    guard let body = try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys, .withoutEscapingSlashes]) else { return .failure(.failed) }
    // The Mac's own check, here first: its limits, its refusals, and on what is really sent.
    if case .failure(let refusal) = RemoteTake.read(body) { return .failure(PhoneFault(refusal)) }
    return .success(PhoneRequest(work: effectiveWork, asked: asked, body: body, secrets: masked[0].secrets, owed: RemoteTake.placeholders(in: masked[0].text)))
  }

  /// iOS shows at most 300 units in front of the cursor and cuts through a word for it. That word
  /// stays as it is.
  private static func wholeWords(_ before: String) -> String {
    guard before.utf16.count == 300, let gap = before.firstIndex(where: \.isWhitespace) else { return before }
    return String(before[before.index(after: gap)...])
  }

  private static func hasWords(_ text: String) -> Bool { text.contains { !$0.isWhitespace } }

  /// Verbs that change a text and can also make a new one.
  private static let making: Set<String> = ["write", "draft", "compose", "say", "tell", "list", "mention", "reply", "respond", "use", "quote", "make"]

  /// "Make this shorter" and "fix the grammar" are about a text that has to be there. "Write a
  /// birthday wish" and "what does a tram ticket cost" are not.
  static func needsText(_ said: String) -> Bool {
    let words = said.lowercased().split { !$0.isLetter && $0 != "'" && $0 != "’" }.map(String.init)
    if !Set(words).isDisjoint(with: ["this", "these", "those"]) { return true }
    if Directions.needsWeb(said) { return false }
    // "In Serbian, write a wish": the verb decides, not the word in front.
    let verb = Directions.asks(in: said).map { $0[0] }.first { Directions.shaping.contains($0) || Directions.adding.contains($0) }
    return words.contains("it") || verb.map { !making.contains($0) } ?? false
  }

  /// Verbs that ask for an answer or an idea.
  private static let giving: Set<String> = ["give", "suggest", "propose", "explain", "describe", "define", "calculate", "create", "generate", "help", "show"]

  /// Whether a direction can be done with no text at all. "More formal" and "in Serbian" have no
  /// word that says they need one, so it has to be asked this way round: a verb that makes
  /// something, or a question.
  static func makesText(_ said: String) -> Bool {
    if Directions.needsWeb(said) { return true }
    return Directions.asks(in: said).contains { ask in
      // "Why not write a wish" is an ask to write one, "how about Serbian" is not.
      let isIdea = Directions.asking.contains(ask[0]) && ask.count > 1 && Directions.suggesting.contains(ask[1])
      guard let verb = isIdea ? ask.dropFirst(2).first(where: { !Directions.openers.contains($0) }) : ask[0] else { return false }
      return making.contains(verb) || giving.contains(verb) || Directions.helping.contains(verb)
    }
  }

  /// The result with his values put back, and whether it may land without a look: the Mac's own
  /// rule, and every placeholder came home with none that is nobody's.
  public func result(_ answer: PhoneAnswer) -> (text: String, isClean: Bool) {
    let back = RemoteTake.placeholders(in: answer.text)
    let known = secrets.isEmpty ? [] : Set(1...secrets.count)
    let isClean = answer.lost == 0 && answer.linksRemoved == 0 && answer.allDone && owed.isSubset(of: back) && back.isSubset(of: known)
    return (SecretsMask.unmask(answer.text, secrets: secrets), isClean)
  }
}

/// The last line of a take that worked.
public struct PhoneAnswer: Equatable, Sendable {
  public var text: String
  public var changed: Bool
  public var lost: Int
  public var linksRemoved: Int
  public var allDone: Bool

  public init(text: String, changed: Bool = true, lost: Int = 0, linksRemoved: Int = 0, allDone: Bool = true) {
    self.text = text
    self.changed = changed
    self.lost = lost
    self.linksRemoved = linksRemoved
    self.allDone = allDone
  }
}

/// One thing the phone hears from the Mac.
public enum PhoneHeard: Equatable, Sendable {
  /// The hub's opaque take identifier for protocol v2 answers (`POST /api/sotto/takes/:id/answer`).
  case take(id: String)
  /// The label the Mac's own card shows.
  case step(String)
  case ping
  /// An interactive protocol v2 action card waiting for folder selection, hold, or cancel.
  case card(PhoneActionCard)
  /// Terminal text rewrite result (v1 or v2 `kind: "rewrite"`).
  case answer(PhoneAnswer)
  /// Terminal read-only answer (v2 `kind: "answer"`, e.g. calendar or mail lookup).
  case actionAnswer(PhoneActionAnswer)
  /// Terminal changing action completed (v2 `kind: "done"`, e.g. "Mail sent").
  case actionDone(String)
  /// Terminal Claude session started (v2 `kind: "agentStarted"`).
  case agentStarted(sessionId: String, sessionName: String, folderName: String)
  case fault(PhoneFault)

  public var isLast: Bool {
    switch self {
    case .take, .step, .ping, .card: false
    case .answer, .actionAnswer, .actionDone, .agentStarted, .fault: true
    }
  }
}

/// Reads the hub's answer as it arrives. It keeps one line at a time, stops at the protocol's
/// limits, and says nothing any more after the last line.
public struct PhoneStream {
  /// Everything one answer may have. The hub stops there too.
  public static let mostBytes = 1024 * 1024
  private static let longestLabel = 60
  /// "data: " in front of a line that is as long as it may be.
  private static let prefix = 16

  private var held = Data()
  private var seen = 0
  private var event = ""
  private var isOver = false

  public init() {}

  public mutating func feed(_ data: Data) -> [PhoneHeard] {
    guard !isOver else { return [] }
    seen += data.count
    guard seen <= Self.mostBytes else { return end(.failed) }
    held.append(data)
    var out: [PhoneHeard] = []
    while let at = held.firstIndex(of: 0x0A) {
      let line = held[held.startIndex..<at]
      held = Data(held[(at + 1)...])
      guard let heard = read(line) else { continue }
      out.append(heard)
      if heard.isLast {
        isOver = true
        held = Data()
        return out
      }
    }
    return held.count > RemoteProtocol.lineBytes + Self.prefix ? out + end(.failed) : out
  }

  /// The connection ended. Before the last line that is a break.
  public mutating func closed() -> [PhoneHeard] { isOver ? [] : end(.lost) }

  private mutating func end(_ fault: PhoneFault) -> [PhoneHeard] {
    isOver = true
    held = Data()
    return [.fault(fault)]
  }

  private mutating func read(_ line: Data) -> PhoneHeard? {
    func value(_ name: String) -> Data? {
      let start = Data("\(name):".utf8)
      guard line.starts(with: start) else { return nil }
      let rest = line.dropFirst(start.count)
      return Data(rest.first == 0x20 ? rest.dropFirst() : rest)
    }
    if let name = value("event") {
      event = String(decoding: name, as: UTF8.self).trimmingCharacters(in: .whitespaces)
      return nil
    }
    guard let json = value("data") else { return nil }
    defer { event = "" }
    return event == "ping" ? .ping : Self.line(json)
  }

  /// One line of `RemoteProtocol` (v1 or v2). What is not one of its lines ends the take.
  static func line(_ json: Data) -> PhoneHeard {
    guard json.count <= RemoteProtocol.lineBytes, let fields = (try? JSONSerialization.jsonObject(with: json)) as? [String: Any], let version = fields["v"] as? Int else { return .fault(.failed) }
    guard version == RemoteProtocol.version || version == RemoteProtocol.actionsVersion else { return .fault(.mismatch) }
    switch fields["type"] as? String {
    case "take":
      guard version == RemoteProtocol.actionsVersion, let id = fields["takeId"] as? String, !id.isEmpty else { return .fault(.failed) }
      return .take(id: id)
    case "step":
      guard let label = fields["label"] as? String, !label.isEmpty else { return .fault(.failed) }
      return .step(String(label.map { $0.isNewline ? " " : $0 }.prefix(longestLabel)))
    case "card":
      guard version == RemoteProtocol.actionsVersion, let card = PhoneActionCard.decode(from: json) else { return .fault(.failed) }
      return .card(card)
    case "result":
      let kind = fields["kind"] as? String
      switch kind {
      case nil, "rewrite":
        guard let text = fields["text"] as? String, let changed = fields["changed"] as? Bool, let lost = fields["lost"] as? Int else { return .fault(.failed) }
        let done = (fields["directions"] as? [[String: Any]] ?? []).allSatisfy { $0["done"] as? Bool == true }
        return .answer(PhoneAnswer(text: text, changed: changed, lost: lost, linksRemoved: fields["linksRemoved"] as? Int ?? 0, allDone: done))
      case "answer":
        guard version == RemoteProtocol.actionsVersion, let answer = PhoneActionAnswer.decode(from: json) else { return .fault(.failed) }
        return .actionAnswer(answer)
      case "done":
        guard version == RemoteProtocol.actionsVersion, let done = fields["done"] as? String, !done.isEmpty else { return .fault(.failed) }
        return .actionDone(done)
      case "agentStarted":
        guard version == RemoteProtocol.actionsVersion,
          let sessionId = fields["sessionId"] as? String, !sessionId.isEmpty,
          let sessionName = fields["sessionName"] as? String, !sessionName.isEmpty
        else { return .fault(.failed) }
        let folderName = fields["folderName"] as? String ?? ""
        return .agentStarted(sessionId: sessionId, sessionName: sessionName, folderName: folderName)
      default:
        return .fault(.failed)
      }
    case "refused", "error": return .fault(fault(fields))
    default: return .fault(.failed)
    }
  }

  private static func fault(_ fields: [String: Any]) -> PhoneFault {
    let code = fields["code"] as? String ?? ""
    if fields["type"] as? String == "refused" { return RemoteRefusal(rawValue: code).map { PhoneFault($0) } ?? .failed }
    return RemoteError(rawValue: code).map { PhoneFault($0) } ?? .failed
  }

  /// Nil when the answer is the stream. Anything else is known from the status, and only a body in
  /// the protocol's own form is read for more.
  public static func fault(status: Int, isStream: Bool, body: Data) -> PhoneFault? {
    if status == 200 { return isStream ? nil : .wrongAddress }
    if let fields = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
      let version = fields["v"] as? Int,
      version == RemoteProtocol.version || version == RemoteProtocol.actionsVersion
    {
      return fault(fields)
    }
    switch status {
    case 401: return .notKnown
    case 413: return .tooLong
    case 300..<500: return .wrongAddress
    default: return .offline
    }
  }
}

/// One take on its way to the Mac and back: what was heard, and how long there was nothing.
public struct PhoneCall: Equatable, Sendable {
  /// No step of the Mac's by then: he is not kept waiting (ADR 0086, the plan's Track E).
  public static let firstStepWithin: TimeInterval = 4
  /// The hub says something every 15 seconds.
  public static let quietFor: TimeInterval = 45

  /// High-level event produced by a protocol v1/v2 stream line.
  public enum Event: Equatable, Sendable {
    case card(PhoneActionCard)
    case rewrite(PhoneAnswer)
    case actionAnswer(PhoneActionAnswer)
    case actionDone(String)
    case agentStarted(sessionId: String, sessionName: String, folderName: String)
    case fault(PhoneFault)
  }

  public let sent: TimeInterval
  public private(set) var takeId: String?
  public private(set) var step: String?
  private var heardProgress = false
  private var heardAt: TimeInterval

  public init(at now: TimeInterval) {
    sent = now
    heardAt = now
  }

  public func overdue(at now: TimeInterval) -> PhoneFault? {
    if !heardProgress { return now - sent >= Self.firstStepWithin ? .silent : nil }
    return now - heardAt >= Self.quietFor ? .lost : nil
  }

  /// Protocol v1/v2 handler returning cards and terminal events, or nil while waiting for more.
  public mutating func handle(_ heard: PhoneHeard, at now: TimeInterval) -> Event? {
    if let late = overdue(at: now) { return .fault(late) }
    heardAt = now
    switch heard {
    case .take(let id):
      takeId = id
      return nil
    case .step(let label):
      step = label
      heardProgress = true
      return nil
    case .ping:
      return nil
    case .card(let card):
      heardProgress = true
      return .card(card)
    case .answer(let answer):
      return .rewrite(answer)
    case .actionAnswer(let answer):
      return .actionAnswer(answer)
    case .actionDone(let done):
      return .actionDone(done)
    case .agentStarted(let sessionId, let sessionName, let folderName):
      return .agentStarted(sessionId: sessionId, sessionName: sessionName, folderName: folderName)
    // Whatever broke the line, there was one.
    case .fault(.offline) where heardProgress:
      return .fault(.lost)
    case .fault(let fault):
      return .fault(fault)
    }
  }

  /// Compatibility helper for rewrite-only callers such as "Try again" in the app.
  /// - Returns: how the take ended, or nil while it goes on. What comes too late counts as nothing.
  public mutating func take(_ heard: PhoneHeard, at now: TimeInterval) -> Result<PhoneAnswer, PhoneFault>? {
    guard let event = handle(heard, at: now) else { return nil }
    switch event {
    case .rewrite(let answer): return .success(answer)
    case .actionAnswer(let answer): return .success(PhoneAnswer(text: answer.text))
    case .fault(let fault): return .failure(fault)
    case .card, .actionDone, .agentStarted: return .failure(.failed)
    }
  }
}
