import Foundation

/// Action card model, folder-picker state, read-only answer state, and canonical digest input
/// for Sotto on the iPhone (ADR 0086 decisions 7 and 10, protocol v2).
///
/// Pure Foundation ONLY. The Mac holds the call and decides every rule of ADR 0085; the phone
/// renders the exact fields received from the Mac, orders amber warnings first, enforces reading
/// time and hold-to-confirm via `PhoneActionHold`, and computes the digest over the exact strings
/// rendered on the card.
public struct PhoneActionCard: Equatable, Sendable, Codable {
  public enum Kind: String, Equatable, Sendable, Codable, CaseIterable {
    case send
    case draft
    case event
    case agent
    case agentAskFolder
  }

  public struct Line: Equatable, Sendable, Codable {
    public let label: String
    public let value: String
    public let amber: Bool

    public init(label: String, value: String, amber: Bool = false) {
      self.label = label
      self.value = value
      self.amber = amber
    }

    public init(from decoder: Decoder) throws {
      let container = try decoder.container(keyedBy: CodingKeys.self)
      label = try container.decode(String.self, forKey: .label)
      value = try container.decode(String.self, forKey: .value)
      amber = try container.decodeIfPresent(Bool.self, forKey: .amber) ?? false
    }
  }

  public struct FolderChoice: Equatable, Sendable, Codable {
    public let name: String
    public let path: String

    public init(name: String, path: String) {
      self.name = name
      self.path = path
    }
  }

  public struct Session: Equatable, Sendable, Codable {
    public let name: String
    public let prompt: String
    public let folder: String?
    public let folderName: String?
    public let folderSource: String?
    public let choices: [FolderChoice]

    public init(
      name: String,
      prompt: String,
      folder: String? = nil,
      folderName: String? = nil,
      folderSource: String? = nil,
      choices: [FolderChoice] = []
    ) {
      self.name = name
      self.prompt = prompt
      self.folder = folder
      self.folderName = folderName
      self.folderSource = folderSource
      self.choices = choices
    }

    public init(from decoder: Decoder) throws {
      let container = try decoder.container(keyedBy: CodingKeys.self)
      name = try container.decode(String.self, forKey: .name)
      prompt = try container.decode(String.self, forKey: .prompt)
      folder = try container.decodeIfPresent(String.self, forKey: .folder)
      folderName = try container.decodeIfPresent(String.self, forKey: .folderName)
      folderSource = try container.decodeIfPresent(String.self, forKey: .folderSource)
      choices = try container.decodeIfPresent([FolderChoice].self, forKey: .choices) ?? []
    }

    /// Human-readable note for how the folder was chosen, matching `FolderSource.note`.
    public var folderSourceNote: String? {
      switch folderSource {
      case "spoken": return "you said so"
      case "picked": return "you picked it"
      case "window": return "from the window in front"
      default: return nil
      }
    }
  }

  /// Protocol v2 canonical digest domain tag, matching `ActionCardDigest`.
  public static let digestDomain = "sotto-card-v2\n"

  public let cardId: Int
  public let kind: Kind
  public let title: String
  public let verb: String
  public let readingMs: Int
  public let expiresInMs: Int
  public let lines: [Line]
  public let body: String
  public let notes: [String]
  public let session: Session?

