import XCTest
@testable import Luka_Hub

final class CalmNavigationTests: XCTestCase {
  func testBridgeWireTypes() {
    XCTAssertEqual(CalmCommand("sheet", ["open": false]), .close)
    for id in ["projects", "inbox", "file", "review-file", "output", "project", "inspector", "brief", "reply"] {
      let large = !["inspector", "project", "reply"].contains(id)
      XCTAssertEqual(CalmCommand("sheet", ["open": true, "id": id, "detent": large ? "large" : "medium", "retarget": false]),
                     .open(id: id, large: large, retarget: false))
      XCTAssertEqual(CalmCommand("sheetPainted", ["id": id, "ms": 15]), .painted(id: id, ms: 15))
    }
    XCTAssertEqual(CalmCommand("calmBack", ["enabled": true, "revision": 1.0]), .back(enabled: true, revision: 1))
    XCTAssertNil(CalmCommand("calmBack", ["enabled": true, "revision": true]))
    XCTAssertNil(CalmCommand("calmBack", ["enabled": true, "revision": 1.5]))
    XCTAssertNil(CalmCommand("sheet", ["open": 0]))
    XCTAssertNil(CalmCommand("sheet", ["open": true, "id": "projects", "detent": "small", "retarget": true]))
    XCTAssertNil(CalmCommand("sheetPainted", ["id": "inbox", "ms": Double.nan]))
  }

  func testBackCommitsOnceAndNeverNavigatesForShortOrVerticalDrags() {
    var back = CalmBack()
    XCTAssertFalse(back.begin())
    back.update(enabled: true, revision: 1)
    for (x, y) in [(12, 0), (-190, 0), (160, 190)] {
      XCTAssertTrue(back.begin())
      XCTAssertNil(back.finish(x: Double(x), y: Double(y), width: 390))
    }
    XCTAssertTrue(back.begin())
    XCTAssertEqual(back.finish(x: 150, y: 3, width: 390), 1)
    XCTAssertNil(back.finish(x: 150, y: 3, width: 390))
    XCTAssertFalse(back.begin())
  }

  func testDisableReplacementInterruptionAndDocumentReset() {
    var back = CalmBack()
    back.update(enabled: true, revision: 1)
    XCTAssertTrue(back.begin())
    back.update(enabled: true, revision: 2)
    XCTAssertNil(back.finish(x: 240, y: 0, width: 390))
    back.update(enabled: false, revision: 1)
    XCTAssertTrue(back.begin())
    back.cancel()
    XCTAssertNil(back.finish(x: 240, y: 0, width: 390))
    XCTAssertTrue(back.begin())
    back.update(enabled: false, revision: 2)
    XCTAssertNil(back.finish(x: 240, y: 0, width: 390))
    back.update(enabled: true, revision: 2)
    XCTAssertFalse(back.begin())
    back = CalmBack()
    back.update(enabled: true, revision: 1)
    XCTAssertTrue(back.begin())
  }

  func testRetargetAndLateResize() {
    var sheet = SheetSession()
    sheet.open("inspector", large: false, retarget: true)
    let first = sheet.generation
    XCTAssertFalse(sheet.resize(large: false, generation: first))
    XCTAssertTrue(sheet.resize(large: true, generation: first))
    sheet.open("inspector", large: false, retarget: false)
    XCTAssertTrue(sheet.large)
    sheet.open("file", large: true, retarget: true)
    XCTAssertFalse(sheet.resize(large: false, generation: first))
    sheet.userClosed(generation: first)
    XCTAssertEqual(sheet.id, "file")
    sheet.open("inspector", large: true, retarget: true)
    XCTAssertTrue(sheet.large)
  }

  func testOnlyCompletedCurrentUserDismissalIsReported() {
    var sheet = SheetSession()
    sheet.open("projects", large: true, retarget: true)
    XCTAssertNil(sheet.didDismiss())
    XCTAssertEqual(sheet.id, "projects")
    sheet.userClosed(generation: sheet.generation)
    XCTAssertEqual(sheet.didDismiss(), "projects")
    XCTAssertNil(sheet.didDismiss())
    sheet.open("inbox", large: true, retarget: true)
    sheet.userClosed(generation: sheet.generation)
    sheet.close()
    XCTAssertNil(sheet.didDismiss())
    sheet.open("inbox", large: true, retarget: true)
    sheet.userClosed(generation: sheet.generation)
    sheet.open("inbox", large: false, retarget: true)
    XCTAssertNil(sheet.didDismiss())
    XCTAssertEqual(sheet.id, "inbox")
    XCTAssertFalse(sheet.large)
  }
}
