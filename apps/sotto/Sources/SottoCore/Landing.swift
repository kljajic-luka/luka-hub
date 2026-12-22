import Foundation

/// The ways a take can reach the cursor, tried in this order (plan: "Landing at the cursor").
public enum InsertMethod: String, Equatable, Sendable, CaseIterable {
  /// Set the selection of the focused field through Accessibility. No clipboard involved.
  case accessibility
  /// Paste from a transient clipboard entry, then put the old clipboard back.
  case paste
  /// Send the text as key events, for fields that block paste.
  case typed
}

/// What Accessibility says about the focused element.
public struct FocusFacts: Equatable, Sendable {
  /// There is a focused element at all.
  public var hasFocus: Bool
  /// Its selected text can be set.
  public var selectionSettable: Bool
  /// Its value can be read, so an insert can be checked afterwards.
  public var valueReadable: Bool
  /// It looks like a place for text: a text field, text area, combo box, web area or terminal.
  public var takesText: Bool

  public init(hasFocus: Bool, selectionSettable: Bool, valueReadable: Bool, takesText: Bool) {
    self.hasFocus = hasFocus
    self.selectionSettable = selectionSettable
    self.valueReadable = valueReadable
    self.takesText = takesText
  }
}

public enum Landing {
  /// The methods worth trying for this focus, in order. Empty means nowhere to type:
  /// keep the take and offer Copy. Sotto never presses Return.
  public static func plan(for focus: FocusFacts) -> [InsertMethod] {
    guard focus.hasFocus, focus.takesText else { return [] }
    // Accessibility counts only when the result can be checked. Some apps accept the call and
    // do nothing, and a second attempt after an unseen success would land the text twice.
    if focus.selectionSettable && focus.valueReadable { return [.accessibility, .paste, .typed] }
    return [.paste, .typed]
  }

  /// Whether an Accessibility insert took, from the field's value before and after.
  public static func accessibilityInsertTook(before: String, after: String, inserted: String) -> Bool {
    before != after && after.contains(inserted)
  }

  /// The same check from character counts, which are cheap to read in a long document.
  /// `selected` is how many characters the insert replaced. Nil when the counts cannot tell
  /// (a selection replaced by text of the same length): compare the values then.
  public static func accessibilityInsertTook(countBefore: Int, countAfter: Int, selected: Int, inserted: Int) -> Bool? {
    let expected = inserted - selected
    if expected == 0 { return nil }
    return countAfter - countBefore == expected
  }

  /// Roles that are never a place to type. Everything else gets a try: web pages and
  /// terminals often show Accessibility a group or nothing where the cursor really is.
  private static let notText: Set<String> = [
    "AXButton", "AXMenuButton", "AXPopUpButton", "AXCheckBox", "AXRadioButton", "AXSlider", "AXImage",
    "AXMenu", "AXMenuItem", "AXMenuBar", "AXMenuBarItem", "AXToolbar", "AXTabGroup", "AXScrollBar",
    "AXList", "AXOutline", "AXTable", "AXRow", "AXCell", "AXColumn", "AXDockItem", "AXDisclosureTriangle",
  ]

  /// Whether the focused element may take text. A password field never does.
  public static func takesText(role: String?, subrole: String?) -> Bool {
    if subrole == "AXSecureTextField" { return false }
    guard let role else { return true }
    return !notText.contains(role)
  }

  /// The text as it should land: trimmed, with a space in front when it follows a word or the
  /// end of a sentence, so two takes in a row do not run together.
  /// - Parameter before: the character just before the cursor, when Accessibility can read it.
  public static func text(_ raw: String, after before: Character?) -> String {
    let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, let before else { return text }
    if before.isWhitespace || before.isNewline { return text }
    if "([{<\"'“‘/\\-–—_@#$".contains(before) { return text }
    if let first = text.first, ".,;:!?)]}".contains(first) { return text }
    return " " + text
  }

  /// Words in a text, for the log.
  public static func wordCount(_ text: String) -> Int {
    text.split(whereSeparator: { $0.isWhitespace }).count
  }
}