  public init(
    cardId: Int,
    kind: Kind,
    title: String,
    verb: String,
    readingMs: Int,
    expiresInMs: Int = PhoneActionHold.defaultExpiresInMs,
    lines: [Line] = [],
    body: String = "",
    notes: [String] = [],
    session: Session? = nil
  ) {
    self.cardId = cardId
    self.kind = kind
    self.title = title
    self.verb = verb
    self.readingMs = readingMs
    self.expiresInMs = expiresInMs
    self.lines = lines
    self.body = body
    self.notes = notes
    self.session = session
  }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    cardId = try container.decode(Int.self, forKey: .cardId)
    kind = try container.decode(Kind.self, forKey: .kind)
    title = try container.decode(String.self, forKey: .title)
    verb = try container.decodeIfPresent(String.self, forKey: .verb) ?? ""
    readingMs = try container.decodeIfPresent(Int.self, forKey: .readingMs) ?? PhoneActionHold.defaultReadingMs
    expiresInMs = try container.decodeIfPresent(Int.self, forKey: .expiresInMs) ?? PhoneActionHold.defaultExpiresInMs
    lines = try container.decodeIfPresent([Line].self, forKey: .lines) ?? []
    body = try container.decodeIfPresent(String.self, forKey: .body) ?? ""
    notes = try container.decodeIfPresent([String].self, forKey: .notes) ?? []
    session = try container.decodeIfPresent(Session.self, forKey: .session)
  }

  // MARK: Display helpers

  /// Lines ordered with every amber warning FIRST, preserving original relative order within
  /// amber lines and within regular lines. The view renders `orderedLines`, and the canonical
  /// digest hashes the exact strings in `orderedLines`.
  public var orderedLines: [Line] {
    lines.filter(\.amber) + lines.filter { !$0.amber }
  }

  /// True when any rendered line carries an amber warning or a folder must be picked.
  public var hasAmberWarning: Bool {
    kind == .agentAskFolder || lines.contains(where: \.amber)
  }

  /// Whether this card can be confirmed with the hold button right now.
  ///
  /// `agentAskFolder` NEVER allows a hold; the user must pick a folder first and wait for the Mac
  /// to send back an updated `agent` card with a concrete folder path and new `cardId`.
  public var canConfirmWithHold: Bool {
    switch kind {
    case .send, .draft, .event:
      return true
    case .agent:
      guard let folder = session?.folder else { return false }
      return !folder.isEmpty
    case .agentAskFolder:
      return false
    }
  }

  /// Reading time enforced on the phone before the hold button appears.
  ///
  /// Honors longer `readingMs` sent by the Mac (for example 2000 ms for events with guests) while
  /// keeping hard floors: 2000 ms for mail that leaves (`send`), 700 ms for drafts, events without
  /// guests, and agent sessions, and 0 for `agentAskFolder` (where no hold button is shown).
  public var effectiveReadingMs: Int {
    switch kind {
    case .send:
      return max(PhoneActionHold.mailSendReadingMs, readingMs)
    case .draft, .event, .agent:
      return max(PhoneActionHold.defaultReadingMs, readingMs)
    case .agentAskFolder:
      return 0
    }
  }

  /// Folder choices offered during `agentAskFolder`.
  public var folderChoices: [FolderChoice] {
    session?.choices ?? []
  }

  /// Whether the full body or prompt is tall enough to remind the user to scroll.
  public var isLongBody: Bool {
    let text = kind == .agent || kind == .agentAskFolder ? (session?.prompt ?? body) : body
    return text.count > 400 || text.split(separator: "\n", omittingEmptySubsequences: false).count > 8
  }

  /// SF Symbol matching the card's action kind.
  public var symbolName: String {
    switch kind {
    case .send: return "paperplane.fill"
    case .draft: return "square.and.arrow.down"
    case .event: return "calendar.badge.plus"
    case .agent: return "terminal.fill"
    case .agentAskFolder: return "folder"
    }
  }

  /// Short action label used by `HoldRingButton` (e.g. "Send", "Save", "Add", "Start").
  public var holdLabel: String {
    let trimmed = verb.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmed.isEmpty { return trimmed }
    switch kind {
    case .send: return "Send"
    case .draft: return "Save"
    case .event: return "Add"
    case .agent, .agentAskFolder: return "Start"
    }
  }

  // MARK: Canonical digest payload

  /// Canonical binary representation of the EXACT strings rendered on this card, matching the
  /// protocol v2 layout (`ActionCardDigest.canonicalBytes`):
  /// - domain tag `"sotto-card-v2\n"`
  /// - big-endian `Int64` for `cardId` and collection counts (`lines.count`, `notes.count`)
  /// - `UInt8` for booleans (`amber`, `hasSession`)
  /// - `UInt32`-length-prefixed UTF-8 strings for every rendered string field:
  ///   `kind`, `title`, `verb`, each ordered line (`label`, `value`, `amber`), `body`, each `note`,
  ///   and `session` (`name`, `prompt`, `folder`, `folderName`, `folderSource`).
  ///
  /// Changing a single character in any rendered field — or moving a character across adjacent
  /// fields — changes these bytes deterministically.
  public func canonicalBytes() -> Data {
    var out = Data()
    out.append(contentsOf: Self.digestDomain.utf8)
    Self.appendInt64(Int64(cardId), to: &out)
    Self.appendString(kind.rawValue, to: &out)
    Self.appendString(title, to: &out)
    Self.appendString(verb, to: &out)

    let rendered = orderedLines
    Self.appendInt64(Int64(rendered.count), to: &out)
    for line in rendered {
      Self.appendString(line.label, to: &out)
      Self.appendString(line.value, to: &out)
      out.append(line.amber ? 1 : 0)
    }

    Self.appendString(body, to: &out)

    Self.appendInt64(Int64(notes.count), to: &out)
    for note in notes {
      Self.appendString(note, to: &out)
    }

    if let session {
      out.append(1)
      Self.appendString(session.name, to: &out)
      Self.appendString(session.prompt, to: &out)
      Self.appendString(session.folder ?? "", to: &out)
      Self.appendString(session.folderName ?? "", to: &out)
      Self.appendString(session.folderSource ?? "", to: &out)
    } else {
      out.append(0)
    }
    return out
  }

  /// Injectable digest hook. After merging with `ActionCardDigest.swift`, callers pass
  /// `ActionCardDigest.compute(for:)` (or `{ ActionCardDigest.sha256Hex($0.canonicalBytes()) }`)
  /// so what the phone sends back is hashed from the exact rendered card.
  public func digest(using compute: (PhoneActionCard) -> String) -> String {
    compute(self)
  }

  /// Convenience overload that hashes `canonicalBytes()` directly (e.g. `ActionCardDigest.sha256Hex`).
  public func digest(hashingBytes sha256Hex: (Data) -> String) -> String {
    sha256Hex(canonicalBytes())
  }

  private static func appendInt64(_ value: Int64, to data: inout Data) {
    var big = value.bigEndian
    withUnsafeBytes(of: &big) { data.append(contentsOf: $0) }
  }

  private static func appendString(_ value: String, to data: inout Data) {
    let utf8 = Array(value.utf8)
    var length = UInt32(utf8.count).bigEndian
    withUnsafeBytes(of: &length) { data.append(contentsOf: $0) }
    data.append(contentsOf: utf8)
  }

  // MARK: Wire decoding

  /// Decodes a protocol v2 `card` JSON line sent by Sotto over the hub relay.
  public static func decode(from data: Data) -> PhoneActionCard? {
    struct Envelope: Decodable {
      let v: Int
      let type: String
    }
    guard let envelope = try? JSONDecoder().decode(Envelope.self, from: data),
      envelope.v == 2, envelope.type == "card"
    else { return nil }
    return try? JSONDecoder().decode(PhoneActionCard.self, from: data)
  }
}

