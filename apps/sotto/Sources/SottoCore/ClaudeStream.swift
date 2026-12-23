import Foundation

// The Claude Code CLI, run with "-p --output-format stream-json --verbose --include-partial-messages",
// prints one JSON object per line. This file reads that stream and says what a finished run amounts
// to. Every shape here was read from streams recorded at CLI version 2.1.340, unless a comment says
// it is constructed. The CLI adds event types and fields often, so anything unknown is skipped.

/// How a run began: the first line the CLI prints.
public struct EngineStart: Equatable, Sendable {
  public let model: String
  /// The tools the model can see. Empty for a rewrite.
  public let tools: [String]
  public let mcpServers: Int
  /// "none" on a subscription sign-in. Anything else means a key took over.
  public let apiKeySource: String

  public init(model: String, tools: [String], mcpServers: Int, apiKeySource: String) {
    self.model = model
    self.tools = tools
    self.mcpServers = mcpServers
    self.apiKeySource = apiKeySource
  }
}

/// Tokens of the whole run, over every model it used, as the result line counts them.
public struct EngineUsage: Equatable, Sendable {
  public let inputTokens: Int
  public let outputTokens: Int
  public let cacheReadTokens: Int
  public let cacheCreationTokens: Int

  public init(inputTokens: Int, outputTokens: Int, cacheReadTokens: Int, cacheCreationTokens: Int) {
    self.inputTokens = inputTokens
    self.outputTokens = outputTokens
    self.cacheReadTokens = cacheReadTokens
    self.cacheCreationTokens = cacheCreationTokens
  }
}

/// The result line: the last word of a run.
public struct EngineFinish: Equatable, Sendable {
  /// True on a failed sign-in, an unknown model or a used-up limit, even though the CLI still
  /// calls the result a success.
  public let isError: Bool
  /// The answer, or the CLI's own error text when `isError` is true.
  public let text: String
  public let durationMs: Int
  public let apiDurationMs: Int
  public let turns: Int
  public let usage: EngineUsage
  /// "completed" for a normal end, "api_error" when the request failed.
  public let terminalReason: String?
  public let apiErrorStatus: Int?
  /// How many tool calls were refused.
  public let permissionDenials: Int

  public init(
    isError: Bool, text: String, durationMs: Int, apiDurationMs: Int, turns: Int, usage: EngineUsage,
    terminalReason: String?, apiErrorStatus: Int?, permissionDenials: Int
  ) {
    self.isError = isError
    self.text = text
    self.durationMs = durationMs
    self.apiDurationMs = apiDurationMs
    self.turns = turns
    self.usage = usage
    self.terminalReason = terminalReason
    self.apiErrorStatus = apiErrorStatus
    self.permissionDenials = permissionDenials
  }
}

/// One search result: the CLI hands back titles and addresses, never page text.
public struct SearchHit: Equatable, Sendable {
  public let title: String
  public let url: String

  public init(title: String, url: String) {
    self.title = title
    self.url = url
  }
}

/// What one line of the stream means to Sotto.
public enum EngineEvent: Equatable, Sendable {
  /// The run began (system/init).
  case started(EngineStart)
  /// A request to the model went out (system/status "requesting"). Once per turn.
  case requesting
  /// A piece of the answer as it is written.
  case textDelta(String)
  /// The model began a tool call. Its input is still empty here.
  case toolStarted(id: String, name: String)
  /// The whole tool call. WebSearch has a query, WebFetch a url.
  case toolCalled(id: String, name: String, query: String?, url: String?)
  /// A search came back.
  case searchReturned(id: String, hits: [SearchHit])
  /// A page was fetched. The url is the one the result names. When it names none, match the
  /// call by id.
  case pageRead(id: String, url: String?, status: Int?, bytes: Int?)
  /// A tool call failed or was refused.
  case toolFailed(id: String)
  /// One whole text block of a finished message: the same words as the deltas before it.
  /// Show one or the other, not both.
  case messageText(String)
  /// The five hour window of the subscription: how full it is, from 0 to 1, and when it resets.
  case rateLimit(utilization: Double?, resetsAt: Date?)
  /// The result line.
  case finished(EngineFinish)
}

