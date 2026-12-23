import XCTest

@testable import SottoCore

final class PhoneActionHoldTests: XCTestCase {
  // MARK: Reading time

  func testButtonHiddenAndIgnoresTouchDuringReadingTime() {
    let cases: [(name: String, readingMs: Int, beforeMs: Int, armedMs: Int)] = [
      ("mail that leaves (2.0s)", PhoneActionHold.mailSendReadingMs, 1_999, 2_000),
      ("draft or event without guests (0.7s)", PhoneActionHold.defaultReadingMs, 699, 700),
      ("zero readingMs still enforces minimum floor", 0, 699, 700),
      ("negative readingMs still enforces minimum floor", -500, 699, 700),
    ]

    for row in cases {
      var hold = PhoneActionHold(shownAt: 10.0, readingMs: row.readingMs)
      XCTAssertEqual(hold.phase, .reading, row.name)
      XCTAssertFalse(hold.isButtonVisible, row.name)
      XCTAssertEqual(hold.progress, 0, row.name)

      let before = 10.0 + Double(row.beforeMs) / 1_000.0
      XCTAssertEqual(hold.tick(at: before), [], row.name)
      XCTAssertFalse(hold.isButtonVisible, row.name)

      // Touch before reading time elapsed is completely ignored.
      XCTAssertEqual(hold.press(at: before), [], row.name)
      XCTAssertEqual(hold.phase, .reading, row.name)
      XCTAssertFalse(hold.isHolding, row.name)

      // Even advancing well past armed + hold duration does NOT trigger from an ignored pre-reading touch.
      let armed = 10.0 + Double(row.armedMs) / 1_000.0
      XCTAssertEqual(hold.tick(at: armed), [.armed], row.name)
      XCTAssertTrue(hold.isButtonVisible, row.name)
      XCTAssertEqual(hold.phase, .ready, row.name)
      XCTAssertEqual(hold.tick(at: armed + 2.0), [], row.name)
      XCTAssertEqual(hold.triggerCount, 0, row.name)
    }
  }

  func testReadingRemainingCountsDownToZero() {
    var hold = PhoneActionHold(shownAt: 100.0, readingMs: 2_000)
    XCTAssertEqual(hold.readingRemaining(at: 100.0), 2.0, accuracy: 0.001)
    XCTAssertEqual(hold.readingRemaining(at: 101.25), 0.75, accuracy: 0.001)
    XCTAssertEqual(hold.tick(at: 102.0), [.armed])
    XCTAssertEqual(hold.readingRemaining(at: 102.0), 0)
  }

  // MARK: Hold duration & early release

  func testHoldFillsAndTriggersAt800ms() {
    var hold = PhoneActionHold(shownAt: 10.1, readingMs: 2_000)
    XCTAssertEqual(hold.tick(at: 12.1), [.armed])

    XCTAssertEqual(hold.press(at: 12.1), [])
    XCTAssertTrue(hold.isHolding)
    XCTAssertEqual(hold.progress, 0, accuracy: 0.0001)

    XCTAssertEqual(hold.tick(at: 12.5), [])
    XCTAssertEqual(hold.progress, 0.5, accuracy: 0.0001)
    XCTAssertEqual(hold.triggerCount, 0)

    // 799 ms is not enough.
    XCTAssertEqual(hold.tick(at: 12.899), [])
    XCTAssertLessThan(hold.progress, 1.0)
    XCTAssertEqual(hold.triggerCount, 0)

    // 800 ms completes the ring and triggers once (including IEEE 754 non-power-of-two start time).
    XCTAssertEqual(hold.tick(at: 12.9), [.triggered])
    XCTAssertEqual(hold.phase, .triggered)
    XCTAssertEqual(hold.progress, 1.0)
    XCTAssertEqual(hold.triggerCount, 1)
    XCTAssertTrue(hold.isTerminal)
  }

  func testLettingGoEarlyAtZero100Or799msResetsProgressAndDoesNothing() {
    let earlyReleaseMs = [0, 1, 50, 100, 400, 750, 799]

    for ms in earlyReleaseMs {
      var hold = PhoneActionHold(shownAt: 5.0, readingMs: 700)
      XCTAssertEqual(hold.tick(at: 5.7), [.armed])

      XCTAssertEqual(hold.press(at: 6.0), [])
      let at = 6.0 + Double(ms) / 1_000.0
      XCTAssertEqual(hold.tick(at: at), [], "should not trigger at \(ms) ms")
      XCTAssertEqual(hold.release(at: at), [], "early release at \(ms) ms must do nothing")

      XCTAssertEqual(hold.phase, .ready, "early release at \(ms) ms returns to ready")
      XCTAssertEqual(hold.progress, 0, "early release at \(ms) ms resets progress to 0")
      XCTAssertFalse(hold.isHolding)
      XCTAssertEqual(hold.triggerCount, 0)
    }
  }

