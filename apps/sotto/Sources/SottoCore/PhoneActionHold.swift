import Foundation

/// Hold-to-confirm rules for an action card on the iPhone (ADR 0086 decision 7).
///
/// Pure and clock-free: every call carries the monotonic timestamp in seconds, so tests replay
/// exact timings without sleeping.
///
/// Unbending invariants:
/// - The hold button stays hidden and ignores touches until `readingMs` has elapsed after the card
///   appeared (`shownAt`). A minimum floor (`minimumReadingMs`) prevents a zero-wait bypass.
/// - A hold must last the full `holdDurationMs` (~800 ms) continuously to complete.
/// - Letting go early (at 0 ms, 100 ms, 799 ms) or sliding off resets progress to 0 and does
///   nothing. A tap never sends.
/// - Once-per-take latch: once `.triggered`, `.cancelled`, or `.expired`, no second hold, late
///   hold, or extra tick can ever trigger again.
public struct PhoneActionHold: Equatable, Sendable {
  /// Default duration to fill the ring completely (~0.8 seconds, ADR 0086 decision 7).
  public static let holdDurationMs = 800
  /// Reading time for mail that leaves or an event with guests (ADR 0085 / 0086).
  public static let mailSendReadingMs = 2_000
  /// Reading time for a draft, an event without guests, or a Claude session.
  public static let defaultReadingMs = 700
  /// Hard floor on reading time so no card can arm immediately on appearance.
  public static let minimumReadingMs = 700
  /// Hard floor on hold duration so a tap can never complete a hold.
  public static let minimumHoldDurationMs = 500
  /// Default expiry window for a phone action card (2 minutes).
  public static let defaultExpiresInMs = 120_000

  /// Tiny tolerance for binary floating-point subtraction (`10.9 - 10.1 == 0.7999999999999989`),
  /// far smaller than 1 millisecond (0.001 s) so 799 ms still never triggers.
  private static let epsilon: TimeInterval = 1e-9

  public enum Phase: Equatable, Sendable {
    /// Card just appeared; button is hidden and ignores touch until reading time elapses.
    case reading
    /// Reading time elapsed; button is visible and waiting for a hold.
    case ready
    /// Finger is down and the ring is filling (`progress` in `0..<1`).
    case holding(startedAt: TimeInterval, progress: Double)
    /// Hold completed once. Permanent terminal state.
    case triggered
    /// Card was cancelled. Permanent terminal state.
    case cancelled
    /// Card expired without a completed hold. Permanent terminal state.
    case expired
  }

  public enum Effect: Equatable, Sendable {
    /// Reading time elapsed; the hold button may appear now.
    case armed
    /// Hold completed once; play the haptic tick and send the hold confirmation.
    case triggered
    /// Card reached its time limit without being confirmed.
    case expired
  }

  public let shownAt: TimeInterval
  public let readingDuration: TimeInterval
  public let holdDuration: TimeInterval
  public let expiresDuration: TimeInterval?

  public private(set) var phase: Phase = .reading
  /// Number of times this hold has triggered. Strictly 0 or 1 for the lifetime of the value.
  public private(set) var triggerCount = 0

  public init(
    shownAt: TimeInterval,
    readingMs: Int,
    expiresInMs: Int = PhoneActionHold.defaultExpiresInMs,
    holdDurationMs: Int = PhoneActionHold.holdDurationMs
  ) {
    self.shownAt = shownAt
    self.readingDuration = TimeInterval(max(Self.minimumReadingMs, readingMs)) / 1_000.0
    self.holdDuration = TimeInterval(max(Self.minimumHoldDurationMs, holdDurationMs)) / 1_000.0
    self.expiresDuration = expiresInMs > 0 ? TimeInterval(expiresInMs) / 1_000.0 : nil
  }

  /// Monotonic timestamp when reading time finishes and the button appears.
  public var armedAt: TimeInterval { shownAt + readingDuration }

