import XCTest

@testable import SottoCore

final class PhoneHoldTests: XCTestCase {
  func testItClosesAfterTheChosenTimeAndEveryTakeStartsItAgain() {
    for (stored, minutes) in [(nil, 15), (5, 5), (15, 15), (60, 60), (0, 15), (-1, 15), (600, 15)] as [(Int?, Int)] {
      XCTAssertEqual(PhoneHold.minutes(stored), minutes)
    }
    for minutes in PhoneHold.choices {
      var hold = PhoneHold(minutes: minutes)
      XCTAssertNil(hold.closesAt)
      hold.open(at: 100)
      XCTAssertEqual(hold.closesAt, 100 + Double(minutes) * 60)
      hold.used(at: 160)
      let over = 160 + Double(minutes) * 60
      XCTAssertFalse(hold.isOver(at: over - 0.1, taking: false))
      XCTAssertTrue(hold.isOver(at: over, taking: false))
      XCTAssertFalse(hold.isOver(at: over + 500, taking: true), "never in the middle of a take")
    }
  }

  func testItRemembersWhyItClosed() {
    var hold = PhoneHold()
    hold.close(.taken)
    XCTAssertNil(hold.ended, "it was never open")
    hold.open(at: 0)
    hold.close(.taken)
    hold.close(.timeOver)
    XCTAssertEqual(hold.ended, .taken, "the first reason stays")
    XCTAssertFalse(hold.isOver(at: 9_999, taking: false))
    hold.open(at: 1)
    XCTAssertNil(hold.ended)
  }

  func testAChangedDeviceOpensItAgainFiveTimes() {
    var hold = PhoneHold()
    XCTAssertEqual(hold.changed(alive: false), .none)
    hold.open(at: 0)
    XCTAssertEqual(hold.changed(alive: true), .none)
    for _ in 0..<MicrophoneLife.tries { XCTAssertEqual(hold.changed(alive: false), .reopen) }
    XCTAssertEqual(hold.changed(alive: false), .giveUp)
    hold.used(at: 10)
    XCTAssertEqual(hold.changed(alive: false), .reopen)
  }

  // MARK: What is kept

  /// A minute of the open microphone in pieces of a tenth of a second. Every sample holds the
  /// time it was heard at, so a kept sample tells when it came. Gives the times that were kept.
  private func hold(from start: Double, to stop: Double, begin: (inout KeptAudio) -> Void, feed: (inout KeptAudio, UnsafeBufferPointer<Float>, Double) -> Bool) -> [Float] {
    var kept = KeptAudio(rate: 1_000)
    var out: [Float] = []
    for piece in 0..<600 {
      let at = Double(piece) / 10
      if at <= start, start < at + 0.1 { begin(&kept) }
      if at <= stop, stop < at + 0.1 { kept.end(at: stop) }
      let samples = (0..<100).map { Float(at + Double($0) / 1_000) }
      if samples.withUnsafeBufferPointer({ feed(&kept, $0, at) }) { out = kept.take() }
    }
    return out + kept.take()
  }

  /// The rule the hold stands on.
  private func outside(_ times: [Float], _ start: Double, _ stop: Double) -> Int {
    times.filter { Double($0) < start - 0.001 || Double($0) > stop + 0.001 }.count
  }

  func testOnlyWhatLiesBetweenStartAndStopIsKept() {
    for (start, stop) in [(10.0, 12.0), (10.04, 12.07), (3.333, 3.4), (20.0, 50.0)] {
      let times = hold(from: start, to: stop, begin: { $0.begin(from: start) }, feed: { $0.feed($1, heardAt: $2) })
      XCTAssertEqual(outside(times, start, stop), 0)
      XCTAssertEqual(Double(times.count), (stop - start) * 1_000, accuracy: 2, "and nothing in between is lost")
    }
  }

  func testAPlantedHoldThatKeepsTooMuchIsCaught() {
    // It keeps from the moment the microphone opened, not from the pill.
    let early = hold(from: 0, to: 12, begin: { $0.begin(from: 0) }, feed: { $0.feed($1, heardAt: $2) })
    XCTAssertGreaterThan(outside(early, 10, 12), 0)
    // It keeps every piece it touches whole.
    var whole: [Float] = []
    _ = hold(from: 10.04, to: 12.07, begin: { $0.begin(from: 10.04) }) { kept, piece, at in
      if kept.isKeeping { whole += piece }
      return kept.feed(piece, heardAt: at)
    }
    XCTAssertGreaterThan(outside(whole, 10.04, 12.07), 0)
  }

  func testNothingIsHeldBeforeAStartOrAfterATake() {
    var kept = KeptAudio(rate: 1_000)
    let piece = [Float](repeating: 0.5, count: 100)
    XCTAssertFalse(piece.withUnsafeBufferPointer { kept.feed($0, heardAt: 5) })
    XCTAssertEqual(kept.count, 0)
    kept.begin(from: 6)
    _ = piece.withUnsafeBufferPointer { kept.feed($0, heardAt: 6) }
    XCTAssertEqual(kept.take().count, 100)
    XCTAssertFalse(kept.isKeeping)
    _ = piece.withUnsafeBufferPointer { kept.feed($0, heardAt: 6.1) }
    XCTAssertEqual(kept.count, 0)
  }
}
