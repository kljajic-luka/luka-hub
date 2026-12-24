import Foundation

/// A take that comes from the iPhone, and what the Mac answers (ADR 0086 decisions 7, 8 and 10).
///
/// The phone has no CLI, so a direction runs here. The phone posts one JSON object to the hub at
/// `POST /api/sotto/takes`. The hub starts `Sotto --remote`, hands the object over as one line on
/// standard input, and passes the answer lines back as they come, each as a server-sent event
/// whose name is the line's `type` and whose data is the line.
///
/// This comment is the protocol. The hub and the phone are built against it. All text here is made up.
///
/// **Startup line** (stdout, for the hub alone):
///
///     {"type":"ready","v":1,"versions":[1,2]}
///
/// Only after this line does the hub hand the take over. Keeping `"v":1` preserves Slice 14 hubs;
/// `"versions":[1,2]` advertises v2 support for interactive action cards.
///
/// **The take**, version 1 (unchanged for Slice 14) or version 2 (adds mail, calendar and Claude
/// sessions with hold-to-confirm cards). Secrets are masked and the 1.5 second undo window is over
/// before the phone sends it.
///
///     {"v":1,"text":"We could maybe meet on Friday, if that suits you.","directions":["make this shorter"]}
///     {"v":1,"material":"The draft that stood before the cursor.","directions":["put this in Serbian"]}
///     {"v":2,"text":"","directions":["mail Ana that Friday works"]}
///     {"v":2,"text":"","directions":["have Claude fix the failing test in the hub"]}
///
/// - `text`: his words of this take, with the directions taken out. May be left out.
/// - `material`: the selection, or else the text before the cursor. Used only for rewrites when
///   `text` has no words. Never used for agent tasks or connector asks.
/// - `directions`: what `Directions.split` found on the phone, in order, without the name.
/// - A v1 take still refuses `agentTask` and `connectorAsk` before anything runs.
/// - A v2 take accepts rewrites, research, connector asks (except those needing the Mac's screen,
///   such as "answer this", which are refused immediately with `needsScreen`), and agent tasks.
/// - A field the Mac does not know is left alone. It can never choose a model, a program or a folder.
///
/// **Hub take event** (v2 only, SSE `event: take`, emitted by the hub relay right after `ready`):
///
///     {"takeId":"<opaque-random-id>","type":"take","v":2}
///
/// The phone uses `takeId` as the `:id` parameter when calling `POST /api/sotto/takes/:id/answer`.
///
/// **Steps**, as they happen, and none before the run really began. `pages` comes with `reading`.
///
///     {"label":"Sent to Claude","step":"sent","type":"step","v":1}
///     {"label":"Reading 2 pages","pages":2,"step":"reading","type":"step","v":1}
///     {"label":"Looking at your calendar","step":"looking","type":"step","v":2}
///     {"label":"Sending","step":"sending","type":"step","v":2}
///
/// `step` is `sent`, `searching`, `reading`, `writing`, `looking` or `sending`. `label` is the
/// line the card shows.
///
/// **Action card** (v2 only, stdout, when a call that changes something or a Claude session waits
/// for the phone's hold):
///
///     {"body":"Friday works for me.","cardId":1,"expiresInMs":120000,"kind":"send","lines":[{"amber":false,"label":"From","value":"me@example.net · Gmail"},{"amber":false,"label":"To","value":"pat@example.com"},{"amber":false,"label":"Subject","value":"Friday"}],"notes":[],"readingMs":2000,"title":"Send this mail?","type":"card","v":2,"verb":"Send"}
///     {"body":"Fix the failing test.","cardId":1,"expiresInMs":120000,"kind":"agentAskFolder","lines":[{"amber":false,"label":"Session","value":"sotto-fix-failing-test-0k3"}],"notes":[],"readingMs":0,"session":{"choices":[{"name":"luka-ai-hub","path":"/Users/someone/projects/luka-ai-hub"}],"name":"sotto-fix-failing-test-0k3","prompt":"Fix the failing test."},"title":"Which project?","type":"card","v":2,"verb":"Start"}
///
/// - `cardId`: integer starting at 1; increments on a revised card (e.g. after `pickFolder`).
/// - `kind`: `"send"`, `"draft"`, `"event"`, `"agent"` or `"agentAskFolder"`.
/// - `title`: card heading. `verb`: short button label (`"Send"`, `"Save"`, `"Add"`, `"Start"`).
/// - `readingMs`: 2000 for `"send"` and `"event"` with guests; 700 for `"draft"`, `"event"`
///   without guests, and `"agent"`; 0 for `"agentAskFolder"`.
/// - `expiresInMs`: 120000. Without a hold within this limit the Mac refuses the call and exits.
/// - `lines`: `[{"label":"...","value":"...","amber":false}]` with amber lines first.
/// - `body`: full text of the mail, event description, or Claude session prompt.
/// - `notes`: small-print strings (may be empty).
/// - `session`: present only for `"agent"` and `"agentAskFolder"`: `name`, `prompt`, `choices`
///   (`[{"name":"...","path":"..."}]`), plus `folder`, `folderName`, `folderSource` (`"spoken"` or
///   `"picked"`) once a folder is known.
///
/// **Phone answer** (v2 only, stdin line 2+, sent via `POST /api/sotto/takes/:id/answer`):
///
///     {"v":2,"type":"hold","cardId":1,"digest":"<64-lowercase-hex-sha256>"}
///     {"v":2,"type":"cancel","cardId":1}
///     {"v":2,"type":"pickFolder","cardId":1,"folder":"/exact/path"}
///
/// - `hold`: confirms the card after reading time. `digest` is `ActionCardDigest.compute(for:)` of
///   the exact rendered card payload. The Mac recomputes it from the stored `ActionCall`/`ActionCard`;
///   a mismatch refuses the call with error `changed`.
/// - `cancel`: drops the card and refuses any held call. Ends with refusal `cancelled`.
/// - `pickFolder`: valid only for `agentAskFolder`. Folder must match one of the configured projects
///   in `AgentSettings.projects`. Emits an updated `card` with `kind: "agent"` and `cardId + 1`.
/// - Once per take: a second `hold`, late `hold`, lost connection, or unclear outcome never sends again.
/// - On the phone a Claude session ALWAYS requires `hold` regardless of the Mac's auto-start switch.
///
/// **One last line** ends every take. It is a result, a refusal or an error.
///
///     {"blocks":[],"changed":true,"directions":[{"done":true}],"linksRemoved":0,"lost":0,"ms":1400,"text":"Friday?","type":"result","v":1}
///     {"blocks":[],"changed":true,"directions":[{"done":true}],"kind":"rewrite","linksRemoved":0,"lost":0,"ms":1400,"text":"Friday?","type":"result","v":2}
///     {"kind":"answer","ms":3200,"notes":[],"text":"You are free after two.","type":"result","v":2}
///     {"done":"Mail sent","kind":"done","ms":4500,"type":"result","v":2}
///     {"folderName":"luka-ai-hub","kind":"agentStarted","ms":2100,"sessionId":"da889c3b","sessionName":"sotto-fix-failing-test-hub-0k3","type":"result","v":2}
///     {"code":"agentTask","message":"A task for Claude comes later on the iPhone","type":"refused","v":1}
///     {"code":"needsScreen","message":"A keyboard cannot see what is in front of you","type":"refused","v":2}
///     {"code":"cancelled","message":"Cancelled. Nothing was changed","type":"refused","v":2}
///     {"code":"expired","message":"Timed out. Nothing was changed","type":"refused","v":2}
///     {"code":"atLimit","message":"Claude is at its limit","type":"error","v":1}
///     {"code":"changed","message":"The call changed after it was shown","type":"error","v":2}
///
/// **Sessions list mode** (`Sotto --remote-sessions`, `GET /api/sotto/sessions`):
/// Prints one JSON line and exits:
///
///     {"sessions":[{"folder":"luka-ai-hub","id":"da889c3b","name":"sotto-fix-failing-test-hub-0k3","state":"working","updatedAt":"2026-12-23T20:41:14Z"}],"type":"sessions","v":2}
///
/// `state` is `"working"`, `"needsMe"` or `"done"`.
///
/// The hub answers `switchedOff` and `busy` itself, before any stream, as a plain JSON body with
/// the same fields and the status 503. A body that is too large or is no JSON object gets a
/// refusal the same way, with 413 or 400. Without the hub's sign-in the answer is a 401. In the
/// stream the hub also sends a `ping` event with `{}` every 15 seconds. When the phone closes the
/// connection the run on the Mac ends at once.
public enum RemoteProtocol {
  public static let version = 1
  public static let actionsVersion = 2