// MARK: Read-only answer & unsupported state

/// Calendar or other read-only answer returned on a protocol v2 `result` (`kind: "answer"`).
///
/// No changing call ran; the user can tap to insert the text at the cursor, copy it, or dismiss.
public struct PhoneActionAnswer: Equatable, Sendable, Codable {
  public let text: String
  public let notes: [String]
  public let ms: Int?

  public init(text: String, notes: [String] = [], ms: Int? = nil) {
    self.text = text
    self.notes = notes
    self.ms = ms
  }

  public init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    text = try container.decode(String.self, forKey: .text)
    notes = try container.decodeIfPresent([String].self, forKey: .notes) ?? []
    ms = try container.decodeIfPresent(Int.self, forKey: .ms)
  }

  /// Decodes a protocol v2 terminal `result` line with `kind == "answer"`.
  public static func decode(from data: Data) -> PhoneActionAnswer? {
    struct Envelope: Decodable {
      let v: Int
      let type: String
      let kind: String?
    }
    guard let envelope = try? JSONDecoder().decode(Envelope.self, from: data),
      envelope.v == 2, envelope.type == "result", envelope.kind == "answer"
    else { return nil }
    return try? JSONDecoder().decode(PhoneActionAnswer.self, from: data)
  }
}

/// Explains why an action cannot run from the iPhone keyboard — for example "answer this"
/// (`needsScreen`), because an iOS keyboard cannot read the mail app behind it (ADR 0086).
public struct PhoneActionUnsupported: Equatable, Sendable {
  public let code: String
  public let title: String
  public let message: String
  public let suggestion: String?

