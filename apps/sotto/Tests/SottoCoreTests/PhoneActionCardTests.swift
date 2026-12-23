import XCTest

@testable import SottoCore

final class PhoneActionCardTests: XCTestCase {
  // MARK: Helpers (strictly made-up data)

  private func sampleMailCard(
    cardId: Int = 1,
    kind: PhoneActionCard.Kind = .send,
    title: String = "Send this mail?",
    verb: String = "Send",
    readingMs: Int = 2_000,
    lines: [PhoneActionCard.Line]? = nil,
    body: String = "Friday afternoon works well for the demo.",
    notes: [String] = ["Gmail adds your signature."]
  ) -> PhoneActionCard {
    PhoneActionCard(
      cardId: cardId,
      kind: kind,
      title: title,
      verb: verb,
      readingMs: readingMs,
      expiresInMs: 120_000,
      lines: lines ?? [
        PhoneActionCard.Line(label: "From", value: "sender@example.test · Gmail"),
        PhoneActionCard.Line(label: "To", value: "recipient@example.test"),
        PhoneActionCard.Line(label: "Subject", value: "Friday schedule"),
      ],
      body: body,
      notes: notes
    )
  }

  private func sampleAgentCard(
    kind: PhoneActionCard.Kind = .agent,
    folder: String? = "/tmp/demo-hub",
    folderName: String? = "demo-hub",
    folderSource: String? = "spoken",
    choices: [PhoneActionCard.FolderChoice] = []
  ) -> PhoneActionCard {
    PhoneActionCard(
      cardId: 4,
      kind: kind,
      title: kind == .agentAskFolder ? "Which project?" : "Start a Claude session?",
      verb: "Start",
      readingMs: kind == .agentAskFolder ? 0 : 700,
      expiresInMs: 120_000,
      lines: [],
      body: "",
      notes: [],
      session: PhoneActionCard.Session(
        name: "fix-failing-test-123",
        prompt: "Fix the failing parser test and run checks.",
        folder: folder,
        folderName: folderName,
        folderSource: folderSource,
        choices: choices
      )
    )
  }

  // MARK: Amber lines first

  func testAmberWarningLinesAlwaysRenderFirstPreservingOrder() {
    let card = sampleMailCard(lines: [
      PhoneActionCard.Line(label: "From", value: "sender@example.test · Gmail", amber: false),
      PhoneActionCard.Line(label: "Check", value: "stranger1@example.test is not known", amber: true),
      PhoneActionCard.Line(label: "To", value: "stranger1@example.test, stranger2@example.test", amber: false),
      PhoneActionCard.Line(label: "Check", value: "stranger2@example.test is not known", amber: true),
      PhoneActionCard.Line(label: "Subject", value: "Friday", amber: false),
    ])

    XCTAssertTrue(card.hasAmberWarning)
    XCTAssertEqual(card.orderedLines.map(\.label), ["Check", "Check", "From", "To", "Subject"])
    XCTAssertEqual(card.orderedLines.prefix(2).map(\.value), [
      "stranger1@example.test is not known",
      "stranger2@example.test is not known",
    ])
    XCTAssertTrue(card.orderedLines[0].amber)
    XCTAssertTrue(card.orderedLines[1].amber)
    XCTAssertFalse(card.orderedLines[2].amber)
  }

  // MARK: Canonical digest sensitivity (1-character mutation test)

