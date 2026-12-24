import Foundation

/// Where a take is going: the field, and one showing of the keyboard. When either changes, the
/// words do not follow (ADR 0086 decision 6).
public struct PhoneSpot: Equatable, Sendable {
  /// iOS's name for the field. It can be missing.
  public var field: String?
  /// Counts up every time the keyboard comes into view.
  public var showing: Int
  public var hasSelection: Bool
  /// What iOS shows of the text, for a take with a direction. It is often only a part. Kept in
  /// memory, never written down.
  public var before: String
  public var selected: String
  public var after: String

  public init(field: String?, showing: Int, hasSelection: Bool = false, before: String = "", selected: String = "", after: String = "") {
    self.field = field
    self.showing = showing
    self.hasSelection = hasSelection || !selected.isEmpty
    self.before = before
    self.selected = selected
    self.after = after
  }

  public enum Landing: Equatable, Sendable {
    case land
    /// Text is selected and would be replaced. As on the Mac, that needs his press.
    case ask
    /// Not the place he spoke into. The words wait in the app.
    case keep
  }

  /// - Parameters:
  ///   - spoken: where he was when the take ended.
  ///   - now: where he is now, nil when the keyboard is out of view.
  public static func landing(spoken: PhoneSpot, now: PhoneSpot?) -> Landing {
    guard let now, now.showing == spoken.showing else { return .keep }
    // One name and one missing name is not known to be the same field. Two missing names are all
    // iOS says, and then the keyboard that never left has to be enough.
    guard now.field == spoken.field else { return .keep }
    return now.hasSelection ? .ask : .land
  }
}

/// What the pill shows.
public enum PhoneFace: Equatable, Sendable {
  case noFullAccess
  case setupNotFinished
  /// The app does not hold the microphone. A tap opens it.
  case needsApp
  case ready
  case listening(handsFree: Bool)
  /// The same, from the Ask button: what he says is a direction and is not typed.
  case asking(handsFree: Bool)
  /// The finger left the pill. Letting go here cancels.
  case letGo
  case writing
  /// The speech model loads for the first time. This takes seconds, and the row says so.
  case gettingReady
  /// The words are ready and text is selected.
  case replace
  /// Sotto heard its name. Keep means: just my words, nothing is sent.
  case keep
  /// What he asked for is on the line, and is sent when the undo window is over.
  case asked
  case working
  /// A protocol v2 action card, read-only answer, or unsupported notice is shown.
  case card
  /// A result waits for his press.
  case putIn

  public var title: String {
    switch self {
    case .noFullAccess: "Allow Full Access"
    case .setupNotFinished: "Finish setup in Sotto"
    case .needsApp: "Tap to start Sotto"
    case .ready: "Hold to talk"
    case .listening(let handsFree): handsFree ? "Tap to finish" : "Listening"
    case .asking: "Ask"
    case .letGo: "Let go to cancel"
    case .writing: "Writing"
    case .gettingReady: "Getting ready"
    case .replace: "Replace the selection"
    case .keep: "Keep"
    case .asked: "Asking"
    case .working: "Working"
    case .card: ""
    case .putIn: "Put it in"
    }
  }

  /// These faces are a link that opens the app.
  public var opensApp: Bool { self == .setupNotFinished || self == .needsApp }

  /// The × stands on the row.
  public var canCancel: Bool {
    switch self {
    case .listening(let handsFree), .asking(let handsFree): handsFree
    case .replace, .asked, .working, .putIn: true
    default: false
    }
  }
}

/// The one line the row grows by, for a status or an error.
public enum PhoneLine: Equatable, Sendable {
  case fullAccess
  case taken
  case lost
  case appGone
  case firstLoad
  case noSound
  case notWritten
  case notSaved
  case keptInApp
  case full
  case notStarted
  case selected
  // A take with a direction.
  case heard
  /// What was heard on the Ask button.
  case asks(String)
  case sending
  /// The Mac's own label for what it does now.
  case step(String)
  case landing
  case undoing
  /// The result is there and does not land by itself.
  case moved
  case check
  case wouldReplace
  case unchanged
  case more
  case unsure
  case notUndone
  /// A protocol v2 action finished (e.g. "Mail sent", "Claude started: ...").
  case notice(String)
  /// - Parameter kept: his words did not land and wait in the app.
  case fault(PhoneFault, kept: Bool)

