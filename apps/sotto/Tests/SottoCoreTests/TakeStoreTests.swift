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

  func testTakesOlderThanSevenDaysAreRemoved() throws {
    let store = TakeStore(folder: folder)
    let now = Date()
    let old = try store.save(samples: [0], mode: .held, at: now.addingTimeInterval(-8 * 24 * 3600))
    let fresh = try store.save(samples: [0], mode: .held, at: now.addingTimeInterval(-6 * 24 * 3600))
    XCTAssertEqual(store.prune(now: now), 1)
    XCTAssertEqual(store.recent().map(\.id), [fresh.id])
    XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appendingPathComponent("\(old.id).wav").path))
  }

  func testWavClampsLoudSamples() {
    let data = Wav.encode([2, -2, 0])
    XCTAssertEqual(data.count, 50)
    XCTAssertEqual(Array(data.suffix(6)), [0xFF, 0x7F, 0x01, 0x80, 0x00, 0x00])
  }
}
