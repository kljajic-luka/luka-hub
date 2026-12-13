import SwiftUI
import UIKit
import WebKit

/// The native composer's state and its two-way link with the page (ADR 0048 F4).
///
/// Page → app, through `lukaApp` (`AppBridge`):
///
/// | cmd           | args                         | effect                                         |
/// |---------------|------------------------------|------------------------------------------------|
/// | composer      | `state` (`ComposerLogic.State`) | what the bar shows; `visible` shows or hides it |
/// | composerText  | `key`, `text`, `focus`       | the page changed the text (sent, tidied, a transcript, another thread) |
/// | composerTidy  | `key`, `phase`, `text`, `settled` | Tidy up streams: `start` dims and locks the field, `text` shows the words so far, `end` gives the field back, `release` (the row closed) lets the bar size to its text again |
/// | composerFocus | —                            | puts the caret in the field                    |
/// | composerHold  | —                            | the tap landing now leaves the keyboard up     |
///
/// App → page: `window.__lukaComposer({type, …})` with `text`, `submit`, `stop`, `mic`,
/// `micPrepare`, `menu` and `focus` (see `apps/web/src/utils/nativeComposer.ts`), and
/// `--composer-h` on `<html>`: the room the page leaves for the bar.
@MainActor
final class ComposerModel: ObservableObject {
  @Published private(set) var state = ComposerLogic.State()
  @Published var text = ""
  @Published private(set) var isFocused = false
  /// Bumped when the field must take `text` as it is (a change that came from the page).
  @Published private(set) var textRevision = 0
  /// The draft whose words are streaming in the field (ADR 0061). `text` stays Luka's own text
  /// until the page says `end`, so sending, saving and Cancel never see a half-written one.
  private(set) var tidyKey: String?
  var isTidying: Bool { tidyKey != nil }

  weak var webView: WKWebView?
  weak var textView: UITextView?
  private let drafts: ComposerDrafts
  private var syncedKeys = Set<String>()
  private var sentHeight: CGFloat = -1

  /// Set before the page's own code runs, so the page knows this app has the native bar.
  /// 2: the bar shows Tidy up's words as they stream (`composerTidy`).
  static let capabilityScript = WKUserScript(
    source: "window.__lukaNativeComposer = 2;",
    injectionTime: .atDocumentStart,
    forMainFrameOnly: true
  )

  init(drafts: ComposerDrafts = ComposerDrafts()) {
    self.drafts = drafts
    #if DEBUG
    if probing {
      Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { [weak self] _ in
        Task { @MainActor in self?.probe() }
      }
    }
    #endif
  }

  var isVisible: Bool { state.visible }

  // MARK: page → app

  func handle(_ cmd: String, _ body: [String: Any]) {
    switch cmd {
    case "composer":
      guard let raw = body["state"] as? [String: Any] else { return }
      let next = ComposerLogic.State(raw)
      // Another thread's draft: a height held for the last one's Tidy up row is void.
      if next.key != state.key { (textView as? ComposerUITextView)?.releaseTidy() }
      if next != state { state = next }
      if !next.visible { blur() }
      // A page that just loaded has lost the height it was given.
      if next.visible { resendHeight() }
    case "composerText":
      guard let key = body["key"] as? String, let pageText = body["text"] as? String else { return }
      let first = syncedKeys.insert(key).inserted
      let resolved = drafts.resolve(key: key, pageText: pageText, firstSync: first)
      drafts.set(resolved, for: key)
      if resolved != text {
        text = resolved
        textRevision += 1
      }
      // The phone kept a draft the page lost: give it back, so Send has the same text.
      if resolved != pageText { post(["type": "text", "key": key, "text": resolved]) }
      if body["focus"] as? Bool == true { focus() }
    case "composerTidy":
      guard let key = body["key"] as? String, let phase = body["phase"] as? String else { return }
      tidy(phase, key: key, text: body["text"] as? String, settled: (body["settled"] as? NSNumber)?.intValue ?? 0)
    case "composerFocus":
      focus()
    case "composerHold":
      heldUntil = Date().addingTimeInterval(Self.holdTime)
    default:
      break
    }
  }

  private func tidy(_ phase: String, key: String, text shown: String?, settled: Int) {
    let field = textView as? ComposerUITextView
    switch phase {
    case "start":
      guard key == state.key else { return }
      tidyKey = key
      field?.beginTidy()
    case "text":
      guard key == tidyKey, let shown else { return }
      field?.showTidy(shown, settled: settled)
    case "end":
      guard key == tidyKey else { return }
      endTidy(shown)
    case "release":
      if key == tidyKey { endTidy(nil) }
      field?.releaseTidy()
    default:
      break
    }
  }

