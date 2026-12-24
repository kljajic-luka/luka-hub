import XCTest

@testable import SottoCore

/// End-to-end tests for protocol v2 phone actions wired through `PhoneRow`, `PhoneRun`,
/// `PhoneCall`, `PhoneStream`, `PhoneDirection`, and `RemoteSessions`. All names, emails and
/// folders are made up.
final class PhoneWireActionsTests: XCTestCase {
  private let notes = PhoneSpot(field: "notes", showing: 1, before: "The kettle is on.")

  private func startRow(_ transcript: String, asks: Bool = false, spot: PhoneSpot? = nil) -> (PhoneRow, [PhoneRow.Effect]) {
    let place = spot ?? notes
    var row = PhoneRow()
    row.modelReady = true
    _ = row.heard(PhoneStatus(at: 0, holding: true), at: 0, spot: nil)
    _ = row.press(at: 0, asks: asks, newTake: "t")
    _ = row.heard(PhoneStatus(at: 0.1, holding: true, news: PhoneNews(take: "t", state: .listening)), at: 0.1, spot: nil)
    _ = row.lift(at: 1, spot: place)
    _ = row.heard(PhoneStatus(at: 1.2, holding: true, news: PhoneNews(take: "t", state: .saved, record: "r1")), at: 1.2, spot: nil)
    let effects = row.written(transcript, record: "r1", at: 2, spot: place)
    return (row, effects)
  }

  private func feedSSE(_ line: String, event: String = "x", into stream: inout PhoneStream) -> [PhoneHeard] {
    stream.feed(Data("event: \(event)\ndata: \(line)\n\n".utf8))
  }

  private func sendCardJSON(cardId: Int = 1) -> String {
    #"{"body":"Friday works for me.","cardId":\#(cardId),"expiresInMs":120000,"kind":"send","lines":[{"amber":true,"label":"New address","value":"pat@example.com"},{"amber":false,"label":"From","value":"me@example.net"},{"amber":false,"label":"Subject","value":"Friday"}],"notes":[],"readingMs":2000,"title":"Send this mail?","type":"card","v":2,"verb":"Send"}"#
  }

  private func askFolderCardJSON() -> String {
    #"{"body":"Fix the failing upload test.","cardId":1,"expiresInMs":120000,"kind":"agentAskFolder","lines":[{"amber":false,"label":"Session","value":"sotto-fix-upload-0k3"}],"notes":[],"readingMs":0,"session":{"choices":[{"name":"luka-hub","path":"/Users/demo/projects/luka-hub"},{"name":"maliritam","path":"/Users/demo/projects/maliritam"}],"name":"sotto-fix-upload-0k3","prompt":"Fix the failing upload test."},"title":"Which project?","type":"card","v":2,"verb":"Start"}"#
  }

  private func agentCardJSON() -> String {
    #"{"body":"Fix the failing upload test.","cardId":2,"expiresInMs":120000,"kind":"agent","lines":[{"amber":false,"label":"Session","value":"sotto-fix-upload-0k3"},{"amber":false,"label":"Folder","value":"luka-hub"}],"notes":[],"readingMs":700,"session":{"choices":[],"folder":"/Users/demo/projects/luka-hub","folderName":"luka-hub","folderSource":"picked","name":"sotto-fix-upload-0k3","prompt":"Fix the failing upload test."},"title":"Start Claude?","type":"card","v":2,"verb":"Start"}"#
  }

  // MARK: Mail send flow (hold-to-confirm, single-use latch, digest match)

