import SwiftUI
import UIKit

/// The composer's text field: a `UITextView`, because the Return rules need what SwiftUI's
/// `TextField` doesn't expose (marked text from an input method, dictation, a held Shift).
struct ComposerTextView: UIViewRepresentable {
  @ObservedObject var model: ComposerModel
  let placeholder: String

  static let minHeight: CGFloat = 44
  /// About six lines; longer text scrolls inside the field.
  static let maxHeight: CGFloat = 156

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
    return view
  }

  func updateUIView(_ view: ComposerUITextView, context: Context) {
    if view.placeholderLabel.text != placeholder { view.placeholderLabel.text = placeholder }
    // Only a change from the page replaces what is in the field; typing never round-trips.
    // While Tidy up streams the field shows the stream; its end puts `model.text` in.
    if !view.isTidying, context.coordinator.appliedRevision != model.textRevision {
      context.coordinator.appliedRevision = model.textRevision
      if view.text != model.text {
        view.text = model.text
        view.selectedRange = NSRange(location: (model.text as NSString).length, length: 0)
        view.refreshPlaceholder()
        view.invalidateIntrinsicContentSize()
      }
    }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: ComposerUITextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width > 0, width.isFinite else { return nil }
    let fitting = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
    // While Tidy up streams, the bar keeps the height it had at the press.
    let height = min(Self.maxHeight, max(Self.minHeight, uiView.tidyHeight, ceil(fitting)))
    let scrolls = fitting > Self.maxHeight
    if uiView.isScrollEnabled != scrolls { uiView.isScrollEnabled = scrolls }
    return CGSize(width: width, height: height)
  }

  @MainActor
  final class Coordinator: NSObject, UITextViewDelegate {
    let model: ComposerModel
    var appliedRevision = 0

    init(model: ComposerModel) {
      self.model = model
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
      if model.isTidying {
        // Read only while the words stream, but still the first responder: the keyboard stays.
        // Return sends his own text: Send never waits for Tidy up.
        if text == "\n" { model.submit() }
        return false
      }
      guard text == "\n", let view = textView as? ComposerUITextView else { return true }
      let action = ComposerLogic.onReturn(
        text: textView.text ?? "",
        composing: textView.markedTextRange != nil,
        dictating: textView.textInputMode?.primaryLanguage == "dictation",
        shift: view.newlineModifierDown,
        state: model.state
      )
      switch action {
      case .submit:
        model.submit()
        return false
      case .nothing:
        return false
      case .newline, .system:
        return true
      }
    }

    func textViewDidChange(_ textView: UITextView) {
      guard !model.isTidying else { return }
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
      model.userTyped(textView.text ?? "")
      model.setFocused(false)
    }
  }
}

/// Adds the placeholder and remembers whether Shift or Option is held on a hardware keyboard.
final class ComposerUITextView: UITextView {
  let placeholderLabel = UILabel()
  private(set) var newlineModifierDown = false

  override init(frame: CGRect, textContainer: NSTextContainer?) {
    super.init(frame: frame, textContainer: textContainer)
    placeholderLabel.font = .preferredFont(forTextStyle: .body)
    placeholderLabel.adjustsFontForContentSizeCategory = true
    placeholderLabel.textColor = .placeholderText
    placeholderLabel.numberOfLines = 1
    placeholderLabel.lineBreakMode = .byTruncatingTail
    placeholderLabel.isAccessibilityElement = false
    addSubview(placeholderLabel)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not used")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let inset = textContainerInset
    let height = placeholderLabel.font.lineHeight
    placeholderLabel.frame = CGRect(x: inset.left, y: inset.top, width: max(0, bounds.width - inset.left - inset.right), height: height)
  }

  // MARK: Tidy up (ADR 0061)

  /// True while the field shows the stream instead of the draft.
  private(set) var isTidying = false
  /// The height to hold while it streams; 0 otherwise.
  private(set) var tidyHeight: CGFloat = 0
  private var tidySelection = NSRange(location: 0, length: 0)
  private var tidyTint: UIColor?
  private static let pendingInk = UIColor(HubPalette.inkTertiary)

  /// His text dims and the caret hides. The field stays the first responder.
  func beginTidy() {
    guard !isTidying else { return }
    if markedTextRange != nil { unmarkText() }
    isTidying = true
    tidyHeight = bounds.height
    tidySelection = selectedRange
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
      followTidy(settled: settled)
    }
  }

  /// The draft is back in the field: the tidied text with the caret at its end, or his own
  /// text with the caret where it was.
  func endTidy(_ draft: String, landed: Bool) {
    guard isTidying else { return }
    isTidying = false
    tidyHeight = 0
    UIView.performWithoutAnimation {
      let offset = contentOffset
      if text != draft { text = draft }
      textColor = .label
      let length = (draft as NSString).length
      let back = NSRange(location: min(tidySelection.location, length), length: 0)
      selectedRange = landed ? NSRange(location: length, length: 0)
        : NSMaxRange(tidySelection) <= length ? tidySelection : back
      tintColor = tidyTint
      if isScrollEnabled, !landed { contentOffset = offset }
      refreshPlaceholder()
      invalidateIntrinsicContentSize()
    }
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

  /// Long text scrolls inside the field: keep the place where the words arrive in view.
  private func followTidy(settled: Int) {
    guard isScrollEnabled, settled > 0,
          let front = position(from: beginningOfDocument, offset: min(settled, textStorage.length)) else { return }
    let y = caretRect(for: front).minY - bounds.height * 0.6
    let limit = max(0, contentSize.height - bounds.height)
    setContentOffset(CGPoint(x: 0, y: max(0, min(y, limit))), animated: false)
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
  }

  override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    super.pressesCancelled(presses, with: event)
    newlineModifierDown = false
  }

  private func track(_ presses: Set<UIPress>) {
    for press in presses {
      guard let key = press.key, key.keyCode == .keyboardReturnOrEnter || key.keyCode == .keypadEnter else { continue }
      newlineModifierDown = key.modifierFlags.contains(.shift) || key.modifierFlags.contains(.alternate)
    }
  }
}
