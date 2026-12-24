import SottoCore
import SwiftUI
import UIKit
import XCTest

@testable import SottoPhone

/// iOS-target tests for the phone action hold, card digest, folder picker, read-only answer,
/// "answer this" unsupported state, `MacLine` safety helpers, and `SessionsView` behavior.
final class PhoneActionPartsTests: XCTestCase {
  func testHoldEnforcesReadingTimeHoldDurationAndSingleLatchOnIOS() {
    var hold = PhoneActionHold(shownAt: 50.0, readingMs: PhoneActionHold.mailSendReadingMs)
    XCTAssertFalse(hold.isButtonVisible)
    XCTAssertEqual(hold.press(at: 51.999), [])
    XCTAssertEqual(hold.phase, .reading)

    // Arms at exactly 2.0 s.
    XCTAssertEqual(hold.tick(at: 52.0), [.armed])
    XCTAssertTrue(hold.isButtonVisible)

    // Early release at 799 ms resets progress and does nothing.
    XCTAssertEqual(hold.press(at: 52.0), [])
    XCTAssertEqual(hold.tick(at: 52.799), [])
    XCTAssertEqual(hold.release(at: 52.799), [])
    XCTAssertEqual(hold.progress, 0)
    XCTAssertEqual(hold.triggerCount, 0)

    // Full 800 ms hold triggers once and latches permanently.
    XCTAssertEqual(hold.press(at: 53.0), [])
    XCTAssertEqual(hold.tick(at: 53.8), [.triggered])
    XCTAssertEqual(hold.triggerCount, 1)
    XCTAssertEqual(hold.press(at: 54.0), [])
    XCTAssertEqual(hold.tick(at: 55.0), [])
    XCTAssertEqual(hold.triggerCount, 1)
  }

  func testCardAmberOrderCanonicalBytesAndFolderPickerOnIOS() throws {
    let json = """
    {"v":2,"type":"card","cardId":11,"kind":"send","title":"Send this mail?","verb":"Send","readingMs":2000,"expiresInMs":120000,"lines":[{"label":"From","value":"sender@example.test · Gmail","amber":false},{"label":"Check","value":"stranger@example.test is not known","amber":true},{"label":"To","value":"stranger@example.test","amber":false}],"body":"See you on Friday.","notes":["Gmail adds your signature."]}
    """
    let card = try XCTUnwrap(PhoneActionCard.decode(from: Data(json.utf8)))
    XCTAssertTrue(card.hasAmberWarning)
    XCTAssertEqual(card.orderedLines.first?.label, "Check")
    XCTAssertTrue(card.orderedLines.first?.amber == true)

    // Mutating a single character in body changes canonical bytes and digest.
    let altered = PhoneActionCard(
      cardId: card.cardId,
      kind: card.kind,
      title: card.title,
      verb: card.verb,
      readingMs: card.readingMs,
      expiresInMs: card.expiresInMs,
      lines: card.lines,
      body: "See you on Friday!",
      notes: card.notes
    )
    XCTAssertNotEqual(card.canonicalBytes(), altered.canonicalBytes())
    XCTAssertNotEqual(card.digest(), altered.digest())

    // Agent folder picker blocks hold until updated card arrives from Mac.
    let ask = PhoneActionCard(
      cardId: 20,
      kind: .agentAskFolder,
      title: "Which project?",
      verb: "Start",
      readingMs: 0,
      session: PhoneActionCard.Session(
        name: "fix-tests-1",
        prompt: "Fix the failing unit test.",
        choices: [PhoneActionCard.FolderChoice(name: "demo-hub", path: "/tmp/demo-hub")]
      )
    )
    var presentation = PhoneActionPresentation()
    presentation.show(card: ask, at: 10.0)
    XCTAssertEqual(presentation.completeHold { _ in "ignored" }, [])
    XCTAssertEqual(
      presentation.pickFolder("/tmp/demo-hub"),
      [.sendAnswer(.pickFolder(cardId: 20, folder: "/tmp/demo-hub"))]
    )
    XCTAssertEqual(presentation.completeHold { _ in "ignored" }, [])
  }