  func testChangingOneCharacterInAnyRenderedFieldChangesCanonicalBytes() {
    let baseMail = sampleMailCard(lines: [
      PhoneActionCard.Line(label: "Check", value: "unknown@example.test is not known", amber: true),
      PhoneActionCard.Line(label: "From", value: "sender@example.test · Gmail"),
      PhoneActionCard.Line(label: "To", value: "unknown@example.test"),
      PhoneActionCard.Line(label: "Subject", value: "Friday schedule"),
    ])
    let baseBytes = baseMail.canonicalBytes()

    let mailMutations: [(String, PhoneActionCard)] = [
      ("cardId", sampleMailCard(cardId: 2, lines: baseMail.lines)),
      ("kind", sampleMailCard(kind: .draft, lines: baseMail.lines)),
      ("title", sampleMailCard(title: "Send this mail!", lines: baseMail.lines)),
      ("verb", sampleMailCard(verb: "Sent", lines: baseMail.lines)),
      ("line label", sampleMailCard(lines: [
        PhoneActionCard.Line(label: "ChecK", value: "unknown@example.test is not known", amber: true),
        baseMail.lines[1], baseMail.lines[2], baseMail.lines[3],
      ])),
      ("line value", sampleMailCard(lines: [
        baseMail.lines[0], baseMail.lines[1],
        PhoneActionCard.Line(label: "To", value: "unknowm@example.test"),
        baseMail.lines[3],
      ])),
      ("line amber flag", sampleMailCard(lines: [
        PhoneActionCard.Line(label: "Check", value: "unknown@example.test is not known", amber: false),
        baseMail.lines[1], baseMail.lines[2], baseMail.lines[3],
      ])),
      ("body", sampleMailCard(lines: baseMail.lines, body: "Friday afternoon works well for the demo!")),
      ("note", sampleMailCard(lines: baseMail.lines, notes: ["Gmail adds your signature!"])),
    ]

    for (field, mutated) in mailMutations {
      XCTAssertNotEqual(mutated.canonicalBytes(), baseBytes, "1-char mutation in \(field) MUST change canonical digest bytes")
    }

    // Session card mutations
    let baseAgent = sampleAgentCard()
    let baseAgentBytes = baseAgent.canonicalBytes()
    let agentMutations: [(String, PhoneActionCard)] = [
      ("session name", PhoneActionCard(
        cardId: baseAgent.cardId, kind: .agent, title: baseAgent.title, verb: baseAgent.verb, readingMs: 700,
        session: PhoneActionCard.Session(name: "fix-failing-test-124", prompt: baseAgent.session!.prompt, folder: baseAgent.session!.folder, folderName: baseAgent.session!.folderName, folderSource: baseAgent.session!.folderSource)
      )),
      ("session prompt", PhoneActionCard(
        cardId: baseAgent.cardId, kind: .agent, title: baseAgent.title, verb: baseAgent.verb, readingMs: 700,
        session: PhoneActionCard.Session(name: baseAgent.session!.name, prompt: "Fix the failing parser test and run checks!", folder: baseAgent.session!.folder, folderName: baseAgent.session!.folderName, folderSource: baseAgent.session!.folderSource)
      )),
      ("session folder", sampleAgentCard(folder: "/tmp/demo-huc")),
      ("session folderName", sampleAgentCard(folderName: "demo-huc")),
      ("session folderSource", sampleAgentCard(folderSource: "picked")),
    ]

    for (field, mutated) in agentMutations {
      XCTAssertNotEqual(mutated.canonicalBytes(), baseAgentBytes, "1-char mutation in \(field) MUST change canonical digest bytes")
    }
  }

  func testCanonicalBytesPreventFieldBoundaryCollision() {
    // Length-prefixed framing prevents ("ab", "c") from colliding with ("a", "bc").
    let first = sampleMailCard(title: "ab", verb: "c")
    let second = sampleMailCard(title: "a", verb: "bc")
    XCTAssertNotEqual(first.canonicalBytes(), second.canonicalBytes())
  }

  func testDigestHookReceivesRenderedCardAndCanonicalBytes() {
    let card = sampleMailCard()
    var capturedBytes: Data?
    let hex = card.digest(hashingBytes: { bytes in
      capturedBytes = bytes
      return "deadbeef"
    })
    XCTAssertEqual(hex, "deadbeef")
    XCTAssertEqual(capturedBytes, card.canonicalBytes())

    var capturedCard: PhoneActionCard?
    let hexFromCard = card.digest(using: { rendered in
      capturedCard = rendered
      return "cafebabe"
    })
    XCTAssertEqual(hexFromCard, "cafebabe")
    XCTAssertEqual(capturedCard, card)
  }