/// Reads the stream as bytes arrive from the pipe. It keeps only the unfinished last line: text
/// that has been handed out is gone from here.
public struct ClaudeStreamParser: Sendable {
  /// Lines that were not JSON or not an event this parser reads. Counted, never thrown, never
  /// stored: a new CLI version must not break a run, and its lines must not pile up in memory.
  public private(set) var unknownLines: Int = 0

  private var pending = Data()
  /// True while the rest of an oversized line is thrown away.
  private var dropping = false
  private let lineLimit: Int

  /// The longest line kept. The longest recorded line is about 5 KB (a search result), so this
  /// only stops a child process that never sends a newline from filling the memory.
  static let defaultLineLimit = 16 * 1024 * 1024

  public init() {
    self.init(lineLimit: Self.defaultLineLimit)
  }

  init(lineLimit: Int) {
    self.lineLimit = lineLimit
  }

  /// How many bytes of an unfinished line are held. For tests: a dropped line must hold none.
  var heldBytes: Int { pending.count }

  /// Bytes as they arrive. A line may be split anywhere across calls, also inside a character:
  /// lines are cut at the newline byte, which is never part of a longer character.
  public mutating func feed(_ data: Data) -> [EngineEvent] {
    var events: [EngineEvent] = []
    var rest = data
    while let newline = rest.firstIndex(of: 0x0A) {
      keep(rest[..<newline])
      endLine(into: &events)
      rest = rest[rest.index(after: newline)...]
    }
    keep(rest)
    return events
  }

  /// The pipe closed: read a last line that came without a newline.
  public mutating func finish() -> [EngineEvent] {
    var events: [EngineEvent] = []
    endLine(into: &events)
    return events
  }

  private mutating func keep(_ bytes: Data) {
    if dropping || bytes.isEmpty { return }
    if pending.count + bytes.count > lineLimit {
      pending.removeAll()
      dropping = true
      return
    }
    pending.append(bytes)
  }

  private mutating func endLine(into events: inout [EngineEvent]) {
    defer {
      pending.removeAll()
      dropping = false
    }
    if dropping {
      unknownLines += 1
      return
    }
    // An empty line is not an event and not a surprise.
    guard pending.contains(where: { $0 != 0x20 && $0 != 0x09 && $0 != 0x0D }) else { return }
    guard let line = (try? JSONSerialization.jsonObject(with: pending)) as? [String: Any],
      let found = ClaudeStream.events(from: line)
    else {
      unknownLines += 1
      return
    }
    events.append(contentsOf: found)
  }
}

/// Why a run gave no usable answer.
public enum EngineFailure: Equatable, Sendable {
  /// The CLI has no sign-in, or the sign-in ran out.
  case notSignedIn
  /// The request was refused with a 429, or it failed without a status while the subscription
  /// window was used up.
  case rateLimited
  /// The request failed for another reason, such as an unknown model (404).
  case api(status: Int?)
  /// The run ended without a result line: killed, crashed or timed out.
  case stoppedEarly
  /// The run ended well and said nothing.
  case emptyAnswer
  /// A tool call was refused, so the answer is not the researched one that was asked for.
  case toolDenied
}

public enum EngineOutcome: Equatable, Sendable {
  /// The answer, trimmed.
  case answer(String, EngineFinish)
  case failed(EngineFailure, EngineFinish?)
}

