import Cocoa
import SottoCore

/// Watches the keyboard and mouse for the key (`TriggerKey`) and for anything that makes a
/// press of it part of something else.
///
/// It reads key codes only, never what is typed, and it changes one thing: Esc is kept from
/// the app in front while a take is recording, so cancelling a take closes nothing else.
final class KeyTap {
  /// Returns true to keep the event from the app in front. Called on the main thread.
  var onEvent: ((GestureEvent) -> Bool)?

  /// Events Sotto posts itself (a paste, typed text) carry this mark and are not watched.
  static let ownEventMark: Int64 = 0x50_77_07_70

  private static let escapeKey: Int64 = 53
  private static let leftShiftKey: Int64 = 56
  private static let rightShiftKey: Int64 = 60

  /// The key to watch. Changing it forgets the old key's state, so no press is left half done.
  var key = TriggerKey.standard {
    didSet { if key != oldValue { keyIsDown = false } }
  }

  private var tap: CFMachPort?
  private var source: CFRunLoopSource?
  private var keyIsDown = false

  var isRunning: Bool { tap != nil }

  /// Starts watching. Needs Accessibility. False when macOS refuses.
  @discardableResult
  func start() -> Bool {
    if tap != nil { return true }
    let types: [CGEventType] = [.flagsChanged, .keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown]
    let mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << CGEventMask($1.rawValue)) }
    let callback: CGEventTapCallBack = { _, type, event, refcon in
      guard let refcon else { return Unmanaged.passUnretained(event) }
      let me = Unmanaged<KeyTap>.fromOpaque(refcon).takeUnretainedValue()
      return me.handle(type: type, event: event) ? nil : Unmanaged.passUnretained(event)
    }
    guard
      let tap = CGEvent.tapCreate(
        tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: callback,
        userInfo: Unmanaged.passUnretained(self).toOpaque())
    else { return false }
    let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    CGEvent.tapEnable(tap: tap, enable: true)
    self.tap = tap
    self.source = source
    return true
  }

  /// True when the event should not reach the app in front.
  private func handle(type: CGEventType, event: CGEvent) -> Bool {
    switch type {
    case .tapDisabledByTimeout, .tapDisabledByUserInput:
      // macOS switches a slow tap off. Switch it back on, and do not trust a key state we may have missed.
      if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
      if keyIsDown {
        keyIsDown = false
        _ = onEvent?(.otherInput)
      }
      return false
    default:
      break
    }
    if event.getIntegerValueField(.eventSourceUserData) == Self.ownEventMark { return false }

    switch type {
    case .flagsChanged:
      let code = event.getIntegerValueField(.keyboardEventKeycode)
      let flags = event.flags
      guard code == key.keyCode else {
        if code == Self.leftShiftKey || code == Self.rightShiftKey {
          // Shift going down while the key is held turns the press into "land a card".
          // Shift coming up says nothing: either key may be let go first.
          if flags.contains(.maskShift) { _ = onEvent?(keyIsDown ? .shiftDown : .otherInput) }
          return false
        }
        // Another modifier went down or up.
        _ = onEvent?(.otherInput)
        return false
      }
      let down = key.isDown(flags: flags.rawValue)
      guard down != keyIsDown else { return false }
      keyIsDown = down
      if down {
        let others = key.othersHeld(flags: flags.rawValue)
        if flags.contains(.maskShift), !others {
          _ = onEvent?(.shiftKeyDown)
        } else {
          _ = onEvent?(.keyDown(otherModifiers: others || flags.contains(.maskShift)))
        }
      } else {
        _ = onEvent?(.keyUp)
      }
      return false
    case .keyDown:
      if event.getIntegerValueField(.keyboardEventKeycode) == Self.escapeKey {
        return onEvent?(.escape) ?? false
      }
      _ = onEvent?(.otherInput)
      return false
    case .leftMouseDown, .rightMouseDown, .otherMouseDown:
      _ = onEvent?(.otherInput)
      return false
    default:
      return false
    }
  }
}