  func testCalendarAnswerAndNeedsScreenUnsupportedOnIOS() throws {
    var presentation = PhoneActionPresentation()

    let answerJSON = #"{"v":2,"type":"result","kind":"answer","text":"Free Thursday afternoon.","notes":[],"ms":900}"#
    let answer = try XCTUnwrap(PhoneActionAnswer.decode(from: Data(answerJSON.utf8)))
    presentation.show(answer: answer)
    XCTAssertEqual(presentation.insertAnswer(), [.insertText("Free Thursday afternoon."), .dismiss])

    let refusedJSON = #"{"v":2,"type":"refused","code":"needsScreen","message":"A keyboard cannot see what is in front of you"}"#
    let unsupported = try XCTUnwrap(PhoneActionUnsupported.decode(from: Data(refusedJSON.utf8)))
    presentation.show(unsupported: unsupported)
    XCTAssertEqual(presentation.dismiss(), [.dismiss])
  }

  func testMacLineRejectsUnsafeTakeIdsAndOversizedAnswers() async {
    for good in ["abc123", "take_01-AZ", String(repeating: "a", count: 128)] {
      XCTAssertTrue(MacLine.isSafeTakeId(good), good)
    }
    for bad in ["", "../other", "a/b", "take id", "id?x=1", "id#frag", "id%2F", String(repeating: "a", count: 129)] {
      XCTAssertFalse(MacLine.isSafeTakeId(bad), bad)
    }
    let hub = URL(string: "http://127.0.0.1:1")!
    let unsafeResult = await MacLine.answer(Data("{}".utf8), takeId: "../escape", to: hub)
    XCTAssertEqual(unsafeResult, .failed)
    let huge = Data(repeating: 0x61, count: RemoteProtocol.answerBytes + 1)
    let oversizedResult = await MacLine.answer(huge, takeId: "valid-take-1", to: hub)
    XCTAssertEqual(oversizedResult, .tooLong)
  }

  func testPhoneRowWiresActionCardHoldCancelAndCalendarAnswerOnIOS() {
    var row = PhoneRow()
    let spot = PhoneSpot(field: "f1", showing: 1)
    _ = row.heard(PhoneStatus(at: 10.0, holding: true), at: 10.0, spot: spot)
    _ = row.press(at: 10.0, asks: true, newTake: "t1")
    _ = row.lift(at: 11.0, spot: spot)
    _ = row.heard(PhoneStatus(at: 11.1, holding: true, news: PhoneNews(take: "t1", state: .saved, record: "r1")), at: 11.1, spot: spot)
    _ = row.written("mail recipient@example.test that Friday works", record: "r1", at: 11.2, spot: spot)

    // Undo window passes: take leaves.
    let sent = row.tick(at: 13.0, spot: spot)
    XCTAssertTrue(sent.contains { if case .send(record: "r1", _) = $0 { return true } else { return false } })

    // Mac sends takeId and card.
    _ = row.answered(.take(id: "take-42"), record: "r1", at: 13.2, spot: spot)
    let card = PhoneActionCard(
      cardId: 1,
      kind: .send,
      title: "Send this mail?",
      verb: "Send",
      readingMs: PhoneActionHold.mailSendReadingMs,
      lines: [PhoneActionCard.Line(label: "To", value: "recipient@example.test")],
      body: "Friday works."
    )
    _ = row.answered(.card(card), record: "r1", at: 13.5, spot: spot)
    XCTAssertEqual(row.face(at: 13.5), .card)
    XCTAssertEqual(row.activeCard, .action(card, shownAt: 13.5, pendingFolder: nil, isSending: false))

    // Hold sends digest once; second hold is ignored.
    let digest = card.digest()
    let holdEffects = row.confirmHold(digest: digest, at: 16.5)
    XCTAssertEqual(holdEffects, [.answerCard(record: "r1", takeId: "take-42", .hold(cardId: 1, digest: digest))])
    XCTAssertEqual(row.confirmHold(digest: digest, at: 17.0), [])

    // Action done collapses card and shows notice without typing into the field.
    let doneEffects = row.answered(.actionDone("Mail sent"), record: "r1", at: 17.5, spot: spot)
    XCTAssertNil(row.activeCard)
    XCTAssertFalse(doneEffects.contains { if case .land = $0 { return true } else { return false } })
    XCTAssertEqual(row.line(at: 17.5), .notice("Mail sent"))
  }