  /// The longest line that is read. Every text below at its limit still fits, whatever its letters.
  public static let lineBytes = 128 * 1024
  /// The longest phone answer line (hold, cancel or pickFolder).
  public static let answerBytes = 4 * 1024
  /// Lengths in UTF-16 units. A dictation of ten minutes is about 9,000.
  public static let longestText = 12_000
  /// The screen context keeps no more than this and drops what is longer without a word, so a
  /// longer material is refused here and never quietly replaced by nothing.
  public static let longestMaterial = ScreenContext.limit
  public static let longestDirection = 400
  public static let mostDirections = 8
  /// How long an action card waits for a hold before expiring and refusing the call.
  public static let cardExpiresMs = 120_000
  /// Reading time before a hold counts: draft, event without guests, or Claude session.
  public static let readForMs = 700
  /// Reading time before a hold counts: mail that leaves or event with guests.
  public static let readForSendingMs = 2_000
}

/// Why the Mac does not run a take, or why a card ended without running.
public enum RemoteRefusal: String, Error, CaseIterable, Sendable {
  case unreadable, wrongVersion, tooLong
  /// A plain take. It lands on the phone and has no business here.
  case noDirection
  /// The take was not split the way the Mac splits it: a direction that is not one direction, or
  /// words that still hold one.
  case badSplit
  /// Work for a Claude session, or something in his mail, calendar or files (refused in v1 only).
  case agentTask, connectorAsk
  /// "Answer this": the keyboard cannot see what is in front of him on the screen.
  case needsScreen
  /// He cancelled the card on the phone. Nothing was changed.
  case cancelled
  /// Nobody held the card within the time limit. Nothing was changed.
  case expired
  /// Connectors are switched off in Sotto's menu on the Mac.
  case connectorsOff

