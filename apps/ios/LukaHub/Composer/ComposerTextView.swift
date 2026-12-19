import SwiftUI
import UIKit

/// The composer's text field: a `UITextView`, because the Return rules need what SwiftUI's
/// `TextField` doesn't expose (marked text from an input method, dictation, a held Shift).
struct ComposerTextView: UIViewRepresentable {
  @ObservedObject var model: ComposerModel
  let placeholder: String

  static let minHeight: CGFloat = 44
  /// About six lines at the current text size; longer text scrolls inside the field (F68).
  @MainActor static func maxHeight(for view: UITextView) -> CGFloat {
    let line = (view.font ?? .preferredFont(forTextStyle: .body)).lineHeight
    let screen = view.window?.windowScene?.screen.bounds.height ?? view.window?.bounds.height ?? 844
    return ComposerLogic.fieldMaxHeight(lineHeight: line, screenHeight: screen)
  }

  func makeCoordinator() -> Coordinator { Coordinator(model: model) }

  func makeUIView(context: Context) -> ComposerUITextView {
    let view = ComposerUITextView()
    view.delegate = context.coordinator
    view.backgroundColor = .clear
    view.font = .preferredFont(forTextStyle: .body)
    view.adjustsFontForContentSizeCategory = true
    view.textColor = .label
    view.tintColor = UIColor(named: "HubAccent") ?? .tintColor
    view.textContainerInset = UIEdgeInsets(top: 11, left: 0, bottom: 11, right: 0)
    view.textContainer.lineFragmentPadding = 0
    view.isScrollEnabled = false
    view.showsVerticalScrollIndicator = false
    view.returnKeyType = .send
    view.enablesReturnKeyAutomatically = true
    view.keyboardDismissMode = .interactive
    view.accessibilityIdentifier = "composer-field"
    view.accessibilityLabel = "Message"
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    view.placeholderLabel.text = placeholder
    view.text = model.text
    view.refreshPlaceholder()
    model.textView = view
    view.model = model
    return view
  }

  func updateUIView(_ view: ComposerUITextView, context: Context) {
    // A route change ends composition for the old editor; never commit its marked word
    // to the newly selected thread. On the same route, an IME owns its marked range.
    if context.coordinator.key != model.state.key {
      view.unmarkText()
      // Lent to a card's answer: the draft's caret waits for the bar to come back.
      if let held = ComposerLogic.holdSelection(leaving: context.coordinator.key, for: model.state.key,
                                                text: view.text ?? "", range: view.selectedRange) {
        context.coordinator.heldSelection = held
      }
      context.coordinator.key = model.state.key
    }
    if view.placeholderLabel.text != placeholder { view.placeholderLabel.text = placeholder }
    let spoken = model.state.label.isEmpty ? "Message" : model.state.label
    if view.accessibilityLabel != spoken { view.accessibilityLabel = spoken }
    // Only a change from the page replaces what is in the field; typing never round-trips.
    // While Tidy up streams the field shows the stream; its end puts `model.text` in.
    if !view.isTidying, view.markedTextRange == nil, context.coordinator.appliedRevision != model.textRevision {
      context.coordinator.appliedRevision = model.textRevision
      let restored = ComposerLogic.restoredSelection(context.coordinator.heldSelection, key: model.state.key, text: model.text)
      if restored != nil || context.coordinator.heldSelection?.key == model.state.key { context.coordinator.heldSelection = nil }
      if view.text != model.text {
        view.text = model.text
        view.selectedRange = restored ?? NSRange(location: (model.text as NSString).length, length: 0)
        view.refreshPlaceholder()
        view.invalidateIntrinsicContentSize()
      }
    }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: ComposerUITextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width > 0, width.isFinite else { return nil }
    let fitting = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
    // From Tidy up's press until its row closes the bar holds its height, so nothing moves
    // when the text lands or he looks at the original. While the words stream only the cleaned
    // ones can make it taller: his dimmed words after them may run past the bottom edge.
    let natural = max(Self.minHeight, ceil(fitting))
    let held = uiView.tidyHeight
    let height = min(Self.maxHeight(for: uiView), uiView.isTidying ? max(Self.minHeight, held) : max(natural, held))
    // A bar that is shorter than its text scrolls: at its limit, and while it holds its height.
    let scrolls = fitting > height + 0.5
    if uiView.isScrollEnabled != scrolls { uiView.isScrollEnabled = scrolls }
    return CGSize(width: width, height: height)
  }

