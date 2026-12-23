import Foundation

/// What the listening cue shows at a moment of a take (design handoff, moments 02 to 06).
public struct TakeCue: Equatable, Sendable {
  public enum Size: Equatable, Sendable {
    /// The mascot at 54 pt with "Listening".
    case full
    /// After 12 s: one quiet line with the still mascot at 30 pt.
    case settled
  }

  public var size: Size
  /// Sound is coming in right now, as opposed to the microphone only being open.
  public var hearing: Bool
  public var locked: Bool
  /// Nothing has been heard for a while. The cue asks for attention without a sound.
  public var quiet: Bool

  public init(size: Size, hearing: Bool, locked: Bool, quiet: Bool) {
    self.size = size
    self.hearing = hearing
    self.locked = locked
    self.quiet = quiet
  }
}

public enum TakeVerdict: Equatable, Sendable {
  case show(TakeCue)
  /// A hands-free take with no speech in its first seconds: an accidental tap. End it, land nothing.
  case endSilently
  /// The microphone is open and sends no sound at all, not even the room: muted or gone.
  case endNoSound
  /// The hub's limit for one take.
  case endAtLimit
}

/// The time rules of a take. Pure: the caller says how long it has run and when speech was last heard.
public enum TakeClock {
  /// A hands-free take that starts silent ends here.
  public static let silentLockEnds: TimeInterval = 4
  /// A take the microphone sent nothing for ends here and says so. A Bluetooth headset is
  /// silent for about 0.4 s while it opens (measured on AirPods Max, 2026-12-23).
  public static let noSoundEnds: TimeInterval = 2.5
  /// Silence this long, while held or after speech, shows the quiet cue.
  public static let quietAfter: TimeInterval = 6
  /// The cue gets small here.
  public static let settleAfter: TimeInterval = 12
  public static let limit: TimeInterval = 30 * 60

  /// - Parameters:
  ///   - elapsed: seconds since the key went down.
  ///   - lastSpeech: seconds since the key went down at which speech was last heard, nil if never.
  ///   - hearing: sound is coming in now.
  ///   - soundArrived: the microphone has sent anything at all in this take, the room included.
  public static func verdict(elapsed: TimeInterval, mode: TakeMode, lastSpeech: TimeInterval?, hearing: Bool, soundArrived: Bool = true) -> TakeVerdict {
    if elapsed >= limit { return .endAtLimit }
    if !soundArrived, elapsed >= noSoundEnds { return .endNoSound }
    if mode == .handsFree, lastSpeech == nil, !hearing, elapsed >= silentLockEnds { return .endSilently }
    let silentFor = hearing ? 0 : elapsed - (lastSpeech ?? 0)
    return .show(
      TakeCue(
        size: elapsed >= settleAfter ? .settled : .full,
        hearing: hearing,
        locked: mode == .handsFree,
        quiet: silentFor >= quietAfter
      )
    )
  }
}

/// Tells speech from an open microphone, from the loudness of each audio buffer.
///
/// The floor is the quietest moment of the last three seconds: speech always has gaps that
/// fall back to the room, while a fan or a hum never does. So a hum does not read as a voice.
/// The floor has a ceiling, so a take that starts mid-word is still heard from its first buffer.
public struct InputEnvelope: Equatable, Sendable {
  /// 0 to 1, smoothed, for drawing.
  public private(set) var level: Float = 0
  public private(set) var hearing = false
  private var recent: [Float] = []
  private var quietRun = 0

  /// Buffers are about 100 ms long, so this is three seconds.
  private static let window = 30
  private static let floorCeiling: Float = 0.02

  public init() {}

  /// Root mean square of a buffer of samples in -1...1.
  public static func rms(_ samples: UnsafeBufferPointer<Float>) -> Float {
    guard !samples.isEmpty else { return 0 }
    var sum: Float = 0
    for s in samples { sum += s * s }
    return (sum / Float(samples.count)).squareRoot()
  }

  /// Feed one buffer's loudness.
  public mutating func feed(rms: Float) {
    recent.append(rms)
    if recent.count > Self.window { recent.removeFirst() }
    let floor = min(Self.floorCeiling, max(0.0005, recent.min() ?? 0))
    let on = max(floor * 3.5, 0.008)
    let off = max(floor * 2, 0.005)
    if rms >= on {
      hearing = true
      quietRun = 0
    } else if rms < off {
      quietRun += 1
      // A pause between words is not silence.
      if quietRun >= 4 { hearing = false }
    }
    // About -50 dBFS to -14 dBFS mapped to 0...1.
    let db = 20 * log10(max(rms, 0.000_01))
    let target = max(0, min(1, (db + 50) / 36))
    level = level * 0.5 + target * 0.5
  }
}
