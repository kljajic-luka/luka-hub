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
/// | composerBlur  | —                            | the keyboard goes (a card's answer was cancelled) |
/// | composerAttach | `key`, `source` (photos, camera, files), `limit` | opens that picker at once (version 3, iPhone audit F56 A) |
///
/// App → page: `window.__lukaComposer({type, …})` with `text`, `submit`, `stop`, `mic`,
/// `micPrepare`, `menu`, `focus`, `attachFiles` and `attachUnavailable` (see `apps/web/src/utils/nativeComposer.ts`), and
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
  // One page visit owns the field. A page write must have seen the last native edit.
  private var revision = 0
  private var pageRevision = 0
  private var nextRequest = 0
  private struct Submit {
    let key: String, session: String
    let revision: Int, request: Int
    var canFollowHome: Bool
    var followed: String?
    var settled = false
  }
  private var pending: Submit?
  private var sentHeight: CGFloat = -1
  /// Picked and pasted files wait here until the page reads them through `luka-pick://`.
  let pickStore = AttachmentPickStore()
  private(set) lazy var picker = AttachmentPicker(store: pickStore)
  /// Where the pickers are shown from: the web view's own window.
  var presenter: (() -> UIViewController?)?

  /// Set before the page's own code runs, so the page knows this app has the native bar.
  /// 2: the bar shows Tidy up's words as they stream (`composerTidy`).
  /// 3: ＋ opens Photos, Camera and Files itself (`composerAttach`), and the field pastes pictures;
  /// the files reach the page through `luka-pick://`. A page that sees 2 keeps its own file inputs.
  static let capabilityScript = WKUserScript(
    source: "window.__lukaNativeComposer = 3; window.__lukaCalmComposer = 1;",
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
      if next.key != state.key || next.editor?.session != state.editor?.session {
        endTidy(nil)
        (textView as? ComposerUITextView)?.releaseTidy()
        if pending?.canFollowHome == true, state.editor?.home == true,
           next.editor?.home == false, next.key != state.key {
          pending?.followed = next.key
          pending?.canFollowHome = false
        } else { pending = nil }
        revision = 0
        pageRevision = 0
        // Do not temporarily show the previous visit's words while the first write crosses.
        if next.editor != nil && next.key != state.key {
          text = drafts.text(for: next.key)
          textRevision += 1
        }
      }
      if next != state { state = next }
      if !next.visible { blur() }
      // A page that just loaded has lost the height it was given.
      if next.visible { resendHeight() }
    case "composerText":
      guard let key = body["key"] as? String, let pageText = body["text"] as? String else { return }
      guard validScope(body, key: key), acceptsWrite(body) else { return }
      let first = syncedKeys.insert(key).inserted
      let resolved = drafts.resolve(key: key, pageText: pageText, firstSync: first)
      drafts.set(resolved, for: key)
      if resolved != text {
        if !resolved.isEmpty { pending = nil }
        text = resolved
        textRevision += 1
      }
      // The phone kept a draft the page lost: give it back, so Send has the same text.
      if resolved != pageText { revision += 1; post(["type": "text", "key": key, "text": resolved]) }
      if body["focus"] as? Bool == true { focus() }
    case "composerTidy":
      guard let key = body["key"] as? String, let phase = body["phase"] as? String else { return }
      guard validScope(body, key: key) else { return }
      if phase == "start", textView?.markedTextRange != nil { return }
      if phase == "end", body["text"] is String, !acceptsWrite(body) { endTidy(nil); return }
      tidy(phase, key: key, text: body["text"] as? String, settled: (body["settled"] as? NSNumber)?.intValue ?? 0)
    case "composerAccepted":
      guard let sent = matchingSubmit(body), let target = body["target"] as? String else { return }
      pending = nil
      let same = sent.session == state.editor?.session && sent.key == state.key && sent.revision == revision
      let followed = sent.followed == target && state.key == target && revision == 0
      if (same || followed), state.visible, textView?.markedTextRange == nil { blur() }
    case "composerSettled":
      if matchingSubmit(body) != nil { pending?.settled = true }
    case "composerFocus":
      focus()
    case "composerHold":
      heldUntil = Date().addingTimeInterval(Self.holdTime)
    case "composerBlur":
      blur()
    case "composerAttach":
      guard let key = body["key"] as? String, key == state.key, state.visible, !isTidying,
            let source = body["source"] as? String else { return }
      let limit = AttachmentPickLogic.selectionLimit(held: 0, pageLimit: (body["limit"] as? NSNumber)?.intValue)
      let wasFocused = isFocused
      picker.onFinish = { [weak self] in if wasFocused { self?.focus() } }
      picker.open(source, key: key, limit: limit, from: presenter?()) { [weak self] message in
        self?.postPick(message)
      }
    default:
      break
    }
  }

  private func matchingSubmit(_ body: [String: Any]) -> Submit? {
    guard let sent = pending, body["session"] as? String == sent.session,
          body["key"] as? String == sent.key, body["revision"] as? Int == sent.revision,
          body["request"] as? Int == sent.request else { return nil }
    return sent
  }

  private func validScope(_ body: [String: Any], key: String) -> Bool {
    if let editor = state.editor { return body["session"] as? String == editor.session && key == state.key }
    return body["session"] == nil
  }

  private func acceptsWrite(_ body: [String: Any]) -> Bool {
    guard state.editor != nil else { return true }
    guard let page = body["pageRevision"] as? Int, page > pageRevision else { return false }
    pageRevision = page
    return body["revision"] as? Int == revision && textView?.markedTextRange == nil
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
    pending = nil
    pageRevision = 0
    revision = 0
    sentHeight = -1
    if state.visible { state = ComposerLogic.State() }
  }

  // MARK: the field

  func userTyped(_ next: String) {
    guard !isTidying, next != text else { return }
    revision += 1
    pending = nil
    text = next
    drafts.set(next, for: state.key)
    post(["type": "text", "key": state.key, "text": next])
  }

  func setFocused(_ focused: Bool) {
    guard focused != isFocused else { return }
    if focused { pending = nil }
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
    guard let textView = textView as? ComposerUITextView, !isTidying, textView.markedTextRange == nil else { return }
    if !textView.isFirstResponder { textView.becomeFirstResponder() }
    textView.insertMenuNewline()
  }

  // MARK: actions

  /// Return, or the send button: the page sends the text, or queues it while a run works.
  func submit(steer: Bool = false) {
    guard textView?.markedTextRange == nil, ComposerLogic.canSubmit(text: text, state: state) else { return }
    if let editor = state.editor {
      guard pending == nil || pending?.settled == true else { return }
      nextRequest += 1
      pending = Submit(key: state.key, session: editor.session, revision: revision, request: nextRequest,
                       canFollowHome: editor.home, followed: nil)
      post(["type": "submit", "key": state.key, "text": text, "steer": steer, "request": nextRequest])
    } else { post(["type": "submit", "key": state.key, "text": text, "steer": steer]) }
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
    if id == "newline" { insertNewline(); return }
    if id == "steer" { submit(steer: true) } else { post(["type": "menu", "id": id]) }
  }

  /// The field's Paste with pictures on the pasteboard (F61 A): they become tiles in the page.
  func pasteImages(_ images: [UIImage]) {
    guard state.visible, !isTidying, !images.isEmpty else { return }
    picker.paste(images: images, key: state.key) { [weak self] message in self?.postPick(message) }
  }

  /// Files go only to the draft they were picked for: `post` stamps the current draft's key and
  /// session, so an answer for a draft he has left since is dropped here, never re-addressed.
  private func postPick(_ message: [String: Any]) {
    guard message["key"] as? String == state.key, state.visible else { return }
    post(message)
  }

  /// The bar can take pictures from Paste only where the page takes files at all.
  var acceptsPastedFiles: Bool { state.visible && !isTidying && Self.offersFiles(state.menu) }
  private static func offersFiles(_ rows: [ComposerLogic.MenuItem]) -> Bool {
    rows.contains { $0.id.hasPrefix("attach:") || offersFiles($0.children) }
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
    let js = Self.appearanceProbe ? Self.appearanceGeometry : """
      (() => document.querySelector("[data-native-composer-space]")?.getBoundingClientRect().top ?? -1)()
      """
    webView.evaluateJavaScript(js) { [weak self] value, _ in
      let geometry = value as? [String: Any]
      guard let self, let y = ((geometry?["spaceTop"] ?? value) as? NSNumber)?.doubleValue, y >= 0 else { return }
      let gap = (Double(barTop - top) - y)
      var text = String(format: "gap=%.1f h=%.1f", gap, Double(self.sentHeight))
      if let geometry, let data = try? JSONSerialization.data(withJSONObject: geometry, options: .sortedKeys),
         let json = String(data: data, encoding: .utf8) {
        text += " " + json
      }
      if text != self.probeText { self.probeText = text }
    }
  }
  // The appearance tests need the web scroller's clip and the actual scroll offset of the edge.
  // WebKit exposes neither through XCUITest. The normal composer probe still reports two numbers.
  private static var appearanceProbe: Bool { UserDefaults.standard.bool(forKey: "appearanceProbe") }
  private static let appearanceGeometry = """
    (() => {
      const space = document.querySelector("[data-native-composer-space]");
      const main = document.querySelector("main.thread-scroller");
      if (!space || !main) return -1;
      const edge = space.parentElement.querySelector("[data-phone-edge]");
      const hold = space.parentElement.querySelector("[data-engine-hold]");
      const spaceTop = space.getBoundingClientRect().top;
      const footerBottom = Math.max(spaceTop, ...Array.from(space.parentElement.children)
        .filter(el => el !== space && !el.classList.contains("sr-only") && el.getBoundingClientRect().height > 0)
        .map(el => el.getBoundingClientRect().bottom));
      return {spaceTop, footerBottom, main: main.getBoundingClientRect().toJSON(),
              edge: edge?.getBoundingClientRect().toJSON() ?? null, edgeScroll: edge?.scrollTop ?? 0,
              holdHeight: hold?.getBoundingClientRect().height ?? 0};
    })()
    """
  #endif

  private func resendHeight() {
    guard sentHeight >= 0 else { return }
    webView?.evaluateJavaScript(Self.heightSource(sentHeight), completionHandler: nil)
  }

  static func heightSource(_ height: CGFloat) -> String {
    "document.documentElement.style.setProperty('--composer-h','\(height)px')"
  }

  private func post(_ message: [String: Any]) {
    var payload = message
    if let editor = state.editor {
      payload["key"] = state.key
      payload["session"] = editor.session
      payload["revision"] = revision
      payload["pageRevision"] = pageRevision
    }
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let json = String(data: data, encoding: .utf8) else { return }
    let safe = json
      .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
      .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    webView?.evaluateJavaScript("window.__lukaComposer && window.__lukaComposer(\(safe))", completionHandler: nil)
  }
}