public enum ClaudeStream {
  /// What a finished run amounts to. exitCode nil means the process was killed by Sotto. No result
  /// event means stoppedEarly, whatever text had streamed.
  ///
  /// The result line decides and the exit code never overrules it. The CLI exits 1 on an error
  /// result (recorded for a missing sign-in and for an unknown model), so the code adds nothing
  /// there. Without a result line the run stopped early whether Sotto killed it (nil), a signal
  /// did (143) or it crashed, and half an answer is never offered as a whole one.
  public static func outcome(events: [EngineEvent], exitCode: Int32?) -> EngineOutcome {
    var last: EngineFinish?
    var window: Double?
    for event in events {
      switch event {
      case .finished(let finish): last = finish
      case .rateLimit(let utilization, _): window = utilization
      default: break
      }
    }
    guard let finish = last else { return .failed(.stoppedEarly, nil) }
    if finish.isError {
      if saysNotSignedIn(finish) { return .failed(.notSignedIn, finish) }
      // A full window is only a guess at the cause, so it speaks when the result names no status.
      // A window at 1 can still let requests through, and a 404 or a 500 behind it is what it says.
      let windowIsFull = (window ?? 0) >= 1
      if finish.apiErrorStatus == 429 || (finish.apiErrorStatus == nil && windowIsFull) { return .failed(.rateLimited, finish) }
      if finish.apiErrorStatus == nil && finish.permissionDenials > 0 { return .failed(.toolDenied, finish) }
      return .failed(.api(status: finish.apiErrorStatus), finish)
    }
    // A model that was refused a tool still writes something, often an apology. That is not the
    // answer that was asked for, so it is not passed on as one.
    if finish.permissionDenials > 0 { return .failed(.toolDenied, finish) }
    let text = finish.text.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty { return .failed(.emptyAnswer, finish) }
    return .answer(text, finish)
  }

  /// Every address the run really saw: urls it fetched and urls in search results it received.
  /// The source guard of the next slice checks links against this.
  ///
  /// In the order they were seen, each once. A fetch counts under the address the result names
  /// and under the one the model asked for, since the two can differ after a redirect. A fetch
  /// counts when its status is 200 to 299, or when the result names no status. A fetch that
  /// failed was not seen, and neither was a 3xx: the CLI does not follow every redirect, and for
  /// one it leaves alone it hands the model a notice in place of the page. Constructed: the
  /// notice is the CLI's own text at version 2.1.340, but no run recorded which status comes
  /// with it.
  public static func seenAddresses(in events: [EngineEvent]) -> [String] {
    var asked: [String: String] = [:]
    var seen: [String] = []
    var known: Set<String> = []
    func add(_ address: String?) {
      guard let address, !address.isEmpty, known.insert(address).inserted else { return }
      seen.append(address)
    }
    for event in events {
      switch event {
      case .toolCalled(let id, _, _, let url?):
        asked[id] = url
      case .searchReturned(_, let hits):
        for hit in hits { add(hit.url) }
      case .pageRead(let id, let url, let status, _):
        if let status, !(200...299).contains(status) { continue }
        add(url)
        add(asked[id])
      default:
        break
      }
    }
    return seen
  }

  /// "Not logged in · Please run /login" is the CLI's own text, recorded at version 2.1.340. No
  /// status comes with it, so the text is all there is to go by. The "/login" hint and the 401
  /// also cover the CLI's texts for a sign-in that ran out, which were not recorded.
  private static func saysNotSignedIn(_ finish: EngineFinish) -> Bool {
    if finish.apiErrorStatus == 401 { return true }
    let text = finish.text.lowercased()
    return text.contains("not logged in") || text.contains("/login")
  }

  // MARK: - One line

  /// The events in one line. Nil means the line is not one this parser reads.
  static func events(from line: [String: Any]) -> [EngineEvent]? {
    switch line["type"] as? String {
    case "system":
      switch line["subtype"] as? String {
      case "init": return [.started(start(line))]
      case "status": return line["status"] as? String == "requesting" ? [.requesting] : []
      default: return nil
      }
    case "stream_event": return partial(line)
    case "assistant": return message(line)
    case "user": return toolResults(line)
    case "rate_limit_event": return [rateLimit(line)]
    case "result": return [.finished(finish(line))]
    default: return nil
    }
  }

  /// What stands in for tools this parser could not read. No run is ever given a tool of
  /// this name, so the first-line check refuses the run.
  static let unreadTool = "?"