  // MARK: Protocol v2 JSON decoding & encoding

  func testDecodesProtocolV2CardJSON() throws {
    let json = """
    {"v":2,"type":"card","cardId":7,"kind":"event","title":"Add this event and invite?","verb":"Add","readingMs":2000,"expiresInMs":120000,"lines":[{"label":"Check","value":"guest@example.test is not known","amber":true},{"label":"What","value":"Design review","amber":false},{"label":"When","value":"Thu 24 Dec 2026, 14:00 to 15:00","amber":false}],"body":"Walk through the prototype.","notes":["Each guest gets an invitation by mail."]}
    """
    let card = try XCTUnwrap(PhoneActionCard.decode(from: Data(json.utf8)))
    XCTAssertEqual(card.cardId, 7)
    XCTAssertEqual(card.kind, .event)
    XCTAssertEqual(card.title, "Add this event and invite?")
    XCTAssertEqual(card.verb, "Add")
    XCTAssertEqual(card.readingMs, 2_000)
    XCTAssertEqual(card.effectiveReadingMs, 2_000)
    XCTAssertEqual(card.orderedLines.count, 3)
    XCTAssertTrue(card.orderedLines[0].amber)
    XCTAssertEqual(card.body, "Walk through the prototype.")
    XCTAssertEqual(card.notes, ["Each guest gets an invitation by mail."])
    XCTAssertTrue(card.canConfirmWithHold)

    // Non-v2 or non-card envelopes are ignored.
    XCTAssertNil(PhoneActionCard.decode(from: Data(#"{"v":1,"type":"card","cardId":1,"kind":"send","title":"x"}"#.utf8)))
    XCTAssertNil(PhoneActionCard.decode(from: Data(#"{"v":2,"type":"step","step":"looking"}"#.utf8)))
  }

  func testDecodesCalendarReadOnlyAnswerAndNeedsScreenRefusal() throws {
    let answerJSON = """
    {"v":2,"type":"result","kind":"answer","text":"You are free on Thursday from 13:00 to 16:00.","notes":["Nothing was sent or changed."],"ms":4200}
    """
    let answer = try XCTUnwrap(PhoneActionAnswer.decode(from: Data(answerJSON.utf8)))
    XCTAssertEqual(answer.text, "You are free on Thursday from 13:00 to 16:00.")
    XCTAssertEqual(answer.notes, ["Nothing was sent or changed."])
    XCTAssertEqual(answer.ms, 4200)

    // Other result kinds do not decode as read-only answers.
    XCTAssertNil(PhoneActionAnswer.decode(from: Data(#"{"v":2,"type":"result","kind":"done","done":"Mail sent","ms":100}"#.utf8)))

    let refusedJSON = """
    {"v":2,"type":"refused","code":"needsScreen","message":"A keyboard cannot see what is in front of you"}
    """
    let unsupported = try XCTUnwrap(PhoneActionUnsupported.decode(from: Data(refusedJSON.utf8)))
    XCTAssertEqual(unsupported.code, "needsScreen")
    XCTAssertEqual(unsupported.message, "A keyboard cannot see what is in front of you")
    XCTAssertNotNil(unsupported.suggestion)

    XCTAssertNil(PhoneActionUnsupported.decode(from: Data(#"{"v":2,"type":"refused","code":"cancelled","message":"Cancelled"}"#.utf8)))
  }

  func testEncodesProtocolV2PhoneAnswers() throws {
    let holdData = try XCTUnwrap(PhoneCardAnswer.hold(cardId: 3, digest: String(repeating: "a", count: 64)).encoded())
    let holdObj = try XCTUnwrap(JSONSerialization.jsonObject(with: holdData) as? [String: Any])
    XCTAssertEqual(holdObj["v"] as? Int, 2)
    XCTAssertEqual(holdObj["type"] as? String, "hold")
    XCTAssertEqual(holdObj["cardId"] as? Int, 3)
    XCTAssertEqual(holdObj["digest"] as? String, String(repeating: "a", count: 64))

    let cancelData = try XCTUnwrap(PhoneCardAnswer.cancel(cardId: 3).encoded())
    let cancelObj = try XCTUnwrap(JSONSerialization.jsonObject(with: cancelData) as? [String: Any])
    XCTAssertEqual(cancelObj["v"] as? Int, 2)
    XCTAssertEqual(cancelObj["type"] as? String, "cancel")
    XCTAssertEqual(cancelObj["cardId"] as? Int, 3)

    let pickData = try XCTUnwrap(PhoneCardAnswer.pickFolder(cardId: 4, folder: "/tmp/demo-hub").encoded())
    let pickObj = try XCTUnwrap(JSONSerialization.jsonObject(with: pickData) as? [String: Any])
    XCTAssertEqual(pickObj["v"] as? Int, 2)
    XCTAssertEqual(pickObj["type"] as? String, "pickFolder")
    XCTAssertEqual(pickObj["cardId"] as? Int, 4)
    XCTAssertEqual(pickObj["folder"] as? String, "/tmp/demo-hub")
  }

  // MARK: Reading time floors & folder picker state machine

  func testReadingTimeFloorsAndAgentAskFolderBlocksHold() {
    XCTAssertEqual(sampleMailCard(kind: .send, readingMs: 500).effectiveReadingMs, 2_000)
    XCTAssertEqual(sampleMailCard(kind: .draft, readingMs: 0).effectiveReadingMs, 700)
    XCTAssertEqual(sampleMailCard(kind: .event, readingMs: 2_000).effectiveReadingMs, 2_000)
    XCTAssertEqual(sampleMailCard(kind: .event, readingMs: 700).effectiveReadingMs, 700)

    let askFolder = sampleAgentCard(
      kind: .agentAskFolder,
      folder: nil,
      folderName: nil,
      folderSource: nil,
      choices: [
        PhoneActionCard.FolderChoice(name: "demo-hub", path: "/tmp/demo-hub"),
        PhoneActionCard.FolderChoice(name: "demo-app", path: "/tmp/demo-app"),
      ]
    )
    XCTAssertFalse(askFolder.canConfirmWithHold, "agentAskFolder must never show or allow hold")
    XCTAssertEqual(askFolder.effectiveReadingMs, 0)

    // Even an agent card missing a folder path cannot confirm with hold.
    let agentWithoutFolder = sampleAgentCard(kind: .agent, folder: nil, folderName: nil, folderSource: nil)
    XCTAssertFalse(agentWithoutFolder.canConfirmWithHold)
  }

  func testPresentationFolderPickerRequiresMacUpdatedCardBeforeHold() {
    let choices = [
      PhoneActionCard.FolderChoice(name: "demo-hub", path: "/tmp/demo-hub"),
      PhoneActionCard.FolderChoice(name: "demo-app", path: "/tmp/demo-app"),
    ]
    let askCard = sampleAgentCard(kind: .agentAskFolder, folder: nil, folderName: nil, folderSource: nil, choices: choices)

    var presentation = PhoneActionPresentation()
    presentation.show(card: askCard, at: 10.0)

    // Cannot hold while picking folder.
    XCTAssertEqual(presentation.completeHold { _ in "abc" }, [])

    // Unknown folder path is rejected.
    XCTAssertEqual(presentation.pickFolder("/tmp/unlisted"), [])

    // Picking a valid listed folder sends pickFolder and waits for the Mac's updated card.
    XCTAssertEqual(
      presentation.pickFolder("/tmp/demo-hub"),
      [.sendAnswer(.pickFolder(cardId: askCard.cardId, folder: "/tmp/demo-hub"))]
    )
    // Duplicate pick while waiting is ignored.
    XCTAssertEqual(presentation.pickFolder("/tmp/demo-app"), [])
    // Still cannot hold until the Mac sends the updated `.agent` card!
    XCTAssertEqual(presentation.completeHold { _ in "abc" }, [])

    // Mac responds with cardId + 1 and kind == .agent.
    let updated = PhoneActionCard(
      cardId: askCard.cardId + 1,
      kind: .agent,
      title: "Start a Claude session?",
      verb: "Start",
      readingMs: 700,
      session: PhoneActionCard.Session(name: "fix-failing-test-123", prompt: "Fix the failing parser test.", folder: "/tmp/demo-hub", folderName: "demo-hub", folderSource: "picked")
    )
    presentation.show(card: updated, at: 11.0)
    XCTAssertEqual(
      presentation.completeHold { _ in "0123abcd" },
      [.sendAnswer(.hold(cardId: updated.cardId, digest: "0123abcd"))]
    )
    // Once sent, a second hold completion does nothing.
    XCTAssertEqual(presentation.completeHold { _ in "0123abcd" }, [])
  }

  func testPresentationAnswerAndUnsupportedFlows() {
    var presentation = PhoneActionPresentation()

    let answer = PhoneActionAnswer(text: "Thursday 14:00 to 16:00 is open.", notes: ["Nothing was sent or changed."])
    presentation.show(answer: answer)
    XCTAssertEqual(presentation.copyAnswer(), [.copyText(answer.text)])
    XCTAssertEqual(presentation.insertAnswer(), [.insertText(answer.text), .dismiss])
    XCTAssertEqual(presentation.state, .hidden)

    presentation.show(unsupported: .needsScreen)
    XCTAssertEqual(presentation.completeHold { _ in "ignored" }, [])
    XCTAssertEqual(presentation.dismiss(), [.dismiss])
    XCTAssertEqual(presentation.state, .hidden)
  }

  // MARK: Cross-layer Mac <-> Phone digest verification

  func testPhoneCardDigestMatchesRemoteConnectorRunAndFailsOnSingleCharChange() throws {
    let date = Date(timeIntervalSince1970: 1_798_000_000)
    let zone = TimeZone(identifier: "Europe/Berlin") ?? .current
    let mailInput: [String: Any] = ["to": ["stranger@example.test"], "subject": "Friday", "body": "Friday works for me."]
    let canonical = try XCTUnwrap(ActionStream.canonical(mailInput))

    var (run, _) = RemoteConnectorRun.open(
      ask: ConnectorAsk(said: "send Ana a mail that Friday works", rest: "", topic: .mail, needsScreen: false),
      accounts: [.gmail: "sender@example.test"],
      date: date,
      zone: zone,
      at: 100
    )
    _ = run.started(at: 100.1)
    _ = run.event(.servers([ActionServerState(name: "claude.ai Gmail", status: "connected", source: "claudeai")]), at: 101)
    _ = run.event(.started(EngineStart(model: "m", tools: ["mcp__claude_ai_Gmail__send_message"], mcpServers: 1, apiKeySource: "none")), at: 101.1)

    let held = run.event(
      .call(request: "req-1", toolUse: "tu-1", tool: "mcp__claude_ai_Gmail__send_message", server: "claude.ai Gmail", source: "claudeai", input: canonical),
      at: 104
    )
    let cardLine = try XCTUnwrap(held.compactMap { effect -> RemoteLine? in
      if case .say(let line) = effect, case .card = line { return line } else { return nil }
    }.first)

    // Decode on the phone, verify SHA-256 digest matches Mac's RemoteConnectorRun.
    let wireBytes = cardLine.data(version: 2)
    let phoneCard = try XCTUnwrap(PhoneActionCard.decode(from: wireBytes))
    XCTAssertTrue(phoneCard.hasAmberWarning)
    XCTAssertTrue(ActionCardDigest.isHexDigest(phoneCard.digest()))
    XCTAssertEqual(phoneCard.digest(), phoneCard.digest(hashingBytes: ActionCardDigest.sha256Hex))

    var presentation = PhoneActionPresentation()
    presentation.show(card: phoneCard, at: 104)
    let phoneEffects = presentation.completeHold()
    guard case .sendAnswer(.hold(let cardId, let digest)) = phoneEffects.first else {
      return XCTFail("expected hold answer from PhoneActionPresentation")
    }
    XCTAssertEqual(cardId, phoneCard.cardId)
    XCTAssertEqual(digest, phoneCard.digest())

    // Planted 1-char change on phone card MUST fail on Mac with "changed" and never allow.
    var tamperedRun = run
    let mutatedPhoneCard = PhoneActionCard(
      cardId: phoneCard.cardId, kind: phoneCard.kind, title: phoneCard.title, verb: phoneCard.verb,
      readingMs: phoneCard.readingMs, expiresInMs: phoneCard.expiresInMs, lines: phoneCard.lines,
      body: "Friday worms for me.", notes: phoneCard.notes
    )
    XCTAssertNotEqual(mutatedPhoneCard.digest(), digest)
    let rejected = tamperedRun.answer(.hold(cardId: cardId, digest: mutatedPhoneCard.digest()), at: 106.5)
    XCTAssertFalse(rejected.contains { if case .allow = $0 { return true } else { return false } })
    XCTAssertTrue(rejected.contains { if case .say(.error(.changed, _)) = $0 { return true } else { return false } })

    // Untampered digest succeeds on Mac and emits exactly one ActionTicket.
    let accepted = run.answer(.hold(cardId: cardId, digest: digest), at: 106.5)
    XCTAssertTrue(accepted.contains(.allow(ActionTicket(card: 1, request: "req-1", input: canonical))))
  }

  func testPhoneCardDigestMatchesRemoteAgentRunAfterFolderPickAndFailsOnSingleCharChange() throws {
    let hub = AgentProject(path: "/tmp/demo-hub")
    let app = AgentProject(path: "/tmp/demo-app")
    var (run, openEffects) = RemoteAgentRun.open(ask: AgentAsk(task: "fix the failing test", rest: ""), projects: [hub, app], stamp: 7, at: 100)
    let askLine = try XCTUnwrap(openEffects.compactMap { effect -> RemoteLine? in
      if case .say(let line) = effect, case .card = line { return line } else { return nil }
    }.first)
    let phoneAsk = try XCTUnwrap(PhoneActionCard.decode(from: askLine.data(version: 2)))
    XCTAssertEqual(phoneAsk.kind, .agentAskFolder)

    var presentation = PhoneActionPresentation()
    presentation.show(card: phoneAsk, at: 100)
    guard case .sendAnswer(.pickFolder(let askId, let folder)) = presentation.pickFolder(app.path).first else {
      return XCTFail("expected pickFolder answer")
    }
    let updatedEffects = run.answer(.pickFolder(cardId: askId, folder: folder), at: 101)
    let updatedLine = try XCTUnwrap(updatedEffects.compactMap { effect -> RemoteLine? in
      if case .say(let line) = effect, case .card = line { return line } else { return nil }
    }.first)
    let phoneReady = try XCTUnwrap(PhoneActionCard.decode(from: updatedLine.data(version: 2)))
    XCTAssertEqual(phoneReady.kind, .agent)
    XCTAssertEqual(phoneReady.cardId, 2)

    presentation.show(card: phoneReady, at: 101)
    guard case .sendAnswer(.hold(let holdId, let holdDigest)) = presentation.completeHold().first else {
      return XCTFail("expected hold answer")
    }
    XCTAssertEqual(holdId, 2)
    XCTAssertEqual(holdDigest, phoneReady.digest())

    // 1-char change in prompt fails on Mac with "changed".
    var tamperedRun = run
    let tamperedSession = PhoneActionCard.Session(
      name: phoneReady.session!.name,
      prompt: phoneReady.session!.prompt + "!",
      folder: phoneReady.session!.folder,
      folderName: phoneReady.session!.folderName,
      folderSource: phoneReady.session!.folderSource,
      choices: phoneReady.session!.choices
    )
    let tamperedCard = PhoneActionCard(
      cardId: phoneReady.cardId, kind: phoneReady.kind, title: phoneReady.title, verb: phoneReady.verb,
      readingMs: phoneReady.readingMs, expiresInMs: phoneReady.expiresInMs, lines: phoneReady.lines,
      body: phoneReady.body, notes: phoneReady.notes, session: tamperedSession
    )
    let bad = tamperedRun.answer(.hold(cardId: holdId, digest: tamperedCard.digest()), at: 102)
    XCTAssertFalse(bad.contains { if case .startAgent = $0 { return true } else { return false } })
    XCTAssertTrue(bad.contains { if case .say(.error(.changed, _)) = $0 { return true } else { return false } })

    // Exact digest starts the session in /tmp/demo-app.
    let good = run.answer(.hold(cardId: holdId, digest: holdDigest), at: 102)
    let started = good.compactMap { effect -> AgentTicket? in
      if case .startAgent(let ticket) = effect { return ticket } else { return nil }
    }
    XCTAssertEqual(started.map(\.folder), [app.path])
  }

  func testPhoneCardDigestMatchesMacReplyWithAmberAnswersLine() throws {
    let date = Date(timeIntervalSince1970: 1_798_000_000)
    let zone = TimeZone(identifier: "Europe/Berlin") ?? .current
    let replyInput: [String: Any] = ["messageId": "m-190077", "to": ["pat@example.test"], "body": "Friday works."]
    let canonical = try XCTUnwrap(ActionStream.canonical(replyInput))

    var (run, _) = RemoteConnectorRun.open(
      ask: ConnectorAsk(said: "reply to pat@example.test about Friday", rest: "", topic: .mail, needsScreen: false),
      accounts: [.gmail: "sender@example.test"],
      date: date,
      zone: zone,
      at: 100
    )
    _ = run.started(at: 100.1)
    _ = run.event(.servers([ActionServerState(name: "claude.ai Gmail", status: "connected", source: "claudeai")]), at: 101)
    _ = run.event(.started(EngineStart(model: "m", tools: ["mcp__claude_ai_Gmail__reply"], mcpServers: 1, apiKeySource: "none")), at: 101.1)

    // Unstructured mail result containing the id -> ConnectorDeck resolves it as `.seen`
    // (`AnsweredMail(from: nil, subject: nil)`), so `ActionSheet.answering` appends an amber
    // "Answers" line at the END of `sheet.lines`. Both Mac and Phone must order amber lines first
    // so the legitimate hold digest matches!
    _ = run.event(
      .call(request: "req-0", toolUse: "tu-0", tool: "mcp__claude_ai_Gmail__get_thread", server: "claude.ai Gmail", source: "claudeai", input: #"{"messageId":"m-190077","threadId":"t-190077"}"#),
      at: 102
    )
    _ = run.event(.result(toolUse: "tu-0", text: "From: pat@example.test\nSubject: Friday?", isError: false), at: 102.2)

    let held = run.event(
      .call(request: "req-1", toolUse: "tu-1", tool: "mcp__claude_ai_Gmail__reply", server: "claude.ai Gmail", source: "claudeai", input: canonical),
      at: 104
    )
    let cardLine = try XCTUnwrap(held.compactMap { effect -> RemoteLine? in
      if case .say(let line) = effect, case .card = line { return line } else { return nil }
    }.first)

    let phoneCard = try XCTUnwrap(PhoneActionCard.decode(from: cardLine.data(version: 2)))
    // Amber "Answers" line must already be FIRST in the wire lines and in orderedLines.
    XCTAssertEqual(phoneCard.lines.first?.label, "Answers")
    XCTAssertEqual(phoneCard.lines.first?.amber, true)
    XCTAssertEqual(phoneCard.orderedLines, phoneCard.lines)

    var presentation = PhoneActionPresentation()
    presentation.show(card: phoneCard, at: 104)
    guard case .sendAnswer(.hold(let cardId, let digest)) = presentation.completeHold().first else {
      return XCTFail("expected hold answer")
    }
    let accepted = run.answer(.hold(cardId: cardId, digest: digest), at: 106.5)
    XCTAssertTrue(accepted.contains(.allow(ActionTicket(card: 1, request: "req-1", input: canonical))))
  }
}