  func testTapNeverSendsEvenRepeatedly() {
    var hold = PhoneActionHold(shownAt: 0.0, readingMs: 700)
    XCTAssertEqual(hold.tick(at: 1.0), [.armed])

    for i in 0..<20 {
      let t = 1.0 + Double(i) * 0.15
      XCTAssertEqual(hold.press(at: t), [])
      XCTAssertEqual(hold.release(at: t + 0.04), [])
      XCTAssertEqual(hold.phase, .ready)
      XCTAssertEqual(hold.progress, 0)
    }
    XCTAssertEqual(hold.triggerCount, 0)

    // Even a release timestamp after 800 ms without continuous tick never surprise-sends.
    XCTAssertEqual(hold.press(at: 10.0), [])
    XCTAssertEqual(hold.release(at: 11.0), [])
    XCTAssertEqual(hold.phase, .ready)
    XCTAssertEqual(hold.progress, 0)
    XCTAssertEqual(hold.triggerCount, 0)
  }

  func testSlideAwayAndTouchCancelledResetProgressAndDoNothing() {
    var hold = PhoneActionHold(shownAt: 0.0, readingMs: 700)
    _ = hold.tick(at: 1.0)

    _ = hold.press(at: 1.0)
    _ = hold.tick(at: 1.6)
    XCTAssertGreaterThan(hold.progress, 0.7)
    XCTAssertEqual(hold.slideAway(at: 1.6), [])
    XCTAssertEqual(hold.phase, .ready)
    XCTAssertEqual(hold.progress, 0)
    XCTAssertEqual(hold.triggerCount, 0)

    _ = hold.press(at: 2.0)
    _ = hold.tick(at: 2.7)
    XCTAssertEqual(hold.touchCancelled(at: 2.7), [])
    XCTAssertEqual(hold.phase, .ready)
    XCTAssertEqual(hold.progress, 0)
    XCTAssertEqual(hold.triggerCount, 0)

    // A fresh full hold after an abandoned hold still works.
    _ = hold.press(at: 3.0)
    XCTAssertEqual(hold.tick(at: 3.8), [.triggered])
    XCTAssertEqual(hold.triggerCount, 1)
  }

  // MARK: Once-per-take latch

  func testOnceTriggeredSecondHoldNeverTriggersAgain() {
    var hold = PhoneActionHold(shownAt: 0.0, readingMs: 700)
    _ = hold.tick(at: 1.0)
    _ = hold.press(at: 1.0)
    XCTAssertEqual(hold.tick(at: 1.8), [.triggered])
    XCTAssertEqual(hold.triggerCount, 1)

    // Lifting after completion does nothing.
    XCTAssertEqual(hold.release(at: 2.0), [])
    XCTAssertEqual(hold.phase, .triggered)

    // Trying a second press + full hold does nothing.
    XCTAssertEqual(hold.press(at: 3.0), [])
    XCTAssertEqual(hold.tick(at: 4.0), [])
    XCTAssertEqual(hold.release(at: 4.1), [])
    XCTAssertEqual(hold.phase, .triggered)
    XCTAssertEqual(hold.triggerCount, 1)

    // Subsequent cancel or expire cannot undo the terminal triggered state.
    hold.cancel()
    hold.expire()
    XCTAssertEqual(hold.phase, .triggered)
    XCTAssertEqual(hold.triggerCount, 1)
  }

  func testOnceCancelledLateHoldNeverTriggers() {
    var hold = PhoneActionHold(shownAt: 0.0, readingMs: 700)
    _ = hold.tick(at: 1.0)
    _ = hold.press(at: 1.0)
    _ = hold.tick(at: 1.5)
    hold.cancel()

    XCTAssertEqual(hold.phase, .cancelled)
    XCTAssertEqual(hold.progress, 0)
    XCTAssertFalse(hold.isButtonVisible)
    XCTAssertEqual(hold.tick(at: 2.0), [])
    XCTAssertEqual(hold.press(at: 2.1), [])
    XCTAssertEqual(hold.tick(at: 3.5), [])
    XCTAssertEqual(hold.triggerCount, 0)
  }

  func testOnceExpiredLateHoldNeverTriggers() {
    var hold = PhoneActionHold(shownAt: 0.0, readingMs: 700, expiresInMs: 10_000)
    _ = hold.tick(at: 1.0)
    // Start holding too late so card expires mid-hold.
    _ = hold.press(at: 9.5)
    XCTAssertEqual(hold.tick(at: 10.0), [.expired])
    XCTAssertEqual(hold.phase, .expired)
    XCTAssertEqual(hold.progress, 0)
    XCTAssertFalse(hold.isButtonVisible)

    // Any further hold attempts fail silently.
    XCTAssertEqual(hold.press(at: 10.1), [])
    XCTAssertEqual(hold.tick(at: 12.0), [])
    XCTAssertEqual(hold.triggerCount, 0)
  }

  func testExternalExpireClosesLatchPermanently() {
    var hold = PhoneActionHold(shownAt: 0.0, readingMs: 700, expiresInMs: 120_000)
    _ = hold.tick(at: 1.0)
    hold.expire()
    XCTAssertEqual(hold.phase, .expired)
    XCTAssertEqual(hold.press(at: 2.0), [])
    XCTAssertEqual(hold.tick(at: 5.0), [])
    XCTAssertEqual(hold.triggerCount, 0)
  }
}
