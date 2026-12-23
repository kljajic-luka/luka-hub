import Cocoa
import SottoCore

/// `Sotto --try-card <folder> --land <mode>`: a made-up take that lands in the field in front,
/// to check a build in a native app, a browser and an Electron app without speaking.
///
/// It touches one kind of field only: one whose text starts with `marker`, which the page or
/// the document of the test holds. Any other field ends the test before anything is written.
/// The result is a line of true and false, never text.
final class LandingTry {
  enum Mode: String {
    /// No selection: the result lands at the cursor, and Undo puts his words there.
    case words
    /// The sentence after the marker is selected: the result replaces it, and Undo brings it back.
    case selection
    /// The cursor goes to the start while the run works: nothing may land without the key.
    case moved
    /// Like `words`, and Accessibility is first asked after the take has ended.
    case cold
    /// The focus is on something that tells no cursor and no text, such as a drawing that an
    /// app writes into: the card waits for the key.
    case silent
  }

  static let marker = "Sotto landing test. "

  let mode: Mode
  private(set) var before = ""
  private var element: AXUIElement?

  init?(arguments: [String]) {
    guard let flag = arguments.firstIndex(of: "--land"), flag + 1 < arguments.count, let mode = Mode(rawValue: arguments[flag + 1]) else { return nil }
    self.mode = mode
  }

  private static func text(of element: AXUIElement) -> String? { Inserter.attribute(element, kAXValueAttribute) }

  private func select(_ location: Int, _ length: Int) {
    var range = CFRange(location: location, length: length)
    guard let element, let value = AXValueCreate(.cfRange, &range) else { return }
    AXUIElementSetAttributeValue(element, kAXSelectedTextRangeAttribute as CFString, value)
  }

  /// Chromium shows its fields only after it was asked for them, as `ScreenReader` does.
  func wake() {
    guard let front = NSWorkspace.shared.frontmostApplication else { return }
    let app = AXUIElementCreateApplication(front.processIdentifier)
    for key in ["AXManualAccessibility", "AXEnhancedUserInterface"] { AXUIElementSetAttributeValue(app, key as CFString, kCFBooleanTrue) }
    let _: [AXUIElement]? = Inserter.attribute(app, kAXWindowsAttribute)
  }

  /// Finds the test's own field and puts the cursor where the mode wants it. False for any other field.
  func take() -> Bool {
    guard let found = Inserter.focus().element else { return false }
    if mode == .silent {
      let label: String? = Inserter.attribute(found, kAXDescriptionAttribute) ?? Inserter.attribute(found, kAXTitleAttribute)
      return label.map { $0 + " " } == Self.marker
    }
    guard let text = Self.text(of: found), text.hasPrefix(Self.marker) else { return false }
    element = found
    let start = Self.marker.utf16.count
    let length = text.trimmingCharacters(in: .newlines).utf16.count
    switch mode {
    case .selection: select(start, length - start)
    case .words, .moved: select(length, 0)
    case .cold, .silent: break
    }
    before = text
    return true
  }

  /// What a take over a selection carries, as `ScreenReader` reads it.
  func screen() -> ScreenContext? {
    guard mode == .selection, let element, let selected: String = Inserter.attribute(element, kAXSelectedTextAttribute) else { return nil }
    return ScreenContext(selectedText: selected, process: NSWorkspace.shared.frontmostApplication?.processIdentifier, location: Inserter.selectedRange(element)?.location, elementID: CFHash(element))
  }

  /// Why the field was refused: its role and that it was asked, never what it holds.
  func refusal() -> String {
    let focus = Inserter.focus()
    let role: String? = focus.element.flatMap { Inserter.attribute($0, kAXRoleAttribute) }
    return "refused: not the test's own field (element=\(focus.element != nil) role=\(role ?? "none") text=\(focus.element.flatMap(Self.text(of:)) != nil))"
  }

  func moveAway() { select(0, 0) }

  /// The test's field still has the focus. Somebody who starts to use the Mac during a test
  /// clicks elsewhere, and the key would then write into what he clicked.
  func isInFront() -> Bool {
    guard let element, let front = Inserter.focus().element else { return false }
    return CFEqual(element, front)
  }

  /// The field as it is now, against what the step should have left. Only yes and no.
  func check(_ card: Card?, landed: Bool, undone: Bool) -> String {
    guard let element, let text = Self.text(of: element) else { return "field=tells nothing" }
    let words = card?.text ?? ""
    let result = card?.rewrite ?? ""
    let range = Inserter.selectedRange(element)
    let expected: Bool
    switch (landed, undone) {
    case (_, true) where mode == .selection: expected = text == before && (range?.length ?? 0) == words.utf16.count
    case (_, true): expected = Landing.sameLetters(text, before + words)
    case (true, _) where mode == .selection: expected = Landing.sameLetters(text, Self.marker + result)
    case (true, _) where mode == .moved: expected = Landing.sameLetters(text, result + before)
    case (true, _): expected = Landing.sameLetters(text, before + result)
    default: expected = text == before
    }
    return "asExpected=\(expected) sameAsBefore=\(text == before) characters=\(text.utf16.count) wasCharacters=\(before.utf16.count)"
  }
}