  @MainActor
  final class Coordinator: NSObject, UITextViewDelegate {
    let model: ComposerModel
    var appliedRevision = 0
    var key: String
    var heldSelection: ComposerLogic.HeldSelection?

    init(model: ComposerModel) {
      self.model = model
      key = model.state.key
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
      if model.isTidying {
        // Read only while the words stream, but still the first responder: the keyboard stays.
        // Return sends his own text: Send never waits for Tidy up.
        if text == "\n", let view = textView as? ComposerUITextView, textView.markedTextRange == nil,
           textView.textInputMode?.primaryLanguage != "dictation", !view.newlineModifierDown, !view.insertingMenuNewline {
          model.submit(steer: view.steerModifierDown)
        }
        return false
      }
      guard text == "\n", let view = textView as? ComposerUITextView else { return true }
      let action = ComposerLogic.onReturn(
        text: textView.text ?? "",
        composing: textView.markedTextRange != nil,
        dictating: textView.textInputMode?.primaryLanguage == "dictation",
        shift: view.newlineModifierDown || view.insertingMenuNewline,
        state: model.state
      )
      switch action {
      case .submit:
        model.submit(steer: view.steerModifierDown)
        return false
      case .nothing:
        return false
      case .newline, .system:
        return true
      }
    }

    func textViewDidChange(_ textView: UITextView) {
      guard key == model.state.key, appliedRevision == model.textRevision, !model.isTidying else { return }
      (textView as? ComposerUITextView)?.refreshPlaceholder()
      textView.invalidateIntrinsicContentSize()
      // Marked text is an input method's unfinished word: the page gets the text once it is committed.
      if textView.markedTextRange == nil { model.userTyped(textView.text ?? "") }
    }

    func textViewDidBeginEditing(_ textView: UITextView) {
      model.setFocused(true)
    }

    func textViewShouldEndEditing(_ textView: UITextView) -> Bool {
      model.mayEndEditing
    }

    func textViewDidEndEditing(_ textView: UITextView) {
      if key == model.state.key, appliedRevision == model.textRevision, textView.markedTextRange == nil {
        model.userTyped(textView.text ?? "")
      }
      model.setFocused(false)
    }
  }
}

/// Adds the placeholder and remembers whether Shift or Option is held on a hardware keyboard.
final class ComposerUITextView: UITextView {
  let placeholderLabel = UILabel()
  /// Pictures on the pasteboard go to the page as tiles (F61 A). Read only inside Paste itself.
  weak var model: ComposerModel?
  private(set) var newlineModifierDown = false
  private(set) var steerModifierDown = false
  private(set) var insertingMenuNewline = false
  func insertMenuNewline() {
    insertingMenuNewline = true
    defer { insertingMenuNewline = false }
    insertText("\n")
  }

  override init(frame: CGRect, textContainer: NSTextContainer?) {
    super.init(frame: frame, textContainer: textContainer)
    placeholderLabel.font = .preferredFont(forTextStyle: .body)
    placeholderLabel.adjustsFontForContentSizeCategory = true
    // The page's quiet text (`--color-fg-3`), a step brighter in dark: the system's placeholder
    // grey measured about 2:1 on the bar's glass (F70 A), and fg-3 itself 4.4:1 in dark where the
    // glass lifts a lighter card behind it. This one reads at 4.5:1 or more in both themes.
    // Increase Contrast takes it a step further toward the text colour.
    placeholderLabel.textColor = UIColor { traits in
      switch (traits.userInterfaceStyle == .dark, traits.accessibilityContrast == .high) {
      case (true, false): UIColor(red: 0.66, green: 0.66, blue: 0.69, alpha: 1)
      case (true, true): UIColor(red: 0.80, green: 0.80, blue: 0.82, alpha: 1)
      case (false, false): UIColor(red: 0.385, green: 0.386, blue: 0.416, alpha: 1)
      case (false, true): UIColor(red: 0.24, green: 0.24, blue: 0.26, alpha: 1)
      }
    }
    placeholderLabel.numberOfLines = 1
    placeholderLabel.lineBreakMode = .byTruncatingTail
    placeholderLabel.isAccessibilityElement = false
    addSubview(placeholderLabel)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  // MARK: Paste (iPhone audit F61 A)

  /// Paste is offered for a copied picture too, where the page takes files. `hasImages` reads
  /// only the pasteboard's types, never its contents, so it shows no paste banner.
  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(paste(_:)), !isTidying, model?.acceptsPastedFiles == true, UIPasteboard.general.hasImages {
      return true
    }
    return super.canPerformAction(action, withSender: sender)
  }

