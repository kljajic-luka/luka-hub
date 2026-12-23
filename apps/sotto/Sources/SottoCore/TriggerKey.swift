import Foundation

/// The one key Sotto listens to. A modifier alone, because it types nothing by itself.
public enum TriggerKey: String, CaseIterable, Equatable, Sendable {
  case leftControl, rightOption, rightCommand

  public static let standard = TriggerKey.leftControl

  public var label: String {
    switch self {
    case .leftControl: return "Left Control"
    case .rightOption: return "Right Option"
    case .rightCommand: return "Right Command"
    }
  }

  /// As macOS draws it in menus. The cue and the card show this.
  public var symbol: String {
    switch self {
    case .leftControl: return "\u{2303}"
    case .rightOption: return "\u{2325}"
    case .rightCommand: return "\u{2318}"
    }
  }

  /// The key's own code in a flags-changed event.
  public var keyCode: Int64 {
    switch self {
    case .leftControl: return 59
    case .rightOption: return 61
    case .rightCommand: return 54
    }
  }

  /// The bit macOS sets while this very key is down, left and right apart.
  private var ownBit: UInt64 {
    switch self {
    case .leftControl: return 0x0001
    case .rightOption: return 0x0040
    case .rightCommand: return 0x0010
    }
  }

  /// The bit for the kind of modifier, whichever side is down.
  private var kindBit: UInt64 {
    switch self {
    case .leftControl: return 0x4_0000
    case .rightOption: return 0x8_0000
    case .rightCommand: return 0x10_0000
    }
  }

  /// Control, Command and Option on both sides. Shift is not here: with Shift the key lands a card.
  private static let everySide: UInt64 = 0x0001 | 0x2000 | 0x0008 | 0x0010 | 0x0020 | 0x0040
  private static let everyKind: UInt64 = 0x4_0000 | 0x8_0000 | 0x10_0000

  public func isDown(flags: UInt64) -> Bool { flags & ownBit != 0 }

  /// Another modifier than Shift is held too, so the press belongs to somebody else's shortcut.
  public func othersHeld(flags: UInt64) -> Bool {
    flags & (Self.everySide & ~ownBit) != 0 || flags & (Self.everyKind & ~kindBit) != 0
  }
}