  /// The field takes input again: with the tidied text, or with his own text and caret (nil).
  private func endTidy(_ final: String?) {
    guard let key = tidyKey else { return }
    tidyKey = nil
    if let final {
      drafts.set(final, for: key)
      text = final
      textRevision += 1
    }
    (textView as? ComposerUITextView)?.endTidy(text, landed: final != nil)
  }

  /// A new document: the page will report each draft again, and has no `--composer-h` yet.
  func pageDidStartLoading() {
    endTidy(nil)
    (textView as? ComposerUITextView)?.releaseTidy()
    syncedKeys.removeAll()
    sentHeight = -1
    if state.visible { state = ComposerLogic.State() }
  }

  // MARK: the field

  func userTyped(_ next: String) {
    guard !isTidying, next != text else { return }
    text = next
    drafts.set(next, for: state.key)
    post(["type": "text", "key": state.key, "text": next])
  }

  func setFocused(_ focused: Bool) {
    guard focused != isFocused else { return }
    isFocused = focused
    post(["type": "focus", "focused": focused])
  }

  func focus() {
    guard state.visible else { return }
    textView?.becomeFirstResponder()
  }

  /// Long enough for a tap to land, too short to get in the way of a swipe that follows it.
  static let holdTime: TimeInterval = 0.8
  private var heldUntil = Date.distantPast
  /// False while a tap that only changes the text is landing: the field keeps the keyboard.
  var mayEndEditing: Bool { !state.visible || Date() >= heldUntil }

  func blur() {
    heldUntil = .distantPast
    textView?.resignFirstResponder()
  }

  func insertNewline() {
    guard let textView, !isTidying else { return }
    if !textView.isFirstResponder { textView.becomeFirstResponder() }
    textView.insertText("\n")
  }

  // MARK: actions

  /// Return, or the send button: the page sends the text, or queues it while a run works.
  func submit(steer: Bool = false) {
    guard ComposerLogic.canSubmit(text: text, state: state) else { return }
    post(["type": "submit", "key": state.key, "text": text, "steer": steer])
  }

  func stop() {
    post(["type": "stop"])
  }

  func mic() {
    post(["type": "mic"])
  }

  func micPrepare() {
    post(["type": "micPrepare"])
  }

  func pick(_ id: String) {
    if id == "steer" { submit(steer: true) } else { post(["type": "menu", "id": id]) }
  }

  // MARK: layout

  /// The room the page must leave at the bottom of the thread: from the bar's top edge to
  /// the web view's bottom edge, in points (CSS px). Sent only when it changes.
  func setReservedHeight(_ height: CGFloat) {
    let rounded = (height * 2).rounded() / 2
    guard rounded != sentHeight, rounded >= 0 else { return }
    sentHeight = rounded
    webView?.evaluateJavaScript(Self.heightSource(rounded), completionHandler: nil)
  }

  /// The bar's top edge in window coordinates, from its own layout.
  func barMoved(top: CGFloat) {
    barTop = top
    remeasure()
  }

  /// Reads the web view's frame a tick later: the keyboard moves it in the same layout pass.
  func remeasure() {
    DispatchQueue.main.async { [weak self] in self?.measureNow() }
  }

  private var barTop: CGFloat?

  private func measureNow() {
    guard state.visible, let webView, webView.window != nil, let barTop else { return }
    let bottom = webView.convert(webView.bounds, to: nil).maxY
    setReservedHeight(max(0, bottom - barTop))
    #if DEBUG
    if probing { probe() }
    #endif
  }

  #if DEBUG
  /// UI tests only (`-composerProbe YES`): how far the page's reserved room is from the
  /// bar's top edge, in points. 0 means the thread ends exactly where the bar begins.
  @Published private(set) var probeText = ""
  let probing = UserDefaults.standard.bool(forKey: "composerProbe")

  func probe() {
    guard let webView, let barTop else { return }
    let top = webView.convert(webView.bounds, to: nil).minY
    let js = "(function(){var e=document.querySelector('[data-native-composer-space]');return e?e.getBoundingClientRect().top:-1})()"
    webView.evaluateJavaScript(js) { [weak self] value, _ in
      guard let self, let y = (value as? NSNumber)?.doubleValue, y >= 0 else { return }
      let gap = (Double(barTop - top) - y)
      let text = String(format: "gap=%.1f h=%.1f", gap, Double(self.sentHeight))
      if text != self.probeText { self.probeText = text }
    }
  }
  #endif

  private func resendHeight() {
    guard sentHeight >= 0 else { return }
    webView?.evaluateJavaScript(Self.heightSource(sentHeight), completionHandler: nil)
  }

  static func heightSource(_ height: CGFloat) -> String {
    "document.documentElement.style.setProperty('--composer-h','\(height)px')"
  }

  private func post(_ message: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: message),
          let json = String(data: data, encoding: .utf8) else { return }
    let safe = json
      .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
      .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    webView?.evaluateJavaScript("window.__lukaComposer && window.__lukaComposer(\(safe))", completionHandler: nil)
  }
}