  override func paste(_ sender: Any?) {
    let board = UIPasteboard.general
    guard !isTidying, model?.acceptsPastedFiles == true, board.hasImages else { return super.paste(sender) }
    let images = board.images ?? []
    // Words copied with the picture still go into the field; the picture becomes a tile.
    if board.hasStrings { super.paste(sender) }
    model?.pasteImages(images)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let inset = textContainerInset
    let height = placeholderLabel.font.lineHeight
    placeholderLabel.frame = CGRect(x: inset.left, y: inset.top, width: max(0, bounds.width - inset.left - inset.right), height: height)
    // A field that starts to scroll goes to its caret, which is hidden at the end of the text
    // while Tidy up streams: the place where the words arrive stays instead.
    if isTidying, isScrollEnabled, !isDragging, !isDecelerating, abs(contentOffset.y - tidyScroll) > 0.5 {
      contentOffset = CGPoint(x: 0, y: tidyScroll)
    }
  }

  // MARK: Tidy up (ADR 0061)

  /// True while the field shows the stream instead of the draft.
  private(set) var isTidying = false
  /// The height the bar holds from the press until the frame row closes; 0 otherwise. It
  /// grows when the cleaned words need another line.
  private(set) var tidyHeight: CGFloat = 0
  private var tidySelection = NSRange(location: 0, length: 0)
  private var tidyOffset = CGPoint.zero
  /// Where the field is scrolled to while the words stream.
  private var tidyScroll: CGFloat = 0
  private var tidyTint: UIColor?
  private static let pendingInk = UIColor(HubPalette.inkTertiary)

  /// His text dims and the caret hides. The field stays the first responder.
  func beginTidy() {
    guard !isTidying else { return }
    if markedTextRange != nil { unmarkText() }
    isTidying = true
    tidyHeight = bounds.height
    tidySelection = selectedRange
    tidyOffset = contentOffset
    tidyScroll = contentOffset.y
    tidyTint = tintColor
    tintColor = .clear
    paintTidy(settled: 0)
  }

  /// The words so far, then the rest of his own text dimmed. Only the part that changed is
  /// replaced in the text storage: setting `text` would lay the whole field out again, move the
  /// caret and flash on every batch.
  func showTidy(_ next: String, settled: Int) {
    guard isTidying else { return }
    let edit = ComposerLogic.smallestEdit(from: textStorage.string, to: next)
    UIView.performWithoutAnimation {
      textStorage.beginEditing()
      if edit.range.length > 0 || !edit.text.isEmpty {
        textStorage.replaceCharacters(in: edit.range, with: edit.text)
      }
      paintTidy(settled: settled)
      textStorage.endEditing()
      growTidy(settled: settled)
      followTidy(settled: settled)
    }
    // VoiceOver, and the simulator tests, read what the field shows now.
    accessibilityValue = textStorage.string
  }

  /// The draft is back in the field: the tidied text with the caret at its end, where the
  /// words stopped, or his own text with the caret and the place it had at the press. The bar
  /// keeps its height until `releaseTidy`.
  func endTidy(_ draft: String, landed: Bool) {
    guard isTidying else { return }
    isTidying = false
    UIView.performWithoutAnimation {
      let offset = landed ? contentOffset : tidyOffset
      // The same small edit as while streaming: setting `text` lays everything out again.
      let edit = ComposerLogic.smallestEdit(from: textStorage.string, to: draft)
      if edit.range.length > 0 || !edit.text.isEmpty {
        textStorage.replaceCharacters(in: edit.range, with: edit.text)
      }
      textColor = .label
      let length = (draft as NSString).length
      let back = NSRange(location: min(tidySelection.location, length), length: 0)
      selectedRange = landed ? NSRange(location: length, length: 0)
        : NSMaxRange(tidySelection) <= length ? tidySelection : back
      tintColor = tidyTint
      if isScrollEnabled {
        layoutIfNeeded()
        contentOffset = CGPoint(x: 0, y: max(0, min(offset.y, contentSize.height - bounds.height)))
      }
      refreshPlaceholder()
      invalidateIntrinsicContentSize()
    }
  }

