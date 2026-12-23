import Foundation

/// How a take was made.
public enum TakeMode: String, Equatable, Sendable, Codable {
  /// The key was held while talking.
  case held
  /// A tap started it and a second tap ended it.
  case handsFree
}

/// What the keyboard and mouse did, as far as the key cares.
public enum GestureEvent: Equatable, Sendable {
  /// The key went down. `otherModifiers` is true when Shift, Option, Command or another Control is held too.
  case keyDown(otherModifiers: Bool)
  /// The key went down while Shift, and only Shift, was held.
  case shiftKeyDown
  /// Shift went down. It matters only while the key is down.
  case shiftDown
  case keyUp
  /// Any other key, another modifier, or a mouse click.
  case otherInput
  case escape
}

public enum GestureEffect: Equatable, Sendable {
  /// Record at once and show nothing: the key is part of other shortcuts (ADR 0083 decision 3).
  case startCapture
  /// Not a take. Throw the audio away and show nothing.
  case discard
  /// The key has been down long enough to mean it. Show the listening cue.
  case reveal
  /// A tap: the take goes on hands-free until the next tap.
  case lock
  /// The take is over. Write it down and land it.
  case finish(TakeMode)
  /// Esc. Nothing lands. The audio stays in the vault.
  case cancel
  /// Shift plus the key, tapped: land the oldest ready card at the cursor.
  case landCard
}

/// One key, three gestures: hold to talk, tap for hands-free, Esc to cancel. With Shift, a
/// tap of the key lands a ready card instead.
///
/// Pure and clock-free: every call carries its own time, so the tests replay exact timings.
public struct KeyGesture: Equatable, Sendable {
  /// Nothing shows before this, so a shortcut that uses the key never flashes the cue.
  public static let revealAfter: TimeInterval = 0.2
  /// A press shorter than this is a tap. Longer is talking while held.
  public static let holdAfter: TimeInterval = 0.3
  /// Shift plus the key lands a card when the key comes up within this. A longer hold was the
  /// start of some other shortcut that was given up.
  public static let landWithin: TimeInterval = 1.0

  public enum Phase: Equatable, Sendable {
    case idle
    /// The key is down. `revealed` says whether the cue is showing yet.
    case down(since: TimeInterval, revealed: Bool)
    /// Hands-free. `stopDown` is true while the key is down for the tap that ends it.
    case locked(since: TimeInterval, stopDown: Bool)
  }

  public private(set) var phase: Phase = .idle
  /// Shift and the key are down together since this time, and nothing else has happened.
  /// The key coming up lands a card. It runs beside the phase: a hands-free take goes on.
  public private(set) var landArmedAt: TimeInterval?

  public init() {}

  public var isRecording: Bool { phase != .idle }

  /// When `tick` has something to do next, if ever.
  public var nextDeadline: TimeInterval? {
    if case .down(let since, false) = phase { return since + Self.revealAfter }
    return nil
  }

  public mutating func handle(_ event: GestureEvent, at now: TimeInterval) -> [GestureEffect] {
    if let armedAt = landArmedAt {
      // Landing waits for the key to come up. Any other key, a click or Esc means the two keys
      // were the start of a shortcut (Control Shift Tab), and nothing lands.
      landArmedAt = nil
      switch event {
      case .keyUp: return now - armedAt <= Self.landWithin ? [.landCard] : []
      case .otherInput: return []
      case .shiftDown, .shiftKeyDown, .keyDown: return []
      case .escape: break
      }
    }
    switch (phase, event) {
    case (.idle, .shiftKeyDown), (.locked(_, false), .shiftKeyDown):
      // Shift plus the key never starts a take and never ends one.
      landArmedAt = now
      return []

    case (.down(let since, _), .shiftDown):
      // The key first, then Shift: the take that had started is thrown away. It lands a card
      // only as a tap. Shift brushed late in a held take ends the take and types nothing.
      phase = .idle
      if now - since < Self.holdAfter { landArmedAt = now }
      return [.discard]

    case (.locked(let since, true), .shiftDown):
      phase = .locked(since: since, stopDown: false)
      landArmedAt = now
      return []

    case (.idle, .keyDown(let otherModifiers)):
      // With Option, Command or the other Control it is somebody else's shortcut.
      guard !otherModifiers else { return [] }
      phase = .down(since: now, revealed: false)
      return [.startCapture]

    case (.down(let since, let revealed), .keyUp):
      if now - since < Self.holdAfter {
        phase = .locked(since: since, stopDown: false)
        return revealed ? [.lock] : [.reveal, .lock]
      }
      phase = .idle
      return [.finish(.held)]

    case (.down, .otherInput):
      phase = .idle
      return [.discard]

    case (.down(_, let revealed), .escape):
      phase = .idle
      // Before the cue shows, Esc is just another key of a shortcut.
      return [revealed ? .cancel : .discard]

    case (.down, .keyDown):
      // Key repeat or a second report of the same press.
      return []

    case (.locked(let since, false), .keyDown(let otherModifiers)):
      guard !otherModifiers else { return [] }
      phase = .locked(since: since, stopDown: true)
      return []

    case (.locked(_, true), .keyUp):
      phase = .idle
      return [.finish(.handsFree)]

    case (.locked(let since, true), .otherInput):
      // The key was the start of a shortcut, not the tap that ends the take.
      phase = .locked(since: since, stopDown: false)
      return []

    case (.locked, .escape):
      phase = .idle
      return [.cancel]

    default:
      return []
    }
  }

  /// Call when `nextDeadline` has passed.
  public mutating func tick(at now: TimeInterval) -> [GestureEffect] {
    // The same sum as `nextDeadline`, so a timer set for the deadline always finds it passed.
    if case .down(let since, false) = phase, now >= since + Self.revealAfter {
      phase = .down(since: since, revealed: true)
      return [.reveal]
    }
    return []
  }

  /// The take ended for a reason the key did not give: silence, the time limit, a failure.
  public mutating func reset() {
    phase = .idle
    landArmedAt = nil
  }
}
