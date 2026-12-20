import Foundation

/// The rules of the native composer (ADR 0048 F4), kept free of UIKit so they are unit tested.
///
/// Luka's choices (2026-12-11): the keyboard's Return sends; a new line comes from the ＋ menu
/// or Shift-Return on a hardware keyboard; nothing is ever sent while an input method is still
/// composing, from dictation, or from an empty field without files. While a run works, the send button is
/// Stop on an empty field and Queue once there is text or a file (the web composer's rule, ADR 0048 C6).
enum ComposerLogic {
  /// What the page told the bar to show. Unknown fields keep their defaults.
  struct State: Equatable {
    struct Editor: Equatable {
      var session: String
      var home: Bool
      var micReason: String?
    }
    var editor: Editor?
    var visible = false
    var key = ""
    var placeholder = ""
    /// VoiceOver's name for the field when it is not "Message" (a card's answer).
    var label = ""
    var running = false
    var canStop = false
    var stopping = false
    var sending = false
    var canSend = false
    /// Optional VoiceOver hint explaining why Send is disabled (F62).
    var sendHint: String?
    /// Files wait in the strip above: they can go without words.
    var hasAttachments = false
    var voice = "off"
    var voiceElapsed = 0
    var menu: [MenuItem] = []

    init() {}

    init(_ body: [String: Any]) {
      visible = body["visible"] as? Bool ?? false
      key = body["key"] as? String ?? ""
      placeholder = body["placeholder"] as? String ?? ""
      label = body["label"] as? String ?? ""
      running = body["running"] as? Bool ?? false
      canStop = body["canStop"] as? Bool ?? false
      stopping = body["stopping"] as? Bool ?? false
      sending = body["sending"] as? Bool ?? false
      canSend = body["canSend"] as? Bool ?? false
      sendHint = body["sendHint"] as? String
      hasAttachments = body["hasAttachments"] as? Bool ?? false
      voice = body["voice"] as? String ?? "off"
      voiceElapsed = (body["voiceElapsed"] as? NSNumber)?.intValue ?? 0
      if let raw = body["editor"] as? [String: Any], let session = raw["session"] as? String, !session.isEmpty {
        editor = Editor(session: session, home: raw["home"] as? Bool ?? false, micReason: raw["micReason"] as? String)
      }
      menu = (body["menu"] as? [[String: Any]] ?? []).compactMap(MenuItem.init)
    }
  }

  /// One row of the ＋ menu, as the page sends it (`NativeMenuItem` in `nativeComposer.ts`).
  struct MenuItem: Equatable, Identifiable {
    var id: String
    var title: String
    var subtitle: String?
    var symbol: String?
    var checked = false
    var disabled = false
    var destructive = false
    var section = false
    var children: [MenuItem] = []

    init?(_ body: [String: Any]) {
      guard let id = body["id"] as? String, let title = body["title"] as? String else { return nil }
      self.id = id
      self.title = title
      subtitle = body["subtitle"] as? String
      symbol = body["symbol"] as? String
      checked = body["checked"] as? Bool ?? false
      disabled = body["disabled"] as? Bool ?? false
      destructive = body["destructive"] as? Bool ?? false
      section = body["section"] as? Bool ?? false
      children = (body["children"] as? [[String: Any]] ?? []).compactMap(MenuItem.init)
    }
  }

  /// The ＋ menu's rows in groups: a row with `section` starts a new group.
  static func sections(_ items: [MenuItem]) -> [[MenuItem]] {
    var out: [[MenuItem]] = []
    for item in items {
      if item.section || out.isEmpty { out.append([item]) } else { out[out.count - 1].append(item) }
    }
    return out
  }

  enum ReturnAction: Equatable {
    /// Hand the text to the page: it sends, or queues while a run works.
    case submit
    case newline
    /// Leave the key to the system (it commits an input method's candidate).
    case system
    case nothing
  }

  /// What a Return press does.
  /// - Parameters:
  ///   - composing: the field has marked text (an input method is mid-word).
  ///   - dictating: the text comes from keyboard dictation ("new line" spoken aloud).
  ///   - shift: Shift or Option is held on a hardware keyboard.
  static func onReturn(text: String, composing: Bool, dictating: Bool, shift: Bool, state: State) -> ReturnAction {
    if composing { return .system }
    if dictating || shift { return .newline }
    if !hasDraft(text, state) { return .nothing }
    return canSubmit(text: text, state: state) ? .submit : .nothing
  }

  /// The key the page writes a question card's typed answer under (ADR 0073 F72 A,
  /// `barAnswerKey` in `apps/web/src/utils/decisions.ts`): the bar is lent, not the draft.
  static func isAnswerKey(_ key: String) -> Bool {
    key.hasPrefix("answer:")
  }

