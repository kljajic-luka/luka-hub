import XCTest

@testable import SottoCore

final class MicrophoneLifeTests: XCTestCase {
  func testAnEngineMacOSStoppedIsNotReused() {
    // The trial, 2026-12-22: the recorder believed it was open, the engine was dead, and the
    // next two takes were empty.
    var life = MicrophoneLife()
    XCTAssertEqual(life.begin(open: true, alive: false), .reopen)
    XCTAssertEqual(life.begin(open: false, alive: false), .reopen)
    XCTAssertEqual(life.begin(open: true, alive: true), .none, "a warm microphone keeps the first word")
  }

  func testAStopInTheMiddleOfATakeOpensItAgain() {
    var life = MicrophoneLife()
    _ = life.begin(open: false, alive: false)
    XCTAssertEqual(life.changed(capturing: true, alive: false), .reopen)
    XCTAssertEqual(life.changed(capturing: true, alive: true), .closeAfterTake)
    XCTAssertEqual(life.changed(capturing: false, alive: true), .close)
    XCTAssertEqual(life.changed(capturing: false, alive: false), .close)
  }

  func testItGivesUpAfterFiveTriesAndEveryTakeStartsOver() {
    var life = MicrophoneLife()
    _ = life.begin(open: true, alive: true)
    XCTAssertEqual(life.changed(capturing: true, alive: false), .reopen)
    for _ in 0..<4 { XCTAssertEqual(life.reopenFailed(), .reopen) }
    XCTAssertEqual(life.reopenFailed(), .giveUp)
    XCTAssertEqual(life.changed(capturing: true, alive: false), .giveUp)
    _ = life.begin(open: false, alive: false)
    XCTAssertEqual(life.changed(capturing: true, alive: false), .reopen)
  }

  func testNoSoundIsNotAQuietRoom() {
    XCTAssertTrue(MicrophoneSound.isMissing([], after: 2))
    XCTAssertTrue(MicrophoneSound.isMissing([Float](repeating: 0, count: 32_000), after: 2))
    XCTAssertFalse(MicrophoneSound.isMissing([0, 0, 0.0005, 0], after: 2), "a quiet room is sound")
    XCTAssertFalse(MicrophoneSound.isMissing([], after: 0.4), "a slip of the key says nothing")
  }
}