  private static func start(_ line: [String: Any]) -> EngineStart {
    // Only a list of names can say "these tools and no others". A line without the list, or
    // with entries in another shape, does not say "no tools": it says nothing this parser can
    // check, and what cannot be checked is refused. The same goes for the servers.
    var tools = [unreadTool]
    if let listed = line["tools"] as? [Any] {
      let names = listed.compactMap { $0 as? String }
      if names.count == listed.count { tools = names }
    }
    return EngineStart(
      model: line["model"] as? String ?? "",
      tools: tools,
      mcpServers: (line["mcp_servers"] as? [Any])?.count ?? 1,
      apiKeySource: line["apiKeySource"] as? String ?? ""
    )
  }

  /// A raw model event, sent while a message is still being written.
  private static func partial(_ line: [String: Any]) -> [EngineEvent]? {
    guard let event = line["event"] as? [String: Any] else { return nil }
    switch event["type"] as? String {
    case "content_block_delta":
      guard let delta = event["delta"] as? [String: Any], delta["type"] as? String == "text_delta",
        let text = delta["text"] as? String, !text.isEmpty, !isFromHelper(line)
      else { return [] }
      return [.textDelta(text)]
    case "content_block_start":
      // A call with no id is a call all the same, and the watch has to see it.
      guard let block = event["content_block"] as? [String: Any], isToolCall(block) else { return [] }
      return [.toolStarted(id: block["id"] as? String ?? "", name: block["name"] as? String ?? "")]
    default:
      return []
    }
  }

  /// A finished block of a message. The CLI sends one line per block.
  private static func message(_ line: [String: Any]) -> [EngineEvent]? {
    guard let message = line["message"] as? [String: Any] else { return nil }
    // When a request fails, the CLI writes its own error text as a message from the model. It is
    // not an answer, and the result line carries the same text.
    if line["is_api_error_message"] as? Bool == true { return [] }
    var events: [EngineEvent] = []
    for block in blocks(of: message) {
      if isToolCall(block) {
        let id = block["id"] as? String ?? ""
        let input = block["input"] as? [String: Any]
        events.append(.toolCalled(id: id, name: block["name"] as? String ?? "", query: input?["query"] as? String, url: input?["url"] as? String))
      } else if block["type"] as? String == "text" {
        guard let text = block["text"] as? String, !text.isEmpty, !isFromHelper(line) else { continue }
        events.append(.messageText(text))
      }
    }
    return events
  }

  /// Tool results on their way back to the model. The block says which call it answers and
  /// whether it failed. "tool_use_result" holds the same result as data.
  private static func toolResults(_ line: [String: Any]) -> [EngineEvent]? {
    guard let message = line["message"] as? [String: Any] else { return nil }
    var events: [EngineEvent] = []
    // The CLI sends one result per line, so the data belongs to the first block that did not fail.
    var data = line["tool_use_result"] as? [String: Any]
    for block in blocks(of: message) where block["type"] as? String == "tool_result" {
      guard let id = block["tool_use_id"] as? String else { continue }
      // Constructed: no recorded run had a failed tool. This is the documented shape.
      if block["is_error"] as? Bool == true {
        events.append(.toolFailed(id: id))
        continue
      }
      // Something came back from a tool. With no data, or data in a shape nobody knows, there
      // is nothing to show for it, but the watch still has to see that it came.
      guard let result = data else {
        events.append(.toolFailed(id: id))
        continue
      }
      data = nil
      // The two tools are told apart by what they return, so the parser needs no memory of calls.
      if let entries = result["results"] as? [Any] {
        events.append(.searchReturned(id: id, hits: hits(in: entries)))
      } else if result["url"] is String || result["code"] is NSNumber || result["bytes"] is NSNumber {
        events.append(.pageRead(id: id, url: result["url"] as? String, status: int(result["code"]), bytes: int(result["bytes"])))
      } else {
        events.append(.toolFailed(id: id))
      }
    }
    return events
  }