  /// Where the caret was in a draft when the bar was lent to an answer.
  struct HeldSelection: Equatable {
    var key: String
    var text: String
    var range: NSRange
  }

  /// What to remember when the field moves from `old` to `new`: a draft's caret, only when the
  /// bar goes to an answer.
  static func holdSelection(leaving old: String, for new: String, text: String, range: NSRange) -> HeldSelection? {
    guard isAnswerKey(new), !isAnswerKey(old), !old.isEmpty else { return nil }
    return HeldSelection(key: old, text: text, range: range)
  }

  /// The caret to give back when the field shows `text` for `key` again: the held one, if the
  /// draft is exactly as it was; else nil (the caret goes to the end, as for any new text).
  static func restoredSelection(_ held: HeldSelection?, key: String, text: String) -> NSRange? {
    guard let held, held.key == key, held.text == text else { return nil }
    let length = (text as NSString).length
    let start = min(max(0, held.range.location), length)
    return NSRange(location: start, length: min(max(0, held.range.length), length - start))
  }

  static func hasText(_ text: String) -> Bool {
    !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  /// Words or files: something to send.
  static func hasDraft(_ text: String, _ state: State) -> Bool {
    hasText(text) || state.hasAttachments
  }

  static func canSubmit(text: String, state: State) -> Bool {
    hasDraft(text, state) && state.canSend && !state.sending
  }

  enum Primary: Equatable {
    case send
    case queue
    case stop
    case stopping
    case sending
    /// Nothing to send yet: the button is there, dimmed.
    case idle
  }

  /// The one button at the end of the row.
  /// The tallest the message field grows before its text scrolls (ADR 0075 F68): six lines, but
  /// never under the 156 pt it always had and never over about a third of the screen, so at the
  /// largest text sizes it still holds four lines or more and leaves the thread and keyboard room.
  static func fieldMaxHeight(lineHeight: CGFloat, screenHeight: CGFloat) -> CGFloat {
    let sixLines = ceil(lineHeight * 6 + 22)
    return max(156, min(sixLines, floor(screenHeight * 0.35)))
  }

  static func primary(text: String, state: State) -> Primary {
    if state.sending { return .sending }
    if state.running {
      if hasDraft(text, state) { return .queue }
      return state.stopping ? .stopping : .stop
    }
    return canSubmit(text: text, state: state) ? .send : .idle
  }

  /// The one replacement that turns `old` into `new`: what lies between their common start and
  /// common end. UTF-16 offsets, as text storage counts, and never half of a surrogate pair.
  static func smallestEdit(from old: String, to new: String) -> (range: NSRange, text: String) {
    let a = Array(old.utf16), b = Array(new.utf16)
    let shorter = min(a.count, b.count)
    var start = 0
    while start < shorter, a[start] == b[start] { start += 1 }
    if start > 0, UTF16.isLeadSurrogate(a[start - 1]) { start -= 1 }
    var end = 0
    while end < shorter - start, a[a.count - 1 - end] == b[b.count - 1 - end] { end += 1 }
    if end > 0, UTF16.isTrailSurrogate(a[a.count - end]) { end -= 1 }
    let text = String(decoding: b[start..<(b.count - end)], as: UTF16.self)
    return (NSRange(location: start, length: a.count - end - start), text)
  }

  /// "0:07", "12:40": the recording time beside the mic.
  static func elapsed(_ seconds: Int) -> String {
    let s = max(0, seconds)
    return "\(s / 60):" + String(format: "%02d", s % 60)
  }
}

/// Drafts by thread, on the phone (ADR 0048 F4): written on every keystroke, so a draft
/// survives the app being killed even when the page never got to save its own copy.
struct ComposerDrafts {
  static let key = "composerDrafts"
  let defaults: UserDefaults

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
  }

  func text(for key: String) -> String {
    (defaults.dictionary(forKey: Self.key) as? [String: String])?[key] ?? ""
  }

  func set(_ text: String, for key: String) {
    guard !key.isEmpty else { return }
    var all = defaults.dictionary(forKey: Self.key) as? [String: String] ?? [:]
    if text.isEmpty { all.removeValue(forKey: key) } else { all[key] = text }
    if all.isEmpty { defaults.removeObject(forKey: Self.key) } else { defaults.set(all, forKey: Self.key) }
  }

  /// The text the field should show when the page first reports `pageText` for `key` after
  /// a load: the phone's own draft wins when it has one and the page has a different one,
  /// because the phone wrote every keystroke and the page may have been cut off mid-save.
  func resolve(key: String, pageText: String, firstSync: Bool) -> String {
    guard firstSync else { return pageText }
    let mine = text(for: key)
    return mine.isEmpty ? pageText : mine
  }
}