  func testPhoneRowDisappearCancelsUndecidedCardAndCalendarAnswerWaitsForTap() {
    var row = PhoneRow()
    let spot = PhoneSpot(field: "f1", showing: 1)
    _ = row.heard(PhoneStatus(at: 10.0, holding: true), at: 10.0, spot: spot)
    _ = row.press(at: 10.0, asks: true, newTake: "t2")
    _ = row.lift(at: 11.0, spot: spot)
    _ = row.heard(PhoneStatus(at: 11.1, holding: true, news: PhoneNews(take: "t2", state: .saved, record: "r2")), at: 11.1, spot: spot)
    _ = row.written("mail recipient@example.test hello", record: "r2", at: 11.2, spot: spot)
    _ = row.tick(at: 13.0, spot: spot)
    _ = row.answered(.take(id: "take-99"), record: "r2", at: 13.2, spot: spot)
    let card = PhoneActionCard(cardId: 3, kind: .send, title: "Send this mail?", verb: "Send", readingMs: 2_000, body: "Hello")
    _ = row.answered(.card(card), record: "r2", at: 13.5, spot: spot)

    // Keyboard disappearing cancels undecided card on Mac.
    let hiddenEffects = row.hidden(at: 14.0)
    XCTAssertTrue(hiddenEffects.contains(.answerCard(record: "r2", takeId: "take-99", .cancel(cardId: 3))))
    XCTAssertTrue(hiddenEffects.contains(.close))
    XCTAssertNil(row.activeCard)

    // Calendar answer stays on card until explicit Insert tap.
    _ = row.heard(PhoneStatus(at: 20.0, holding: true), at: 20.0, spot: spot)
    _ = row.press(at: 20.0, asks: true, newTake: "t3")
    _ = row.lift(at: 21.0, spot: spot)
    _ = row.heard(PhoneStatus(at: 21.1, holding: true, news: PhoneNews(take: "t3", state: .saved, record: "r3")), at: 21.1, spot: spot)
    _ = row.written("when am I free on Thursday", record: "r3", at: 21.2, spot: spot)
    _ = row.tick(at: 23.0, spot: spot)
    let answerEffects = row.answered(.actionAnswer(PhoneActionAnswer(text: "Free Thursday 14:00 to 16:00.")), record: "r3", at: 23.5, spot: spot)
    XCTAssertFalse(answerEffects.contains { if case .land = $0 { return true } else { return false } })
    XCTAssertEqual(row.activeCard, .answer(PhoneActionAnswer(text: "Free Thursday 14:00 to 16:00.")))

    let insertEffects = row.insertAnswer(at: 24.0)
    XCTAssertEqual(insertEffects, [.land(record: "r3", text: "Free Thursday 14:00 to 16:00.")])
    XCTAssertNil(row.activeCard)
  }

  func testRemoteSessionsDecodeAndStateOrdering() throws {
    let json = """
    {"v":2,"type":"sessions","sessions":[
      {"id":"s1","name":"fix-tests","folder":"demo-hub","state":"working","updatedAt":"2026-12-24T04:00:00Z"},
      {"id":"s2","name":"review-pr","folder":"demo-app","state":"needsMe","updatedAt":"2026-12-24T04:05:00Z"},
      {"id":"s3","name":"cleanup","folder":"demo-hub","state":"done","updatedAt":"2026-12-24T03:30:00Z"}
    ]}
    """
    let rows = try XCTUnwrap(RemoteSessions.decode(from: Data(json.utf8)))
    XCTAssertEqual(rows.count, 3)
    XCTAssertEqual(rows[0].parsedState, .working)
    XCTAssertEqual(rows[0].parsedState.label, "Working")
    XCTAssertEqual(rows[1].parsedState, .needsMe)
    XCTAssertEqual(rows[1].parsedState.label, "Needs you")
    XCTAssertEqual(rows[2].parsedState, .done)
    XCTAssertEqual(rows[2].parsedState.label, "Done")
  }

  @MainActor func testSessionsViewDoesNotFetchBeforeMounting() {
    final class Counter: @unchecked Sendable { var calls = 0 }
    let counter = Counter()
    let hub = URL(string: "https://your-mac.your-tailnet.ts.net")!
    let view = SessionsView(hub: hub, fetch: { _ in
      counter.calls += 1
      return .success([])
    })
    _ = view.body
    XCTAssertEqual(counter.calls, 0, "constructing SessionsView must not fetch before it opens")
  }
}