  func testMailSendCardHoldAndDoneNeverTypesIntoField() throws {
    var (row, _) = startRow("Mail Pat that Friday works.", asks: true)
    let sendEffects = row.tick(at: 3.5, spot: notes)
    guard case .send("r1", let body) = sendEffects.first else { return XCTFail("expected send effect") }
    let take = try RemoteTake.read(body).get()
    XCTAssertEqual(take.version, 2)
    XCTAssertEqual(take.material, "")
    if case .connector(let ask) = take.kind {
      XCTAssertEqual(ask.topic, .mail)
      XCTAssertFalse(ask.needsScreen)
    } else {
      return XCTFail("expected connector ask")
    }

    var stream = PhoneStream()
    for h in feedSSE(#"{"takeId":"tk_abc123","type":"take","v":2}"#, event: "take", into: &stream) {
      XCTAssertEqual(row.answered(h, record: "r1", at: 3.6, spot: notes), [])
    }
    XCTAssertEqual(row.run?.takeId, "tk_abc123")

    for h in feedSSE(#"{"label":"Looking at your mail","step":"looking","type":"step","v":2}"#, event: "step", into: &stream) {
      _ = row.answered(h, record: "r1", at: 3.8, spot: notes)
    }
    XCTAssertEqual(row.line(at: 3.8), .step("Looking at your mail"))

    for h in feedSSE(sendCardJSON(), event: "card", into: &stream) {
      _ = row.answered(h, record: "r1", at: 4.5, spot: notes)
    }
    XCTAssertEqual(row.face(at: 4.5), .card)
    guard case .action(let card, let shownAt, nil, false) = row.activeCard else {
      return XCTFail("expected action card")
    }
    XCTAssertEqual(shownAt, 4.5)
    XCTAssertEqual(card.effectiveReadingMs, 2000)

    // Digest matches Mac's ActionCardDigest.compute(for:)
    let digest = card.digest()
    XCTAssertEqual(digest, ActionCardDigest.compute(for: card.remotePayload))

    // Hold completes once and sends .answerCard(.hold).
    let holdEffects = row.confirmHold(digest: digest, at: 7.0)
    XCTAssertEqual(holdEffects, [.answerCard(record: "r1", takeId: "tk_abc123", .hold(cardId: 1, digest: digest))])
    if case .action(_, _, nil, true) = row.activeCard {} else { XCTFail("expected isSending=true") }

    // Second hold or cancel after hold is strictly ignored!
    XCTAssertEqual(row.confirmHold(digest: digest, at: 7.1), [])
    XCTAssertEqual(row.cancelCard(at: 7.2), [])

    // Mac emits terminal done result.
    var doneEffects: [PhoneRow.Effect] = []
    for h in feedSSE(#"{"done":"Mail sent","kind":"done","ms":1200,"type":"result","v":2}"#, event: "result", into: &stream) {
      doneEffects += row.answered(h, record: "r1", at: 8.0, spot: notes)
    }
    XCTAssertEqual(doneEffects, [.close, .note(record: "r1", .acted("Mail sent"))])
    XCTAssertNil(row.activeCard)
    XCTAssertEqual(row.phase, .idle)
    XCTAssertEqual(row.line(at: 8.0), .notice("Mail sent"))
  }

  // MARK: Read-only calendar answer (never auto-lands, tap inserts)

  func testCalendarAnswerNeverAutoLandsAndInsertsOnlyOnTap() {
    var (row, _) = startRow("Atlas, when am I free on Thursday?", asks: false)
    let sendEffects = row.tick(at: 3.5, spot: notes)
    XCTAssertTrue(sendEffects.contains(where: { if case .send = $0 { true } else { false } }))

    var stream = PhoneStream()
    for h in feedSSE(#"{"takeId":"tk_cal1","type":"take","v":2}"#, event: "take", into: &stream) {
      _ = row.answered(h, record: "r1", at: 3.6, spot: notes)
    }
    for h in feedSSE(#"{"label":"Looking at your calendar","step":"looking","type":"step","v":2}"#, event: "step", into: &stream) {
      _ = row.answered(h, record: "r1", at: 3.7, spot: notes)
    }
    var answerEffects: [PhoneRow.Effect] = []
    for h in feedSSE(#"{"kind":"answer","ms":1800,"notes":["Thursday"],"text":"You are free after two.","type":"result","v":2}"#, event: "result", into: &stream) {
      answerEffects += row.answered(h, record: "r1", at: 5.0, spot: notes)
    }
    // Never auto-lands!
    XCTAssertEqual(answerEffects, [.close, .note(record: "r1", .result("You are free after two."))])
    XCTAssertEqual(row.activeCard, .answer(PhoneActionAnswer(text: "You are free after two.", notes: ["Thursday"], ms: 1800)))
    XCTAssertEqual(row.face(at: 5.0), .card)

    // Tap Insert lands at cursor.
    let insertEffects = row.insertAnswer(at: 6.0)
    XCTAssertEqual(insertEffects, [.land(record: "r1", text: "You are free after two.")])
    XCTAssertNil(row.activeCard)
    XCTAssertEqual(row.phase, .idle)
  }

