import Foundation

/// What the iPhone keyboard asks its app. One small file each, in the folder both share, and a
/// signal that says "look". There are no words in it.
public struct PhoneAsk: Codable, Equatable, Sendable {
  public enum Kind: String, Codable, Sendable {
    case start
    /// The take goes on hands-free.
    case lock
    case finish
    /// Nothing lands. The take is saved, as Esc does on the Mac.
    case cancel
    /// It was not a take. Nothing is saved.
    case discard
  }

  public var take: String
  public var kind: Kind
  /// When the finger did it, in seconds since the phone started.
  public var at: TimeInterval

  public init(take: String, kind: Kind, at: TimeInterval) {
    self.take = take
    self.kind = kind
    self.at = at
  }
}

/// What became of the take the keyboard asked for.
public struct PhoneNews: Codable, Equatable, Sendable {
  public enum State: String, Codable, Sendable {
    case listening
    /// It is on disk. `record` names it.
    case saved
    case cancelled
    /// Nobody spoke.
    case silent
    /// The microphone sent nothing at all.
    case noSound
    /// It could not be written to disk.
    case failed
    /// The app was not able to start it.
    case refused
  }

  public var take: String
  public var state: State
  public var record: String?
  /// It ended because it was as long as a take can be.
  public var full: Bool?

  public init(take: String, state: State, record: String? = nil, full: Bool? = nil) {
    self.take = take
    self.state = state
    self.record = record
    self.full = full
  }
}

/// How the app is, written at every change and once a second while it holds the microphone.
public struct PhoneStatus: Codable, Equatable, Sendable {
  /// A status older than this is from an app iOS has ended.
  public static let freshFor: TimeInterval = 6

  public var at: TimeInterval
  public var holding: Bool
  public var ended: PhoneHold.End?
  public var microphoneAllowed: Bool
  public var news: PhoneNews?

  public init(at: TimeInterval, holding: Bool, ended: PhoneHold.End? = nil, microphoneAllowed: Bool = true, news: PhoneNews? = nil) {
    self.at = at
    self.holding = holding
    self.ended = ended
    self.microphoneAllowed = microphoneAllowed
    self.news = news
  }

  /// The clock starts again when the phone does, so a status from "later" is an old one.
  public func isHolding(at now: TimeInterval) -> Bool {
    holding && now - at <= Self.freshFor && at - now <= 1
  }
}

/// The app's side of the takes: when audio is kept, when a take ends by itself, and when the
/// microphone closes. The app does what the effects say and decides nothing.
public struct PhoneDesk: Equatable, Sendable {
  /// An ask that waited longer than this is not started: he is no longer holding the pill.
  public static let askFor: TimeInterval = 1
  /// The keyboard says several times a second that it is still there while a take runs. When it
  /// has said nothing for this long it is gone, and nobody could end the take.
  public static let keyboardGoneAfter: TimeInterval = 2
  /// The keyboard has about 177 MB. The model takes 68 of them and a take of this length 19.
  public static let limit: TimeInterval = 5 * 60

  public enum How: Equatable, Sendable {
    case normal
    case full
    case cancelled
    case silent
    case noSound
  }

  public enum Effect: Equatable, Sendable {
    /// Keep audio from this moment.
    case keep(from: TimeInterval)
    /// The take is over at this moment: wait for what is still arriving, save it, then `saved`.
    case save(take: String, how: How, mode: TakeMode, until: TimeInterval)
    case throwAway
    case closeMicrophone
    /// Write the status and signal the keyboard.
    case tell
  }

  public struct Running: Equatable, Sendable {
    public let id: String
    public let began: TimeInterval
    public var mode: TakeMode = .held
    var lastSpeech: TimeInterval?
    var soundArrived = false
  }

  public private(set) var hold: PhoneHold
  public private(set) var running: Running?
  public private(set) var news: PhoneNews?
  /// A take that is over and not yet on disk.
  private var saving: String?

  public init(minutes: Int = PhoneHold.usual) {
    hold = PhoneHold(minutes: minutes)
  }

  public var isTaking: Bool { running != nil || saving != nil }