  public var text: String {
    switch self {
    case .fullAccess: "Settings, Apps, Sotto, Keyboards, Full Access."
    case .taken: "A call or another app took the microphone."
    case .lost: "The microphone went away."
    case .appGone: "Sotto was closed. Start it once more."
    case .firstLoad: "The first take after an update waits a moment."
    case .noSound: "No sound from the microphone."
    case .notWritten: "Not written down. The take is kept in Sotto."
    case .notSaved: "The take could not be saved."
    case .keptInApp: "The field changed. Your words are in Sotto."
    case .full: "Five minutes is the longest take."
    case .notStarted: "Sotto was still busy. Try again."
    case .selected: "Your words would replace the selected text."
    case .heard: "Sotto heard"
    case .asks(let said): said.prefix(1).uppercased() + said.dropFirst()
    case .sending: "Sending to your Mac"
    case .step(let label): label
    case .landing: "Putting it in"
    case .undoing: "Putting it back"
    case .moved: "Ready. The text changed meanwhile."
    case .check: "Ready. Something may be missing."
    case .wouldReplace: "Ready. It would replace the selected text."
    case .unchanged: "Nothing was changed."
    case .more: "Only the text iOS shows was changed."
    case .unsure: "Please check the text. The take is in Sotto."
    case .notUndone: "Not undone. The text changed."
    case .notice(let summary): summary
    case .fault(let fault, let kept): kept ? "\(fault.text) Your words are in Sotto." : fault.text
    }
  }

  /// A line about something that is over leaves by itself. The others stay while they are true.
  public static let staysFor: TimeInterval = 5
}

/// Active interactive card shown in the keyboard extension (protocol v2, ADR 0086).
public enum PhoneCardState: Equatable, Sendable {
  case action(PhoneActionCard, shownAt: TimeInterval, pendingFolder: String?, isSending: Bool)
  case answer(PhoneActionAnswer)
  case unsupported(PhoneActionUnsupported)
}

/// The keyboard's row: one pill, the Mac's gesture, and what comes after it. The keyboard does
/// what the effects say and decides nothing.
public struct PhoneRow: Equatable, Sendable {
  /// The app answers a start in about 20 ms (measured on the phone). After this it is gone.
  public static let answerWithin: TimeInterval = 0.8
  /// Saving a take of five minutes is quick. After this the app is gone.
  public static let savedWithin: TimeInterval = 4
  public static let writtenWithin: TimeInterval = 60

  public enum Effect: Equatable, Sendable {
    case ask(PhoneAsk)
    /// Load or wake the models now, while he talks.
    case warm
    /// The microphone runs, or the take ended: one tick he can feel.
    case tick
    /// Read this take and give its words to `written`.
    case read(record: String)
    /// Put these words at the cursor.
    case land(record: String, text: String)
    /// The words stay in the app. Nothing is typed.
    case keep(record: String)
    /// Send this take to the Mac. Only a run whose undo window is over says this.
    case send(record: String, Data)
    /// Send a protocol v2 card answer (`hold`, `cancel`, or `pickFolder`) for an active take.
    case answerCard(record: String, takeId: String, PhoneCardAnswer)
    /// Close the connection.
    case close
    /// This many characters before the cursor go.
    case delete(Int)
    /// Type exactly this. `sees` is told what the field shows then.
    case type(String)
    case note(record: String, PhoneNote)
  }

  public enum Phase: Equatable, Sendable {
    case idle
    case talking(take: String, since: TimeInterval, answered: Bool)
    /// The take is over. `record` is nil until the app says it is on disk.
    case writing(take: String, since: TimeInterval, record: String?, spoken: PhoneSpot)
    case choosing(record: String, text: String, spoken: PhoneSpot)
    /// A take with a direction, in `run`.
    case directing
  }

  private struct Problem: Equatable {
    let line: PhoneLine
    let until: TimeInterval
  }

  public private(set) var phase: Phase = .idle
  public private(set) var status: PhoneStatus?
  public var fullAccess = true
  public var modelThere = true
  /// The hub's address is set in the app.
  public var hasAddress = true
  /// The speech model is in memory.
  public var modelReady = false
  public private(set) var away = false
  /// The take that runs, or was the last, came from the Ask button. Decided when it starts.
  public private(set) var asks = false
  /// The take with a direction. It outlives `directing` while Undo is offered.
  public private(set) var run: PhoneRun?
  private var gesture = KeyGesture()
  private var problem: Problem?
  /// Local unsupported notice (such as "answer this" refused before anything leaves the phone).
  private var unsupportedNotice: PhoneActionUnsupported?
  /// The app did not answer, whatever its last status says.
  private var goneSince: TimeInterval?

