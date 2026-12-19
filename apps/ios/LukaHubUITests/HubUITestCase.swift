import UIKit
import XCTest

/// Shared plumbing for the simulator checks (ADR 0048 F4/F5). `ops/qa/iphone-sim.mjs` boots a
/// throwaway QA hub, builds the app, and passes the hub's address and its sample threads in
/// the environment (`TEST_RUNNER_QA_*`). Nothing here talks to a real hub.
class HubUITestCase: XCTestCase {
  var app: XCUIApplication!

  private let env = ProcessInfo.processInfo.environment
  var hubURL: String { env["QA_HUB_URL"] ?? "" }
  /// Sample thread ids by title, e.g. "Release checklist".
  var threads: [String: String] {
    var out: [String: String] = [:]
    for pair in (env["QA_THREADS"] ?? "").split(separator: "|") {
      let parts = pair.split(separator: "=", maxSplits: 1).map(String.init)
      if parts.count == 2 { out[parts[0]] = parts[1] }
    }
    return out
  }

  override func setUpWithError() throws {
    continueAfterFailure = false
    try XCTSkipIf(hubURL.isEmpty, "Run through `node ops/qa/iphone-sim.mjs`: it supplies the QA hub.")
    // A test that turned the device must not leave the next one in landscape.
    XCUIDevice.shared.orientation = .portrait
  }

  override func tearDownWithError() throws {
    XCUIDevice.shared.orientation = .portrait
  }

  /// Launches against the QA hub. Launch arguments land in the app's defaults for this run only.
  /// `calmChoice: false` stores no Calm UI choice at all, like a fresh install (Calm since slice 21).
  func launch(_ extra: [String] = [], calmChoice: Bool = true, at url: String? = nil) {
    app = XCUIApplication()
    // A real iPhone keeps its own Calm UI choice between runs; a test gets the legacy page unless it asks.
    let calm = !calmChoice || extra.contains("-calmUi") ? [] : ["-calmUi", "NO"]
    app.launchArguments = ["-hubURL", url ?? hubURL, "-composerProbe", "YES"] + calm + extra
    app.launch()
    XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 30), "the hub page never appeared")
  }

  /// Opens a sample thread the way Luka does: the drawer, then the thread's row.
  func openThread(_ title: String, clear: Bool = true, file: StaticString = #filePath, line: UInt = #line) {
    let drawer = app.webViews.buttons["Open projects and threads"]
    XCTAssertTrue(drawer.waitForExistence(timeout: 20), "no drawer button", file: file, line: line)
    drawer.tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", ": \(title)")).firstMatch
    if !row.waitForExistence(timeout: 10) {
      shot("failure-open-thread")
      print(app.debugDescription)
      return XCTFail("no row for \(title) in the drawer", file: file, line: line)
    }
    // After other tests the list is longer, and its end lies under the drawer's footer.
    for _ in 0..<4 where row.frame.maxY > app.frame.height - 90 {
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.75))
      from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -260)))
      RunLoop.current.run(until: Date().addingTimeInterval(0.5))
    }
    row.tap()
    if !field.waitForExistence(timeout: 20) {
      shot("failure-open-thread")
      print(app.debugDescription)
      return XCTFail("the composer never appeared for \(title)", file: file, line: line)
    }
    if clear { clearField() }
  }

  /// Empties the field: an earlier test's draft comes back with the thread, as it should.
  func clearField() {
    RunLoop.current.run(until: Date().addingTimeInterval(0.6))
    let count = fieldText.count
    guard count > 0 else { return }
    // The caret has to be at the end: tap past the last character.
    field.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.92)).tap()
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: count + 2))
    wait("the field to clear") { self.fieldText.isEmpty }
  }

  var field: XCUIElement { app.textViews["composer-field"] }
  var plus: XCUIElement { app.buttons["composer-plus"] }
  var mic: XCUIElement { app.buttons["composer-mic"] }
  var send: XCUIElement { app.buttons["composer-send"] }
  var probe: XCUIElement { app.staticTexts["composer-probe"] }

  var fieldText: String { (field.value as? String) ?? "" }

  /// Text anywhere in the page (the thread is web content).
  func pageText(_ text: String) -> XCUIElement {
    app.webViews.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
  }

  func wait(_ what: String, timeout: TimeInterval = 10, _ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) {
    let end = Date().addingTimeInterval(timeout)
    while Date() < end {
      if condition() { return }
      RunLoop.current.run(until: Date().addingTimeInterval(0.1))
    }
    shot("failure-wait")
    XCTFail("timed out waiting for \(what)", file: file, line: line)
  }

  /// "gap=0.0 h=58.0" from the app's probe: the distance between the bar's top edge and the
  /// room the page left for it, and the height the page was given.
  func probeValues() -> (gap: Double, height: Double)? {
    let parts = probe.label.split(separator: " ")
    guard parts.count == 2,
          let gap = Double(parts[0].replacingOccurrences(of: "gap=", with: "")),
          let height = Double(parts[1].replacingOccurrences(of: "h=", with: "")) else { return nil }
    return (gap, height)
  }

  /// Saves a screenshot next to the run's other proof (`QA_SHOTS_DIR`, a folder on the Mac).
  func shot(_ name: String) {
    guard let dir = env["QA_SHOTS_DIR"], !dir.isEmpty else { return }
    var data = XCUIScreen.main.screenshot().pngRepresentation
    // A landscape capture is stored in the portrait frame with an orientation flag that most
    // viewers ignore: draw it upright once, so the picture reads as the screen did.
    if let image = UIImage(data: data), image.imageOrientation != .up {
      let format = UIGraphicsImageRendererFormat()
      format.scale = image.scale
      data = UIGraphicsImageRenderer(size: image.size, format: format).pngData { _ in image.draw(at: .zero) }
    }
    try? data.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
  }
}