  public var message: String {
    switch self {
    case .unreadable: return "The Mac could not read the take"
    case .wrongVersion: return "Sotto on the Mac and on the iPhone do not match"
    case .tooLong: return "Too long to send"
    case .noDirection: return "Nothing was asked of Sotto"
    case .badSplit: return "The direction was not clear"
    case .agentTask: return "A task for Claude comes later on the iPhone"
    case .connectorAsk: return "Mail, calendar and files come later on the iPhone"
    case .needsScreen: return "A keyboard cannot see what is in front of you"
    case .cancelled: return "Cancelled. Nothing was changed"
    case .expired: return "Timed out. Nothing was changed"
    case .connectorsOff: return "Mail, calendar and files are switched off on the Mac"
    }
  }
}

/// Why a take that could run gave no result.
public enum RemoteError: String, CaseIterable, Sendable {
  /// He has to sign in to Claude on the Mac.
  case notSignedIn
  /// Sotto on the Mac is missing, too old, or has no Claude profile chosen.
  case notSetUp
  case atLimit, timedOut
  /// The run showed tools or a sign-in Sotto does not allow, and was stopped.
  case notAllowed
  /// Anything else: another try may work.
  case failed
  /// These two are the hub's own.
  case busy, switchedOff
  /// The call or card changed after it was drawn (or digest/cardId did not match). Nothing ran.
  case changed
  /// The call ran or started, and what came back was unclear. Sotto never tries again.
  case unclear
  /// No projects are configured in Sotto's menu on the Mac.
  case noProjects
  /// No connector is connected on the Mac's Claude login.
  case noConnectors
  /// Claude Code has never been opened in this project folder on the Mac.
  case notTrusted
  /// The mail connector has no sending address configured in Sotto's menu on the Mac.
  case noAccount
}

/// A take from the phone, after the Mac's own checks.
///
/// The phone has already looked for a name, masked and waited. None of that is taken on trust:
/// what is wrong here is refused before there is anything to send.
public struct RemoteTake: Equatable {
  public enum Kind: Equatable {
    case rewrite
    case connector(ConnectorAsk)
    case agent(AgentAsk)
  }

  public let version: Int
  public let text: String
  public let material: String
  public let directions: [Direction]
  public let kind: Kind

  private struct Version: Decodable { let v: Int }
  private struct Fields: Decodable {
    let text: String?
    let material: String?
    let directions: [String]?
  }

