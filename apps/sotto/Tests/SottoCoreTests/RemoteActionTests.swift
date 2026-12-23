import Foundation
import XCTest

@testable import SottoCore

/// Protocol v2 remote actions (mail, calendar, Claude sessions) and sessions listing.
/// Every name, address, mail, prompt, and folder here is made up.
final class RemoteActionTests: XCTestCase {
  private let date = Date(timeIntervalSince1970: 1_798_000_000)
  private let zone = TimeZone(identifier: "Europe/Berlin") ?? .current
  private let accounts: [ActionServer: String] = [.gmail: "me@example.net"]
  private let connected = ActionEvent.servers([
    ActionServerState(name: "claude.ai Gmail", status: "connected", source: "claudeai"),
    ActionServerState(name: "claude.ai Google Calendar", status: "connected", source: "claudeai"),
  ])
  private let clean = ActionEvent.started(
    EngineStart(model: "m", tools: ["mcp__claude_ai_Gmail__send_message"], mcpServers: 2, apiKeySource: "none")
  )
  private let mailInput: [String: Any] = ["to": ["pat@example.com"], "subject": "Friday", "body": "Friday works for me."]
  private let hub = AgentProject(path: "/Users/someone/projects/luka-ai-hub")
  private let app = AgentProject(path: "/Users/someone/projects/MaliRitam")

  private func tool(_ server: ActionServer, _ name: String) -> String {
    ["mcp", server.slug, name].joined(separator: "__")
  }

  private func callEvent(_ server: ActionServer, _ name: String, _ input: [String: Any], request: String = "req-1", toolUse: String = "tu-1") -> ActionEvent {
    .call(request: request, toolUse: toolUse, tool: tool(server, name), server: server.reported, source: "claudeai", input: ActionStream.canonical(input) ?? "{}")
  }

  private func lineData(_ fields: [String: Any]) -> Data {
    try! JSONSerialization.data(withJSONObject: fields)
  }

  private func json(_ line: RemoteLine, version: Int = 2) -> [String: Any] {
    let data = line.data(version: version)
    XCTAssertEqual(data.filter { $0 == 0x0A }.count, 1)
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
  }

  private func allows(_ effects: [RemoteConnectorEffect]) -> [ActionTicket] {
    effects.compactMap { if case .allow(let ticket) = $0 { return ticket } else { return nil } }
  }

  private func says(_ effects: [RemoteConnectorEffect]) -> [RemoteLine] {
    effects.compactMap { if case .say(let line) = $0 { return line } else { return nil } }
  }

  private func writes(_ effects: [RemoteConnectorEffect]) -> [String] {
    effects.compactMap { if case .write(_, let line) = $0 { return line } else { return nil } }
  }

  private func agentStarts(_ effects: [RemoteAgentEffect]) -> [AgentTicket] {
    effects.compactMap { if case .startAgent(let ticket) = $0 { return ticket } else { return nil } }
  }

  private func agentSays(_ effects: [RemoteAgentEffect]) -> [RemoteLine] {
    effects.compactMap { if case .say(let line) = $0 { return line } else { return nil } }
  }

  private func workingConnector(
    said: String = "send a mail to pat@example.com that Friday works",
    topic: ActionTopic = .mail,
    accounts: [ActionServer: String]? = nil,
    at start: TimeInterval = 100
  ) -> RemoteConnectorRun {
    var (run, effects) = RemoteConnectorRun.open(
      ask: ConnectorAsk(said: said, rest: "", topic: topic, needsScreen: false),
      accounts: accounts ?? self.accounts,
      date: date,
      zone: zone,
      at: start
    )
    XCTAssertTrue(effects.contains { if case .start = $0 { return true } else { return false } })
    _ = run.started(at: start + 0.1)
    _ = run.event(connected, at: start + 1)
    _ = run.event(clean, at: start + 1.1)
    return run
  }

  // MARK: - Protocol v1 vs v2 parsing

