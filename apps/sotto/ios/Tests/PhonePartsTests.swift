import AVFoundation
import SottoCore
import XCTest

@testable import SottoPhone

/// The parts around the rules: files, signals and the way a piece of audio takes. The rules
/// themselves are tested in the package.
final class PhonePartsTests: XCTestCase {
  private func piece(_ value: Float, seconds: Double = 0.1, rate: Double = 48_000) -> AVAudioPCMBuffer {
    let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1)!
    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(rate * seconds))!
    buffer.frameLength = buffer.frameCapacity
    for i in 0..<Int(buffer.frameLength) { buffer.floatChannelData![0][i] = value }
    return buffer
  }

  /// The open microphone hears 0.9 outside the take and 0.3 inside it. `begin` is when the
  /// recorder is told to keep, which is where a wrong build would differ.
  @MainActor private func take(begin: Double, start: Double, stop: Double) async -> [Float] {
    let microphone = Microphone()
    let base = Place.now
    for step in 0..<40 {
      let at = Double(step) / 10
      if abs(at - begin) < 0.01 { microphone.begin(from: base + begin) }
      microphone.arrived(piece(at >= start - 0.01 && at < stop - 0.01 ? 0.3 : 0.9), heardAt: base + at)
    }
    return await withCheckedContinuation { done in microphone.end(at: base + stop) { done.resume(returning: $0) } }
  }

  @MainActor func testOnlyTheTakeIsKept() async {
    // The pieces after the stop came before `end` was called: a late signal. They are cut too.
    let microphone = Microphone()
    let base = Place.now
    for step in 0..<10 { microphone.arrived(piece(0.9), heardAt: base + Double(step) / 10) }
    microphone.begin(from: base + 1)
    for step in 10..<20 { microphone.arrived(piece(0.3), heardAt: base + Double(step) / 10) }
    let samples: [Float] = await withCheckedContinuation { done in
      microphone.end(at: base + 2) { done.resume(returning: $0) }
      for step in 20..<30 { microphone.arrived(piece(0.9), heardAt: base + Double(step) / 10) }
    }
    XCTAssertEqual(Double(samples.count), 16_000, accuracy: 400, "the converter holds back about 14 ms")
    XCTAssertLessThan(samples.max() ?? 1, 0.5, "nothing from outside the take")
    for step in 30..<40 { microphone.arrived(piece(0.9), heardAt: base + Double(step) / 10) }
    let after: [Float] = await withCheckedContinuation { done in microphone.end(at: base + 4) { done.resume(returning: $0) } }
    XCTAssertEqual(after, [], "and nothing is left in memory")
  }

  @MainActor func testAPlantedEarlyStartIsCaught() async {
    let samples = await take(begin: 0, start: 1, stop: 2)
    XCTAssertGreaterThan(samples.max() ?? 0, 0.8)
  }

  @MainActor func testAsksComeOnceAndInOrder() {
    _ = Wire.takeAsks()
    let kinds: [PhoneAsk.Kind] = [.start, .lock, .finish, .start, .discard]
    for kind in kinds { Wire.ask(PhoneAsk(take: "a", kind: kind, at: 1)) }
    // The app itself runs around this test and may be quicker. Either way each comes once.
    let first = Wire.takeAsks()
    XCTAssertEqual(first.map(\.kind), kinds)
    XCTAssertEqual(Wire.takeAsks(), [])
  }

  /// Every new keyboard in the process listens again. One signal is still one look.
  @MainActor func testListeningAgainDoesNotMultiplyTheSignal() async throws {
    final class Count: @unchecked Sendable { var first = 0, last = 0 }
    let count = Count()
    for _ in 0..<5 { Signal.listen(.status) { count.first += 1 } }
    Signal.listen(.status) { count.last += 1 }
    // What the app itself said when it started may still be on its way.
    try await Task.sleep(for: .milliseconds(500))
    count.last = 0
    Signal.post(.status)
    try await Task.sleep(for: .milliseconds(500))
    XCTAssertEqual(count.last, 1)
    XCTAssertEqual(count.first, 0, "the keyboard that is gone hears nothing")
  }

  func testTheGaugeGivesBackWhatWasWritten() {
    Gauge.level.write(.init(at: 12.5, level: 0.75))
    XCTAssertEqual(Gauge.level.read()?.at, 12.5)
    XCTAssertEqual(Gauge.level.read()?.level, 0.75)
  }

  @MainActor func testOnlyThePillsAddressOpensTheMicrophone() {
    let home = Home()
    for address in ["sottophone://setup", "sottophone://", "sottophone:hold", "sottophone://holder"] {
      home.opened(URL(string: address)!)
      XCTAssertFalse(home.showsReady, address)
    }
  }

  func testTakesStayOutOfABackup() throws {
    let folder = try XCTUnwrap(Place.takes?.folder)
    XCTAssertEqual(try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
  }

  func testTheAddress() {
    for (typed, address) in [
      ("https://your-mac.your-tailnet.ts.net", "https://your-mac.your-tailnet.ts.net"), (" your-mac.your-tailnet.ts.net/ ", "https://your-mac.your-tailnet.ts.net"), ("https://your-mac.your-tailnet.ts.net:8443/threads?a=1", "https://your-mac.your-tailnet.ts.net:8443"),
      ("http://localhost:4100", "http://localhost:4100"), ("http://your-mac.your-tailnet.ts.net", nil), ("http://192.168.1.4", nil), ("ftp://your-mac.your-tailnet.ts.net", nil), ("https://me:word@your-mac.your-tailnet.ts.net", nil), ("", nil), ("https://", nil),
    ] as [(String, String?)] { XCTAssertEqual(PhoneHub.address(typed)?.absoluteString, address, typed) }
  }
}