  /// How long the app waits between two looks at the asks. A signal can be lost, and the keyboard
  /// gives up after `PhoneRow.answerWithin`: this and its own look have to fit in there. What he
  /// says before the look is not kept, so it is short.
  public var lookEvery: TimeInterval? { isTaking ? 0.1 : (hold.isOpen ? 0.25 : nil) }

  public mutating func setMinutes(_ minutes: Int) { hold.minutes = PhoneHold.minutes(minutes) }

  public mutating func opened(at now: TimeInterval) -> [Effect] {
    hold.open(at: now)
    return [.tell]
  }

  public mutating func asked(_ ask: PhoneAsk, at now: TimeInterval) -> [Effect] {
    switch ask.kind {
    case .start:
      guard hold.isOpen, !isTaking, abs(now - ask.at) <= Self.askFor else {
        // A take that runs is not disturbed by an ask that comes too late.
        if ask.take != running?.id, ask.take != saving { news = PhoneNews(take: ask.take, state: .refused) }
        return [.tell]
      }
      running = Running(id: ask.take, began: ask.at)
      news = PhoneNews(take: ask.take, state: .listening)
      return [.keep(from: ask.at), .tell]
    case .lock:
      if running?.id == ask.take { running?.mode = .handsFree }
      return []
    case .finish:
      return running?.id == ask.take ? end(.normal, at: ask.at) : []
    case .cancel:
      return running?.id == ask.take ? end(.cancelled, at: ask.at) : []
    case .discard:
      guard running?.id == ask.take else { return [] }
      running = nil
      return [.throwAway]
    }
  }

  /// Something was heard. `hearing` says whether it sounds like a voice.
  public mutating func heard(anything: Bool, hearing: Bool, at now: TimeInterval) {
    guard let began = running?.began else { return }
    if anything { running?.soundArrived = true }
    if hearing { running?.lastSpeech = now - began }
  }

  /// - Parameter keyboardSeen: when the keyboard last said it is there.
  public mutating func tick(at now: TimeInterval, keyboardSeen: TimeInterval?, hearing: Bool) -> [Effect] {
    if let take = running {
      let elapsed = now - take.began
      if now - max(take.began, keyboardSeen ?? take.began) >= Self.keyboardGoneAfter { return end(.normal, at: now) }
      if elapsed >= Self.limit { return end(.full, at: now) }
      switch TakeClock.verdict(elapsed: elapsed, mode: take.mode, lastSpeech: take.lastSpeech, hearing: hearing, soundArrived: take.soundArrived) {
      case .show: return []
      case .endSilently: return end(.silent, at: now)
      case .endNoSound: return end(.noSound, at: now)
      case .endAtLimit: return end(.full, at: now)
      }
    }
    guard hold.isOver(at: now, taking: isTaking) else { return [] }
    return closed(.timeOver, at: now)
  }

  /// A call came, or the microphone is gone, or he closed it. What was said until now is saved.
  public mutating func closed(_ why: PhoneHold.End, at now: TimeInterval) -> [Effect] {
    guard hold.isOpen else { return [] }
    let ending = running == nil ? [] : end(.normal, at: now)
    hold.close(why)
    return ending + [.closeMicrophone, .tell]
  }

  public mutating func microphoneChanged(alive: Bool) -> PhoneHold.Step { hold.changed(alive: alive) }

  /// The take is on disk, or it could not be written (`record` is nil). Only now the keyboard hears of it.
  public mutating func saved(take: String, how: How, record: String?, at now: TimeInterval) -> [Effect] {
    guard saving == take else { return [] }
    saving = nil
    hold.used(at: now)
    let state: PhoneNews.State =
      switch how {
      case .cancelled: .cancelled
      case .silent: .silent
      case .noSound: .noSound
      case .normal, .full: record == nil ? .failed : .saved
      }
    news = PhoneNews(take: take, state: state, record: record, full: how == .full ? true : nil)
    return [.tell]
  }

  public func status(at now: TimeInterval, microphoneAllowed: Bool) -> PhoneStatus {
    PhoneStatus(at: now, holding: hold.isOpen, ended: hold.ended, microphoneAllowed: microphoneAllowed, news: news)
  }

  private mutating func end(_ how: How, at stop: TimeInterval) -> [Effect] {
    guard let take = running else { return [] }
    running = nil
    saving = take.id
    return [.save(take: take.id, how: how, mode: take.mode, until: stop)]
  }
}
