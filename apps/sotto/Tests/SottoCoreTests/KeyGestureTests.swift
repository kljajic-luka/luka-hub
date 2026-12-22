import XCTest

@testable import SottoCore

final class KeyGestureTests: XCTestCase {
  private func run(_ steps: [(GestureEvent?, TimeInterval)]) -> (KeyGesture, [GestureEffect]) {
    var gesture = KeyGesture()
    var effects: [GestureEffect] = []
    for (event, at) in steps {
      if let event { effects += gesture.handle(event, at: at) } else { effects += gesture.tick(at: at) }
    }
    return (gesture, effects)
  }

  func testHoldTalksUntilRelease() {
    let (gesture, effects) = run([(.keyDown(otherModifiers: false), 0), (nil, 0.2), (.keyUp, 2.5)])
    XCTAssertEqual(effects, [.startCapture, .reveal, .finish(.held)])
    XCTAssertFalse(gesture.isRecording)
  }

  func testRecordingStartsOnKeyDownAndNothingShowsFor200ms() {
    var gesture = KeyGesture()
    XCTAssertEqual(gesture.handle(.keyDown(otherModifiers: false), at: 10), [.startCapture])
    XCTAssertEqual(gesture.nextDeadline, 10.2)
    XCTAssertEqual(gesture.tick(at: 10.19), [])
    XCTAssertEqual(gesture.tick(at: 10.2), [.reveal])
    XCTAssertNil(gesture.nextDeadline)
    XCTAssertEqual(gesture.tick(at: 10.4), [], "the cue is revealed once")
  }

  func testShortcutWithTheKeyIsNotATake() {
    // Control+C: the other key arrives before anything shows.
    let (gesture, effects) = run([(.keyDown(otherModifiers: false), 0), (.otherInput, 0.08), (.keyUp, 0.15)])
    XCTAssertEqual(effects, [.startCapture, .discard])
    XCTAssertFalse(gesture.isRecording)
  }

  func testClickOrKeyWhileHeldDiscardsEvenAfterTheCueShows() {
    let (_, effects) = run([(.keyDown(otherModifiers: false), 0), (nil, 0.2), (.otherInput, 1.0), (.keyUp, 1.2)])
    XCTAssertEqual(effects, [.startCapture, .reveal, .discard])
  }

  func testTapLocksAndSecondTapEnds() {
    let (gesture, effects) = run([
      (.keyDown(otherModifiers: false), 0), (.keyUp, 0.12),
      (.keyDown(otherModifiers: false), 5), (.keyUp, 5.1),
    ])
    XCTAssertEqual(effects, [.startCapture, .reveal, .lock, .finish(.handsFree)])
    XCTAssertFalse(gesture.isRecording)
  }

  func testTapBetween200And300msLocksWithoutRevealingTwice() {
    let (_, effects) = run([(.keyDown(otherModifiers: false), 0), (nil, 0.2), (.keyUp, 0.29)])
    XCTAssertEqual(effects, [.startCapture, .reveal, .lock])
  }

  func testHoldOfExactly300msIsAHeldTake() {
    let (_, effects) = run([(.keyDown(otherModifiers: false), 0), (nil, 0.2), (.keyUp, 0.3)])
    XCTAssertEqual(effects, [.startCapture, .reveal, .finish(.held)])
  }

  func testShortcutWhileLockedDoesNotEndTheTake() {
    // Hands-free, then Control+A in the editor: the take goes on.
    let (gesture, effects) = run([
      (.keyDown(otherModifiers: false), 0), (.keyUp, 0.1),
      (.keyDown(otherModifiers: false), 3), (.otherInput, 3.05), (.keyUp, 3.2),
      (.otherInput, 4),
    ])
    XCTAssertEqual(effects, [.startCapture, .reveal, .lock])
    XCTAssertTrue(gesture.isRecording)
  }

  func testEscCancelsARecording() {
    XCTAssertEqual(run([(.keyDown(otherModifiers: false), 0), (nil, 0.2), (.escape, 1)]).1, [.startCapture, .reveal, .cancel])
    XCTAssertEqual(run([(.keyDown(otherModifiers: false), 0), (.keyUp, 0.1), (.escape, 2)]).1, [.startCapture, .reveal, .lock, .cancel])
  }

  func testEscBeforeTheCueIsJustAnotherKey() {
    XCTAssertEqual(run([(.keyDown(otherModifiers: false), 0), (.escape, 0.1)]).1, [.startCapture, .discard])
  }

  func testEscAndOtherKeysDoNothingWhenIdle() {
    XCTAssertEqual(run([(.escape, 0), (.otherInput, 1), (.keyUp, 2)]).1, [])
  }

  func testShiftPlusTheKeyNeverStartsATake() {
    let (gesture, effects) = run([(.keyDown(otherModifiers: true), 0), (.keyUp, 0.1)])
    XCTAssertEqual(effects, [])
    XCTAssertFalse(gesture.isRecording)
  }

  func testResetEndsATakeFromOutside() {
    var gesture = KeyGesture()
    _ = gesture.handle(.keyDown(otherModifiers: false), at: 0)
    _ = gesture.handle(.keyUp, at: 0.1)
    gesture.reset()
    XCTAssertFalse(gesture.isRecording)
    XCTAssertEqual(gesture.handle(.keyDown(otherModifiers: false), at: 9), [.startCapture])
  }
}
