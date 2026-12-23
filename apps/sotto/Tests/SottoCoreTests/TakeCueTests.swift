import XCTest

@testable import SottoCore

final class TakeCueTests: XCTestCase {
  func testAccidentalTapEndsAfterFourSilentSeconds() {
    XCTAssertEqual(TakeClock.verdict(elapsed: 3.9, mode: .handsFree, lastSpeech: nil, hearing: false), .show(TakeCue(size: .full, hearing: false, locked: true, quiet: false)))
    XCTAssertEqual(TakeClock.verdict(elapsed: 4, mode: .handsFree, lastSpeech: nil, hearing: false), .endSilently)
  }

  func testATakeWithNoSoundAtAllEndsAndSaysSo() {
    for mode in [TakeMode.held, .handsFree] {
      XCTAssertEqual(TakeClock.verdict(elapsed: 2.5, mode: mode, lastSpeech: nil, hearing: false, soundArrived: false), .endNoSound)
      // A Bluetooth headset is silent while it opens.
      XCTAssertNotEqual(TakeClock.verdict(elapsed: 2.4, mode: mode, lastSpeech: nil, hearing: false, soundArrived: false), .endNoSound)
      XCTAssertNotEqual(TakeClock.verdict(elapsed: 3, mode: mode, lastSpeech: nil, hearing: false, soundArrived: true), .endNoSound)
    }
  }

  func testSpeechKeepsAHandsFreeTakeAlive() {
    XCTAssertEqual(TakeClock.verdict(elapsed: 4, mode: .handsFree, lastSpeech: nil, hearing: true), .show(TakeCue(size: .full, hearing: true, locked: true, quiet: false)))
    XCTAssertEqual(TakeClock.verdict(elapsed: 9, mode: .handsFree, lastSpeech: 2, hearing: false), .show(TakeCue(size: .full, hearing: false, locked: true, quiet: true)))
  }

  func testAHeldTakeNeverEndsByItselfOnSilence() {
    XCTAssertEqual(TakeClock.verdict(elapsed: 5.9, mode: .held, lastSpeech: nil, hearing: false), .show(TakeCue(size: .full, hearing: false, locked: false, quiet: false)))
    XCTAssertEqual(TakeClock.verdict(elapsed: 6, mode: .held, lastSpeech: nil, hearing: false), .show(TakeCue(size: .full, hearing: false, locked: false, quiet: true)))
  }

  func testQuietCountsFromTheLastSpeech() {
    XCTAssertEqual(TakeClock.verdict(elapsed: 10, mode: .held, lastSpeech: 5, hearing: false), .show(TakeCue(size: .full, hearing: false, locked: false, quiet: false)))
    XCTAssertEqual(TakeClock.verdict(elapsed: 11, mode: .held, lastSpeech: 5, hearing: false), .show(TakeCue(size: .full, hearing: false, locked: false, quiet: true)))
    XCTAssertEqual(TakeClock.verdict(elapsed: 11, mode: .held, lastSpeech: 5, hearing: true), .show(TakeCue(size: .full, hearing: true, locked: false, quiet: false)))
  }

  func testTheCueSettlesAtTwelveSeconds() {
    XCTAssertEqual(TakeClock.verdict(elapsed: 11.9, mode: .held, lastSpeech: 11, hearing: true), .show(TakeCue(size: .full, hearing: true, locked: false, quiet: false)))
    XCTAssertEqual(TakeClock.verdict(elapsed: 12, mode: .handsFree, lastSpeech: 11, hearing: true), .show(TakeCue(size: .settled, hearing: true, locked: true, quiet: false)))
  }

  func testATakeEndsAtThirtyMinutes() {
    XCTAssertEqual(TakeClock.verdict(elapsed: 1800, mode: .handsFree, lastSpeech: 1799, hearing: true), .endAtLimit)
  }

  func testEnvelopeTellsSpeechFromAnOpenMicrophone() {
    var envelope = InputEnvelope()
    for _ in 0..<20 { envelope.feed(rms: 0.002) }
    XCTAssertFalse(envelope.hearing, "room noise is not speech")
    XCTAssertLessThan(envelope.level, 0.2)
    envelope.feed(rms: 0.08)
    XCTAssertTrue(envelope.hearing)
    envelope.feed(rms: 0.002)
    XCTAssertTrue(envelope.hearing, "a pause between words is not silence")
    for _ in 0..<4 { envelope.feed(rms: 0.002) }
    XCTAssertFalse(envelope.hearing)
  }

  func testEnvelopeIgnoresASteadyHum() {
    var envelope = InputEnvelope()
    for _ in 0..<200 { envelope.feed(rms: 0.02) }
    XCTAssertFalse(envelope.hearing, "the floor rises to a fan")
    envelope.feed(rms: 0.2)
    XCTAssertTrue(envelope.hearing)
  }

  func testRms() {
    let samples: [Float] = [0.5, -0.5, 0.5, -0.5]
    samples.withUnsafeBufferPointer { XCTAssertEqual(InputEnvelope.rms($0), 0.5, accuracy: 0.0001) }
    [Float]().withUnsafeBufferPointer { XCTAssertEqual(InputEnvelope.rms($0), 0) }
  }
}