  /// Monotonic timestamp when the card expires, if bounded.
  public var expiresAt: TimeInterval? { expiresDuration.map { shownAt + $0 } }

  /// Whether the round hold button should be visible and interactive.
  public var isButtonVisible: Bool {
    switch phase {
    case .ready, .holding: return true
    case .reading, .triggered, .cancelled, .expired: return false
    }
  }

  /// Whether a finger is currently filling the ring.
  public var isHolding: Bool {
    if case .holding = phase { return true }
    return false
  }

  /// Whether the once-per-take latch has closed permanently.
  public var isTerminal: Bool {
    switch phase {
    case .triggered, .cancelled, .expired: return true
    case .reading, .ready, .holding: return false
    }
  }

  /// Ring progress in `0...1`. Always 0 while reading, ready, cancelled, or expired; 1 when triggered.
  public var progress: Double {
    switch phase {
    case .holding(_, let value): return value
    case .triggered: return 1
    case .reading, .ready, .cancelled, .expired: return 0
    }
  }

  /// Seconds left before the hold button appears.
  public func readingRemaining(at now: TimeInterval) -> TimeInterval {
    guard case .reading = phase else { return 0 }
    return max(0, armedAt - now)
  }

  /// Advances the clock. Call on a regular cadence while the card is on screen and while holding.
  @discardableResult
  public mutating func tick(at now: TimeInterval) -> [Effect] {
    guard !isTerminal else { return [] }
    if let expiresAt, now + Self.epsilon >= expiresAt {
      phase = .expired
      return [.expired]
    }
    switch phase {
    case .reading:
      if now + Self.epsilon >= armedAt {
        phase = .ready
        return [.armed]
      }
      return []
    case .ready:
      return []
    case .holding(let startedAt, _):
      let elapsed = now - startedAt
      guard elapsed >= 0 else {
        phase = .holding(startedAt: startedAt, progress: 0)
        return []
      }
      if elapsed + Self.epsilon >= holdDuration {
        phase = .triggered
        triggerCount += 1
        return [.triggered]
      }
      let next = min(1, max(0, elapsed / holdDuration))
      phase = .holding(startedAt: startedAt, progress: next)
      return []
    case .triggered, .cancelled, .expired:
      return []
    }
  }

  /// Finger went down on the hold button.
  ///
  /// Ignored during reading time, after expiry, after cancellation, after completion, or if already
  /// holding. Never triggers immediately.
  @discardableResult
  public mutating func press(at now: TimeInterval) -> [Effect] {
    let effects = tick(at: now)
    guard phase == .ready else { return effects }
    phase = .holding(startedAt: now, progress: 0)
    return effects
  }

  /// Finger lifted from the hold button.
  ///
  /// Letting go before the ring completes always resets progress to 0 and does nothing.
  /// Never triggers on release.
  @discardableResult
  public mutating func release(at now: TimeInterval) -> [Effect] {
    guard !isTerminal else { return [] }
    if let expiresAt, now + Self.epsilon >= expiresAt {
      phase = .expired
      return [.expired]
    }
    if case .holding = phase {
      phase = .ready
    }
    return []
  }

  /// Finger slid away from the hold button. Resets progress to 0 and does nothing.
  @discardableResult
  public mutating func slideAway(at now: TimeInterval) -> [Effect] {
    release(at: now)
  }

  /// Touch was cancelled by iOS (e.g. edge swipe or alert). Resets progress to 0 and does nothing.
  @discardableResult
  public mutating func touchCancelled(at now: TimeInterval) -> [Effect] {
    release(at: now)
  }

  /// Card was cancelled by the user or dismissed. Closes the latch permanently.
  public mutating func cancel() {
    guard !isTerminal else { return }
    phase = .cancelled
  }

  /// Card expired externally (e.g. Mac reported expiry or connection dropped). Closes the latch permanently.
  public mutating func expire() {
    guard !isTerminal else { return }
    phase = .expired
  }
}