  /// The frame row closed: the bar sizes to its text again.
  func releaseTidy() {
    guard !isTidying, tidyHeight > 0 else { return }
    tidyHeight = 0
    invalidateIntrinsicContentSize()
  }

  private func paintTidy(settled: Int) {
    let length = textStorage.length
    let split = max(0, min(settled, length))
    var base: [NSAttributedString.Key: Any] = [:]
    if let font { base[.font] = font }
    if split > 0 {
      textStorage.addAttributes(base.merging([.foregroundColor: UIColor.label]) { $1 }, range: NSRange(location: 0, length: split))
    }
    if split < length {
      textStorage.addAttributes(base.merging([.foregroundColor: Self.pendingInk]) { $1 }, range: NSRange(location: split, length: length - split))
    }
  }

  /// The bottom of the line the cleaned words have reached, in the field's own coordinates.
  /// Read from the layout itself, so it is the height the field will ask for with that text.
  private func tidyFront(settled: Int) -> CGFloat? {
    let string = textStorage.string as NSString
    var end = min(settled, string.length)
    while end > 0, let scalar = Unicode.Scalar(string.character(at: end - 1)), CharacterSet.whitespacesAndNewlines.contains(scalar) {
      end -= 1
    }
    guard end > 0 else { return nil }
    if let bottom = lineBottom(ofCharacter: end - 1) { return bottom }
    // A field that does not scroll lays out only what fits in it: the line may be below its
    // edge. As a scrolling field it lays out all of its text; the next layout pass decides
    // again whether it scrolls.
    guard !isScrollEnabled else { return nil }
    isScrollEnabled = true
    layoutIfNeeded()
    return lineBottom(ofCharacter: end - 1)
  }

  private func lineBottom(ofCharacter index: Int) -> CGFloat? {
    guard let layout = textLayoutManager, let content = layout.textContentManager,
          let at = content.location(layout.documentRange.location, offsetBy: index) else { return nil }
    var paragraph: NSTextLayoutFragment?
    layout.enumerateTextLayoutFragments(from: at, options: [.ensuresLayout]) { fragment in
      paragraph = fragment
      return false
    }
    guard let paragraph else { return nil }
    let inParagraph = content.offset(from: paragraph.rangeInElement.location, to: at)
    guard let line = paragraph.textLineFragments.first(where: { NSLocationInRange(inParagraph, $0.characterRange) }) else { return nil }
    return textContainerInset.top + paragraph.layoutFragmentFrame.minY + line.typographicBounds.maxY
  }

  /// The bar grows only for the cleaned words, a line at a time as they reach it, the way it
  /// grows while he types.
  private func growTidy(settled: Int) {
    guard let bottom = tidyFront(settled: settled) else { return }
    let needed = min(ComposerTextView.maxHeight(for: self), ceil(bottom + textContainerInset.bottom))
    guard needed > tidyHeight + 0.5 else { return }
    tidyHeight = needed
    invalidateIntrinsicContentSize()
  }

  /// A bar at its limit scrolls with the words: the last cleaned line on the bottom edge, as
  /// when typing.
  private func followTidy(settled: Int) {
    guard let bottom = tidyFront(settled: settled) else { return }
    let visible = max(bounds.height, tidyHeight)
    tidyScroll = max(0, bottom + textContainerInset.bottom - visible)
    guard isScrollEnabled else { return }
    let limit = max(0, contentSize.height - visible)
    setContentOffset(CGPoint(x: 0, y: min(tidyScroll, limit)), animated: false)
  }

  func refreshPlaceholder() {
    placeholderLabel.isHidden = !(text ?? "").isEmpty
    accessibilityValue = text
    if (text ?? "").isEmpty { accessibilityHint = placeholderLabel.text }
  }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    track(presses)
    super.pressesBegan(presses, with: event)
  }

  override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    super.pressesEnded(presses, with: event)
    newlineModifierDown = false
    steerModifierDown = false
  }

  override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    super.pressesCancelled(presses, with: event)
    newlineModifierDown = false
    steerModifierDown = false
  }

  private func track(_ presses: Set<UIPress>) {
    for press in presses {
      guard let key = press.key, key.keyCode == .keyboardReturnOrEnter || key.keyCode == .keypadEnter else { continue }
      newlineModifierDown = key.modifierFlags.contains(.shift) || key.modifierFlags.contains(.alternate)
      steerModifierDown = key.modifierFlags.contains(.command) || key.modifierFlags.contains(.control)
    }
  }
}
