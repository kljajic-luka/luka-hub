import Foundation

/// A connector as the CLI reports it when asked.
public struct ActionServerState: Equatable, Sendable {
  public let name: String
  /// "connected", "pending", "failed", "needs-auth".
  public let status: String
  /// "claudeai" for a connector of the Claude account. Anything else is a server from a
  /// settings file, and no action run may see one.
  public let source: String

  public init(name: String, status: String, source: String) {
    self.name = name
    self.status = status
    self.source = source
  }
}

/// What one line of an action run means to Sotto.
public enum ActionEvent: Equatable, Sendable {
  /// The answer to "which servers are there": asked before anything is sent.
  case servers([ActionServerState])
  /// The run's first line: what it loaded and how it signed in.
  case started(EngineStart)
  /// The run wants to make a call and waits for Sotto's answer. `input` is the call's input
  /// as JSON with sorted keys.
  case call(request: String, toolUse: String?, tool: String, server: String?, source: String?, input: String)
  /// A question of the CLI that is not a call. It is refused.
  case question(request: String)
  /// What came back from a call.
  case result(toolUse: String, text: String, isError: Bool)
  /// The result line.
  case finished(EngineFinish)
}

/// The lines Sotto and the CLI exchange in an action run (ADR 0085, "Measured": the hold).
///
/// The CLI writes one JSON object per line. Before a connector call runs, it writes a
/// question with the tool's name and its exact input, and waits for the answer on standard
/// input. This is the SDK host's protocol, checked against CLI 2.1.340. A line this code
/// does not know is skipped: an unknown question is refused, never allowed.
public enum ActionStream {
  // MARK: What Sotto writes