  func testCalendarAnswerCanBeDismissedWithoutTyping() {
    var (row, _) = startRow("When am I free on Thursday?", asks: true)
    _ = row.tick(at: 3.5, spot: notes)
    var stream = PhoneStream()
    for h in feedSSE(#"{"kind":"answer","ms":900,"notes":[],"text":"Free all afternoon.","type":"result","v":2}"#, event: "result", into: &stream) {
      _ = row.answered(h, record: "r1", at: 4.0, spot: notes)
    }
    XCTAssertNotNil(row.activeCard)
    let dismiss = row.dismissCard(at: 5.0)
    XCTAssertEqual(dismiss, [.keep(record: "r1")])
    XCTAssertNil(row.activeCard)
    XCTAssertEqual(row.phase, .idle)
  }

  // MARK: "Answer this" (needsScreen) refused immediately before leaving phone

  func testNeedsScreenRefusedLocallyShowsUnsupportedCardWithoutSendingOrTyping() {
    for (transcript, asks) in [("Answer this, I can do Friday.", true), ("Atlas, answer this, I can do Friday.", false)] {
      var (row, effects) = startRow(transcript, asks: asks)
      XCTAssertEqual(effects, [.note(record: "r1", .failed(.needsScreen)), .keep(record: "r1")], transcript)
      XCTAssertEqual(row.activeCard, .unsupported(.needsScreen), transcript)
      XCTAssertEqual(row.face(at: 2.0), .card)
      // Tick past undo window: nothing leaves the phone!
      XCTAssertEqual(row.tick(at: 5.0, spot: notes), [])
      // Dismiss clears cleanly.
      XCTAssertEqual(row.dismissCard(at: 6.0), [])
      XCTAssertNil(row.activeCard)
      XCTAssertEqual(row.face(at: 6.0), .ready)
    }
  }

  // MARK: Claude agent folder picker -> revised card -> hold -> agentStarted

  func testAgentFolderPickerThenHoldThenStarted() {
    var (row, _) = startRow("Have Claude fix the failing upload test.", asks: true)
    _ = row.tick(at: 3.5, spot: notes)
    var stream = PhoneStream()
    for h in feedSSE(#"{"takeId":"tk_ag1","type":"take","v":2}"#, event: "take", into: &stream) {
      _ = row.answered(h, record: "r1", at: 3.6, spot: notes)
    }
    for h in feedSSE(askFolderCardJSON(), event: "card", into: &stream) {
      _ = row.answered(h, record: "r1", at: 4.0, spot: notes)
    }
    guard case .action(let folderCard, _, nil, false) = row.activeCard else {
      return XCTFail("expected folder picker card")
    }
    XCTAssertFalse(folderCard.canConfirmWithHold)

    // Hold on agentAskFolder is impossible.
    XCTAssertEqual(row.confirmHold(digest: folderCard.digest(), at: 5.0), [])
    // Unknown path is rejected.
    XCTAssertEqual(row.pickFolder("/etc/passwd", at: 5.0), [])

    // Valid folder pick sends pickFolder once and ignores duplicate taps.
    let pickEffects = row.pickFolder("/Users/demo/projects/luka-hub", at: 5.1)
    XCTAssertEqual(pickEffects, [.answerCard(record: "r1", takeId: "tk_ag1", .pickFolder(cardId: 1, folder: "/Users/demo/projects/luka-hub"))])
    XCTAssertEqual(row.pickFolder("/Users/demo/projects/maliritam", at: 5.2), [])

    // Mac emits revised agent card with cardId 2.
    for h in feedSSE(agentCardJSON(), event: "card", into: &stream) {
      _ = row.answered(h, record: "r1", at: 5.5, spot: notes)
    }
    guard case .action(let agentCard, let shownAt, nil, false) = row.activeCard else {
      return XCTFail("expected revised agent card")
    }
    XCTAssertEqual(agentCard.cardId, 2)
    XCTAssertEqual(shownAt, 5.5)
    XCTAssertTrue(agentCard.canConfirmWithHold)
    XCTAssertEqual(agentCard.effectiveReadingMs, 700)

    let digest = agentCard.digest()
    XCTAssertEqual(row.confirmHold(digest: digest, at: 7.0), [.answerCard(record: "r1", takeId: "tk_ag1", .hold(cardId: 2, digest: digest))])

    var endEffects: [PhoneRow.Effect] = []
    for h in feedSSE(#"{"folderName":"luka-hub","kind":"agentStarted","ms":2000,"sessionId":"s123","sessionName":"sotto-fix-upload-0k3","type":"result","v":2}"#, event: "result", into: &stream) {
      endEffects += row.answered(h, record: "r1", at: 8.0, spot: notes)
    }
    XCTAssertEqual(endEffects, [.close, .note(record: "r1", .acted("Claude started in luka-hub: sotto-fix-upload-0k3"))])
    XCTAssertNil(row.activeCard)
    XCTAssertEqual(row.line(at: 8.0), .notice("Claude started in luka-hub: sotto-fix-upload-0k3"))
  }

