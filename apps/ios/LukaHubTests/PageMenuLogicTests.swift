import XCTest
@testable import Luka_Hub

final class PageMenuLogicTests: XCTestCase {
  private func row(_ id: String, _ title: String, enabled: Bool = true, checked: Bool = false) -> [String: Any] {
    ["id": id, "title": title, "enabled": enabled, "checked": checked, "separator": false]
  }

  func testAFirstRowThatCannotBeChosenIsTheTitle() {
    let menu = PageMenuLogic.parse([row("0", "Send and continue on", enabled: false), row("1", "Codex · 42% left"), row("2", "Antigravity")])
    XCTAssertEqual(menu.title, "Send and continue on")
    XCTAssertEqual(menu.items, [
      PageMenuItem(id: "1", title: "Codex · 42% left", enabled: true, checked: false),
      PageMenuItem(id: "2", title: "Antigravity", enabled: true, checked: false)
    ])
  }

  func testALaterDisabledRowStaysARow() {
    let menu = PageMenuLogic.parse([row("0", "Claude", checked: true), row("1", "Codex", enabled: false)])
    XCTAssertEqual(menu.title, "")
    XCTAssertEqual(menu.items, [
      PageMenuItem(id: "0", title: "Claude", enabled: true, checked: true),
      PageMenuItem(id: "1", title: "Codex", enabled: false, checked: false)
    ])
  }

  func testSeparatorsSubmenusAndBrokenRowsAreLeftOut() {
    let menu = PageMenuLogic.parse([
      ["id": "0", "title": "", "separator": true],
      ["id": "1", "title": "More", "enabled": true, "items": [row("1.0", "Nested")]],
      ["title": "No id"],
      ["id": "3", "title": ""],
      row("4", "Kept")
    ])
    XCTAssertEqual(menu.items, [PageMenuItem(id: "4", title: "Kept", enabled: true, checked: false)])
  }

  func testTheMenuDropsFromTheControlsBox() {
    let bounds = CGRect(x: 0, y: 0, width: 390, height: 844)
    XCTAssertEqual(PageMenuLogic.anchor(["x": 330.5, "y": 700, "w": 44, "h": 44], in: bounds), CGRect(x: 330.5, y: 700, width: 44, height: 44))
    XCTAssertNil(PageMenuLogic.anchor(["x": 330, "y": 700, "w": 0, "h": 44], in: bounds))
    XCTAssertNil(PageMenuLogic.anchor(["x": 330, "y": 2000, "w": 44, "h": 44], in: bounds), "a control that scrolled away")
    XCTAssertNil(PageMenuLogic.anchor(["x": "330", "y": 700], in: bounds))
    XCTAssertNil(PageMenuLogic.anchor(nil, in: bounds))
  }

  func testTheAnswerIsOneSafeCall() {
    XCTAssertEqual(PageMenuLogic.answer(id: 7, choice: "1"), "window.__lukaContextMenu && window.__lukaContextMenu(7, \"1\")")
    XCTAssertEqual(PageMenuLogic.answer(id: 7, choice: nil), "window.__lukaContextMenu && window.__lukaContextMenu(7, null)")
    // An id is the page's own, but it is still written as a string, never as code.
    XCTAssertEqual(PageMenuLogic.answer(id: 7, choice: "\");alert(1);(\""), "window.__lukaContextMenu && window.__lukaContextMenu(7, \"\\\");alert(1);(\\\"\")")
  }
}
