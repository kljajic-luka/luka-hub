import XCTest

/// Native sheets that show the page's inspector and file previews (ADR 0048 F5).
final class SheetUITests: HubUITestCase {
  var sheetProbe: XCUIElement { app.staticTexts["sheet-probe"] }

  func sheetValues() -> (id: String, detent: String, paint: Double)? {
    guard sheetProbe.exists else { return nil }
    var out: [String: String] = [:]
    for part in sheetProbe.label.split(separator: " ") {
      let kv = part.split(separator: "=", maxSplits: 1).map(String.init)
      if kv.count == 2 { out[kv[0]] = kv[1] }
    }
    guard let id = out["sheet"], let detent = out["detent"], let paint = Double(out["paint"] ?? "") else { return nil }
    return (id, detent, paint)
  }

  private func openInspector() {
    app.webViews.buttons["Open inspector"].firstMatch.tap()
    XCTAssertTrue(app.buttons["Close inspector"].waitForExistence(timeout: 10), "the inspector never appeared")
    // The inspector remembers a drill-in per project: go back to the overview.
    let back = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Session")).firstMatch
    if !app.staticTexts["Session"].exists, back.exists { back.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    XCTAssertTrue(app.staticTexts["Session"].waitForExistence(timeout: 10), "the Session overview never appeared")
    wait("the sheet to report its paint") { self.sheetValues()?.id == "inspector" }
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
  }

  private var sheetTop: CGFloat { app.staticTexts["Session"].frame.minY }
  private var screen: CGRect { app.windows.firstMatch.frame }

  func test01_inspectorOpensAtHalfHeightAndTheThreadStaysUsable() {
    launch()
    openThread("Onboarding copy for the first lesson")
    openInspector()
    let v = sheetValues()!
    XCTAssertEqual(v.detent, "medium")
    XCTAssertLessThan(v.paint, 200, "the sheet's content took \(v.paint) ms to paint")
    XCTAssertGreaterThan(sheetTop, screen.height * 0.4, "the sheet should start at half height")
    print("F5-PROOF inspector detent=\(v.detent) paint=\(Int(v.paint))ms top=\(Int(sheetTop))/\(Int(screen.height))")
    shot("sheet-inspector-medium")

    // The thread behind is live: open the drawer and switch thread with the sheet still up.
    app.webViews.buttons["Open projects and threads"].tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", ": Lesson plan for week two")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10), "the page behind the sheet took no touch")
    row.tap()
    XCTAssertTrue(app.webViews.buttons["Lesson plan for week two"].waitForExistence(timeout: 10), "the thread behind the sheet did not change")
    XCTAssertTrue(app.staticTexts["Session"].exists, "the sheet should still be up")
    shot("sheet-thread-switched-behind")
  }

  func test02_swipeDownClosesItAndThePageKnows() {
    launch()
    openThread("Onboarding copy for the first lesson")
    openInspector()
    let grab = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: sheetTop - 22))
    grab.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.99)))
    wait("the sheet to go") { !self.sheetProbe.exists }
    shot("sheet-after-swipe-down")
    wait("the page to hear and unmount the inspector") { !self.app.staticTexts["Session"].exists }
    // Had the page not heard, it would still think the inspector is open and this tap would do nothing.
    openInspector()
    // The content's own close button closes the native sheet.
    app.buttons["Close inspector"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the sheet to close from the page") { !self.sheetProbe.exists }
  }

  func test03_dragUpGoesFullHeightAndFilesOpenLarge() {
    launch()
    openThread("Onboarding copy for the first lesson")
    openInspector()
    let grab = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: sheetTop - 22))
    grab.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)))
    wait("the sheet to reach full height") { self.sheetTop < self.screen.height * 0.2 }
    shot("sheet-inspector-large")

    // A file opens in its own full-height sheet, over the inspector.
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Files")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let report = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Click sound comparison")).firstMatch
    XCTAssertTrue(report.waitForExistence(timeout: 10))
    shot("sheet-files")
    report.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5)).tap()
    wait("the file preview to take the sheet") { self.sheetValues()?.id == "output" }
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    let v = sheetValues()!
    XCTAssertEqual(v.detent, "large")
    XCTAssertLessThan(v.paint, 200)
    print("F5-PROOF file preview detent=\(v.detent) paint=\(Int(v.paint))ms")
    shot("sheet-file-preview")
  }

  /// The way back, and what an older app does: the page draws its own bottom sheet.
  func test04_thePageKeepsItsOwnSheetWhenNativeSheetsAreOff() {
    launch(["-webSheets", "YES"])
    openThread("Onboarding copy for the first lesson")
    app.webViews.buttons["Open inspector"].firstMatch.tap()
    RunLoop.current.run(until: Date().addingTimeInterval(1.5))
    shot("web-sheet-inspector")
    XCTAssertTrue(app.webViews.buttons["Close inspector"].waitForExistence(timeout: 10), "the page's own sheet is missing")
    XCTAssertFalse(sheetProbe.exists, "no native sheet may appear")
    shot("web-sheet-inspector")
  }
}