  // MARK: Cancel, keyboard hidden, expiry, and post-hold failure safety

  func testCancelAndKeyboardHiddenSendCancelToMac() {
    // Explicit cancel
    var (row1, _) = startRow("Mail Pat that Friday works.", asks: true)
    _ = row1.tick(at: 3.5, spot: notes)
    var stream1 = PhoneStream()
    for h in feedSSE(#"{"takeId":"tk_c1","type":"take","v":2}"#, event: "take", into: &stream1) {
      _ = row1.answered(h, record: "r1", at: 3.6, spot: notes)
    }
    for h in feedSSE(sendCardJSON(), event: "card", into: &stream1) {
      _ = row1.answered(h, record: "r1", at: 4.0, spot: notes)
    }
    let cancelEffects = row1.cancelCard(at: 5.0)
    XCTAssertEqual(cancelEffects, [
      .answerCard(record: "r1", takeId: "tk_c1", .cancel(cardId: 1)),
      .close,
      .note(record: "r1", .failed(.cancelled)),
      .keep(record: "r1"),
    ])
    XCTAssertNil(row1.activeCard)
    XCTAssertEqual(row1.line(at: 5.0), .fault(.cancelled, kept: false))

    // Keyboard hidden while card undecided
    var (row2, _) = startRow("Atlas, mail Pat that Friday works.", asks: false)
    _ = row2.tick(at: 3.5, spot: notes)
    var stream2 = PhoneStream()
    for h in feedSSE(#"{"takeId":"tk_c2","type":"take","v":2}"#, event: "take", into: &stream2) {
      _ = row2.answered(h, record: "r1", at: 3.6, spot: notes)
    }
    for h in feedSSE(sendCardJSON(), event: "card", into: &stream2) {
      _ = row2.answered(h, record: "r1", at: 4.0, spot: notes)
    }
    let hiddenEffects = row2.hidden(at: 5.0)
    XCTAssertEqual(hiddenEffects, [
      .answerCard(record: "r1", takeId: "tk_c2", .cancel(cardId: 1)),
      .close,
      .note(record: "r1", .failed(.cancelled)),
      .keep(record: "r1"),
    ])
    XCTAssertNil(row2.activeCard)
  }

