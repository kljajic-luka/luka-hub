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

  func testAnotherModifierPlusTheKeyNeverStartsATake() {
    let (gesture, effects) = run([(.keyDown(otherModifiers: true), 0), (.keyUp, 0.1)])
    XCTAssertEqual(effects, [])
    XCTAssertFalse(gesture.isRecording)
  }

  func testShiftPlusTheKeyTappedLandsACardAndNeverStartsATake() {
    let (gesture, effects) = run([(.shiftKeyDown, 0), (.keyUp, 0.15)])
    XCTAssertEqual(effects, [.landCard])
    XCTAssertFalse(gesture.isRecording)
    XCTAssertNil(gesture.landArmedAt)
  }

  func testTheKeyFirstThenShiftThrowsTheTakeAwayAndLands() {
    let (gesture, effects) = run([(.keyDown(otherModifiers: false), 0), (.shiftDown, 0.1), (.keyUp, 0.3)])
    XCTAssertEqual(effects, [.startCapture, .discard, .landCard])
    XCTAssertFalse(gesture.isRecording)
  }

  func testAShortcutWithShiftAndTheKeyLandsNothing() {
    // Control Shift Tab: another key before the key comes up.
    XCTAssertEqual(run([(.shiftKeyDown, 0), (.otherInput, 0.1), (.keyUp, 0.2)]).1, [])
    // A click.
    XCTAssertEqual(run([(.shiftKeyDown, 0), (.otherInput, 0.05), (.keyUp, 0.1), (.keyUp, 0.2)]).1, [])
    // Held too long to be a tap.
    XCTAssertEqual(run([(.shiftKeyDown, 0), (.keyUp, 1.2)]).1, [])
    // Esc in between.
    XCTAssertEqual(run([(.shiftKeyDown, 0), (.escape, 0.1), (.keyUp, 0.2)]).1, [])
  }

  func testLandingACardDoesNotEndAHandsFreeTake() {
    let (gesture, effects) = run([(.keyDown(otherModifiers: false), 0), (.keyUp, 0.1), (.shiftKeyDown, 3), (.keyUp, 3.1), (.keyDown(otherModifiers: false), 5), (.keyUp, 5.1)])
    XCTAssertEqual(effects, [.startCapture, .reveal, .lock, .landCard, .finish(.handsFree)])
    XCTAssertFalse(gesture.isRecording)
  }

  func testShiftAfterTheStopTapBeganLandsInsteadOfEnding() {
    let (gesture, effects) = run([(.keyDown(otherModifiers: false), 0), (.keyUp, 0.1), (.keyDown(otherModifiers: false), 3), (.shiftDown, 3.05), (.keyUp, 3.2)])
    XCTAssertEqual(effects, [.startCapture, .reveal, .lock, .landCard])
    XCTAssertTrue(gesture.isRecording, "the take goes on")
  }

  func testEscWhileArmedStillCancelsARecording() {
    let (gesture, effects) = run([(.keyDown(otherModifiers: false), 0), (.keyUp, 0.1), (.shiftKeyDown, 3), (.escape, 3.1)])
    XCTAssertEqual(effects, [.startCapture, .reveal, .lock, .cancel])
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

  func testShiftBrushedLateInAHeldTakeLandsNothing() {
    // He talks for eight seconds with the key held and touches Shift on the way out.
    let (gesture, effects) = run([(.keyDown(otherModifiers: false), 0), (.shiftDown, 8.0), (.keyUp, 8.5)])
    XCTAssertFalse(effects.contains(.landCard), "only a tap lands a card")
    XCTAssertTrue(effects.contains(.discard))
    XCTAssertFalse(gesture.isRecording)
    // Just under the point where a press becomes a hold, it is still a tap.
    let (_, tapped) = run([(.keyDown(otherModifiers: false), 0), (.shiftDown, KeyGesture.holdAfter - 0.01), (.keyUp, KeyGesture.holdAfter + 0.1)])
    XCTAssertTrue(tapped.contains(.landCard))
  }
}