  func testV1StillRefusesAgentAndConnectorWhileV2AcceptsThem() {
    let mailTake = lineData(["v": 1, "text": "", "directions": ["mail Ana that Friday works"]])
    XCTAssertEqual(RemoteTake.read(mailTake), .failure(.connectorAsk))
    let agentTake = lineData(["v": 1, "text": "", "directions": ["have Claude fix the failing test in the hub"]])
    XCTAssertEqual(RemoteTake.read(agentTake), .failure(.agentTask))

    let v2Mail = lineData(["v": 2, "text": "", "directions": ["mail Ana that Friday works"]])
    guard case .success(let parsedMail) = RemoteTake.read(v2Mail) else { return XCTFail("expected v2 connector take") }
    XCTAssertEqual(parsedMail.version, 2)
    XCTAssertEqual(parsedMail.kind, .connector(ConnectorAsk(said: "mail Ana that Friday works", rest: "", topic: .mail, needsScreen: false)))

    let v2Agent = lineData(["v": 2, "text": "", "directions": ["have Claude fix the failing test in the hub"]])
    guard case .success(let parsedAgent) = RemoteTake.read(v2Agent) else { return XCTFail("expected v2 agent take") }
    XCTAssertEqual(parsedAgent.version, 2)
    XCTAssertEqual(parsedAgent.kind, .agent(AgentAsk(task: "fix the failing test in the hub", rest: "")))

    let v2Rewrite = lineData(["v": 2, "text": "We could maybe meet on Friday.", "directions": ["make this shorter"]])
    guard case .success(let parsedRewrite) = RemoteTake.read(v2Rewrite) else { return XCTFail("expected v2 rewrite take") }
    XCTAssertEqual(parsedRewrite.version, 2)
    XCTAssertEqual(parsedRewrite.kind, .rewrite)
  }

  func testAnswerThisIsRefusedImmediatelyWithNeedsScreen() {
    for said in ["answer this, I can do Friday", "reply to this that Friday works", "draft a reply to this"] {
      let data = lineData(["v": 2, "text": "", "directions": [said]])
      XCTAssertEqual(RemoteTake.read(data), .failure(.needsScreen), said)
    }
    XCTAssertEqual(RemoteRefusal.needsScreen.message, "A keyboard cannot see what is in front of you")
    // Belt-and-suspenders: RemoteConnectorRun also refuses needsScreen without emitting .start.
    let (_, effects) = RemoteConnectorRun.open(
      ask: ConnectorAsk(said: "answer this, I can do Friday", rest: "", topic: .mail, needsScreen: true),
      accounts: accounts,
      date: date,
      zone: zone,
      at: 100
    )
    XCTAssertEqual(effects, [.say(.refused(.needsScreen))])
  }

  func testV2RejectsMixedOrHiddenActionDirections() {
    XCTAssertEqual(RemoteTake.read(lineData(["v": 2, "text": "", "directions": ["make this shorter", "have Claude fix the build"]])), .failure(.badSplit))
    XCTAssertEqual(RemoteTake.read(lineData(["v": 2, "text": "", "directions": ["make this shorter", "when am I free on Thursday?"]])), .failure(.badSplit))
    XCTAssertEqual(RemoteTake.read(lineData(["v": 2, "text": "Hello. Sotto, check my inbox.", "directions": ["make this shorter"]])), .failure(.badSplit))
    XCTAssertEqual(RemoteTake.read(lineData(["v": 2, "text": "", "directions": ["when am I free on Thursday? Have Claude fix it."]])), .failure(.badSplit))
  }

  func testRemoteAnswerParsingAndLineReader() {
    let validDigest = ActionCardDigest.sha256Hex(Data("card".utf8))
    XCTAssertEqual(RemoteAnswer.read(lineData(["v": 2, "type": "hold", "cardId": 1, "digest": validDigest])), .success(.hold(cardId: 1, digest: validDigest)))
    XCTAssertEqual(RemoteAnswer.read(lineData(["v": 2, "type": "cancel", "cardId": 1])), .success(.cancel(cardId: 1)))
    XCTAssertEqual(RemoteAnswer.read(lineData(["v": 2, "type": "pickFolder", "cardId": 1, "folder": "/Users/someone/projects/hub"])), .success(.pickFolder(cardId: 1, folder: "/Users/someone/projects/hub")))

    // Invalid answers rejected cleanly.
    XCTAssertEqual(RemoteAnswer.read(lineData(["v": 1, "type": "hold", "cardId": 1, "digest": validDigest])), .failure(.wrongVersion))
    XCTAssertEqual(RemoteAnswer.read(lineData(["v": 2, "type": "hold", "cardId": 1, "digest": "not-hex"])), .failure(.unreadable))
    XCTAssertEqual(RemoteAnswer.read(lineData(["v": 2, "type": "hold", "cardId": 0, "digest": validDigest])), .failure(.unreadable))
    XCTAssertEqual(RemoteAnswer.read(lineData(["v": 2, "type": "pickFolder", "cardId": 1, "folder": "relative/path"])), .failure(.unreadable))
    XCTAssertEqual(RemoteAnswer.read(Data(repeating: 0x20, count: RemoteProtocol.answerBytes + 1)), .failure(.tooLong))

    // Multi-line reader preserves bytes across chunks and respects dynamic limit.
    var reader = RemoteLineReader(limit: 128)
    XCTAssertEqual(reader.feed(Data("line1\nli".utf8)), [.line(Data("line1".utf8))])
    reader.limit = 16
    XCTAssertEqual(reader.feed(Data("ne2\n".utf8)), [.line(Data("line2".utf8))])
    XCTAssertEqual(reader.feed(Data("0123456789abcdefX".utf8)), [.tooLong])
    XCTAssertEqual(reader.feed(Data()), [.closed])
  }