  func testCardExpiresAfterExpiresInMsAndPingsKeepItAliveUntilThen() {
    var (row, _) = startRow("Mail Pat that Friday works.", asks: true)
    _ = row.tick(at: 3.5, spot: notes)
    var stream = PhoneStream()
    for h in feedSSE(#"{"takeId":"tk_e1","type":"take","v":2}"#, event: "take", into: &stream) {
      _ = row.answered(h, record: "r1", at: 3.6, spot: notes)
    }
    for h in feedSSE(sendCardJSON(), event: "card", into: &stream) {
      _ = row.answered(h, record: "r1", at: 4.0, spot: notes)
    }
    // Pings every 15 s keep the card alive through 119 s.
    for t in stride(from: 19.0, through: 109.0, by: 15.0) {
      for h in feedSSE("{}", event: "ping", into: &stream) {
        XCTAssertEqual(row.answered(h, record: "r1", at: t, spot: notes), [])
      }
      XCTAssertEqual(row.tick(at: t + 1, spot: notes), [])
      XCTAssertNotNil(row.activeCard)
    }
    // At 124.0 (4.0 + 120.0), card expires and cancels on Mac.
    let expireEffects = row.tick(at: 124.0, spot: notes)
    XCTAssertEqual(expireEffects, [
      .answerCard(record: "r1", takeId: "tk_e1", .cancel(cardId: 1)),
      .close,
      .note(record: "r1", .failed(.expired)),
      .keep(record: "r1"),
    ])
    XCTAssertNil(row.activeCard)
    XCTAssertEqual(row.line(at: 124.0), .fault(.expired, kept: false))
  }

  func testPostHoldNetworkFailureYieldsUnclearOutcomeAndNeverRetries() {
    var (row, _) = startRow("Mail Pat that Friday works.", asks: true)
    _ = row.tick(at: 3.5, spot: notes)
    var stream = PhoneStream()
    for h in feedSSE(#"{"takeId":"tk_u1","type":"take","v":2}"#, event: "take", into: &stream) {
      _ = row.answered(h, record: "r1", at: 3.6, spot: notes)
    }
    for h in feedSSE(sendCardJSON(), event: "card", into: &stream) {
      _ = row.answered(h, record: "r1", at: 4.0, spot: notes)
    }
    guard case .action(let card, _, _, _) = row.activeCard else { return XCTFail() }
    _ = row.confirmHold(digest: card.digest(), at: 6.5)

    let failedEffects = row.answerFailed(.offline, record: "r1", at: 7.0)
    XCTAssertEqual(failedEffects, [.close, .note(record: "r1", .failed(.unclearOutcome)), .keep(record: "r1")])
    XCTAssertEqual(row.line(at: 7.0), .fault(.unclearOutcome, kept: false))
    XCTAssertFalse(PhoneFault.unclearOutcome.canTryAgain)

    // Even for an offline failure on an action take, "Try again" in the app is disabled.
    var record = TakeRecord(id: "r1", createdAt: Date(timeIntervalSince1970: 0), seconds: 2, mode: .held, outcome: .nowhereToType)
    record.text = "Mail Pat that Friday works."
    PhoneNote.askButton.write(into: &record)
    PhoneNote.failed(.offline).write(into: &record)
    XCTAssertFalse(PhoneNote.canTryAgain(record), "actions never silently retry from the app list")
  }

  // MARK: All v2 refusal & error codes + RemoteSessions decoder

