import Foundation

/// How long the iPhone app keeps the microphone open for the keyboard (ADR 0086, "Measured on
/// the iPhone"). A keyboard cannot record on iOS, so the app holds the microphone behind the
/// other apps. The orange dot is on for exactly that long.
///
/// Pure and clock-free. Times are seconds since the phone started, which the app and the
/// keyboard share.
public struct PhoneHold: Equatable, Sendable {
  /// What Sotto's settings offer, in minutes after the last take.
  public static let choices = [5, 15, 60]
  public static let usual = 15

  /// A setting that is missing or not one of the three counts as the usual one.
  public static func minutes(_ stored: Int?) -> Int {
    guard let stored, choices.contains(stored) else { return usual }
    return stored
  }

  /// Why the microphone was closed.
  public enum End: String, Codable, Equatable, Sendable {
    /// The time after the last take was over.
    case timeOver
    /// A call or another app took the microphone.
    case taken
    /// It stopped and did not open again.
    case lost
    /// Luka closed it in the app.
    case byHand
  }

  public enum Step: Equatable, Sendable {
    case none
    case reopen
    case giveUp
  }

  public private(set) var isOpen = false
  public private(set) var ended: End?
  public var minutes: Int
  private var lastUse: TimeInterval = 0
  private var reopened = 0

  public init(minutes: Int = PhoneHold.usual) {
    self.minutes = PhoneHold.minutes(minutes)
  }

  public mutating func open(at now: TimeInterval) {
    isOpen = true
    ended = nil
    lastUse = now
    reopened = 0
  }

  /// A take ended. The time starts again.
  public mutating func used(at now: TimeInterval) {
    lastUse = max(lastUse, now)
    reopened = 0
  }

  public mutating func close(_ why: End) {
    guard isOpen else { return }
    isOpen = false
    ended = why
  }

  /// When it closes by itself if no take comes.
  public var closesAt: TimeInterval? { isOpen ? lastUse + TimeInterval(minutes * 60) : nil }

  /// Never in the middle of a take.
  public func isOver(at now: TimeInterval, taking: Bool) -> Bool {
    guard let closesAt, !taking else { return false }
    return now >= closesAt
  }

  /// The audio device changed: headphones came or went. An engine that stopped is opened again,
  /// as often as `MicrophoneLife` tries, and then the hold ends and says so.
  public mutating func changed(alive: Bool) -> Step {
    guard isOpen, !alive else { return .none }
    guard reopened < MicrophoneLife.tries else { return .giveUp }
    reopened += 1
    return .reopen
  }
}

/// Audio is kept only between the pill's start and its stop. The microphone is open much longer,
/// so this is the rule that makes the hold honest: a piece that lies outside is thrown away as
/// it arrives, and a piece that lies half outside is cut.
public struct KeptAudio: Equatable, Sendable {
  /// The last word goes on for a moment after the finger lifts. The Mac waits as long.
  public static let tail: TimeInterval = 0.18

  private var from: TimeInterval?
  private var until: TimeInterval?
  private var samples: [Float] = []
  private let rate: Double

  public init(rate: Int = Wav.sampleRate) {
    self.rate = Double(rate)
  }

  /// Nothing is kept while this is false, and nothing needs to be converted.
  public var isKeeping: Bool { from != nil }
  public var count: Int { samples.count }

  public mutating func begin(from start: TimeInterval) {
    from = start
    until = nil
    samples = []
  }

  /// The take ends here. Pieces that lie before it may still arrive.
  public mutating func end(at stop: TimeInterval) {
    guard from != nil else { return }
    until = stop
  }

  /// - Parameter start: when the first sample of this piece was heard.
  /// - Returns: true when the take has everything up to its end.
  @discardableResult
  public mutating func feed(_ piece: UnsafeBufferPointer<Float>, heardAt start: TimeInterval) -> Bool {
    guard let from else { return false }
    let first = max(0, Int(((from - start) * rate).rounded()))
    var last = piece.count
    if let until { last = min(last, Int(((until - start) * rate).rounded())) }
    if first < last { samples.append(contentsOf: piece[first..<last]) }
    guard let until else { return false }
    return start + Double(piece.count) / rate >= until
  }

  /// Gives the take and forgets it. Nothing is kept from here on.
  public mutating func take() -> [Float] {
    defer { self = KeptAudio(rate: Int(rate)) }
    return samples
  }
}
