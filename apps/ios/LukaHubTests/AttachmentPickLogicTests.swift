import AVFoundation
import XCTest
@testable import Luka_Hub

/// The native pickers' rules (iPhone audit F56 A, decisions D1 and D5).
final class AttachmentPickLogicTests: XCTestCase {
  func testSelectionLimitLeavesRoomForTheTwentyFileRule() {
    XCTAssertEqual(AttachmentPickLogic.selectionLimit(held: 0, pageLimit: nil), 20)
    XCTAssertEqual(AttachmentPickLogic.selectionLimit(held: 17, pageLimit: nil), 3)
    XCTAssertEqual(AttachmentPickLogic.selectionLimit(held: 0, pageLimit: 4), 4)
    XCTAssertEqual(AttachmentPickLogic.selectionLimit(held: 25, pageLimit: 5), 0)
    XCTAssertEqual(AttachmentPickLogic.selectionLimit(held: 0, pageLimit: -3), 0)
  }

  func testNamesNeverCarryAPath() {
    XCTAssertEqual(AttachmentPickLogic.safeName("/private/var/mobile/Containers/Data/report.pdf", fallback: "File"), "report.pdf")
    XCTAssertEqual(AttachmentPickLogic.safeName("..", fallback: "File"), "File")
    XCTAssertEqual(AttachmentPickLogic.safeName(nil, fallback: "Photo 1"), "Photo 1")
    XCTAssertEqual(AttachmentPickLogic.safeName("a\u{0}b\nc.txt", fallback: "File"), "abc.txt")
    let long = AttachmentPickLogic.safeName(String(repeating: "x", count: 300) + ".png", fallback: "File")
    XCTAssertLessThanOrEqual(long.count, 120)
    XCTAssertTrue(long.hasSuffix(".png"))
  }

  func testCameraSaysWhyOnce() {
    XCTAssertEqual(AttachmentPickLogic.cameraState(available: false, status: .authorized), .unavailable)
    XCTAssertEqual(AttachmentPickLogic.cameraState(available: true, status: .denied), .denied)
    XCTAssertEqual(AttachmentPickLogic.cameraState(available: true, status: .restricted), .denied)
    XCTAssertNil(AttachmentPickLogic.cameraState(available: true, status: .notDetermined))
    XCTAssertNil(AttachmentPickLogic.cameraState(available: true, status: .authorized))
  }

  @MainActor
  func testAPickedFileIsServedOnceByItsIdOnly() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("pick-test-\(UUID().uuidString)")
    let store = AttachmentPickStore(root: root)
    defer { try? FileManager.default.removeItem(at: root) }
    let entry = try XCTUnwrap(store.add(data: Data("hello".utf8), name: "a.txt", mime: "text/plain"))
    let url = try XCTUnwrap(entry["url"] as? String)
    XCTAssertTrue(url.hasPrefix("luka-pick://file/"))
    XCTAssertEqual(entry["sizeBytes"] as? Int, 5)
    XCTAssertEqual(entry["filename"] as? String, "a.txt")
    XCTAssertNil(entry["path"])
    XCTAssertEqual(store.waiting, 1)
  }
}
