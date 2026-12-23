import ApplicationServices
import Cocoa
import SottoCore

/// Where the text would go right now, as far as Accessibility can tell.
struct FocusTarget {
  var element: AXUIElement?
  var insertionTarget: InsertionTarget?
  var facts: FocusFacts
  /// The character just before the cursor, when it can be read.
  var before: Character?
  /// Where the cursor is on screen, in AppKit coordinates (origin at the bottom left).
  var caret: CGRect?
  var appName: String?
  var screen: NSScreen?
}

/// Lands text at the cursor: through Accessibility where the result can be checked, else by a
/// paste that puts the old clipboard back, else as typed characters (plan: "Landing at the cursor").
/// It never presses Return, never clicks and never sends anything.
enum Inserter {
  static func attribute<T>(_ element: AXUIElement, _ name: String) -> T? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value as? T
  }

  private static func settable(_ element: AXUIElement, _ name: String) -> Bool {
    var result: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(element, name as CFString, &result) == .success && result.boolValue
  }

  static func selectedRange(_ element: AXUIElement, _ name: String = kAXSelectedTextRangeAttribute) -> CFRange? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success, let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var range = CFRange()
    return AXValueGetValue(value as! AXValue, .cfRange, &range) ? range : nil
  }

  static func parameterized(_ element: AXUIElement, _ name: String, _ range: CFRange) -> CFTypeRef? {
    var range = range
    guard let parameter = AXValueCreate(.cfRange, &range) else { return nil }
    var value: CFTypeRef?
    guard AXUIElementCopyParameterizedAttributeValue(element, name as CFString, parameter, &value) == .success else { return nil }
    return value
  }

  private static func characterCount(_ element: AXUIElement) -> Int? {
    if let count: NSNumber = attribute(element, kAXNumberOfCharactersAttribute) { return count.intValue }
    if let value: String = attribute(element, kAXValueAttribute) { return (value as NSString).length }
    return nil
  }

  /// Screen rectangles from Accessibility have their origin at the top left of the main display.
  private static func toAppKit(_ rect: CGRect) -> CGRect {
    guard let main = NSScreen.screens.first else { return rect }
    return CGRect(x: rect.minX, y: main.frame.maxY - rect.maxY, width: rect.width, height: rect.height)
  }

  private static func caret(of element: AXUIElement, at range: CFRange) -> CGRect? {
    // Some apps give no rectangle for an empty range: ask for the character before the cursor too.
    let candidates = [range, CFRange(location: max(0, range.location - 1), length: 1)]
    for (index, candidate) in candidates.enumerated() {
      guard let value = parameterized(element, kAXBoundsForRangeParameterizedAttribute, candidate), CFGetTypeID(value) == AXValueGetTypeID() else { continue }
      var rect = CGRect.zero
      guard AXValueGetValue(value as! AXValue, .cgRect, &rect), rect.height > 1, rect.origin != .zero || rect.width > 0 else { continue }
      var appKit = toAppKit(rect)
      if index == 1 {
        // The cursor sits after that character.
        appKit.origin.x = appKit.maxX
        appKit.size.width = 1
      }
      return appKit
    }
    return nil
  }

  /// What is focused right now. Cheap enough to ask when the cue appears and again before landing.
  static func focus() -> FocusTarget {
    let front = NSWorkspace.shared.frontmostApplication
    let screen = NSScreen.main
    var target = FocusTarget(element: nil, facts: FocusFacts(hasFocus: front != nil, selectionSettable: false, valueReadable: false, takesText: front != nil), before: nil, caret: nil, appName: front?.localizedName, screen: screen)
    if let front {
      target.insertionTarget = InsertionTarget(process: front.processIdentifier, field: nil, location: nil, length: nil)
    }
    let system = AXUIElementCreateSystemWide()
    // Without this the first question waits out the system's own limit, several seconds, when
    // the app in front is busy.
    AXUIElementSetMessagingTimeout(system, 0.25)
    guard let element: AXUIElement = attribute(system, kAXFocusedUIElementAttribute) else {
      // No focused element: common in web views. A paste may still land, unless nothing can take it.
      if front?.bundleIdentifier == "com.apple.finder" { target.facts.takesText = false }
      return target
    }
    AXUIElementSetMessagingTimeout(element, 0.25)
    let role: String? = attribute(element, kAXRoleAttribute)
    let subrole: String? = attribute(element, kAXSubroleAttribute)
    guard role != nil, subrole != "AXSecureTextField", ScreenReader.safe(element) else {
      target.facts.takesText = false
      return target
    }
    let range = selectedRange(element)
    target.element = element
    if let front {
      target.insertionTarget = InsertionTarget(process: front.processIdentifier, field: CFHash(element), location: range?.location, length: range?.length)
    }
    target.facts = FocusFacts(
      hasFocus: true,
      selectionSettable: settable(element, kAXSelectedTextAttribute) && range != nil,
      valueReadable: range?.length == 0 ? characterCount(element) != nil : (attribute(element, kAXNumberOfCharactersAttribute) as NSNumber?) != nil,
      takesText: Landing.takesText(role: role, subrole: subrole)
    )
    if let range {
      if range.length == 0, range.location > 0, let value = parameterized(element, kAXStringForRangeParameterizedAttribute, CFRange(location: range.location - 1, length: 1)) as? String {
        target.before = value.last
      }
      target.caret = caret(of: element, at: range)
    }
    if let caret = target.caret {
      target.screen = NSScreen.screens.first { $0.frame.insetBy(dx: -2, dy: -2).contains(CGPoint(x: caret.midX, y: caret.midY)) } ?? screen
    }
    return target
  }

  /// Lands `text` and says how, or nil when no way worked.
  static func insert(_ text: String, into target: FocusTarget) -> InsertMethod? {
    for method in Landing.plan(for: target.facts) {
      switch method {
      case .accessibility:
        if let element = target.element, insertThroughAccessibility(text, into: element) { return .accessibility }
      case .paste:
        if paste(text) { return .paste }
      case .typed:
        if type(text) { return .typed }
      }
    }
    return nil
  }

  // MARK: Landing by itself, and its Undo (ADR 0086 decision 6)

  /// Where the cursor is in the focused field. `around` also reads the text next to it, for a
  /// take with a direction only. With `like`, another field than that one has no identity here:
  /// two elements can share a hash, so the element itself has to be equal.
  static func spot(of focus: FocusTarget, around: Bool = false, like: AXUIElement? = nil) -> LandingSpot? {
    guard var target = focus.insertionTarget, focus.facts.takesText else { return nil }
    guard let element = focus.element else { return LandingSpot(target: target, count: nil) }
    if let like, !CFEqual(like, element) {
      target = InsertionTarget(process: target.process, field: nil, location: target.location, length: target.length)
    }
    let count = characterCount(element)
    var text: String?
    if around, let count, let location = target.location, let length = target.length, length <= ScreenContext.limit {
      let start = max(0, location - LandingSpot.reach)
      text = string(in: element, start, min(count, location + length + LandingSpot.reach) - start)
    }
    return LandingSpot(target: target, count: count, around: text, canSelect: settable(element, kAXSelectedTextRangeAttribute))
  }

  /// When he last pressed a key or clicked. Of the keys only what the hardware sent counts, so
  /// Sotto's own paste is not his typing, and a modifier alone (Sotto's key) is told apart. Sotto
  /// never clicks, so a click counts also when mouse software or a remote screen sent it.
  static func hands(at now: TimeInterval) -> HandTimes {
    func last(_ type: CGEventType, in state: CGEventSourceStateID = .hidSystemState) -> TimeInterval { now - CGEventSource.secondsSinceLastEventType(state, eventType: type) }
    let clicks: [CGEventType] = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
    let click = clicks.flatMap { [last($0), last($0, in: .combinedSessionState)] }.max()
    return HandTimes(key: last(.keyDown), click: click ?? now, modifier: last(.flagsChanged))
  }

  /// The field's text at a place. Empty for an empty place, nil when the app does not say.
  private static func string(in element: AXUIElement, _ start: Int, _ length: Int) -> String? {
    guard start >= 0, length >= 0 else { return nil }
    if length == 0 { return "" }
    return parameterized(element, kAXStringForRangeParameterizedAttribute, CFRange(location: start, length: length)) as? String
  }

  /// Asks again every 50 ms until `answer` gives something or the time is over. The first time
  /// is at once: a native field answers without a wait, a web page a moment later.
  private static func ask<T>(for seconds: TimeInterval, _ answer: @escaping () -> T?, then done: @escaping (T?) -> Void) {
    let deadline = ProcessInfo.processInfo.systemUptime + seconds
    func again() {
      if let found = answer() { return done(found) }
      guard ProcessInfo.processInfo.systemUptime < deadline else { return done(nil) }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: again)
    }
    again()
  }

  /// Reads back whether `text` is in the field, after it was inserted at `before`.
  static func confirm(_ text: String, from before: LandingSpot, in element: AXUIElement, original: String, wasSelected: Bool, then done: @escaping (Took) -> Void) {
    func look() -> Took {
      Landing.took(text, from: before, to: spot(of: focus(), like: element), original: original, wasSelected: wasSelected) { string(in: element, $0, $1) }
    }
    ask(for: 1.2, { () -> Took? in
      if case .landed(let landed) = look() { return .landed(landed) }
      return nil
    }, then: { done($0 ?? look()) })
  }

  private static func select(_ start: Int, _ length: Int, in element: AXUIElement) {
    var range = CFRange(location: start, length: length)
    guard let value = AXValueCreate(.cfRange, &range) else { return }
    AXUIElementSetAttributeValue(element, kAXSelectedTextRangeAttribute as CFString, value)
  }

  /// Undo: selects what landed, checks that exactly that is selected, and writes the original
  /// over it. Anything that does not match leaves the field alone.
  static func putBack(_ landed: LandedText, in element: AXUIElement, then done: @escaping (UndoVerdict) -> Void) {
    let now = spot(of: focus(), like: element)
    let verdict = Landing.undo(landed, now: now, standing: string(in: element, landed.start, landed.length))
    guard verdict == .putBack else { return done(verdict) }
    select(landed.start, landed.length, in: element)
    ask(for: 0.6, { () -> FocusTarget? in
      let focus = focus()
      guard let spot = spot(of: focus, like: element), spot.target.field == landed.field, spot.target.location == landed.start, spot.target.length == landed.length,
        let selected: String = attribute(element, kAXSelectedTextAttribute), Landing.sameLetters(selected, landed.text)
      else { return nil }
      return focus
    }, then: { focus in
      guard let focus else {
        // The app did not take the selection: the cursor goes back to where he had it.
        if let at = now?.target.location { select(at, now?.target.length ?? 0, in: element) }
        return done(.changed)
      }
      guard landed.original.isEmpty ? erase(in: element) : insert(landed.original, into: focus) != nil else { return done(.changed) }
      guard landed.wasSelected else { return done(.putBack) }
      let length = landed.original.utf16.count
      ask(for: 0.6, { string(in: element, landed.start, length) == landed.original && characterCount(element) == landed.count - landed.length + length ? true : nil }, then: { back in
        if back == true { select(landed.start, length, in: element) }
        done(.putBack)
      })
    })
  }

  /// Takes the selected text out: he said only the direction, so nothing was there before.
  private static func erase(in element: AXUIElement) -> Bool {
    if settable(element, kAXSelectedTextAttribute), insertThroughAccessibility("", into: element) { return true }
    return post(key: 51, flags: [])
  }

  private static func insertThroughAccessibility(_ text: String, into element: AXUIElement) -> Bool {
    guard let before = characterCount(element), let range = selectedRange(element) else { return false }
    let valueBefore: String? = range.length == (text as NSString).length ? attribute(element, kAXValueAttribute) : nil
    guard AXUIElementSetAttributeValue(element, kAXSelectedTextAttribute as CFString, text as CFString) == .success else { return false }
    guard let after = characterCount(element) else { return false }
    if let took = Landing.accessibilityInsertTook(countBefore: before, countAfter: after, selected: range.length, inserted: (text as NSString).length) {
      return took
    }
    guard let valueBefore, let valueAfter: String = attribute(element, kAXValueAttribute) else { return false }
    return Landing.accessibilityInsertTook(before: valueBefore, after: valueAfter, inserted: text)
  }

  private static func post(key: CGKeyCode, flags: CGEventFlags, unicode: String? = nil) -> Bool {
    let source = CGEventSource(stateID: .combinedSessionState)
    guard let down = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: true), let up = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: false) else { return false }
    for event in [down, up] {
      event.flags = flags
      event.setIntegerValueField(.eventSourceUserData, value: KeyTap.ownEventMark)
      if let unicode {
        let units = Array(unicode.utf16)
        event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
      }
      event.post(tap: .cgSessionEventTap)
    }
    return true
  }

  /// Marks a clipboard entry as passing through, so clipboard managers leave it out of their history.
  private static let transientTypes = ["org.nspasteboard.TransientType", "org.nspasteboard.AutoGeneratedType"].map { NSPasteboard.PasteboardType($0) }

  /// What was on the clipboard before Sotto's pastes, while a restore is still to come, and
  /// the change count Sotto left it at. Main thread only.
  private static var held: (items: [[NSPasteboard.PasteboardType: Data]], ours: Int)?

  private static func paste(_ text: String) -> Bool {
    let board = NSPasteboard.general
    // Two cards landed in a row: the clipboard still holds the first card's text. What is
    // saved for the restore is what was there before both, or his copy would be lost and the
    // card's text left on the clipboard.
    let saved: [[NSPasteboard.PasteboardType: Data]]
    if let held, held.ours == board.changeCount {
      saved = held.items
    } else {
      saved = (board.pasteboardItems ?? []).map { item in
        var kept: [NSPasteboard.PasteboardType: Data] = [:]
        for type in item.types { if let data = item.data(forType: type) { kept[type] = data } }
        return kept
      }
    }
    board.clearContents()
    guard board.setString(text, forType: .string) else { return false }
    for type in transientTypes { board.setData(Data(), forType: type) }
    let ours = board.changeCount
    held = (saved, ours)
    // Command+V, with exactly that modifier whatever is physically held.
    guard post(key: 9, flags: .maskCommand) else { return false }
    // The app reads the clipboard a moment after the keystroke. Putting the old content back
    // too early pastes the old content, so wait, and leave it alone if something new was copied.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
      // A later paste took the restore over, or something new was copied.
      guard board.changeCount == ours else { return }
      held = nil
      board.clearContents()
      let items = saved.map { kept -> NSPasteboardItem in
        let item = NSPasteboardItem()
        for (type, data) in kept { item.setData(data, forType: type) }
        return item
      }
      if !items.isEmpty { board.writeObjects(items) }
    }
    return true
  }

  private static func type(_ text: String) -> Bool {
    // Return is never sent: a line break in the text becomes a space.
    let flat = text.replacingOccurrences(of: "\r\n", with: " ").replacingOccurrences(of: "\n", with: " ")
    let units = Array(flat.utf16)
    var at = 0
    while at < units.count {
      var end = min(at + 16, units.count)
      // Do not cut a character that takes two units in half.
      if end < units.count, UTF16.isLeadSurrogate(units[end - 1]) { end -= 1 }
      guard post(key: 0, flags: [], unicode: String(utf16CodeUnits: Array(units[at..<end]), count: end - at)) else { return false }
      at = end
      usleep(4000)
    }
    return true
  }

  /// Copy, for a take that had nowhere to type and for Recent takes.
  static func copy(_ text: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(text, forType: .string)
  }
}
