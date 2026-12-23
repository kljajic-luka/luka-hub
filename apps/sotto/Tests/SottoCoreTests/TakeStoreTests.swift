import XCTest

@testable import SottoCore

final class TakeStoreTests: XCTestCase {
  private var folder: URL!

  override func setUp() {
    folder = FileManager.default.temporaryDirectory.appendingPathComponent("sotto-store-\(UUID().uuidString)")
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: folder)
  }

  func testATakeIsOnDiskBeforeAnythingElse() throws {
    let store = TakeStore(folder: folder)
    let record = try store.save(samples: [Float](repeating: 0.25, count: 16_000), mode: .held)
    XCTAssertEqual(record.outcome, .recorded)
    XCTAssertEqual(record.seconds, 1, accuracy: 0.001)
    let wav = try Data(contentsOf: folder.appendingPathComponent("\(record.id).wav"))
    XCTAssertEqual(wav.count, 44 + 32_000)
    XCTAssertEqual(String(decoding: wav.prefix(4), as: UTF8.self), "RIFF")
    XCTAssertEqual(store.recent().map(\.id), [record.id])
  }

  func testSavingFailsLoudlyWhenTheFolderCannotBeWritten() {
    let blocked = URL(fileURLWithPath: "/dev/null/sotto")
    XCTAssertThrowsError(try TakeStore(folder: blocked).save(samples: [0], mode: .held))
  }

  func testTheRecordKeepsTheOutcomeAndNewestComesFirst() throws {
    let store = TakeStore(folder: folder)
    var first = try store.save(samples: [0, 0], mode: .held, at: Date(timeIntervalSince1970: 1_000))
    let second = try store.save(samples: [0, 0], mode: .handsFree, at: Date(timeIntervalSince1970: 2_000))
    first.outcome = .landed
    first.text = "Run the tests."
    first.insertedBy = InsertMethod.accessibility.rawValue
    first.landMs = 420
    try store.update(first)
    let recent = store.recent()
    XCTAssertEqual(recent.map(\.id), [second.id, first.id])
    XCTAssertEqual(recent[1], first)
    XCTAssertEqual(store.recent(limit: 1).count, 1)
  }

  func testAfterSevenDaysTheAudioAndTheWordsGoAndTheNumbersStay() throws {
    let store = TakeStore(folder: folder)
    let now = Date()
    var old = try store.save(samples: [0], mode: .held, at: now.addingTimeInterval(-8 * 24 * 3600))
    old.outcome = .landed
    old.text = "Made-up words that must not outlive the week."
    old.kept = "A made-up rewrite a card kept for the list."
    old.error = "an error that quoted a word"
    old.app = "Notes"
    old.words = 8
    old.landMs = 420
    old.directions = 1
    old.runMs = 900
    try store.update(old)
    let fresh = try store.save(samples: [0], mode: .held, at: now.addingTimeInterval(-6 * 24 * 3600))
    XCTAssertEqual(store.prune(now: now), 1)
    XCTAssertFalse(store.hasAudio(old.id))
    XCTAssertTrue(store.hasAudio(fresh.id))
    let kept = try XCTUnwrap(store.record(old.id))
    XCTAssertNil(kept.text)
    XCTAssertNil(kept.kept, "what a card kept is words too")
    XCTAssertNil(kept.error)
    XCTAssertNil(kept.app)
    XCTAssertEqual(kept.numbersOnly, true)
    XCTAssertEqual([kept.words, kept.landMs, kept.directions, kept.runMs], [8, 420, 1, 900])
    XCTAssertEqual(kept.outcome, .landed)
    // Nothing of the words is left anywhere in the folder.
    for file in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) {
      let data = try Data(contentsOf: file)
      XCTAssertNil(String(data: data, encoding: .utf8).flatMap { $0.contains("Made-up words") || $0.contains("quoted a word") ? $0 : nil }, file.lastPathComponent)
    }
    XCTAssertEqual(store.prune(now: now), 0, "a second pass has nothing left to take")
  }

  func testAfterSixtyDaysTheRowGoesWhole() throws {
    let store = TakeStore(folder: folder)
    let now = Date()
    let ancient = try store.save(samples: [0], mode: .held, at: now.addingTimeInterval(-61 * 24 * 3600))
    let old = try store.save(samples: [0], mode: .held, at: now.addingTimeInterval(-20 * 24 * 3600))
    _ = store.prune(now: now)
    XCTAssertNil(store.record(ancient.id))
    XCTAssertNotNil(store.record(old.id))
    XCTAssertEqual(TakeStore.retention, 7 * 24 * 3600)
  }

  func testWavClampsLoudSamples() {
    let data = Wav.encode([2, -2, 0])
    XCTAssertEqual(data.count, 50)
    XCTAssertEqual(Array(data.suffix(6)), [0xFF, 0x7F, 0x01, 0x80, 0x00, 0x00])
  }
}
