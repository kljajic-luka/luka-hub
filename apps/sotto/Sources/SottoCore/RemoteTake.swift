import Foundation

/// A take that comes from the iPhone, and what the Mac answers (ADR 0086 decision 8).
///
/// The phone has no CLI, so a direction runs here. The phone posts one JSON object to the hub at
/// `POST /api/sotto/takes`. The hub starts `Sotto --remote`, hands the object over as one line on
/// standard input, and passes the answer lines back as they come, each as a server-sent event
/// whose name is the line's `type` and whose data is the line.
///
/// This comment is the protocol. The phone is built against it. All text here is made up.
///
/// **The take**, version 1. Secrets are masked and the 1.5 second undo window is over before the
/// phone sends it.
///
///     {"v":1,"text":"We could maybe meet on Friday, if that suits you.","directions":["make this shorter"]}
///     {"v":1,"material":"The draft that stood before the cursor.","directions":["put this in Serbian"]}
///
/// - `text`: his words of this take, with the directions taken out. May be left out.
/// - `material`: the selection, or else the text before the cursor. The Mac works on it only when
///   `text` has no words. When both are sent, his words win and the material goes nowhere.
/// - `directions`: what `Directions.split` found on the phone, in order, without the name.
/// - A field the Mac does not know is left alone. It can never choose a model, a program or a folder.
///
/// **Steps**, as they happen, and none before the run really began. `pages` comes with `reading`.
///
///     {"label":"Sent to Claude","step":"sent","type":"step","v":1}
///     {"label":"Reading 2 pages","pages":2,"step":"reading","type":"step","v":1}
///
/// `step` is `sent`, `searching`, `reading` or `writing`. `label` is the line the Mac's card shows.
///
/// **One last line** ends every take. It is a result, a refusal or an error.
///
///     {"blocks":[],"changed":true,"directions":[{"done":true}],"linksRemoved":0,"lost":0,"ms":1400,"text":"Friday?","type":"result","v":1}
///
/// - `text`: everything that lands, blocks included. Spaces around the material are not kept.
/// - `changed`: false when nothing of Claude's is in `text`. Then the field stays as it is.
/// - `lost`: what the guard found missing. Above 0 the text does not land by itself: he looks first.
/// - `directions`: one per direction, in order, with `reason` when it was not done.
/// - `blocks`: what a look-up or research found: `direction` (from 1), `kind`, `title`, `sources`
///   and `text`, the marked block as it stands in the whole text.
/// - A placeholder of the phone's comes back as the phone wrote it, and the phone puts the value in.
///
///     {"code":"agentTask","message":"A task for Claude comes later on the iPhone","type":"refused","v":1}
///     {"code":"atLimit","message":"Claude is at its limit","type":"error","v":1}
///
/// A refusal means the take itself was not one the Mac runs, and nothing was sent to Claude: see
/// `RemoteRefusal`. An error means it could have run and did not: see `RemoteError`. After both,
/// his words land as he said them.
///
/// The hub answers `switchedOff` and `busy` itself, before any stream, as a plain JSON body with
/// the same fields and the status 503. A body that is too large or is no JSON object gets a
/// refusal the same way, with 413 or 400. Without the hub's sign-in the answer is a 401. In the
/// stream the hub also sends a `ping` event with `{}` every 15 seconds. When the phone closes the
/// connection the run on the Mac ends at once. The first line the binary writes,
/// `{"type":"ready","v":1}`, is for the hub alone: only then does it hand the take over.
public enum RemoteProtocol {
  public static let version = 1

  /// The longest line that is read. Every text below at its limit still fits, whatever its letters.
  public static let lineBytes = 128 * 1024
  /// Lengths in UTF-16 units. A dictation of ten minutes is about 9,000.
  public static let longestText = 12_000
  /// The screen context keeps no more than this and drops what is longer without a word, so a
  /// longer material is refused here and never quietly replaced by nothing.
  public static let longestMaterial = ScreenContext.limit
  public static let longestDirection = 400
  public static let mostDirections = 8
}

/// Why the Mac does not run a take. Nothing of it was sent anywhere.
public enum RemoteRefusal: String, Error, CaseIterable {
  case unreadable, wrongVersion, tooLong
  /// A plain take. It lands on the phone and has no business here.
  case noDirection
  /// The take was not split the way the Mac splits it: a direction that is not one direction, or
  /// words that still hold one.
  case badSplit
  /// Work for a Claude session, or something in his mail, calendar or files. Both need the hold,
  /// which this version does not have.
  case agentTask, connectorAsk

  public var message: String {
    switch self {
    case .unreadable: return "The Mac could not read the take"
    case .wrongVersion: return "Sotto on the Mac and on the iPhone do not match"
    case .tooLong: return "Too long to send"
    case .noDirection: return "Nothing was asked of Sotto"
    case .badSplit: return "The direction was not clear"
    case .agentTask: return "A task for Claude comes later on the iPhone"
    case .connectorAsk: return "Mail, calendar and files come later on the iPhone"
    }
  }
}

/// Why a take that could run gave no result.
public enum RemoteError: String, CaseIterable {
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
}

/// A take from the phone, after the Mac's own checks.
///
/// The phone has already looked for a name, masked and waited. None of that is taken on trust:
/// what is wrong here is refused before there is anything to send.
public struct RemoteTake: Equatable {
  public let text: String
  public let material: String
  public let directions: [Direction]

  private struct Version: Decodable { let v: Int }
  private struct Fields: Decodable {
    let text: String?
    let material: String?
    let directions: [String]?
  }

  public static func read(_ line: Data) -> Result<RemoteTake, RemoteRefusal> {
    guard line.count <= RemoteProtocol.lineBytes else { return .failure(.tooLong) }
    // The version first: another version may have other fields.
    guard let version = try? JSONDecoder().decode(Version.self, from: line) else { return .failure(.unreadable) }
    guard version.v == RemoteProtocol.version else { return .failure(.wrongVersion) }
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
    // Each on its own, and not only when it is the take's single one: narrower than on the Mac.
    // Asked first, because "have Claude fix it" is no direction to the rule below.
    for said in asked + addressed {
      if AgentAsks.task(in: said) != nil { return .failure(.agentTask) }
      if ActionAsks.kind(of: said) != nil { return .failure(.connectorAsk) }
    }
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
    return .success(RemoteTake(text: text, material: text.isEmpty ? material : "", directions: directions))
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