  /// Protocol version declared by a take line if supported (1 or 2), otherwise 1.
  public static func responseVersion(for line: Data) -> Int {
    guard line.count <= RemoteProtocol.lineBytes,
      let version = try? JSONDecoder().decode(Version.self, from: line),
      version.v == RemoteProtocol.actionsVersion
    else { return RemoteProtocol.version }
    return RemoteProtocol.actionsVersion
  }

  public static func read(_ line: Data) -> Result<RemoteTake, RemoteRefusal> {
    guard line.count <= RemoteProtocol.lineBytes else { return .failure(.tooLong) }
    // The version first: another version may have other fields.
    guard let version = try? JSONDecoder().decode(Version.self, from: line) else { return .failure(.unreadable) }
    guard version.v == RemoteProtocol.version || version.v == RemoteProtocol.actionsVersion else { return .failure(.wrongVersion) }
    guard let fields = try? JSONDecoder().decode(Fields.self, from: line) else { return .failure(.unreadable) }
    let text = (fields.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let material = (fields.material ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let asked = fields.directions ?? []
    guard !asked.isEmpty else { return .failure(.noDirection) }
    guard text.utf16.count <= RemoteProtocol.longestText, material.utf16.count <= RemoteProtocol.longestMaterial,
      asked.count <= RemoteProtocol.mostDirections, asked.allSatisfy({ $0.utf16.count <= RemoteProtocol.longestDirection })
    else { return .failure(.tooLong) }
    // His own words are looked at too. A material is not: a draft may quote anything.
    let names = Set(Directions.accepted())
    let addressed = Directions.sentences(text).compactMap { AgentAsks.addressed($0.sentence, names: names) }
    if version.v == RemoteProtocol.version {
      // Version 1 (Slice 14): agent tasks and connector asks are always refused.
      for said in asked + addressed {
        if AgentAsks.task(in: said) != nil { return .failure(.agentTask) }
        if ActionAsks.kind(of: said) != nil { return .failure(.connectorAsk) }
      }
      return readRewrite(version: version.v, text: text, material: material, asked: asked)
    }

    // Version 2: any hidden direction or action ask inside `text` is a bad split, while plain
    // sentences that only talk about Sotto or Atlas ("Sotto works well today.") stay text.
    guard addressed.allSatisfy({ AgentAsks.task(in: $0) == nil && ActionAsks.kind(of: $0) == nil }),
      Directions.split(text).isPlain
    else { return .failure(.badSplit) }
    let hasAgent = asked.contains { AgentAsks.task(in: $0) != nil }
    let hasConnector = asked.contains { ActionAsks.kind(of: $0) != nil }
    if hasAgent || hasConnector {
      // An agent task or connector ask must stand alone (one direction, one sentence).
      guard asked.count == 1, let single = asked.first else { return .failure(.badSplit) }
      guard Directions.sentences(single).count == 1 else { return .failure(.badSplit) }
      if let task = AgentAsks.task(in: single) {
        guard task.count <= AgentAsks.longestTask, text.count <= AgentAsks.longestRest else { return .failure(.tooLong) }
        return .success(RemoteTake(version: version.v, text: text, material: "", directions: [], kind: .agent(AgentAsk(task: task, rest: text))))
      }
      if let found = ActionAsks.kind(of: single) {
        if found.needsScreen { return .failure(.needsScreen) }
        guard single.count <= AgentAsks.longestTask, text.count <= AgentAsks.longestRest else { return .failure(.tooLong) }
        return .success(
          RemoteTake(version: version.v, text: text, material: "", directions: [], kind: .connector(ConnectorAsk(said: single, rest: text, topic: found.topic, needsScreen: false)))
        )
      }
      return .failure(.badSplit)
    }
    return readRewrite(version: version.v, text: text, material: material, asked: asked)
  }

  private static func readRewrite(version: Int, text: String, material: String, asked: [String]) -> Result<RemoteTake, RemoteRefusal> {
    // Words that still hold a direction were not split.
    guard Directions.split(text).isPlain else { return .failure(.badSplit) }
    var directions: [Direction] = []
    for said in asked {
      // Read again by the rule that finds one in a take. A direction with a second sentence
      // behind it, or with nothing in it, comes back as something else than one direction.
      let again = Directions.split("\(Directions.name), \(said)")
      guard again.text.isEmpty, again.directions.count == 1 else { return .failure(.badSplit) }
      directions += again.directions
    }
    return .success(RemoteTake(version: version, text: text, material: text.isEmpty ? material : "", directions: directions, kind: .rewrite))
  }

  /// The numbers of the phone's own placeholders in what it sent.
  var placeholders: Set<Int> { Self.placeholders(in: ([text, material] + directions.map(\.said)).joined(separator: "\n")) }

  static func placeholders(in text: String) -> Set<Int> {
    let whole = text as NSString
    let matches = placeholder.matches(in: text, range: NSRange(location: 0, length: whole.length))
    // A number too long to read is nobody's either.
    return Set(matches.map { Int(whole.substring(with: $0.range(at: 1))) ?? -1 })
  }

  private static let placeholder = try! NSRegularExpression(pattern: "\(SecretsMask.tag)_([0-9]+)")
}

/// An answer sent by the phone while a v2 action card waits (stdin line 2+).
public enum RemoteAnswer: Equatable, Sendable {
  case hold(cardId: Int, digest: String)
  case cancel(cardId: Int)
  case pickFolder(cardId: Int, folder: String)

  private struct Envelope: Decodable {
    let v: Int
    let type: String
    let cardId: Int
    let digest: String?
    let folder: String?
  }

  public static func read(_ line: Data) -> Result<RemoteAnswer, RemoteRefusal> {
    guard line.count <= RemoteProtocol.answerBytes else { return .failure(.tooLong) }
    guard let envelope = try? JSONDecoder().decode(Envelope.self, from: line) else { return .failure(.unreadable) }
    guard envelope.v == RemoteProtocol.actionsVersion else { return .failure(.wrongVersion) }
    guard envelope.cardId > 0 else { return .failure(.unreadable) }
    switch envelope.type {
    case "hold":
      guard let digest = envelope.digest, ActionCardDigest.isHexDigest(digest) else { return .failure(.unreadable) }
      return .success(.hold(cardId: envelope.cardId, digest: digest))
    case "cancel":
      return .success(.cancel(cardId: envelope.cardId))
    case "pickFolder":
      guard let folder = envelope.folder, folder.hasPrefix("/"), !folder.contains("\n"), !folder.contains("\0") else { return .failure(.unreadable) }
      return .success(.pickFolder(cardId: envelope.cardId, folder: folder))
    default:
      return .failure(.unreadable)
    }
  }
}

/// The take's one line, collected from the pipe. It stops at the limit, so whatever is on the
/// other side cannot fill the memory.
public struct RemoteInput {
  public enum Read: Equatable {
    case more
    case line(Data)
    case tooLong
  }

  private var held = Data()

  public init() {}

  /// No bytes means the pipe closed: what came is the line, with or without a line break.
  public mutating func feed(_ data: Data) -> Read {
    if let end = data.firstIndex(of: 0x0A) {
      held.append(data[..<end])
      return held.count > RemoteProtocol.lineBytes ? .tooLong : .line(held)
    }
    held.append(data)
    if held.count > RemoteProtocol.lineBytes { return .tooLong }
    return data.isEmpty ? .line(held) : .more
  }
}

/// Reads newline-delimited messages from a pipe for v2 interactive takes, enforcing a per-line byte
/// limit without losing trailing bytes after a newline.
public struct RemoteLineReader {
  public enum Event: Equatable {
    case line(Data)
    case tooLong
    case closed
  }

  private var buffer = Data()
  public var limit: Int

  public init(limit: Int = RemoteProtocol.lineBytes) {
    self.limit = limit
  }

  /// Feeds bytes from the pipe (empty `Data` means EOF) and returns all complete events.
  public mutating func feed(_ data: Data) -> [Event] {
    if data.isEmpty {
      if buffer.isEmpty { return [.closed] }
      let remaining = buffer
      buffer.removeAll(keepingCapacity: false)
      return [remaining.count > limit ? .tooLong : .line(remaining), .closed]
    }
    buffer.append(data)
    var events: [Event] = []
    while let end = buffer.firstIndex(of: 0x0A) {
      let line = Data(buffer[buffer.startIndex..<end])
      buffer.removeSubrange(buffer.startIndex...end)
      events.append(line.count > limit ? .tooLong : .line(line))
    }
    if buffer.count > limit {
      buffer.removeAll(keepingCapacity: false)
      events.append(.tooLong)
    }
    return events
  }
}
