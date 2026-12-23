import SottoCore
import SwiftUI
import UIKit
import XCTest

@testable import SottoPhone

/// iOS-target tests for the phone action hold, card digest, folder picker, read-only answer,
/// and "answer this" unsupported flows compiled for iOS.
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

    // Mutating a single character in body changes canonical bytes AND SHA-256 digest.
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
    XCTAssertTrue(ActionCardDigest.isHexDigest(card.digest()))
    XCTAssertNotEqual(card.digest(), altered.digest())
    XCTAssertTrue(ActionCardDigest.matches(card.digest(), for: card.remotePayload))
    XCTAssertFalse(ActionCardDigest.matches(card.digest(), for: altered.remotePayload))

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
}