  public init() {}

  /// Active interactive action card, read-only answer, or unsupported notice, or nil for the slim row.
  public var activeCard: PhoneCardState? {
    if let runCard = run?.activeCard { return runCard }
    return unsupportedNotice.map { .unsupported($0) }
  }

  /// How long the keyboard waits between two looks at what the app wrote. The app signals each
  /// change, but a signal can be lost. While an answer is due it looks at every tick, or the
  /// row would give up on an app that did answer.
  public var lookEvery: TimeInterval {
    switch phase {
    case .talking(_, _, false), .writing(_, _, nil, _): 0
    default: 1
    }
  }

  /// The speech model has work to do, or will have when he lets go. A run on the Mac is none of it.
  public var needsModel: Bool {
    switch phase {
    case .talking, .writing: true
    case .idle, .choosing, .directing: false
    }
  }

  public var isTalking: Bool { if case .talking = phase { true } else { false } }

  public var canUndo: Bool { phase == .idle && run?.canUndo == true }

  private var handsFree: Bool {
    if case .locked = gesture.phase { return true }
    return false
  }

  // MARK: What it shows

  public func face(at now: TimeInterval) -> PhoneFace {
    guard fullAccess else { return .noFullAccess }
    if unsupportedNotice != nil { return .card }
    switch phase {
    case .talking: return away ? .letGo : asks ? .asking(handsFree: handsFree) : .listening(handsFree: handsFree)
    case .writing: return modelReady ? .writing : .gettingReady
    case .choosing: return .replace
    case .directing: return run?.face ?? .working
    case .idle: break
    }
    guard modelThere, status?.microphoneAllowed != false else { return .setupNotFinished }
    return isHeld(at: now) ? .ready : .needsApp
  }

  public func line(at now: TimeInterval) -> PhoneLine? {
    guard fullAccess else { return .fullAccess }
    if unsupportedNotice != nil { return nil }
    if case .choosing = phase { return .selected }
    if case .writing = phase { return modelReady ? nil : .firstLoad }
    if case .talking = phase { return nil }
    if case .directing = phase { return run?.line }
    if let problem, now < problem.until { return problem.line }
    guard face(at: now) == .needsApp else { return nil }
    switch status?.ended {
    case .taken: return .taken
    case .lost: return .lost
    case .timeOver, .byHand, nil: return nil
    }
  }

  private func isHeld(at now: TimeInterval) -> Bool {
    guard let status, status.isHolding(at: now) else { return false }
    // Only a status written after the silence shows that the app is back.
    return goneSince.map { status.at > $0 } ?? true
  }

  /// The Ask button. It is there when the hub's address is set, beside a pill that talks.
  public enum AskKey: Equatable, Sendable {
    case hidden
    /// There and off, so the row does not move: another take runs.
    case waiting
    case ready
    /// Its own take runs.
    case down
  }

  public func askKey(at now: TimeInterval) -> AskKey {
    guard hasAddress else { return .hidden }
    switch face(at: now) {
    case .ready: return .ready
    case .asking: return .down
    case .letGo: return asks ? .down : .waiting
    case .listening, .writing, .gettingReady: return .waiting
    case .noFullAccess, .setupNotFinished, .needsApp, .replace, .keep, .asked, .working, .card, .putIn: return .hidden
    }
  }

  // MARK: The finger

  /// - Parameter asks: the finger is on the Ask button. A take that runs stays what it is,
  ///   whichever of the two ends it.
  public mutating func press(at now: TimeInterval, asks: Bool = false, newTake: @autoclosure () -> String) -> [Effect] {
    let face = face(at: now)
    switch face {
    case .ready:
      guard !asks || hasAddress else { return [] }
      self.asks = asks
    case .listening, .asking: break
    default: return []
    }
    away = false
    return apply(gesture.handle(.keyDown(otherModifiers: false), at: now), at: now, spot: nil, newTake: newTake())
  }

  /// The finger slid off the pill, or back onto it.
  public mutating func slide(away: Bool) {
    guard case .talking = phase else { return }
    self.away = away
  }

  public mutating func lift(at now: TimeInterval, spot: PhoneSpot) -> [Effect] {
    guard case .talking = phase else { return [] }
    // Away from the pill the first press is cancelled. In hands-free it was not the tap that ends the take.
    let event: GestureEvent = away ? (handsFree ? .otherInput : .escape) : .keyUp
    away = false
    return apply(gesture.handle(event, at: now), at: now, spot: spot)
  }