  public init(code: String, title: String, message: String, suggestion: String? = nil) {
    self.code = code
    self.title = title
    self.message = message
    self.suggestion = suggestion
  }

  /// Standard card for `"answer this"` (`needsScreen` refusal from the Mac).
  public static let needsScreen = PhoneActionUnsupported(
    code: "needsScreen",
    title: "Cannot see the screen",
    message: "A keyboard cannot see what is in front of you.",
    suggestion: "Name the mail instead, such as \"reply to the mail about Friday\"."
  )

  /// Decodes a protocol v2 `refused` line with `code == "needsScreen"`.
  public static func decode(from data: Data) -> PhoneActionUnsupported? {
    struct Refused: Decodable {
      let v: Int
      let type: String
      let code: String
      let message: String?
    }
    guard let line = try? JSONDecoder().decode(Refused.self, from: data),
      line.v == 2, line.type == "refused", line.code == "needsScreen"
    else { return nil }
    let msg = line.message?.trimmingCharacters(in: .whitespacesAndNewlines)
    return PhoneActionUnsupported(
      code: line.code,
      title: Self.needsScreen.title,
      message: (msg?.isEmpty == false ? msg! : Self.needsScreen.message),
      suggestion: Self.needsScreen.suggestion
    )
  }
}

// MARK: Protocol v2 phone answers

/// Outgoing JSON answer from the phone to `POST /api/sotto/takes/:id/answer`.
public enum PhoneCardAnswer: Equatable, Sendable {
  case hold(cardId: Int, digest: String)
  case cancel(cardId: Int)
  case pickFolder(cardId: Int, folder: String)

  /// Encodes the answer as compact single-line protocol v2 JSON.
  public func encoded() -> Data? {
    struct HoldPayload: Encodable {
      let v = 2
      let type = "hold"
      let cardId: Int
      let digest: String
    }
    struct CancelPayload: Encodable {
      let v = 2
      let type = "cancel"
      let cardId: Int
    }
    struct PickFolderPayload: Encodable {
      let v = 2
      let type = "pickFolder"
      let cardId: Int
      let folder: String
    }
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    switch self {
    case .hold(let cardId, let digest):
      return try? encoder.encode(HoldPayload(cardId: cardId, digest: digest))
    case .cancel(let cardId):
      return try? encoder.encode(CancelPayload(cardId: cardId))
    case .pickFolder(let cardId, let folder):
      return try? encoder.encode(PickFolderPayload(cardId: cardId, folder: folder))
    }
  }
}

// MARK: Pure state machine for the phone action card sheet

/// Pure coordinator for the phone action card UI: folder selection, hold confirmation, read-only
/// calendar answers, and "answer this" unsupported notices.
public struct PhoneActionPresentation: Equatable, Sendable {
  public enum State: Equatable, Sendable {
    case hidden
    /// Asking the user to pick one of the Mac's configured project folders (`agentAskFolder`).
    /// Hold button is strictly hidden here.
    case pickingFolder(card: PhoneActionCard, pendingFolder: String?)
    /// Confirmable card (`send`, `draft`, `event`, or `agent` with a folder).
    case confirming(card: PhoneActionCard, hold: PhoneActionHold)
    /// Hold completed once; waiting for the Mac's terminal `result` or `error`.
    case sending(card: PhoneActionCard)
    /// Read-only answer (e.g. calendar question). Tap inserts at cursor, copies, or dismisses.
    case answer(PhoneActionAnswer)
    /// Unsupported request such as "answer this" (`needsScreen`).
    case unsupported(PhoneActionUnsupported)
  }

