import Foundation

/// Parsed state of a Claude session listed for the iPhone app (ADR 0086 decision 10).
public enum RemoteSessionState: String, Codable, Equatable, Sendable, CaseIterable {
  case working
  case needsMe
  case done

  public var label: String {
    switch self {
    case .working: return "Working"
    case .needsMe: return "Needs you"
    case .done: return "Done"
    }
  }
}

/// One Claude session row serialized by `Sotto --remote-sessions` for the iPhone app
/// (ADR 0086 decision 10).
public struct RemoteSessionRow: Codable, Equatable, Sendable, Identifiable {
  public let id: String
  public let name: String
  /// Short project folder name (never the full home directory path).
  public let folder: String
  /// `"working"`, `"needsMe"`, or `"done"`.
  public let state: String
  /// ISO 8601 UTC timestamp of the last state change.
  public let updatedAt: String

  public init(id: String, name: String, folder: String, state: String, updatedAt: String) {
    self.id = id
    self.name = name
    self.folder = folder
    self.state = state
    self.updatedAt = updatedAt
  }

  public var parsedState: RemoteSessionState {
    RemoteSessionState(rawValue: state) ?? .done
  }
}

public typealias RemoteSessionEntry = RemoteSessionRow

/// Formats and decodes Sotto's own Claude sessions (`AgentBook`) for the protocol v2 sessions line.
public enum RemoteSessions {
  public static func stateString(for state: AgentState) -> String {
    switch state {
    case .working: return "working"
    case .needsYou: return "needsMe"
    case .done, .stopped: return "done"
    }
  }

  public static func rows(from book: AgentBook) -> [RemoteSessionRow] {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    return book.rows.map { entry in
      RemoteSessionRow(
        id: entry.id,
        name: entry.name,
        folder: entry.project,
        state: stateString(for: entry.state),
        updatedAt: formatter.string(from: entry.changedAt)
      )
    }
  }

  /// Single newline-terminated JSON line: `{"sessions":[...],"type":"sessions","v":2}\n`.
  public static func lineData(from book: AgentBook) -> Data {
    let rows = rows(from: book)
    let object: [String: Any] = [
      "v": RemoteProtocol.actionsVersion,
      "type": "sessions",
      "sessions": rows.map {
        ["id": $0.id, "name": $0.name, "folder": $0.folder, "state": $0.state, "updatedAt": $0.updatedAt] as [String: Any]
      },
    ]
    let fallback = Data(#"{"sessions":[],"type":"sessions","v":2}"#.utf8)
    let json = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])) ?? fallback
    return json + Data("\n".utf8)
  }

  /// Decodes a protocol v2 sessions response from `GET /api/sotto/sessions`.
  public static func decode(from data: Data) -> [RemoteSessionRow]? {
    struct Envelope: Decodable {
      let v: Int
      let type: String
      let sessions: [RemoteSessionRow]
    }
    guard let envelope = try? JSONDecoder().decode(Envelope.self, from: data),
      envelope.v == RemoteProtocol.actionsVersion,
      envelope.type == "sessions"
    else { return nil }
    return envelope.sessions
  }
}