  /// iOS took the touch away, for example for a swipe along the bottom edge. A take he was
  /// speaking is finished, a touch that had just begun is not a take.
  public mutating func touchLost(at now: TimeInterval, spot: PhoneSpot) -> [Effect] {
    guard case .talking(_, let since, _) = phase else { return [] }
    away = false
    if handsFree { return apply(gesture.handle(.otherInput, at: now), at: now, spot: spot) }
    return apply(gesture.handle(now - since < KeyGesture.holdAfter ? .otherInput : .keyUp, at: now), at: now, spot: spot)
  }

  /// The × of a hands-free take, and of words that wait for his press.
  public mutating func cancel(at now: TimeInterval) -> [Effect] {
    if unsupportedNotice != nil {
      unsupportedNotice = nil
      return []
    }
    if case .choosing(let record, _, _) = phase {
      phase = .idle
      return [.keep(record: record)]
    }
    if case .directing = phase { return direct(at: now) { $0.stop() } }
    return apply(gesture.handle(.escape, at: now), at: now, spot: nil)
  }

  /// VoiceOver's double tap: a hold is hard there, so it starts and ends a hands-free take.
  public mutating func activate(at now: TimeInterval, spot: PhoneSpot, asks: Bool = false, newTake: @autoclosure () -> String) -> [Effect] {
    if case .choosing = phase { return replace(spot: spot, at: now) }
    if case .directing = phase { return [] }
    let down = press(at: now, asks: asks, newTake: newTake())
    return down + lift(at: now, spot: spot)
  }

  /// He pressed "Replace the selection". The place is checked once more.
  public mutating func replace(spot: PhoneSpot, at now: TimeInterval) -> [Effect] {
    guard case .choosing(let record, let text, let spoken) = phase else { return [] }
    phase = .idle
    if PhoneSpot.landing(spoken: spoken, now: spot) == .keep {
      say(.keptInApp, at: now)
      return [.keep(record: record)]
    }
    return [.land(record: record, text: text)]
  }

  // MARK: What the app says

  public mutating func heard(_ new: PhoneStatus, at now: TimeInterval, spot: PhoneSpot?) -> [Effect] {
    status = new
    guard let news = new.news else { return [] }
    switch phase {
    case .talking(let take, let since, let answered):
      guard news.take == take else { return [] }
      switch news.state {
      case .listening:
        guard !answered else { return [] }
        phase = .talking(take: take, since: since, answered: true)
        return [.tick]
      case .saved:
        // The app ended it: a call came, or it was as long as a take can be.
        gesture.reset()
        away = false
        if news.full == true { say(.full, at: now) }
        guard let record = news.record else { phase = .idle; return [] }
        phase = .writing(take: take, since: now, record: record, spoken: spot ?? PhoneSpot(field: nil, showing: -1))
        return [.tick] + read(record)
      default: return over(news.state, at: now)
      }
    case .writing(let take, let since, let record, let spoken):
      guard news.take == take, record == nil else { return [] }
      switch news.state {
      case .listening: return []
      case .saved:
        guard let saved = news.record else { phase = .idle; return [] }
        phase = .writing(take: take, since: since, record: saved, spoken: spoken)
        return read(saved)
      default: return over(news.state, at: now)
      }
    case .idle, .choosing, .directing: return []
    }
  }

  private func read(_ record: String) -> [Effect] { (asks ? [.note(record: record, .askButton)] : []) + [.read(record: record)] }

  private mutating func over(_ state: PhoneNews.State, at now: TimeInterval) -> [Effect] {
    gesture.reset()
    away = false
    phase = .idle
    switch state {
    case .noSound: say(.noSound, at: now)
    case .failed: say(.notSaved, at: now)
    case .refused: say(.notStarted, at: now)
    case .silent where asks: say(.fault(.noAsk, kept: false), at: now)
    case .cancelled, .silent, .saved, .listening: break
    }
    return []
  }

  // MARK: The words