  public enum Effect: Equatable, Sendable {
    case sendAnswer(PhoneCardAnswer)
    case insertText(String)
    case copyText(String)
    case dismiss
  }

  public private(set) var state: State = .hidden

  public init(state: State = .hidden) {
    self.state = state
  }

  /// Presents a protocol v2 `card` from the Mac.
  public mutating func show(card: PhoneActionCard, at now: TimeInterval) {
    if card.canConfirmWithHold {
      let hold = PhoneActionHold(
        shownAt: now,
        readingMs: card.effectiveReadingMs,
        expiresInMs: card.expiresInMs
      )
      state = .confirming(card: card, hold: hold)
    } else {
      state = .pickingFolder(card: card, pendingFolder: nil)
    }
  }

  /// Presents a read-only calendar/mail/files answer.
  public mutating func show(answer: PhoneActionAnswer) {
    state = .answer(answer)
  }

  /// Presents an unsupported state such as `"answer this"` (`needsScreen`).
  public mutating func show(unsupported: PhoneActionUnsupported) {
    state = .unsupported(unsupported)
  }

  /// User picked a folder choice on an `agentAskFolder` card.
  ///
  /// Only accepts an exact path from `card.folderChoices`, and ignores duplicate taps while
  /// waiting for the Mac to emit the updated `agent` card. Never enables hold locally.
  public mutating func pickFolder(_ path: String) -> [Effect] {
    guard case .pickingFolder(let card, nil) = state,
      card.folderChoices.contains(where: { $0.path == path })
    else { return [] }
    state = .pickingFolder(card: card, pendingFolder: path)
    return [.sendAnswer(.pickFolder(cardId: card.cardId, folder: path))]
  }

  /// Called when `HoldRingButton` completes its hold on the current confirmable card.
  ///
  /// Computes the digest from the exact rendered `PhoneActionCard` using `digest` and transitions
  /// to `.sending` so a second completion cannot send again.
  public mutating func completeHold(digest: (PhoneActionCard) -> String) -> [Effect] {
    guard case .confirming(let card, _) = state, card.canConfirmWithHold else { return [] }
    let hex = card.digest(using: digest)
    state = .sending(card: card)
    return [.sendAnswer(.hold(cardId: card.cardId, digest: hex))]
  }

  /// User tapped Cancel on an action or folder-picker card.
  public mutating func cancel() -> [Effect] {
    switch state {
    case .pickingFolder(let card, _), .confirming(let card, _):
      state = .hidden
      return [.sendAnswer(.cancel(cardId: card.cardId)), .dismiss]
    case .answer, .unsupported:
      state = .hidden
      return [.dismiss]
    case .sending, .hidden:
      return []
    }
  }

  /// Card expired before a hold completed.
  public mutating func expire() -> [Effect] {
    switch state {
    case .pickingFolder, .confirming:
      state = .hidden
      return [.dismiss]
    case .sending, .answer, .unsupported, .hidden:
      return []
    }
  }

  /// User tapped Insert on a read-only answer card.
  public mutating func insertAnswer() -> [Effect] {
    guard case .answer(let answer) = state else { return [] }
    state = .hidden
    return [.insertText(answer.text), .dismiss]
  }

  /// User tapped Copy on a read-only answer card.
  public mutating func copyAnswer() -> [Effect] {
    guard case .answer(let answer) = state else { return [] }
    return [.copyText(answer.text)]
  }

  /// User dismissed an answer or unsupported card.
  public mutating func dismiss() -> [Effect] {
    switch state {
    case .answer, .unsupported:
      state = .hidden
      return [.dismiss]
    case .pickingFolder, .confirming, .sending, .hidden:
      return []
    }
  }
}
