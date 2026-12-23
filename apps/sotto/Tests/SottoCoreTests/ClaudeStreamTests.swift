import XCTest

@testable import SottoCore

/// The fixtures are real streams of CLI 2.1.340 with made-up ids and paths and shortened page text.
/// Everything fed from a string in this file is a constructed shape, and the test says so.
final class ClaudeStreamTests: XCTestCase {
  private let fixtures = ["claude-rewrite", "claude-research", "claude-bad-model", "claude-not-logged-in", "claude-killed"]

  private func fixture(_ name: String, file: StaticString = #filePath, line: UInt = #line) throws -> Data {
    let url = try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "ndjson", subdirectory: "Fixtures"), "no fixture \(name)", file: file, line: line)
    return try Data(contentsOf: url)
  }

  /// The whole stream in one piece, then the end of the pipe.
  private func read(_ data: Data) -> (events: [EngineEvent], unknown: Int) {
    var parser = ClaudeStreamParser()
    let events = parser.feed(data) + parser.finish()
    return (events, parser.unknownLines)
  }

  private func read(_ lines: String...) -> (events: [EngineEvent], unknown: Int) {
    read(Data((lines.joined(separator: "\n") + "\n").utf8))
  }

  /// The order of a run at a glance.
  private func kinds(_ events: [EngineEvent]) -> [String] {
    events.map { event in
      switch event {
      case .started: return "started"
      case .requesting: return "requesting"
      case .textDelta: return "delta"
      case .toolStarted(_, let name): return "toolStarted \(name)"
      case .toolCalled(_, let name, _, _): return "toolCalled \(name)"
      case .searchReturned: return "searchReturned"
      case .pageRead: return "pageRead"
      case .toolFailed: return "toolFailed"
      case .messageText: return "message"
      case .rateLimit: return "rateLimit"
      case .finished: return "finished"
      }
    }
  }

  private func streamed(_ events: [EngineEvent]) -> String {
    events.reduce(into: "") { text, event in
      if case .textDelta(let piece) = event { text += piece }
    }
  }

  private func result(in events: [EngineEvent]) -> EngineFinish? {
    for case .finished(let finish) in events.reversed() { return finish }
    return nil
  }

  private func finished(
    isError: Bool = false, text: String = "Done.", status: Int? = nil, reason: String? = "completed", denials: Int = 0
  ) -> EngineFinish {
    EngineFinish(
      isError: isError, text: text, durationMs: 900, apiDurationMs: 800, turns: 1,
      usage: EngineUsage(inputTokens: 2, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0),
      terminalReason: reason, apiErrorStatus: status, permissionDenials: denials
    )
  }

  // MARK: - Recorded runs

  func testARewriteStreamsItsTextAndEndsWithTheSameAnswer() throws {
    let (events, unknown) = read(try fixture("claude-rewrite"))
    XCTAssertEqual(kinds(events), ["started", "requesting"] + Array(repeating: "delta", count: 7) + ["message", "rateLimit", "finished"])
    XCTAssertEqual(unknown, 0)
    XCTAssertEqual(events.first, .started(EngineStart(model: "claude-sonnet-5-6", tools: [], mcpServers: 0, apiKeySource: "none")))

    let answer = "The card should be small, not cover the text field, and wait 1.5 seconds before anything leaves the Mac. Do not press Return."
    let finish = try XCTUnwrap(result(in: events))
    XCTAssertEqual(
      finish,
      EngineFinish(
        isError: false, text: answer, durationMs: 930, apiDurationMs: 886, turns: 1,
        usage: EngineUsage(inputTokens: 2, outputTokens: 44, cacheReadTokens: 0, cacheCreationTokens: 673),
        terminalReason: "completed", apiErrorStatus: nil, permissionDenials: 0
      )
    )
    XCTAssertEqual(streamed(events), answer, "the card can show the deltas and end on the very same text")
    XCTAssertTrue(events.contains(.messageText(answer)))
    XCTAssertTrue(events.contains(.rateLimit(utilization: 0.18, resetsAt: Date(timeIntervalSince1970: 1_797_990_600))), "the five hour window, not the seven day one")
    XCTAssertEqual(ClaudeStream.outcome(events: events, exitCode: 0), .answer(answer, finish))
    XCTAssertEqual(ClaudeStream.seenAddresses(in: events), [])
  }

  func testAResearchRunNamesItsToolCallsAndWhatCameBack() throws {
    let (events, unknown) = read(try fixture("claude-research"))
    XCTAssertEqual(
      kinds(events),
      [
        "started", "requesting",
        "toolStarted WebSearch", "toolCalled WebSearch", "toolStarted WebFetch", "toolCalled WebFetch",
        "rateLimit", "pageRead", "searchReturned", "requesting",
      ] + Array(repeating: "delta", count: 20) + ["message", "finished"]
    )
    XCTAssertEqual(unknown, 0)
    XCTAssertEqual(events.first, .started(EngineStart(model: "claude-sonnet-5-6", tools: ["WebFetch", "WebSearch"], mcpServers: 0, apiKeySource: "none")))

    let search = "toolu_fixture01"
    let fetch = "toolu_fixture02"
    let pricing = "https://wisprflow.ai/pricing"
    XCTAssertTrue(events.contains(.toolStarted(id: search, name: "WebSearch")))
    XCTAssertTrue(events.contains(.toolCalled(id: search, name: "WebSearch", query: "Wispr Flow pricing per month 2026", url: nil)))
    XCTAssertTrue(events.contains(.toolStarted(id: fetch, name: "WebFetch")))
    XCTAssertTrue(events.contains(.toolCalled(id: fetch, name: "WebFetch", query: nil, url: pricing)))
    XCTAssertTrue(events.contains(.pageRead(id: fetch, url: pricing, status: 200, bytes: 301_216)))

    var hits: [SearchHit] = []
    for case .searchReturned(let id, let found) in events {
      XCTAssertEqual(id, search, "a result is matched to its call by id")
      hits = found
    }
    XCTAssertEqual(hits.count, 9, "the summary the search wrote is not a hit")
    XCTAssertEqual(hits[3], SearchHit(title: "Wispr Flow", url: "https://en.wikipedia.org/wiki/Wispr_Flow"))
    XCTAssertEqual(hits[6].title, "Wispr Flow Pricing 2026: $15 Pro, Free Plan Limits • Dictop")
    XCTAssertEqual(ClaudeStream.seenAddresses(in: events), [pricing] + hits.map(\.url), "the fetch came back before the search")

    let finish = try XCTUnwrap(result(in: events))
    XCTAssertEqual(finish.turns, 3)
    XCTAssertEqual(finish.durationMs, 7_515)
    XCTAssertEqual(finish.apiDurationMs, 11_582)
    XCTAssertEqual(finish.usage, EngineUsage(inputTokens: 24_047, outputTokens: 1_747, cacheReadTokens: 1_785, cacheCreationTokens: 3_351), "both models of the run")
    XCTAssertEqual(streamed(events), finish.text, "the tool turn wrote no text of its own")
    XCTAssertTrue(finish.text.hasSuffix("| \(pricing)"))
    XCTAssertEqual(ClaudeStream.outcome(events: events, exitCode: 0), .answer(finish.text, finish))
  }

  func testAnUnknownModelIsAnApiFailureWithItsStatus() throws {
    let (events, unknown) = read(try fixture("claude-bad-model"))
    XCTAssertEqual(kinds(events), ["started", "requesting", "finished"], "the CLI's own error text is not handed out as a message")
    XCTAssertEqual(unknown, 0)
    let finish = try XCTUnwrap(result(in: events))
    XCTAssertTrue(finish.isError)
    XCTAssertEqual(finish.terminalReason, "api_error")
    XCTAssertEqual(finish.apiErrorStatus, 404)
    XCTAssertTrue(finish.text.contains("claude-nonexistent-9"))
    // The CLI exited 1 on this run.
    XCTAssertEqual(ClaudeStream.outcome(events: events, exitCode: 1), .failed(.api(status: 404), finish))
  }

  func testNoSignInIsReadFromTheClisOwnWords() throws {
    let (events, unknown) = read(try fixture("claude-not-logged-in"))
    XCTAssertEqual(kinds(events), ["started", "requesting", "finished"])
    XCTAssertEqual(unknown, 1, "system/ui_invalidate is not an event Sotto reads")
    let finish = try XCTUnwrap(result(in: events))
    XCTAssertTrue(finish.isError)
    XCTAssertEqual(finish.text, "Not logged in · Please run /login")
    XCTAssertNil(finish.apiErrorStatus, "no status comes with it: the text is all there is")
    // The CLI exited 1 on this run.
    XCTAssertEqual(ClaudeStream.outcome(events: events, exitCode: 1), .failed(.notSignedIn, finish))
  }

  func testAKilledRunStoppedEarlyWhateverHadStreamed() throws {
    let data = try fixture("claude-killed")
    let (events, unknown) = read(data)
    XCTAssertEqual(kinds(events), ["started", "requesting"] + Array(repeating: "delta", count: 52))
    XCTAssertEqual(unknown, 0)
    XCTAssertGreaterThan(streamed(events).count, 400)
    XCTAssertEqual(ClaudeStream.outcome(events: events, exitCode: nil), .failed(.stoppedEarly, nil), "killed by Sotto")
    XCTAssertEqual(ClaudeStream.outcome(events: events, exitCode: 143), .failed(.stoppedEarly, nil), "killed by a signal from outside")
    XCTAssertEqual(ClaudeStream.outcome(events: events, exitCode: 0), .failed(.stoppedEarly, nil), "a clean exit without a result is no answer either")

    // The pipe can close in the middle of a line.
    var parser = ClaudeStreamParser()
    let cut = parser.feed(data.dropLast(40)) + parser.finish()
    XCTAssertEqual(kinds(cut), ["started", "requesting"] + Array(repeating: "delta", count: 51))
    XCTAssertEqual(parser.unknownLines, 1, "half a line is counted, not guessed at")
    XCTAssertEqual(ClaudeStream.outcome(events: cut, exitCode: nil), .failed(.stoppedEarly, nil))
  }

  // MARK: - Bytes

  func testAnySplitOfTheBytesGivesTheSameEvents() throws {
    for name in fixtures {
      let data = try fixture(name)
      let whole = read(data)
      // One byte at a time splits every line and every multi-byte character ("·", "•").
      for size in [1, 7, 4_096] {
        var parser = ClaudeStreamParser()
        var events: [EngineEvent] = []
        var start = data.startIndex
        while start < data.endIndex {
          let end = min(start + size, data.endIndex)
          events += parser.feed(data[start..<end])
          start = end
        }
        events += parser.finish()
        XCTAssertEqual(events, whole.events, "\(name) in pieces of \(size)")
        XCTAssertEqual(parser.unknownLines, whole.unknown, "\(name) in pieces of \(size)")
      }
    }
  }

  func testEventsComeOutAsSoonAsTheirLineIsWhole() throws {
    var parser = ClaudeStreamParser()
    let line = #"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Čekaj"}}}"#
    let bytes = Data(line.utf8)
    let middle = try XCTUnwrap(bytes.firstIndex(of: 0xC4)) + 1
    XCTAssertEqual(parser.feed(bytes.prefix(middle)), [], "cut between the two bytes of Č")
    XCTAssertEqual(parser.feed(bytes.suffix(from: middle)), [], "no newline yet")
    XCTAssertEqual(parser.feed(Data("\n".utf8)), [.textDelta("Čekaj")])
    XCTAssertEqual(parser.finish(), [], "the text was handed out and is not kept")
  }

  func testALastLineWithoutANewlineIsReadAtTheEnd() {
    var parser = ClaudeStreamParser()
    XCTAssertEqual(parser.feed(Data(#"{"type":"result","is_error":false,"result":"Done."}"#.utf8)), [])
    let events = parser.finish()
    XCTAssertEqual(kinds(events), ["finished"])
    XCTAssertEqual(result(in: events)?.text, "Done.")
    XCTAssertEqual(parser.finish(), [], "the end can be told twice")
    XCTAssertEqual(parser.unknownLines, 0)
  }

  func testGarbageAndUnknownEventsAreCountedAndSkipped() {
    let (events, unknown) = read(
      "Warning: this is not JSON",
      #"{"type":"brand_new_event","text":"something the CLI added"}"#,
      #"{"type":"system","subtype":"brand_new_subtype"}"#,
      "[1, 2, 3]",
      #"{"type":"system","subtype":"status","status":"requesting","brand_new_field":{"a":1}}"#,
      "",
      "  \r",
      #"{"type":"stream_event","event":{"type":"brand_new_inner_event"}}"#,
      #"{"type":"system","subtype":"status","status":"compacting"}"#
    )
    XCTAssertEqual(events, [.requesting], "an unknown field changes nothing")
    XCTAssertEqual(unknown, 4, "empty lines and known events with nothing to say are not counted")
  }

  func testALineOverTheLimitIsDroppedAndTheNextOneIsRead() {
    let line = #"{"type":"system","subtype":"status","status":"requesting"}"#
    let bytes = Data((line + "\n").utf8)

    // Valid lines, so that a parser without a limit would hand them out.
    var exact = ClaudeStreamParser(lineLimit: line.utf8.count)
    XCTAssertEqual(exact.feed(bytes), [.requesting], "a line as long as the limit is kept")
    XCTAssertEqual(exact.unknownLines, 0)

    var under = ClaudeStreamParser(lineLimit: line.utf8.count - 1)
    XCTAssertEqual(under.feed(bytes), [], "one byte over the limit and the line is gone, valid or not")
    XCTAssertEqual(under.unknownLines, 1)
    XCTAssertEqual(under.feed(bytes + Data(#"{"type":"result"}"#.utf8) + Data([0x0A])).count, 1, "a dropped line does not take the next one with it")
    XCTAssertEqual(under.unknownLines, 2)

    // The same when the line arrives a byte at a time.
    var slow = ClaudeStreamParser(lineLimit: line.utf8.count - 1)
    var events: [EngineEvent] = []
    for byte in bytes { events += slow.feed(Data([byte])) }
    XCTAssertEqual(events, [])
    XCTAssertEqual(slow.unknownLines, 1)
  }

  func testALineThatNeverEndsIsDroppedNotKept() {
    var parser = ClaudeStreamParser(lineLimit: 64)
    for round in 1...50 {
      XCTAssertEqual(parser.feed(Data(repeating: 0x78, count: 10)), [])
      XCTAssertEqual(parser.heldBytes, round <= 6 ? round * 10 : 0, "after \(round * 10) bytes without a newline")
    }
    // The end of a dropped line is dropped too, also when it would read as an event by itself.
    let line = #"{"type":"system","subtype":"status","status":"requesting"}"#
    XCTAssertEqual(parser.feed(Data(line.utf8)), [])
    XCTAssertEqual(parser.heldBytes, 0)
    XCTAssertEqual(parser.feed(Data(("\n" + line + "\n").utf8)), [.requesting], "the line after it is read")
    XCTAssertEqual(parser.unknownLines, 1)

    XCTAssertEqual(parser.feed(Data(repeating: 0x78, count: 100)), [])
    XCTAssertEqual(parser.heldBytes, 0, "one piece over the limit is not kept either")
    XCTAssertEqual(parser.finish(), [])
    XCTAssertEqual(parser.unknownLines, 2)
  }

  // MARK: - Constructed shapes

  func testMissingFieldsBecomeZeroOrNil() {
    let (events, unknown) = read(
      #"{"type":"system","subtype":"init"}"#,
      #"{"type":"result"}"#,
      #"{"type":"result","subtype":"error_max_turns","num_turns":"many","permission_denials":[{"tool_name":"WebFetch"},{"tool_name":"WebFetch"}]}"#,
      #"{"type":"rate_limit_event"}"#,
      #"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_a","name":"WebSearch"}]}}"#
    )
    XCTAssertEqual(unknown, 0)
    let empty = EngineUsage(inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0)
    XCTAssertEqual(
      events,
      [
        // A first line that names no tools and no servers cannot be checked, so it reads as
        // one tool and one server nobody is given.
        .started(EngineStart(model: "", tools: [ClaudeStream.unreadTool], mcpServers: 1, apiKeySource: "")),
        .finished(EngineFinish(isError: false, text: "", durationMs: 0, apiDurationMs: 0, turns: 0, usage: empty, terminalReason: nil, apiErrorStatus: nil, permissionDenials: 0)),
        .finished(EngineFinish(isError: true, text: "", durationMs: 0, apiDurationMs: 0, turns: 0, usage: empty, terminalReason: nil, apiErrorStatus: nil, permissionDenials: 2)),
        .rateLimit(utilization: nil, resetsAt: nil),
        .toolCalled(id: "toolu_a", name: "WebSearch", query: nil, url: nil),
      ]
    )
  }

  func testAFailedToolIsNamedByItsId() {
    // Constructed: no recorded run had a failed tool. The shape is the documented tool_result with is_error.
    let (events, unknown) = read(
      #"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_a","name":"WebFetch","input":{"url":"https://example.com/gone","prompt":"Read it."}}]}}"#,
      #"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_a","content":"Request failed","is_error":true}]},"tool_use_result":"Error: Request failed"}"#
    )
    XCTAssertEqual(events, [.toolCalled(id: "toolu_a", name: "WebFetch", query: nil, url: "https://example.com/gone"), .toolFailed(id: "toolu_a")])
    XCTAssertEqual(unknown, 0)
    XCTAssertEqual(ClaudeStream.seenAddresses(in: events), [], "asking for a page is not seeing it")
  }

  func testTextOfAHelperRunIsNotTheAnswer() {
    // Constructed: Sotto offers no tool that starts a helper run. Its lines carry the id of the call they belong to.
    let (events, unknown) = read(
      #"{"type":"stream_event","parent_tool_use_id":"toolu_a","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"helper words"}}}"#,
      #"{"type":"assistant","parent_tool_use_id":"toolu_a","message":{"content":[{"type":"text","text":"helper words"}]}}"#,
      #"{"type":"stream_event","parent_tool_use_id":null,"event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"The answer."}}}"#
    )
    XCTAssertEqual(events, [.textDelta("The answer.")])
    XCTAssertEqual(unknown, 0)
  }

  func testARefusedWindowCountsAsUsedUp() {
    // Constructed: every recorded status is "allowed".
    let (events, _) = read(
      #"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":2000,"rateLimitType":"seven_day","unifiedWindows":{"five_hour":{"utilization":0.4,"resetsAt":1000,"status":"allowed"}}}}"#,
      #"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1000,"rateLimitType":"five_hour"}}"#
    )
    XCTAssertEqual(
      events,
      [
        .rateLimit(utilization: 1, resetsAt: Date(timeIntervalSince1970: 2_000)),
        .rateLimit(utilization: nil, resetsAt: Date(timeIntervalSince1970: 1_000)),
      ]
    )
  }

  // MARK: - Outcome

  func testWhatAnErrorResultAmountsTo() {
    let full = EngineEvent.rateLimit(utilization: 1, resetsAt: nil)
    let half = EngineEvent.rateLimit(utilization: 0.5, resetsAt: nil)
    let cases: [(name: String, before: [EngineEvent], finish: EngineFinish, expected: EngineFailure)] = [
      ("a 429", [half], finished(isError: true, text: "Request rejected (429)", status: 429, reason: "api_error"), .rateLimited),
      ("a used-up window", [half, full], finished(isError: true, text: "Limit reached", reason: "api_error"), .rateLimited),
      ("a window that had room", [full, half], finished(isError: true, text: "Server error", status: 500, reason: "api_error"), .api(status: 500)),
      ("a full window and an unknown model", [full], finished(isError: true, text: "There's an issue with the selected model", status: 404, reason: "api_error"), .api(status: 404)),
      ("a full window and a server error", [half, full], finished(isError: true, text: "Server error", status: 500, reason: "api_error"), .api(status: 500)),
      ("a full window and a 429", [full], finished(isError: true, text: "Request rejected (429)", status: 429, reason: "api_error"), .rateLimited),
      ("no status at all", [], finished(isError: true, text: "Something broke", reason: "api_error"), .api(status: nil)),
      ("a 401", [], finished(isError: true, text: "Invalid authentication credentials", status: 401, reason: "api_error"), .notSignedIn),
      ("a sign-in that ran out", [], finished(isError: true, text: "Login expired · Please run /login", reason: "api_error"), .notSignedIn),
      ("no sign-in beats a full window", [full], finished(isError: true, text: "Not logged in · Please run /login", reason: "api_error"), .notSignedIn),
      ("refused tools and nothing else", [], finished(isError: true, text: "", reason: "max_turns", denials: 3), .toolDenied),
    ]
    for (name, before, finish, expected) in cases {
      XCTAssertEqual(ClaudeStream.outcome(events: before + [.finished(finish)], exitCode: 1), .failed(expected, finish), name)
    }
  }

  func testAFullWindowDoesNotRenameAFailureThatHasAStatus() throws {
    // Constructed: a window at 1 that still lets requests through (the last request of a window,
    // or extra usage), then a failed request that names its own status.
    let (events, unknown) = read(
      #"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","rateLimitType":"five_hour","isUsingOverage":true,"unifiedWindows":{"five_hour":{"utilization":1.0,"resetsAt":1000,"status":"allowed"}}}}"#,
      #"{"type":"result","subtype":"success","is_error":true,"api_error_status":500,"terminal_reason":"api_error","result":"API Error: 500 Internal server error"}"#
    )
    XCTAssertEqual(unknown, 0)
    XCTAssertEqual(events.first, .rateLimit(utilization: 1, resetsAt: Date(timeIntervalSince1970: 1_000)))
    let finish = try XCTUnwrap(result(in: events))
    XCTAssertEqual(ClaudeStream.outcome(events: events, exitCode: 1), .failed(.api(status: 500), finish), "the status the result names decides, not the window")
  }

  func testWhatAGoodResultAmountsTo() {
    let good = finished(text: "  The card stays small.\n")
    XCTAssertEqual(ClaudeStream.outcome(events: [.finished(good)], exitCode: 0), .answer("The card stays small.", good), "trimmed")
    XCTAssertEqual(ClaudeStream.outcome(events: [.finished(good)], exitCode: nil), .answer("The card stays small.", good), "killed after the result was in: the answer is whole")
    XCTAssertEqual(
      ClaudeStream.outcome(events: [.rateLimit(utilization: 1, resetsAt: nil), .finished(good)], exitCode: 0), .answer("The card stays small.", good),
      "the last request of a window still answered"
    )

    let silent = finished(text: " \n")
    XCTAssertEqual(ClaudeStream.outcome(events: [.textDelta("streamed"), .finished(silent)], exitCode: 0), .failed(.emptyAnswer, silent))

    let refused = finished(text: "I could not search the web.", denials: 1)
    XCTAssertEqual(ClaudeStream.outcome(events: [.finished(refused)], exitCode: 0), .failed(.toolDenied, refused), "an apology is not the researched answer")

    XCTAssertEqual(ClaudeStream.outcome(events: [], exitCode: 0), .failed(.stoppedEarly, nil))
    XCTAssertEqual(ClaudeStream.outcome(events: [.textDelta("Half an ans")], exitCode: nil), .failed(.stoppedEarly, nil))
  }

  // MARK: - Addresses

  func testSeenAddressesAreOnlyWhatReallyCameBack() {
    let events: [EngineEvent] = [
      .toolCalled(id: "a", name: "WebFetch", query: nil, url: "http://example.com/start"),
      .toolCalled(id: "b", name: "WebFetch", query: nil, url: "https://example.com/missing"),
      .toolCalled(id: "c", name: "WebFetch", query: nil, url: "https://example.com/never-answered"),
      .toolCalled(id: "d", name: "WebFetch", query: nil, url: "https://example.com/quiet"),
      .toolCalled(id: "e", name: "WebSearch", query: "calm cards", url: nil),
      .pageRead(id: "a", url: "https://example.com/start", status: 200, bytes: 10),
      .pageRead(id: "b", url: "https://example.com/missing", status: 404, bytes: 0),
      .pageRead(id: "d", url: nil, status: nil, bytes: nil),
      .searchReturned(id: "e", hits: [SearchHit(title: "Start", url: "https://example.com/start"), SearchHit(title: "Other", url: "https://example.org/other")]),
      .messageText("See https://example.com/made-up"),
    ]
    XCTAssertEqual(
      ClaudeStream.seenAddresses(in: events),
      ["https://example.com/start", "http://example.com/start", "https://example.com/quiet", "https://example.org/other"],
      "both spellings of a redirected fetch, a result without a url by its call, each address once, no 404, nothing from the model's own text"
    )
  }

  func testARedirectNoticeIsNotAPageThatWasSeen() {
    // Constructed: the CLI does not follow every redirect. For one it leaves alone it hands back a
    // notice in place of the page. The field names are those of a recorded fetch. That the notice
    // comes with the 3xx status was not recorded.
    let (events, unknown) = read(
      #"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_a","name":"WebFetch","input":{"url":"https://example.com/old","prompt":"Read it."}}]}}"#,
      #"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_a","content":"REDIRECT DETECTED"}]},"tool_use_result":{"bytes":120,"code":302,"codeText":"Found","result":"REDIRECT DETECTED","durationMs":80,"url":"https://example.com/old"}}"#
    )
    XCTAssertEqual(unknown, 0)
    XCTAssertEqual(events.last, .pageRead(id: "toolu_a", url: "https://example.com/old", status: 302, bytes: 120))
    XCTAssertEqual(ClaudeStream.seenAddresses(in: events), [], "the address was asked for and never read")
  }

  func testOnlyAFetchThatAnsweredWithAPageCounts() {
    let cases: [(status: Int?, seen: Bool)] = [
      (nil, true), (200, true), (204, true), (299, true),
      (0, false), (199, false), (300, false), (301, false), (302, false), (304, false), (307, false), (308, false), (399, false),
      (400, false), (401, false), (404, false), (500, false),
    ]
    for (status, seen) in cases {
      let address = "https://example.com/page"
      let events: [EngineEvent] = [
        .toolCalled(id: "a", name: "WebFetch", query: nil, url: "https://example.com/asked"),
        .pageRead(id: "a", url: address, status: status, bytes: 10),
      ]
      XCTAssertEqual(
        ClaudeStream.seenAddresses(in: events), seen ? [address, "https://example.com/asked"] : [],
        "status \(status.map(String.init) ?? "none")"
      )
    }
  }

  func testTokensAreCountedOverEveryModelTheRunUsed() throws {
    // Reading a page runs a second, smaller model. The result line's own "usage" holds the
    // last request of the first model only: about a sixth of what this run used.
    let finish = try XCTUnwrap(result(in: read(try fixture("claude-research")).events))
    XCTAssertEqual(finish.usage.inputTokens + finish.usage.cacheReadTokens + finish.usage.cacheCreationTokens, 29_183)
    XCTAssertEqual(finish.usage.outputTokens, 1_747)
    // A result line without the per-model numbers still counts what it has.
    let bare = ClaudeStream.events(from: ["type": "result", "usage": ["input_tokens": 5, "output_tokens": 7, "cache_read_input_tokens": 11, "cache_creation_input_tokens": 13]])
    guard case .finished(let small)? = bare?.first else { return XCTFail("no result") }
    XCTAssertEqual([small.usage.inputTokens, small.usage.outputTokens, small.usage.cacheReadTokens, small.usage.cacheCreationTokens], [5, 7, 11, 13])
  }

  func testAFirstLineInAShapeNobodyKnowsIsRefused() {
    func start(_ line: [String: Any]) -> EngineStart? {
      guard case .started(let start)? = ClaudeStream.events(from: line)?.first else { return nil }
      return start
    }
    let good: [String: Any] = ["type": "system", "subtype": "init", "tools": [String](), "mcp_servers": [Any](), "apiKeySource": "none"]
    XCTAssertNil(start(good).flatMap { EngineLaunch.refusal(of: $0, given: .none) })
    var odd = good
    odd["tools"] = [["name": "Bash"], ["name": "Write"]]
    XCTAssertEqual(start(odd).flatMap { EngineLaunch.refusal(of: $0, given: .none) }, .wrongTools, "tools that are not names are not no tools")
    odd = good
    odd["tools"] = nil
    XCTAssertEqual(start(odd).flatMap { EngineLaunch.refusal(of: $0, given: .none) }, .wrongTools, "a line that does not say is not a line that says none")
    odd = good
    odd["tools"] = ["WebSearch", ["name": "Bash"]]
    XCTAssertEqual(start(odd).flatMap { EngineLaunch.refusal(of: $0, given: .web) }, .wrongTools)
    odd = good
    odd["mcp_servers"] = ["mail": ["status": "connected"]]
    XCTAssertEqual(start(odd).flatMap { EngineLaunch.refusal(of: $0, given: .none) }, .wrongTools)
    odd = good
    odd["mcp_servers"] = nil
    XCTAssertEqual(start(odd).flatMap { EngineLaunch.refusal(of: $0, given: .none) }, .wrongTools)
    odd = good
    odd["apiKeySource"] = nil
    XCTAssertEqual(start(odd).flatMap { EngineLaunch.refusal(of: $0, given: .none) }, .paidKey, "a sign-in the line does not name is not the Claude login")
  }

  func testNoRecordedRunIsRefusedByTheWatch() throws {
    // The watch must never turn a real run, or a real failure, into "wrong tools".
    for (name, tools) in [("claude-rewrite", EngineTools.none), ("claude-research", .web), ("claude-bad-model", .none), ("claude-not-logged-in", .none), ("claude-killed", .none)] {
      var watch = RunWatch(tools: tools)
      for event in read(try fixture(name)).events {
        XCTAssertNil(watch.refusal(after: event), "\(name): \(kinds([event]))")
      }
      XCTAssertFalse(watch.unchecked, name)
    }
    // The same research run, started as a rewrite: its first line is refused.
    var strict = RunWatch(tools: .none)
    XCTAssertEqual(read(try fixture("claude-research")).events.compactMap { strict.refusal(after: $0) }.first, .wrongTools)
  }

  func testAToolCallInAnyBlockShapeIsACall() {
    // Constructed: a tool the model runs on the server side, or through a server, comes in a
    // block of its own type. It is a tool call all the same, and the watch has to see it.
    let (events, _) = read(
      #"{"type":"assistant","message":{"content":[{"type":"server_tool_use","id":"srv_a","name":"bash"}]}}"#,
      #"{"type":"assistant","message":{"content":[{"type":"mcp_tool_use","id":"mcp_a","name":"send_mail"}]}}"#,
      #"{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"server_tool_use","id":"srv_b","name":"bash"}}}"#
    )
    XCTAssertEqual(kinds(events), ["toolCalled bash", "toolCalled send_mail", "toolStarted bash"])
    var watch = RunWatch(tools: .none)
    _ = watch.refusal(after: .started(EngineStart(model: "m", tools: [], mcpServers: 0, apiKeySource: "none")))
    XCTAssertEqual(watch.refusal(after: events[0]), .wrongTools)
  }


  func testACallWithNoIdAndAResultWithNoDataAreStillSeen() {
    // Constructed. Both used to make no event at all, so a run without tools passed with them.
    let (events, _) = read(
      #"{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"tool_use","name":"Bash"}}}"#,
      #"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{}}]}}"#,
      #"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t9","content":"x"}]}}"#,
      #"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t8","content":"x"}]},"tool_use_result":{"stdout":"x"}}"#
    )
    XCTAssertEqual(kinds(events), ["toolStarted Bash", "toolCalled Bash", "toolFailed", "toolFailed"])
    for event in events {
      var watch = RunWatch(tools: .none)
      _ = watch.refusal(after: .started(EngineStart(model: "m", tools: [], mcpServers: 0, apiKeySource: "none")))
      XCTAssertEqual(watch.refusal(after: event), .wrongTools, "\(event)")
    }
  }
}
