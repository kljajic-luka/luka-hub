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
    // The sample's files belong to this thread; another thread's Files lists none (test05).
    openThread("Metronome click sound")
    openInspector()
    let grab = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: sheetTop - 22))
    grab.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)))
    wait("the sheet to reach full height") { self.sheetTop < self.screen.height * 0.2 }
    shot("sheet-inspector-large")

    // A file opens in its own full-height sheet, over the inspector.
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Files")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let report = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "click-sounds.md")).firstMatch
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

  /// Files stay in their thread, and the viewer keeps Delete under More (ADR 0075 F40, F71).
  func test05_filesStayInTheirThreadAndDeleteWaitsUnderMore() {
    launch()
    let filesCard = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Files")).firstMatch
    let sketch = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "waveform.svg")).firstMatch
    let any = { (label: String) in self.app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch }

    openThread("Lesson plan for week two")
    openInspector()
    filesCard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(pageText("No outputs recorded yet").waitForExistence(timeout: 10), "Files did not open")
    XCTAssertFalse(sketch.exists, "another thread's file is listed")
    shot("files-scope-other-thread")
    app.buttons["Close inspector"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the inspector to close") { !self.sheetProbe.exists }

    openThread("Metronome click sound")
    openInspector()
    filesCard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(sketch.waitForExistence(timeout: 10), "its own thread lists the sketch")
    shot("files-scope-own-thread")
    sketch.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5)).tap()
    wait("the viewer to take the sheet") { self.sheetValues()?.id == "output" }
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    XCTAssertTrue(pageText("waveform.svg · Image · Claude").exists, "the subtitle names file, kind and engine")
    let close = app.buttons["Close preview"].firstMatch
    XCTAssertTrue(close.exists)
    let closeAt = close.frame
    XCTAssertFalse(any("Delete waveform.svg").exists, "Delete is not beside Close")
    shot("viewer-header")

    // aria-haspopup makes it a pop-up button to XCUITest, not a Button.
    any("More for waveform.svg").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let delete = any("Delete waveform.svg…")
    XCTAssertTrue(delete.waitForExistence(timeout: 5), "More lists Delete")
    XCTAssertTrue(any("Show full path").exists, "More offers the full path")
    shot("viewer-more")
    // In the sheet's web view, WebKit reports a menu row's frame with the right corner but about
    // twice its height, so its middle lies below the menu: tap near the row's top instead.
    let row = CGVector(dx: 0.2, dy: 0.25)
    any("Show full path").coordinate(withNormalizedOffset: row).tap()
    XCTAssertTrue(pageText(".hub/runs/qa-run-click-1/outputs/waveform.svg").waitForExistence(timeout: 5), "the full path shows on demand")
    XCTAssertEqual(close.frame, closeAt, "Close moved")
    shot("viewer-path")
    any("More for waveform.svg").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(delete.waitForExistence(timeout: 5), "More lists Delete again")
    delete.coordinate(withNormalizedOffset: row).tap()
    if !pageText("Delete waveform.svg?").waitForExistence(timeout: 5) {
      shot("failure-viewer-confirm")
      print(app.debugDescription)
      return XCTFail("Delete asks about the exact file")
    }
    XCTAssertEqual(close.frame, closeAt, "Close moved")
    let cancel = app.buttons["Cancel"].firstMatch
    XCTAssertGreaterThanOrEqual(cancel.frame.height, 44, "Cancel is a 44 pt target")
    XCTAssertGreaterThan(cancel.frame.minY, app.windows.firstMatch.frame.height * 0.7, "the question sits at the bottom, away from Close")
    shot("viewer-confirm")
    cancel.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the question to go") { !self.pageText("Delete waveform.svg?").exists }
    XCTAssertTrue(close.exists, "the viewer stays after Cancel")
    XCTAssertEqual(close.frame, closeAt, "Close moved")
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
