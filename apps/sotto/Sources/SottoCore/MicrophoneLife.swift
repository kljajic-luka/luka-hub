import Foundation

/// What to do with the open microphone when macOS changes it or a take begins.
///
/// macOS stops the audio engine when a device changes its format, and a Bluetooth headset does
/// that as it opens its microphone. An engine that was stopped that way still looks open. Before
/// this rule Sotto kept it for the next minute, and every take in that minute was empty (the
/// trial, 2026-12-22: one take of 0.08 s and two of 0 s within ten seconds).
///
/// Pure: the recorder says how things are, this says what follows.
public struct MicrophoneLife: Equatable, Sendable {
  public enum Step: Equatable, Sendable {
    case none
    /// Close it now. The next take opens it fresh.
    case close
    /// Close it when the take is over: it still delivers, but something about it changed.
    case closeAfterTake
    /// It stopped in the middle of a take. Open it again and go on with the same take.
    case reopen
    /// It keeps stopping. End the take with what was heard.
    case giveUp
  }

  /// How often one take opens the microphone again before it gives up.
  public static let tries = 5

  private var reopened = 0

  public init() {}

  /// A take begins. `open` is what the recorder believes, `alive` is what the engine says.
  public mutating func begin(open: Bool, alive: Bool) -> Step {
    reopened = 0
    return open && alive ? .none : .reopen
  }

  /// macOS says the audio device changed.
  public mutating func changed(capturing: Bool, alive: Bool) -> Step {
    guard capturing else { return .close }
    return alive ? .closeAfterTake : tryAgain()
  }

  /// Opening it again did not work. A device that is still switching often answers a moment later.
  public mutating func reopenFailed() -> Step { tryAgain() }

  private mutating func tryAgain() -> Step {
    guard reopened < Self.tries else { return .giveUp }
    reopened += 1
    return .reopen
  }
}

/// Whether a take holds any sound at all. A muted or dead microphone delivers exact zeros or
/// nothing. An open one never does, however quiet the room is.
public enum MicrophoneSound {
  /// Far below the quietest room (about -100 dBFS).
  public static let anything: Float = 0.000_01
  /// A take this long with no sound in it says so. A shorter one was a slip of the key.
  public static let worthSaying: TimeInterval = 0.6

  public static func isMissing(_ samples: [Float], after elapsed: TimeInterval) -> Bool {
    elapsed >= worthSaying && !samples.contains { abs($0) > anything }
  }
}