  func testAllProtocolV2RefusalAndErrorCodesDecodeCleanly() {
    for refusal in RemoteRefusal.allCases {
      let json = Data(#"{"code":"\#(refusal.rawValue)","message":"made up","type":"refused","v":2}"#.utf8)
      let heard = PhoneStream.line(json)
      guard case .fault(let fault) = heard else { return XCTFail("expected fault for \(refusal)") }
      XCTAssertFalse(fault.text.isEmpty)
      XCTAssertFalse(fault.text.contains("\u{2013}"))
      XCTAssertFalse(fault.text.contains("\u{2014}"))
    }
    for error in RemoteError.allCases {
      let json = Data(#"{"code":"\#(error.rawValue)","message":"made up","type":"error","v":2}"#.utf8)
      let heard = PhoneStream.line(json)
      guard case .fault(let fault) = heard else { return XCTFail("expected fault for \(error)") }
      XCTAssertFalse(fault.text.isEmpty)
      XCTAssertFalse(fault.text.contains("\u{2013}"))
      XCTAssertFalse(fault.text.contains("\u{2014}"))
    }
    // HTTP error body with v:2 is parsed too.
    let busyBody = Data(#"{"code":"busy","message":"busy","type":"error","v":2}"#.utf8)
    XCTAssertEqual(PhoneStream.fault(status: 503, isStream: false, body: busyBody), .busy)
  }

  func testRemoteSessionsDecode() {
    let payload = Data(
      #"{"sessions":[{"folder":"luka-hub","id":"s1","name":"sotto-fix-test-1","state":"working","updatedAt":"2026-12-24T01:00:00Z"},{"folder":"maliritam","id":"s2","name":"sotto-ui-2","state":"needsMe","updatedAt":"2026-12-24T01:05:00Z"},{"folder":"luka-hub","id":"s3","name":"sotto-docs-3","state":"done","updatedAt":"2026-12-24T01:10:00Z"}],"type":"sessions","v":2}"#.utf8
    )
    let decoded: [RemoteSessionEntry]? = RemoteSessions.decode(from: payload)
    XCTAssertEqual(decoded?.count, 3)
    XCTAssertEqual(decoded?.map(\.parsedState), [.working, .needsMe, .done])
    XCTAssertEqual(decoded?.map(\.parsedState.label), ["Working", "Needs you", "Done"])

    // Wrong version or type is rejected.
    XCTAssertNil(RemoteSessions.decode(from: Data(#"{"sessions":[],"type":"sessions","v":1}"#.utf8)))
    XCTAssertNil(RemoteSessions.decode(from: Data(#"{"sessions":[],"type":"other","v":2}"#.utf8)))
  }

  // MARK: Review regressions (v1 compat, plain sentences about Sotto, orphan cards)

  func testRewritesStayV1AndPlainSentencesAboutSottoPassInV1AndV2() throws {
    let rewrite = try XCTUnwrap(PhoneRequest.make("Sotto works well today. Atlas, make this shorter.", selected: "", before: "")).get()
    XCTAssertFalse(rewrite.isAction)
    let rewriteTake = try RemoteTake.read(rewrite.body).get()
    XCTAssertEqual(rewriteTake.version, RemoteProtocol.version)
    XCTAssertEqual(rewriteTake.text, "Sotto works well today.")
    XCTAssertEqual(rewriteTake.directions.map(\.said), ["make this shorter"])

    let action = try XCTUnwrap(PhoneRequest.make("Sotto works well today. Atlas, mail Pat that Friday works.", selected: "", before: "")).get()
    XCTAssertTrue(action.isAction)
    let actionTake = try RemoteTake.read(action.body).get()
    XCTAssertEqual(actionTake.version, RemoteProtocol.actionsVersion)
    XCTAssertEqual(actionTake.text, "Sotto works well today.")
    guard case .connector(let ask) = actionTake.kind else { return XCTFail("expected connector ask") }
    XCTAssertEqual(ask.topic, .mail)
    XCTAssertEqual(ask.rest, "Sotto works well today.")

    // Hidden action ask inside `text` on v2 is still refused as badSplit.
    let hidden = Data(#"{"v":2,"text":"Atlas, mail Pat that Friday works.","directions":["have Claude fix the failing test"]}"#.utf8)
    XCTAssertEqual(RemoteTake.read(hidden), .failure(.badSplit))
  }

  func testOrphanCardWithoutTakeIdFailsInsteadOfShowingFakeHold() {
    var (row, _) = startRow("Mail Pat that Friday works.", asks: true)
    _ = row.tick(at: 3.5, spot: notes)
    var stream = PhoneStream()
    // Card arrives without any preceding `event: take` (takeId is nil).
    var effects: [PhoneRow.Effect] = []
    for h in feedSSE(sendCardJSON(), event: "card", into: &stream) {
      effects += row.answered(h, record: "r1", at: 4.0, spot: notes)
    }
    XCTAssertEqual(effects, [.close, .note(record: "r1", .failed(.failed)), .keep(record: "r1")])
    XCTAssertNil(row.activeCard)
    XCTAssertEqual(row.phase, .idle)
    XCTAssertEqual(row.line(at: 4.0), .fault(.failed, kept: false))
  }
}