  static func line(_ object: [String: Any]) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]) else { return "" }
    return String(decoding: data, as: UTF8.self) + "\n"
  }

  /// "Which servers are there?"
  public static func statusLine(id: String) -> String {
    line(["type": "control_request", "request_id": id, "request": ["subtype": "mcp_status"]])
  }

  /// The take, as the one message of the run.
  public static func messageLine(_ text: String) -> String {
    line(["type": "user", "message": ["role": "user", "content": [["type": "text", "text": text]]]])
  }

  /// "Run it", with the input that runs. The CLI runs what this line carries, so the input
  /// here is the one the card was read from.
  public static func allowLine(request: String, input: String) -> String? {
    guard let data = input.data(using: .utf8), let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
    return line(["type": "control_response", "response": ["subtype": "success", "request_id": request, "response": ["behavior": "allow", "updatedInput": object]]])
  }

  /// "Do not run it", with the reason the model reads.
  public static func denyLine(request: String, message: String) -> String {
    line(["type": "control_response", "response": ["subtype": "success", "request_id": request, "response": ["behavior": "deny", "message": message]]])
  }

  // MARK: What Sotto reads

  /// JSON with sorted keys: the same input always gives the same text.
  static func canonical(_ value: Any) -> String? {
    guard JSONSerialization.isValidJSONObject(value), let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .withoutEscapingSlashes]) else { return nil }
    return String(decoding: data, as: UTF8.self)
  }

  /// The events in one line of output.
  public static func events(in text: String) -> [ActionEvent] {
    guard let data = text.data(using: .utf8), let line = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return [] }
    switch line["type"] as? String {
    case "control_request":
      guard let id = line["request_id"] as? String, let request = line["request"] as? [String: Any] else { return [] }
      guard request["subtype"] as? String == "can_use_tool", let tool = request["tool_name"] as? String, let input = canonical(request["input"] ?? [:]) else {
        return [.question(request: id)]
      }
      let server = request["mcp_server"] as? [String: Any]
      return [.call(request: id, toolUse: request["tool_use_id"] as? String, tool: tool, server: server?["name"] as? String, source: server?["source"] as? String, input: input)]
    case "control_response":
      guard let response = line["response"] as? [String: Any], let inner = response["response"] as? [String: Any], let listed = inner["mcpServers"] as? [Any] else { return [] }
      // An entry this code cannot read is kept as one of unknown origin, which refuses the run.
      return [.servers(listed.map { entry in
        let server = entry as? [String: Any]
        return ActionServerState(name: server?["name"] as? String ?? "?", status: server?["status"] as? String ?? "?", source: server?["source"] as? String ?? "?")
      })]
    case "user":
      return results(line)
    case "system", "result":
      return (ClaudeStream.events(from: line) ?? []).compactMap { event in
        switch event {
        case .started(let start): return .started(start)
        case .finished(let finish): return .finished(finish)
        default: return nil
        }
      }
    default:
      return []
    }
  }

  private static func results(_ line: [String: Any]) -> [ActionEvent] {
    guard let message = line["message"] as? [String: Any], let blocks = message["content"] as? [Any] else { return [] }
    return blocks.compactMap { entry in
      guard let block = entry as? [String: Any], block["type"] as? String == "tool_result", let id = block["tool_use_id"] as? String else { return nil }
      var text = ""
      if let content = block["content"] as? String {
        text = content
      } else if let parts = block["content"] as? [Any] {
        text = parts.compactMap { ($0 as? [String: Any])?["text"] as? String }.joined(separator: "\n")
      }
      return .result(toolUse: id, text: text, isError: block["is_error"] as? Bool ?? false)
    }
  }

  // MARK: The mail a reply answers

  /// The addresses in the header fields of a mail the run read: who wrote it and whom it went
  /// to. An address in the mail's text does not count: text is where a planted one would be.
  public static func headerAddresses(in result: String) -> [String] {
    guard let data = result.data(using: .utf8), let value = try? JSONSerialization.jsonObject(with: data) else { return [] }
    return headerAddresses(of: value)
  }

  /// A mail the run read, found by its id: who wrote it, its subject, and every address in
  /// its header fields.
  public struct ReadMail: Equatable, Sendable {
    public let from: String?
    public let subject: String?
    public let headers: [String]
  }

  static let idKeys: Set<String> = ["id", "messageid", "message_id", "threadid", "thread_id", "conversationid", "conversation_id"]

  /// The mail with exactly this id in what a reading call returned, or nil. The id has to be
  /// the whole value of an id field: an id that only occurs inside some text finds nothing.
  /// For a thread, the headers are those of all its mails, and the sender and subject are
  /// those of its last mail.
  public static func mail(_ id: String, in result: String) -> ReadMail? {
    guard !id.isEmpty, let data = result.data(using: .utf8), let value = try? JSONSerialization.jsonObject(with: data) else { return nil }
    var found: [String: Any]?
    func search(_ value: Any) {
      guard found == nil else { return }
      if let map = value as? [String: Any] {
        if map.contains(where: { idKeys.contains($0.key.lowercased()) && ($0.value as? String) == id }) {
          found = map
          return
        }
        for inner in map.values { search(inner) }
      } else if let list = value as? [Any] {
        for inner in list { search(inner) }
      }
    }
    search(value)
    guard let found else { return nil }
    // A thread: its last mail says who wrote last and under which subject.
    let last = ((found["messages"] as? [Any])?.last as? [String: Any]) ?? found
    func field(_ name: String, in map: [String: Any]) -> String? {
      for (key, inner) in map where key.lowercased() == name {
        if let text = inner as? String { return text }
        if let nested = inner as? [String: Any] { return (nested["email"] ?? nested["address"] ?? nested["emailAddress"]).flatMap { plainText($0) } }
      }
      // Headers as a list of {name, value}.
      for inner in map.values {
        if let list = inner as? [[String: Any]], let hit = list.first(where: { ($0["name"] as? String)?.lowercased() == name }), let text = hit["value"] as? String { return text }
        if let nested = inner as? [String: Any], nested["headers"] != nil, let text = field(name, in: nested) { return text }
      }
      return nil
    }
    let from = (field("from", in: last) ?? field("sender", in: last)).flatMap { ActionSheet.addresses(in: $0).first }
    let subject = (field("subject", in: last) ?? field("subject", in: found)).map { ActionSheet.shownShort($0) }.flatMap { $0.isEmpty ? nil : $0 }
    return ReadMail(from: from, subject: subject, headers: headerAddresses(of: found))
  }

  private static func plainText(_ value: Any) -> String? {
    if let text = value as? String { return text }
    if let map = value as? [String: Any] { return (map["address"] ?? map["email"]) as? String }
    return nil
  }

  /// The addresses in the header fields of one parsed mail or thread.
  static func headerAddresses(of value: Any) -> [String] {
    var found: [String] = []
    func walk(_ value: Any, inHeader: Bool) {
      if let map = value as? [String: Any] {
        // A header as {name: "From", value: "..."}.
        if let name = (map["name"] as? String)?.lowercased(), headerKeys.contains(name.replacingOccurrences(of: "-", with: "")), let text = map["value"] as? String {
          found += ActionSheet.addresses(in: text)
        }
        for (key, inner) in map { walk(inner, inHeader: inHeader || headerKeys.contains(key.lowercased())) }
      } else if let list = value as? [Any] {
        for inner in list { walk(inner, inHeader: inHeader) }
      } else if inHeader, let text = value as? String {
        found += ActionSheet.addresses(in: text)
      }
    }
    walk(value, inHeader: false)
    return found
  }

  static let headerKeys: Set<String> = [
    "from", "to", "cc", "bcc", "sender", "replyto", "reply_to", "recipients", "torecipients", "ccrecipients", "bccrecipients", "organizer", "attendees"
  ]
}

/// Splits the bytes of a pipe into lines. It keeps only the unfinished last line.
public struct ActionLines: Sendable {
  private var pending = Data()
  /// A line longer than this is dropped: a mail thread is long, but not this long.
  static let limit = 8 * 1024 * 1024

  public init() {}

  public mutating func feed(_ data: Data) -> [String] {
    pending.append(data)
    var lines: [String] = []
    while let end = pending.firstIndex(of: 0x0A) {
      let line = pending[pending.startIndex..<end]
      if !line.isEmpty { lines.append(String(decoding: line, as: UTF8.self)) }
      pending.removeSubrange(pending.startIndex...end)
    }
    if pending.count > Self.limit { pending.removeAll() }
    return lines
  }
}

extension ActionEvent {
  /// A clean first line of a run, for the preview pictures: the Claude login, and no tool
  /// of the CLI's own. The app's own code never makes one: a run's first line comes from
  /// its process.
  public static let cleanStart = ActionEvent.started(EngineStart(model: "preview", tools: [], mcpServers: 1, apiKeySource: "none"))
}