  /// The words of a take, or nil when it could not be read.
  public mutating func written(_ text: String?, record: String, at now: TimeInterval, spot: PhoneSpot?) -> [Effect] {
    guard case .writing(_, _, record, let spoken) = phase else { return [.keep(record: record)] }
    phase = .idle
    guard let text else {
      say(.notWritten, at: now)
      return [.keep(record: record)]
    }
    guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      if asks { say(.fault(.noAsk, kept: false), at: now) }
      return []
    }
    // The place is the one at the end of the take, not where he is by now.
    let made = asks ? PhoneRequest.ask(text, selected: spoken.selected, before: spoken.before) : PhoneRequest.make(text, selected: spoken.selected, before: spoken.before)
    switch made {
    case nil: return landWords(text, record: record, spoken: spoken, at: now, spot: spot)
    case .success(let request):
      let asked = Effect.note(record: record, .asked(directions: request.asked.count, material: request.material))
      guard PhoneSpot.landing(spoken: spoken, now: spot) != .keep else {
        say(.keptInApp, at: now)
        return [asked, .note(record: record, .failed(.stopped)), .keep(record: record)]
      }
      guard hasAddress else { return [asked] + notSent(.noAddress, text, record: record, spoken: spoken, at: now, spot: spot) }
      run = PhoneRun(record: record, words: text, request: request, spoken: spoken, asks: asks, at: now)
      phase = .directing
      return [asked]
    case .failure(.needsScreen):
      unsupportedNotice = .needsScreen
      return [.note(record: record, .failed(.needsScreen)), .keep(record: record)]
    case .failure(let fault): return notSent(fault, text, record: record, spoken: spoken, at: now, spot: spot)
    }
  }

  /// A plain take, and the words of one he chose to keep.
  private mutating func landWords(_ text: String, record: String, spoken: PhoneSpot, at now: TimeInterval, spot: PhoneSpot?) -> [Effect] {
    switch PhoneSpot.landing(spoken: spoken, now: spot) {
    case .land: return [.land(record: record, text: text)]
    case .ask:
      phase = .choosing(record: record, text: text, spoken: spoken)
      return []
    case .keep:
      say(.keptInApp, at: now)
      return [.keep(record: record)]
    }
  }

  /// The phone itself says no. His words land at once, but never over a selection, and an ask
  /// is never typed.
  private mutating func notSent(_ fault: PhoneFault, _ text: String, record: String, spoken: PhoneSpot, at now: TimeInterval, spot: PhoneSpot?) -> [Effect] {
    let lands = !asks && PhoneSpot.landing(spoken: spoken, now: spot) == .land
    say(.fault(fault, kept: !lands), at: now)
    return [.note(record: record, .failed(fault)), lands ? .land(record: record, text: text) : .keep(record: record)]
  }

  // MARK: A take with a direction

  /// "Keep", in the undo window.
  public mutating func keepWords(spot: PhoneSpot, at now: TimeInterval) -> [Effect] {
    guard case .directing = phase, let kept = run, run?.keep() == true else { return [] }
    run = nil
    phase = .idle
    return [.note(record: kept.record, .kept)] + landWords(kept.words, record: kept.record, spoken: kept.spoken, at: now, spot: spot)
  }

  public mutating func putIn(spot: PhoneSpot, at now: TimeInterval) -> [Effect] { direct(at: now) { $0.putIn(spot, at: now) } }

  public mutating func undo(spot: PhoneSpot, at now: TimeInterval) -> [Effect] {
    guard canUndo else { return [] }
    problem = nil
    return direct(at: now) { $0.undo(spot, at: now) }
  }

  /// User picked a project folder on an `agentAskFolder` card.
  public mutating func pickFolder(_ path: String, at now: TimeInterval) -> [Effect] {
    direct(at: now) { $0.pickFolder(path) }
  }

  /// Hold-to-confirm completed on the current confirmable card. Single-use latch.
  public mutating func confirmHold(digest: String, at now: TimeInterval) -> [Effect] {
    direct(at: now) { $0.confirmHold(digest: digest) }
  }

  /// User cancelled an active card.
  public mutating func cancelCard(at now: TimeInterval) -> [Effect] {
    if unsupportedNotice != nil {
      unsupportedNotice = nil
      return []
    }
    return direct(at: now) { $0.cancelCard() }
  }

  /// Card reached its expiry time without a completed hold.
  public mutating func expireCard(at now: TimeInterval) -> [Effect] {
    direct(at: now) { $0.expireCard() }
  }

  /// User tapped Insert on a read-only calendar/mail/files answer card.
  public mutating func insertAnswer(at now: TimeInterval) -> [Effect] {
    direct(at: now) { $0.insertAnswer() }
  }

  /// User dismissed a read-only answer or unsupported notice card.
  public mutating func dismissCard(at now: TimeInterval) -> [Effect] {
    if unsupportedNotice != nil {
      unsupportedNotice = nil
      return []
    }
    return direct(at: now) { $0.dismissCard() }
  }

  /// Posting a protocol v2 card answer failed over HTTP.
  public mutating func answerFailed(_ fault: PhoneFault, record: String, at now: TimeInterval) -> [Effect] {
    guard run?.record == record else { return [] }
    return direct(at: now) { $0.answerFailed(fault) }
  }

  /// The Mac said something about the take of this record. An older take's answer changes nothing.
  public mutating func answered(_ heard: PhoneHeard, record: String, at now: TimeInterval, spot: PhoneSpot?) -> [Effect] {
    guard run?.record == record else { return [] }
    return direct(at: now) { $0.heard(heard, spot, at: now) }
  }

  /// The field changed, or it is time to look again.
  public mutating func sees(_ spot: PhoneSpot?, at now: TimeInterval) -> [Effect] { direct(at: now) { $0.look(spot, at: now) } }

  private mutating func direct(at now: TimeInterval, _ change: (inout PhoneRun) -> [Effect]) -> [Effect] {
    guard var changed = run else { return [] }
    let effects = change(&changed)
    if let line = changed.takeLine() { say(line, at: now) }
    run = changed.stage == .over ? nil : changed
    // Beside Undo the pill is there for the next take.
    phase = changed.face == nil ? .idle : .directing
    return effects
  }

  // MARK: Time

  /// Call a few times a second while the keyboard is in view.
  public mutating func tick(at now: TimeInterval, spot: PhoneSpot? = nil) -> [Effect] {
    let effects = direct(at: now) { $0.tick(spot, at: now) } + apply(gesture.tick(at: now), at: now, spot: nil)
    switch phase {
    case .talking(let take, let since, false) where now - since >= Self.answerWithin:
      gone(at: now)
      return effects + [.ask(PhoneAsk(take: take, kind: .discard, at: now))]
    case .writing(_, let since, nil, _) where now - since >= Self.savedWithin:
      gone(at: now)
    case .writing(_, let since, let record?, _) where now - since >= Self.writtenWithin:
      phase = .idle
      say(.notWritten, at: now)
      return effects + [.keep(record: record)]
    case .talking(_, _, true) where !isHeld(at: now):
      // iOS ended the app in the middle of a take.
      gone(at: now)
    default: break
    }
    return effects
  }

  /// The keyboard leaves the screen. A take that runs ends here and is saved, and nothing of it
  /// lands later: `landing` sees another showing.
  public mutating func hidden(at now: TimeInterval) -> [Effect] {
    away = false
    unsupportedNotice = nil
    switch phase {
    case .talking(let take, _, _):
      gesture.reset()
      phase = .idle
      return [.ask(PhoneAsk(take: take, kind: .finish, at: now))]
    case .choosing(let record, _, _):
      phase = .idle
      return [.keep(record: record)]
    case .idle, .writing, .directing: return direct(at: now) { $0.hidden() }
    }
  }

  private mutating func gone(at now: TimeInterval) {
    gesture.reset()
    away = false
    phase = .idle
    goneSince = now
    say(.appGone, at: now)
  }

  private mutating func say(_ line: PhoneLine, at now: TimeInterval) {
    problem = Problem(line: line, until: now + PhoneLine.staysFor)
  }

  private mutating func apply(_ effects: [GestureEffect], at now: TimeInterval, spot: PhoneSpot?, newTake: @autoclosure () -> String = "") -> [Effect] {
    var out: [Effect] = []
    for effect in effects {
      if effect == .startCapture {
        let take = newTake()
        problem = nil
        unsupportedNotice = nil
        run = nil
        phase = .talking(take: take, since: now, answered: false)
        out += [.ask(PhoneAsk(take: take, kind: .start, at: now)), .warm]
        continue
      }
      guard case .talking(let take, _, _) = phase else { continue }
      switch effect {
      case .lock: out.append(.ask(PhoneAsk(take: take, kind: .lock, at: now)))
      case .finish:
        phase = .writing(take: take, since: now, record: nil, spoken: spot ?? PhoneSpot(field: nil, showing: -1))
        // The models may have gone cold while he talked. The app hears of the end first.
        out += [.tick, .ask(PhoneAsk(take: take, kind: .finish, at: now)), .warm]
      case .cancel:
        phase = .idle
        out += [.tick, .ask(PhoneAsk(take: take, kind: .cancel, at: now))]
      case .discard:
        phase = .idle
        out.append(.ask(PhoneAsk(take: take, kind: .discard, at: now)))
      case .reveal, .startCapture, .landCard: break
      }
    }
    return out
  }
}
