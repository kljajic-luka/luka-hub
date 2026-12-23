import Foundation

/// Where a take is going: the field, and one showing of the keyboard. When either changes, the
/// words do not follow (ADR 0086 decision 6).
public struct PhoneSpot: Equatable, Sendable {
  /// iOS's name for the field. It can be missing.
  public var field: String?
  /// Counts up every time the keyboard comes into view.
  public var showing: Int
  public var hasSelection: Bool

  public init(field: String?, showing: Int, hasSelection: Bool = false) {
    self.field = field
    self.showing = showing
    self.hasSelection = hasSelection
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
  /// The finger left the pill. Letting go here cancels.
  case letGo
  case writing
  /// The speech model loads for the first time. This takes seconds, and the row says so.
  case gettingReady
  /// The words are ready and text is selected.
  case replace

  public var title: String {
    switch self {
    case .noFullAccess: "Allow Full Access"
    case .setupNotFinished: "Finish setup in Sotto"
    case .needsApp: "Tap to start Sotto"
    case .ready: "Hold to talk"
    case .listening(let handsFree): handsFree ? "Tap to finish" : "Listening"
    case .letGo: "Let go to cancel"
    case .writing: "Writing"
    case .gettingReady: "Getting ready"
    case .replace: "Replace the selection"
    }
  }

  /// These faces are a link that opens the app.
  public var opensApp: Bool { self == .setupNotFinished || self == .needsApp }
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
    }
  }

  /// A line about something that is over leaves by itself. The others stay while they are true.
  public static let staysFor: TimeInterval = 5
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
  }

  public enum Phase: Equatable, Sendable {
    case idle
    case talking(take: String, since: TimeInterval, answered: Bool)
    /// The take is over. `record` is nil until the app says it is on disk.
    case writing(take: String, since: TimeInterval, record: String?, spoken: PhoneSpot)
    case choosing(record: String, text: String, spoken: PhoneSpot)
  }

  private struct Problem: Equatable {
    let line: PhoneLine
    let until: TimeInterval
  }

  public private(set) var phase: Phase = .idle
  public private(set) var status: PhoneStatus?
  public var fullAccess = true
  public var modelThere = true
  /// The speech model is in memory.
  public var modelReady = false
  public private(set) var away = false
  private var gesture = KeyGesture()
  private var problem: Problem?
  /// The app did not answer, whatever its last status says.
  private var goneSince: TimeInterval?

  public init() {}

  /// How long the keyboard waits between two looks at what the app wrote. The app signals each
  /// change, but a signal can be lost. While an answer is due it looks at every tick, or the
  /// row would give up on an app that did answer.
  public var lookEvery: TimeInterval {
    switch phase {
    case .talking(_, _, false), .writing(_, _, nil, _): 0
    default: 1
    }
  }

  private var handsFree: Bool {
    if case .locked = gesture.phase { return true }
    return false
  }

  // MARK: What it shows

  public func face(at now: TimeInterval) -> PhoneFace {
    guard fullAccess else { return .noFullAccess }
    switch phase {
    case .talking: return away ? .letGo : .listening(handsFree: handsFree)
    case .writing: return modelReady ? .writing : .gettingReady
    case .choosing: return .replace
    case .idle: break
    }
    guard modelThere, status?.microphoneAllowed != false else { return .setupNotFinished }
    return isHeld(at: now) ? .ready : .needsApp
  }

  public func line(at now: TimeInterval) -> PhoneLine? {
    guard fullAccess else { return .fullAccess }
    if case .choosing = phase { return .selected }
    if case .writing = phase { return modelReady ? nil : .firstLoad }
    if case .talking = phase { return nil }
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

  // MARK: The finger

  public mutating func press(at now: TimeInterval, newTake: @autoclosure () -> String) -> [Effect] {
    switch face(at: now) {
    case .ready, .listening: break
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
    if case .choosing(let record, _, _) = phase {
      phase = .idle
      return [.keep(record: record)]
    }
    return apply(gesture.handle(.escape, at: now), at: now, spot: nil)
  }

  /// VoiceOver's double tap: a hold is hard there, so it starts and ends a hands-free take.
  public mutating func activate(at now: TimeInterval, spot: PhoneSpot, newTake: @autoclosure () -> String) -> [Effect] {
    if case .choosing = phase { return replace(spot: spot, at: now) }
    let down = press(at: now, newTake: newTake())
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
        return [.tick, .read(record: record)]
      default: return over(news.state, at: now)
      }
    case .writing(let take, let since, let record, let spoken):
      guard news.take == take, record == nil else { return [] }
      switch news.state {
      case .listening: return []
      case .saved:
        guard let saved = news.record else { phase = .idle; return [] }
        phase = .writing(take: take, since: since, record: saved, spoken: spoken)
        return [.read(record: saved)]
      default: return over(news.state, at: now)
      }
    case .idle, .choosing: return []
    }
  }

  private mutating func over(_ state: PhoneNews.State, at now: TimeInterval) -> [Effect] {
    gesture.reset()
    away = false
    phase = .idle
    switch state {
    case .noSound: say(.noSound, at: now)
    case .failed: say(.notSaved, at: now)
    case .refused: say(.notStarted, at: now)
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
    guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [] }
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

  // MARK: Time

  /// Call a few times a second while the keyboard is in view.
  public mutating func tick(at now: TimeInterval) -> [Effect] {
    let effects = apply(gesture.tick(at: now), at: now, spot: nil)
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
    switch phase {
    case .talking(let take, _, _):
      gesture.reset()
      phase = .idle
      return [.ask(PhoneAsk(take: take, kind: .finish, at: now))]
    case .choosing(let record, _, _):
      phase = .idle
      return [.keep(record: record)]
    case .idle, .writing: return []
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
        phase = .talking(take: take, since: now, answered: false)
        out += [.ask(PhoneAsk(take: take, kind: .start, at: now)), .warm]
        continue
      }
      guard case .talking(let take, _, _) = phase else { continue }
      switch effect {
      case .lock: out.append(.ask(PhoneAsk(take: take, kind: .lock, at: now)))
      case .finish:
        phase = .writing(take: take, since: now, record: nil, spoken: spot ?? PhoneSpot(field: nil, showing: -1))
        out += [.tick, .ask(PhoneAsk(take: take, kind: .finish, at: now))]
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
