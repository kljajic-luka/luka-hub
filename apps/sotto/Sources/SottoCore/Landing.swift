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

// MARK: Landing by itself (ADR 0086 decision 6)

/// Where the cursor is: numbers from Accessibility, and for a take with a direction also the
/// text right around the cursor. Each part an app does not give is nil, and nil is never "the same".
public struct LandingSpot: Equatable, Sendable {
  /// How far around the cursor the text is read, in UTF-16 units on each side.
  public static let reach = 120

  public var target: InsertionTarget
  /// Characters in the whole field.
  public var count: Int?
  /// The selection with a little text before and after it. Kept in memory while the card is
  /// open, never written down and never sent. A plain take does not read it.
  public var around: String?
  /// The selection can be set. Undo needs that, so nothing lands by itself without it.
  public var canSelect: Bool

  public init(target: InsertionTarget, count: Int?, around: String? = nil, canSelect: Bool = false) {
    self.target = target
    self.count = count
    self.around = around
    self.canSelect = canSelect
  }

  /// The app told which field it is, where the cursor is in it and how long the field is.
  public var knowsTheCursor: Bool {
    guard target.field != nil, let location = target.location, let length = target.length, let count else { return false }
    return location >= 0 && length >= 0 && location + length <= count
  }

  func samePlace(as other: LandingSpot) -> Bool {
    knowsTheCursor && other.knowsTheCursor && target == other.target && count == other.count
  }
}

/// When a key and a mouse button last went down, and a modifier last changed, on the app's
/// clock. It comes from macOS and not from the app in front, so it also holds where
/// Accessibility is a moment behind.
public struct HandTimes: Equatable, Sendable {
  public var key: TimeInterval
  public var click: TimeInterval
  /// Sotto's own key is one, so this also tells of another take or a landing by the key.
  public var modifier: TimeInterval

  public init(key: TimeInterval, click: TimeInterval, modifier: TimeInterval) {
    self.key = key
    self.click = click
    self.modifier = modifier
  }
}

/// A result as it stands in the field, and what Undo writes in its place.
public struct LandedText: Equatable, Sendable {
  public let process: Int32
  public let field: UInt
  public let start: Int
  /// As the field shows it: a one-line field may have taken the line breaks out.
  public let text: String
  /// Characters in the field right after the landing.
  public let count: Int
  /// His own words, or the old selection. Empty when he said nothing but the direction.
  public let original: String
  /// The original was selected before, so Undo selects it again.
  public let wasSelected: Bool

  public var length: Int { text.utf16.count }

  public init(process: Int32, field: UInt, start: Int, text: String, count: Int, original: String, wasSelected: Bool) {
    self.process = process
    self.field = field
    self.start = start
    self.text = text
    self.count = count
    self.original = original
    self.wasSelected = wasSelected
  }
}

/// What the field says after an insert.
public enum Took: Equatable, Sendable {
  case landed(LandedText)
  /// The field is as it was: the app did not take the text.
  case nothing
  /// Something changed and the text is not found where it should be. No Undo then.
  case unknown
}

public enum UndoVerdict: Equatable, Sendable {
  case putBack
  /// Another field or app is in front. The card keeps its Undo.
  case elsewhere
  /// The field is not as the landing left it. Nothing is replaced.
  case changed
}

extension Landing {
  /// A tap ends a hands-free take when the key goes down, and it comes up a moment later.
  public static let keyComesUp: TimeInterval = 0.5

  /// The place a take ended on, or nil when it cannot be told.
  ///
  /// Two readings: numbers only when the key came up, and the text around the cursor when the
  /// card opens. Both have to show the same place with no key and no click between them. A
  /// Chromium app gives nothing until it was asked once. Then the second reading counts alone,
  /// and only when his hands did nothing at all in between.
  public static func placeOfTake(atRelease: LandingSpot?, releasedAt: TimeInterval, atCard: LandingSpot?, hands: HandTimes) -> LandingSpot? {
    guard let atRelease, let atCard, atCard.knowsTheCursor, atCard.around != nil else { return nil }
    guard atRelease.target.process == atCard.target.process, hands.key < releasedAt, hands.click < releasedAt else { return nil }
    if atRelease.knowsTheCursor { return atRelease.samePlace(as: atCard) ? atCard : nil }
    return hands.modifier < releasedAt + keyComesUp ? atCard : nil
  }

  /// Whether the cursor is where the take ended and the text there is untouched. Every fact has
  /// to be known and equal: one that is missing means no, and the card waits for the key.
  public static func cursorStayed(from ended: LandingSpot?, releasedAt: TimeInterval?, to spot: LandingSpot?, hands: HandTimes) -> Bool {
    guard let ended, let releasedAt, let spot, ended.samePlace(as: spot) else { return false }
    // The numbers alone miss a word that was typed over by one of the same length.
    guard let before = ended.around, let around = spot.around, before.utf16.elementsEqual(around.utf16) else { return false }
    guard spot.canSelect else { return false }
    // He typed since, even if the cursor is back in the same place.
    guard hands.key < releasedAt else { return false }
    // He clicked since. A chat app can keep one message box for every conversation, and two
    // empty boxes look the same from here. A click on Sotto's own card counts too: macOS tells
    // only when the last one was, not what else he clicked before it.
    return hands.click < releasedAt
  }

  /// What became of `text` after it was inserted at `before`.
  /// - Parameter read: the field's text at a start and a length, in UTF-16 units.
  public static func took(_ text: String, from before: LandingSpot, to after: LandingSpot?, original: String, wasSelected: Bool, read: (Int, Int) -> String?) -> Took {
    guard let after, before.knowsTheCursor, after.knowsTheCursor, let field = after.target.field, field == before.target.field, after.target.process == before.target.process,
      let start = before.target.location, let cursor = after.target.location, let count = after.count
    else { return .unknown }
    guard !after.samePlace(as: before) else { return .nothing }
    func landed(_ standing: String) -> Took {
      .landed(LandedText(process: after.target.process, field: field, start: start, text: standing, count: count, original: original, wasSelected: wasSelected))
    }
    if let standing = read(start, text.utf16.count), standing.utf16.elementsEqual(text.utf16) { return landed(standing) }
    // A field that takes no line breaks holds a shorter text: from the start up to the cursor.
    if after.target.length == 0, cursor > start, let standing = read(start, cursor - start), sameLetters(standing, text) { return landed(standing) }
    return .unknown
  }

  /// Whether Undo may replace what landed. Only when the field is exactly as the landing left
  /// it: the same field, as long as then, and the same text in that place.
  public static func undo(_ landed: LandedText, now spot: LandingSpot?, standing: String?) -> UndoVerdict {
    guard let spot, let field = spot.target.field, field == landed.field, spot.target.process == landed.process else { return .elsewhere }
    guard spot.count == landed.count, let standing, standing.utf16.elementsEqual(landed.text.utf16) else { return .changed }
    return .putBack
  }

  /// The same text apart from spaces and line breaks.
  public static func sameLetters(_ one: String, _ other: String) -> Bool {
    one.filter { !$0.isWhitespace } == other.filter { !$0.isWhitespace }
  }
}