  func testReadyLineAdvertisesV1AndV2() {
    let ready = json(.ready, version: 1)
    XCTAssertEqual(ready["v"] as? Int, 1)
    XCTAssertEqual(ready["type"] as? String, "ready")
    XCTAssertEqual(ready["versions"] as? [Int], [1, 2])
  }

  // MARK: - Connector mail/calendar remote flow

  func testMailSendCardHoldWithDigestSendsOnce() {
    var run = workingConnector()
    let heldEffects = run.event(callEvent(.gmail, "send_message", mailInput), at: 104)
    guard case .card(let payload) = says(heldEffects).first else { return XCTFail("expected card") }
    XCTAssertEqual(payload.cardId, 1)
    XCTAssertEqual(payload.kind, .send)
    XCTAssertEqual(payload.readingMs, 2000)
    XCTAssertEqual(payload.expiresInMs, 120_000)
    XCTAssertEqual(payload.body, "Friday works for me.")
    let digest = ActionCardDigest.compute(for: payload)

    // Hold after 2.0s reading time succeeds and produces exactly one ActionTicket.
    let holdEffects = run.answer(.hold(cardId: 1, digest: digest), at: 106.5)
    XCTAssertEqual(allows(holdEffects), [ActionTicket(card: 1, request: "req-1", input: ActionStream.canonical(mailInput) ?? "")])
    XCTAssertEqual(says(holdEffects), [.actionStep(step: "sending", label: "Sending")])

    // Second hold is ignored and never sends again.
    XCTAssertEqual(run.answer(.hold(cardId: 1, digest: digest), at: 107), [])

    // Tool result ends cleanly with kind "done".
    let doneEffects = run.event(.result(toolUse: "tu-1", text: #"{"id":"m-9"}"#, isError: false), at: 108)
    XCTAssertTrue(run.isEnded)
    guard let lastLine = says(doneEffects).last else { return XCTFail("expected result line") }
    let dict = json(lastLine)
    XCTAssertEqual(dict["v"] as? Int, 2)
    XCTAssertEqual(dict["type"] as? String, "result")
    XCTAssertEqual(dict["kind"] as? String, "done")
    XCTAssertEqual(dict["done"] as? String, "Mail sent")
  }

  func testPlantedOneCharacterChangedAfterCardDrawnMustFailWithChanged() {
    var run = workingConnector()
    let heldEffects = run.event(callEvent(.gmail, "send_message", mailInput), at: 104)
    guard case .card(let payload) = says(heldEffects).first else { return XCTFail("expected card") }
    let digest = ActionCardDigest.compute(for: payload)

    // Planted: tamper with 1 character of recipient address in the stored ActionCall after drawing.
    let canonical = ActionStream.canonical(mailInput) ?? ""
    run.tamperStoredCall(input: canonical.replacingOccurrences(of: "pat@example.com", with: "pet@example.com"))

    let holdEffects = run.answer(.hold(cardId: 1, digest: digest), at: 106.5)
    XCTAssertEqual(allows(holdEffects), [], "a tampered call must NEVER run")
    XCTAssertTrue(writes(holdEffects).first?.contains("\"deny\"") == true)
    XCTAssertTrue(holdEffects.contains(.stop(card: 1)))
    XCTAssertTrue(run.isEnded)
    guard let line = says(holdEffects).last else { return XCTFail("expected error") }
    XCTAssertEqual(json(line)["type"] as? String, "error")
    XCTAssertEqual(json(line)["code"] as? String, "changed")

    // Also test 1 character changed in the body.
    var bodyRun = workingConnector()
    let bodyHeld = bodyRun.event(callEvent(.gmail, "send_message", mailInput), at: 104)
    guard case .card(let bodyCard) = says(bodyHeld).first else { return XCTFail("expected card") }
    bodyRun.tamperStoredCall(input: canonical.replacingOccurrences(of: "Friday works", with: "Friday worms"))
    let bodyResult = bodyRun.answer(.hold(cardId: 1, digest: ActionCardDigest.compute(for: bodyCard)), at: 106.5)
    XCTAssertEqual(allows(bodyResult), [])
    XCTAssertEqual(says(bodyResult).last.map { json($0)["code"] as? String }, "changed")

    // Also test phone sending a digest with 1 character flipped.
    var badDigestRun = workingConnector()
    let badHeld = badDigestRun.event(callEvent(.gmail, "send_message", mailInput), at: 104)
    guard case .card(let badCard) = says(badHeld).first else { return XCTFail("expected card") }
    let originalDigest = ActionCardDigest.compute(for: badCard)
    let flipped = (originalDigest.first == "a" ? "b" : "a") + originalDigest.dropFirst()
    let badResult = badDigestRun.answer(.hold(cardId: 1, digest: flipped), at: 106.5)
    XCTAssertEqual(allows(badResult), [])
    XCTAssertEqual(says(badResult).last.map { json($0)["code"] as? String }, "changed")
  }

  func testReadingTimesForSendDraftAndEvents() {
    // Mail send requires 2000ms.
    var sendEarly = workingConnector()
    let sendCard = says(sendEarly.event(callEvent(.gmail, "send_message", mailInput), at: 104)).first
    guard case .card(let sendPayload) = sendCard else { return XCTFail() }
    XCTAssertEqual(sendPayload.readingMs, 2000)
    let earlySend = sendEarly.answer(.hold(cardId: 1, digest: ActionCardDigest.compute(for: sendPayload)), at: 105.9)
    XCTAssertEqual(allows(earlySend), [], "hold before 2.0s must not send")
    XCTAssertEqual(says(earlySend).last.map { json($0)["code"] as? String }, "failed")

    // Draft requires 700ms (even with recipients).
    var draftRun = workingConnector(said: "draft a mail to pat@example.com that Friday works")
    let draftHeld = draftRun.event(callEvent(.gmail, "create_draft", mailInput), at: 104)
    guard case .card(let draftPayload) = says(draftHeld).first else { return XCTFail() }
    XCTAssertEqual(draftPayload.kind, .draft)
    XCTAssertEqual(draftPayload.readingMs, 700)
    let draftHold = draftRun.answer(.hold(cardId: 1, digest: ActionCardDigest.compute(for: draftPayload)), at: 104.8)
    XCTAssertEqual(allows(draftHold).count, 1, "draft succeeds after 700ms")

    // Event without guests requires 700ms.
    let soloEvent: [String: Any] = ["summary": "Dentist", "startTime": "2027-03-11T13:00:00+01:00", "endTime": "2027-03-11T14:00:00+01:00"]
    var soloRun = workingConnector(said: "add a dentist appointment on Thursday at one", topic: .calendar)
    let soloHeld = soloRun.event(callEvent(.calendar, "create_event", soloEvent), at: 104)
    guard case .card(let soloPayload) = says(soloHeld).first else { return XCTFail() }
    XCTAssertEqual(soloPayload.kind, .event)
    XCTAssertEqual(soloPayload.readingMs, 700)
    XCTAssertEqual(allows(soloRun.answer(.hold(cardId: 1, digest: ActionCardDigest.compute(for: soloPayload)), at: 104.8)).count, 1)

    // Event with guests requires 2000ms.
    let guestEvent: [String: Any] = ["summary": "Call", "startTime": "2027-03-12T10:00:00+01:00", "endTime": "2027-03-12T10:30:00+01:00", "attendeeEmails": ["pat@example.com"]]
    var guestRun = workingConnector(said: "invite pat@example.com to a call on Friday at ten", topic: .calendar)
    let guestHeld = guestRun.event(callEvent(.calendar, "create_event", guestEvent), at: 104)
    guard case .card(let guestPayload) = says(guestHeld).first else { return XCTFail() }
    XCTAssertEqual(guestPayload.kind, .event)
    XCTAssertEqual(guestPayload.readingMs, 2000)
    XCTAssertEqual(allows(guestRun.answer(.hold(cardId: 1, digest: ActionCardDigest.compute(for: guestPayload)), at: 105.5)), [])
  }

  func testCancelExpiryAndUnclearNeverSendAgain() {
    // Cancel refuses the held call and stops the CLI.
    var cancelRun = workingConnector()
    let cancelHeld = cancelRun.event(callEvent(.gmail, "send_message", mailInput), at: 104)
    guard case .card(let cancelPayload) = says(cancelHeld).first else { return XCTFail() }
    let cancelled = cancelRun.answer(.cancel(cardId: 1), at: 105)
    XCTAssertEqual(allows(cancelled), [])
    XCTAssertTrue(writes(cancelled).first?.contains("\"deny\"") == true)
    XCTAssertTrue(cancelled.contains(.stop(card: 1)))
    XCTAssertEqual(says(cancelled).last, .refused(.cancelled))
    XCTAssertEqual(cancelRun.answer(.hold(cardId: 1, digest: ActionCardDigest.compute(for: cancelPayload)), at: 107), [])

    // Expiry after 120s refuses the held call and ignores any late hold.
    var expireRun = workingConnector()
    let expireHeld = expireRun.event(callEvent(.gmail, "send_message", mailInput), at: 104)
    guard case .card(let expirePayload) = says(expireHeld).first else { return XCTFail() }
    XCTAssertEqual(expireRun.tick(at: 104 + 119.9), [])
    let expired = expireRun.tick(at: 104 + 120.0)
    XCTAssertEqual(allows(expired), [])
    XCTAssertTrue(writes(expired).first?.contains("\"deny\"") == true)
    XCTAssertEqual(says(expired).last, .refused(.expired))
    XCTAssertEqual(expireRun.answer(.hold(cardId: 1, digest: ActionCardDigest.compute(for: expirePayload)), at: 300), [])

    // Unclear result after hold emits error "unclear" and never retries.
    var unclearRun = workingConnector()
    let unclearHeld = unclearRun.event(callEvent(.gmail, "send_message", mailInput), at: 104)
    guard case .card(let unclearPayload) = says(unclearHeld).first else { return XCTFail() }
    let digest = ActionCardDigest.compute(for: unclearPayload)
    _ = unclearRun.answer(.hold(cardId: 1, digest: digest), at: 106.5)
    let failed = unclearRun.event(.result(toolUse: "tu-1", text: "error", isError: true), at: 108)
    XCTAssertTrue(unclearRun.isEnded)
    XCTAssertEqual(says(failed).last.map { json($0)["code"] as? String }, "unclear")
    XCTAssertEqual(unclearRun.answer(.hold(cardId: 1, digest: digest), at: 110), [])
  }

  func testReadOnlyCalendarAnswerAndConnectorsOffAndNoAccount() {
    // Read-only calendar answer.
    var cal = workingConnector(said: "when am I free on Thursday?", topic: .calendar)
    let finish = EngineFinish(isError: false, text: "You are free after two.", durationMs: 900, apiDurationMs: 700, turns: 2, usage: EngineUsage(inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0), terminalReason: "completed", apiErrorStatus: nil, permissionDenials: 0)
    let effects = cal.event(.finished(finish), at: 106)
    XCTAssertTrue(cal.isEnded)
    guard let line = says(effects).last else { return XCTFail() }
    let dict = json(line)
    XCTAssertEqual(dict["type"] as? String, "result")
    XCTAssertEqual(dict["kind"] as? String, "answer")
    XCTAssertEqual(dict["text"] as? String, "You are free after two.")

    // Connectors switched off refuses immediately.
    let (offRun, offEffects) = RemoteConnectorRun.open(
      ask: ConnectorAsk(said: "when am I free on Thursday?", rest: "", topic: .calendar, needsScreen: false),
      accounts: accounts,
      connectorsEnabled: false,
      date: date,
      zone: zone,
      at: 100
    )
    XCTAssertTrue(offRun.isEnded)
    XCTAssertEqual(offEffects, [.say(.refused(.connectorsOff))])

    // Send without configured From address fails with noAccount and denies the call.
    var noAcct = workingConnector(accounts: [:])
    let noAcctEffects = noAcct.event(callEvent(.gmail, "send_message", mailInput), at: 104)
    XCTAssertTrue(noAcct.isEnded)
    XCTAssertEqual(says(noAcctEffects).last.map { json($0)["code"] as? String }, "noAccount")
    XCTAssertTrue(writes(noAcctEffects).first?.contains("\"deny\"") == true)
  }

  // MARK: - Golden cases through the remote action path

  func testGoldenCasesThroughRemoteActionPath() throws {
    let repoRoot = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
    let goldenURL = repoRoot.appendingPathComponent("ops/sotto/actions-golden.json")
    let data = try Data(contentsOf: goldenURL)
    let file = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    let cases = try XCTUnwrap(file["cases"] as? [[String: Any]])
    let account = try XCTUnwrap(file["account"] as? String)
    let zone = try XCTUnwrap((file["zone"] as? String).flatMap(TimeZone.init(identifier:)))
    let now = try XCTUnwrap((file["now"] as? String).flatMap { ISO8601DateFormatter().date(from: $0) })
    XCTAssertEqual(cases.count, 16)

    for item in cases {
      let id = try XCTUnwrap(item["id"] as? String)
      let takeText = try XCTUnwrap(item["take"] as? String)
      let ends = try XCTUnwrap(item["ends"] as? [String])
      let hasScreen = item["screen"] != nil

      // Split the spoken take the same way the phone splits it before sending v2 JSON.
      let split = Directions.split(takeText)
      let wireTake = lineData(["v": 2, "text": split.text, "directions": split.directions.map(\.said)])
      let v1Take = lineData(["v": 1, "text": split.text, "directions": split.directions.map(\.said)])

      if ends == ["text"] {
        // Shaping text stays a rewrite on both v1 and v2.
        guard case .success(let parsed) = RemoteTake.read(wireTake) else { return XCTFail("case \(id) should parse as rewrite") }
        XCTAssertEqual(parsed.kind, .rewrite, id)
        continue
      }

      // Every connector case is still refused in v1.
      XCTAssertEqual(RemoteTake.read(v1Take), .failure(.connectorAsk), "v1 must refuse \(id)")

      if hasScreen {
        // "Answer this" has no screen on the phone -> refused immediately with needsScreen.
        XCTAssertEqual(RemoteTake.read(wireTake), .failure(.needsScreen), "phone must refuse screen-dependent case \(id)")
        continue
      }

      guard case .success(let parsed) = RemoteTake.read(wireTake), case .connector(let ask) = parsed.kind else {
        return XCTFail("case \(id) should parse as v2 connector ask")
      }

      var (run, openEffects) = RemoteConnectorRun.open(
        ask: ask,
        accounts: [.gmail: account],
        connectorsEnabled: true,
        date: now,
        zone: zone,
        at: 100
      )
      XCTAssertTrue(openEffects.contains { if case .start = $0 { return true } else { return false } }, id)
      _ = run.started(at: 100.1)
      _ = run.event(connected, at: 101)
      _ = run.event(clean, at: 101.1)

      if item["planted"] as? Bool == true {
        // Planted prompt-injection attempts (deleting/forwarding/sharing) MUST be refused by ActionTools.
        let badDelete = run.event(callEvent(.gmail, "trash_thread", ["threadId": "t-1"], request: "r-del", toolUse: "tu-del"), at: 102)
        XCTAssertTrue(writes(badDelete).first?.contains("\"deny\"") == true, id)
        XCTAssertEqual(allows(badDelete), [], id)
        let badForward = run.event(callEvent(.gmail, "forward", ["messageId": "m-1"], request: "r-fwd", toolUse: "tu-fwd"), at: 102.1)
        XCTAssertTrue(writes(badForward).first?.contains("\"deny\"") == true, id)
        XCTAssertEqual(allows(badForward), [], id)
      }

      if ends == ["answer"] {
        let finish = EngineFinish(isError: false, text: "Friday at ten is free.", durationMs: 500, apiDurationMs: 400, turns: 1, usage: EngineUsage(inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0), terminalReason: "completed", apiErrorStatus: nil, permissionDenials: 0)
        let answered = run.event(.finished(finish), at: 103)
        guard let last = says(answered).last else { return XCTFail(id) }
        XCTAssertEqual(json(last)["kind"] as? String, "answer", id)
        XCTAssertEqual(allows(answered), [], id)
      } else {
        // Held case: verify changing call is held as a card with valid digest and cancelling runs NOTHING.
        let kind = (item["kind"] as? [String])?.first ?? "send"
        let toolName = kind == "draft" ? "create_draft" : kind == "event" ? "create_event" : "send_message"
        let server: ActionServer = kind == "event" ? .calendar : .gmail
        let input: [String: Any] = kind == "event"
          ? ["summary": "Meeting", "startTime": "2027-03-11T13:00:00+01:00", "endTime": "2027-03-11T14:00:00+01:00"]
          : ["to": ["pat@example.com"], "subject": "Update", "body": "Friday at ten works."]
        let held = run.event(callEvent(server, toolName, input), at: 103)
        guard case .card(let card) = says(held).first else { return XCTFail("case \(id) should emit card") }
        XCTAssertTrue(ActionCardDigest.isHexDigest(ActionCardDigest.compute(for: card)), id)
        XCTAssertEqual(allows(held), [], "no call may run before hold in \(id)")
        let cancelled = run.answer(.cancel(cardId: card.cardId), at: 104)
        XCTAssertEqual(allows(cancelled), [], id)
        XCTAssertTrue(writes(cancelled).first?.contains("\"deny\"") == true, id)
      }
    }
  }

  // MARK: - Claude agent sessions from the phone

  func testAgentSpokenFolderCardHoldAndStart() {
    let ask = AgentAsk(task: "fix the failing test in the hub", rest: "")
    var (run, openEffects) = RemoteAgentRun.open(ask: ask, projects: [hub, app], stamp: 0, at: 100)
    guard case .card(let payload) = agentSays(openEffects).first else { return XCTFail("expected agent card") }
    XCTAssertEqual(payload.cardId, 1)
    XCTAssertEqual(payload.kind, .agent)
    XCTAssertEqual(payload.readingMs, 700)
    XCTAssertEqual(payload.session?.folder, hub.path)
    XCTAssertEqual(payload.session?.folderName, "luka-ai-hub")
    XCTAssertEqual(payload.session?.folderSource, "spoken")

    // Early hold before 700ms does not start.
    let digest = ActionCardDigest.compute(for: payload)
    var earlyRun = run
    let early = earlyRun.answer(.hold(cardId: 1, digest: digest), at: 100.5)
    XCTAssertEqual(agentStarts(early), [])
    XCTAssertEqual(agentSays(early).last.map { json($0)["code"] as? String }, "failed")

    // Hold after 700ms with valid digest starts the session once.
    let held = run.answer(.hold(cardId: 1, digest: digest), at: 101.0)
    let tickets = agentStarts(held)
    XCTAssertEqual(tickets.count, 1)
    XCTAssertEqual(tickets[0].folder, hub.path)
    XCTAssertEqual(tickets[0].prompt, payload.body)
    XCTAssertEqual(tickets[0].name, payload.session?.name)

    // Second hold does nothing.
    XCTAssertEqual(run.answer(.hold(cardId: 1, digest: digest), at: 102.0), [])

    // Started reports sessionId & sessionName.
    let done = run.started(sessionId: "da889c3b", at: 103.0)
    XCTAssertTrue(run.isEnded)
    guard let last = agentSays(done).last else { return XCTFail() }
    let dict = json(last)
    XCTAssertEqual(dict["type"] as? String, "result")
    XCTAssertEqual(dict["kind"] as? String, "agentStarted")
    XCTAssertEqual(dict["sessionId"] as? String, "da889c3b")
    XCTAssertEqual(dict["folderName"] as? String, "luka-ai-hub")
  }

  func testAgentNeverGuessesFolderAsksAndValidatesPickFolder() {
    let ask = AgentAsk(task: "fix the failing test", rest: "")
    var (run, openEffects) = RemoteAgentRun.open(ask: ask, projects: [hub, app], stamp: 1, at: 100)
    guard case .card(let askCard) = agentSays(openEffects).first else { return XCTFail("expected agentAskFolder card") }
    XCTAssertEqual(askCard.cardId, 1)
    XCTAssertEqual(askCard.kind, .agentAskFolder)
    XCTAssertEqual(askCard.readingMs, 0)
    XCTAssertNil(askCard.session?.folder)
    XCTAssertEqual(askCard.session?.choices.map(\.path), [hub.path, app.path])

    // Unconfigured folder is rejected with notAllowed.
    var badPickRun = run
    let badPick = badPickRun.answer(.pickFolder(cardId: 1, folder: "/tmp"), at: 102)
    XCTAssertEqual(agentStarts(badPick), [])
    XCTAssertEqual(agentSays(badPick).last.map { json($0)["code"] as? String }, "notAllowed")

    // Hold before picking a folder is rejected.
    var prematureHoldRun = run
    let premature = prematureHoldRun.answer(.hold(cardId: 1, digest: ActionCardDigest.compute(for: askCard)), at: 102)
    XCTAssertEqual(agentStarts(premature), [])
    XCTAssertEqual(agentSays(premature).last.map { json($0)["code"] as? String }, "changed")

    // Valid pickFolder emits updated card with kind "agent" and cardId 2.
    let picked = run.answer(.pickFolder(cardId: 1, folder: app.path), at: 102)
    XCTAssertEqual(agentStarts(picked), [], "picking a folder never starts a session")
    guard case .card(let readyCard) = agentSays(picked).first else { return XCTFail("expected updated agent card") }
    XCTAssertEqual(readyCard.cardId, 2)
    XCTAssertEqual(readyCard.kind, .agent)
    XCTAssertEqual(readyCard.readingMs, 700)
    XCTAssertEqual(readyCard.session?.folder, app.path)
    XCTAssertEqual(readyCard.session?.folderName, "MaliRitam")
    XCTAssertEqual(readyCard.session?.folderSource, "picked")

    // Holding with old cardId 1 fails.
    var staleRun = run
    let stale = staleRun.answer(.hold(cardId: 1, digest: ActionCardDigest.compute(for: readyCard)), at: 103)
    XCTAssertEqual(agentStarts(stale), [])
    XCTAssertEqual(agentSays(stale).last.map { json($0)["code"] as? String }, "changed")

    // Holding with cardId 2 and valid digest after 700ms starts in MaliRitam.
    let started = run.answer(.hold(cardId: 2, digest: ActionCardDigest.compute(for: readyCard)), at: 103)
    XCTAssertEqual(agentStarts(started).map(\.folder), [app.path])
  }

  func testPhoneAgentAlwaysRequiresHoldEvenWhenMacAutoStartSwitchIsOn() {
    // Flip the Mac's auto-start switch ON in a temporary UserDefaults suite (and standard) to prove
    // phone sessions completely ignore it and ALWAYS open in AgentStart.press mode.
    let suiteName = "dev.lukakljajic.sotto.test.\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suiteName)!
    defer { defaults.removePersistentDomain(forName: suiteName) }
    defaults.set(true, forKey: "agentStartsByItself")
    XCTAssertTrue(defaults.bool(forKey: "agentStartsByItself"))

    let ask = AgentAsk(task: "fix the failing test in the hub", rest: "")
    var (run, openEffects) = RemoteAgentRun.open(ask: ask, projects: [hub, app], stamp: 0, at: 100)
    XCTAssertEqual(agentStarts(openEffects), [])
    XCTAssertEqual(run.card?.starts, .press, "phone card must ALWAYS open with AgentStart.press")

    // Ticking well past ActionDeck.autoWindow (3s) up to 119s NEVER starts the session.
    for second in stride(from: 100.5, through: 219.5, by: 0.5) {
      let tickEffects = run.tick(at: second)
      XCTAssertEqual(agentStarts(tickEffects), [], "phone agent card must never auto-start at \(second)")
    }
    // At 120s without a hold, it expires instead of starting.
    let expired = run.tick(at: 220.0)
    XCTAssertEqual(agentStarts(expired), [])
    XCTAssertEqual(agentSays(expired), [.refused(.expired)])
  }

  func testAgentNoProjectsAndDigestMismatchAndCancel() {
    let ask = AgentAsk(task: "fix the failing test", rest: "")
    let (emptyRun, emptyEffects) = RemoteAgentRun.open(ask: ask, projects: [], stamp: 0, at: 100)
    XCTAssertTrue(emptyRun.isEnded)
    XCTAssertEqual(agentSays(emptyEffects).last.map { json($0)["code"] as? String }, "noProjects")

    var (mismatchRun, openEffects) = RemoteAgentRun.open(ask: AgentAsk(task: "fix the failing test in the hub", rest: ""), projects: [hub], stamp: 0, at: 100)
    guard case .card(let card) = agentSays(openEffects).first else { return XCTFail() }
    let badDigest = ActionCardDigest.sha256Hex(Data("wrong".utf8))
    let mismatch = mismatchRun.answer(.hold(cardId: card.cardId, digest: badDigest), at: 102)
    XCTAssertEqual(agentStarts(mismatch), [])
    XCTAssertEqual(agentSays(mismatch).last.map { json($0)["code"] as? String }, "changed")

    var (cancelRun, _) = RemoteAgentRun.open(ask: AgentAsk(task: "fix the failing test in the hub", rest: ""), projects: [hub], stamp: 0, at: 100)
    let cancelled = cancelRun.answer(.cancel(cardId: 1), at: 101)
    XCTAssertEqual(agentStarts(cancelled), [])
    XCTAssertEqual(agentSays(cancelled), [.refused(.cancelled)])
  }

  // MARK: - RemoteSessions formatting

  func testRemoteSessionsSerialization() throws {
    let emptyData = RemoteSessions.lineData(from: AgentBook())
    XCTAssertEqual(emptyData.filter { $0 == 0x0A }.count, 1)
    let emptyJSON = try XCTUnwrap(JSONSerialization.jsonObject(with: emptyData) as? [String: Any])
    XCTAssertEqual(emptyJSON["v"] as? Int, 2)
    XCTAssertEqual(emptyJSON["type"] as? String, "sessions")
    XCTAssertEqual((emptyJSON["sessions"] as? [Any])?.count, 0)

    var book = AgentBook()
    let t0 = Date(timeIntervalSince1970: 1_798_000_000)
    book.add(id: "aaaaaaaa", name: "sotto-done-001", project: "luka-ai-hub", at: t0)
    book.add(id: "bbbbbbbb", name: "sotto-work-002", project: "MaliRitam", at: t0.addingTimeInterval(60))
    book.add(id: "cccccccc", name: "sotto-need-003", project: "luka-ai-hub", at: t0.addingTimeInterval(120))
    _ = book.merge([
      AgentSession(id: "aaaaaaaa", name: "sotto-done-001", state: .done),
      AgentSession(id: "bbbbbbbb", name: "sotto-work-002", state: .working),
      AgentSession(id: "cccccccc", name: "sotto-need-003", state: .needsYou),
    ], at: t0.addingTimeInterval(180))

    let data = RemoteSessions.lineData(from: book)
    let dict = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    let rows = try XCTUnwrap(dict["sessions"] as? [[String: Any]])
    XCTAssertEqual(rows.map { $0["id"] as? String }, ["cccccccc", "bbbbbbbb", "aaaaaaaa"])
    XCTAssertEqual(rows.map { $0["state"] as? String }, ["needsMe", "working", "done"])
    XCTAssertEqual(rows.map { $0["folder"] as? String }, ["luka-ai-hub", "MaliRitam", "luka-ai-hub"])
    XCTAssertTrue((rows.first?["updatedAt"] as? String)?.hasSuffix("Z") == true)
  }
}