  /// Search results are a list of objects with titles and addresses, mixed with the summary the
  /// search wrote as plain strings. Only the titles and addresses are read.
  private static func hits(in entries: [Any]) -> [SearchHit] {
    var hits: [SearchHit] = []
    for entry in entries {
      guard let content = (entry as? [String: Any])?["content"] as? [Any] else { continue }
      for item in content {
        guard let item = item as? [String: Any], let url = item["url"] as? String, !url.isEmpty else { continue }
        hits.append(SearchHit(title: item["title"] as? String ?? "", url: url))
      }
    }
    return hits
  }

  private static func rateLimit(_ line: [String: Any]) -> EngineEvent {
    let info = line["rate_limit_info"] as? [String: Any] ?? [:]
    let window = (info["unifiedWindows"] as? [String: Any])?["five_hour"] as? [String: Any]
    var utilization = double(window?["utilization"])
    var resets = double(window?["resetsAt"])
    if resets == nil, info["rateLimitType"] as? String == "five_hour" { resets = double(info["resetsAt"]) }
    // Constructed: every recorded status is "allowed". When a window refuses the request it counts
    // as used up whatever number came with it, and its reset time is the one worth showing.
    if info["status"] as? String == "rejected" {
      utilization = max(utilization ?? 1, 1)
      resets = double(info["resetsAt"]) ?? resets
    }
    return .rateLimit(utilization: utilization, resetsAt: resets.map { Date(timeIntervalSince1970: $0) })
  }

  /// Tokens over every model the run used. Reading a page runs a second, smaller model, and
  /// the line's own "usage" holds one request of the first model only, so a research run
  /// would be logged at a fraction of what it took from the window.
  private static func usage(_ line: [String: Any]) -> EngineUsage {
    let models = (line["modelUsage"] as? [String: Any] ?? [:]).values.compactMap { $0 as? [String: Any] }
    guard !models.isEmpty else {
      let usage = line["usage"] as? [String: Any] ?? [:]
      return EngineUsage(
        inputTokens: int(usage["input_tokens"]) ?? 0,
        outputTokens: int(usage["output_tokens"]) ?? 0,
        cacheReadTokens: int(usage["cache_read_input_tokens"]) ?? 0,
        cacheCreationTokens: int(usage["cache_creation_input_tokens"]) ?? 0
      )
    }
    func sum(_ key: String) -> Int { models.reduce(0) { $0 + (int($1[key]) ?? 0) } }
    return EngineUsage(inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), cacheReadTokens: sum("cacheReadInputTokens"), cacheCreationTokens: sum("cacheCreationInputTokens"))
  }

  private static func finish(_ line: [String: Any]) -> EngineFinish {
    let subtype = line["subtype"] as? String
    return EngineFinish(
      // Without the flag, only a subtype that names an error makes one.
      isError: line["is_error"] as? Bool ?? (subtype?.hasPrefix("error") ?? false),
      text: line["result"] as? String ?? "",
      durationMs: int(line["duration_ms"]) ?? 0,
      apiDurationMs: int(line["duration_api_ms"]) ?? 0,
      turns: int(line["num_turns"]) ?? 0,
      usage: usage(line),
      terminalReason: line["terminal_reason"] as? String,
      apiErrorStatus: int(line["api_error_status"]),
      permissionDenials: (line["permission_denials"] as? [Any])?.count ?? 0
    )
  }

  /// A tool the model calls, in whatever kind of block: "tool_use", and the kinds for a tool
  /// that runs on the server side or through a server. Each is a call the watch must see.
  private static func isToolCall(_ block: [String: Any]) -> Bool {
    (block["type"] as? String)?.hasSuffix("tool_use") ?? false
  }

  // MARK: - Small readers

  private static func blocks(of message: [String: Any]) -> [[String: Any]] {
    (message["content"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
  }

  /// A line written by a helper run inside a tool call. Its text is not the answer.
  /// Constructed: Sotto offers no tool that starts one, so none was recorded.
  private static func isFromHelper(_ line: [String: Any]) -> Bool {
    line["parent_tool_use_id"] is String
  }

  private static func int(_ value: Any?) -> Int? {
    (value as? NSNumber)?.intValue
  }

  private static func double(_ value: Any?) -> Double? {
    (value as? NSNumber)?.doubleValue
  }
}
