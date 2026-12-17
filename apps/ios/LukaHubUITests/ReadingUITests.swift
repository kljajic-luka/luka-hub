import UIKit
import XCTest

/// Session 11b (ADR 0073 F01 B, F04 A, audit S07): reading a reply while it streams, with a real
/// finger. The QA hub replays a long Antigravity reply. Each phase keeps its screenshots in the
/// result bundle (`reading-<phase>-<NNN>`), so a run is also a frame-by-frame recording.
final class ReadingUITests: HubUITestCase {
  /// A finger resting on the text during a live reply stops following, and only Jump to latest resumes it.
  func testRestingFingerHoldsTheLineUntilJumpToLatest() {
    startReply("Explain the cache key")
    // Let the reply run past a couple of screens while the thread follows it.
    record("follow", seconds: 6)
    let before = band()
    // A short press, not a drag: before 11b only a moving finger stopped following.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.42)).press(forDuration: 0.3)
    let frames = record("held", seconds: 6)
    let jump = app.webViews.buttons["Jump to latest"].firstMatch
    XCTAssertTrue(jump.waitForExistence(timeout: 5), "Jump to latest never offered the unread reply")
    let held = band()
    print("READING-PROOF held band unchanged=\(before == held) frames=\(frames)")
    XCTAssertEqual(before, held, "the text under the finger moved while the reply kept coming")
    XCTAssertGreaterThanOrEqual(jump.frame.height, 44)
    jump.tap()
    record("resumed", seconds: 4)
    XCTAssertNotEqual(held, band(), "Jump to latest did not take the thread back to the reply")
    stopReply()
  }

  /// Complete words only, no partial code label, and the last fragment after the stream ends.
  /// Needs the hub to replay the reading fixture (`writeReadingStream`).
  func testStreamedWordsCodeLabelAndLastFragment() {
    startReply("Show the cache step")
    var labels: [String] = []
    let end = Date().addingTimeInterval(90)
    var n = 0
    while Date() < end {
      for label in ["y", "ya", "yam", "yaml"] where app.webViews.staticTexts[label].exists && labels.last != label {
        labels.append(label)
      }
      shot(String(format: "reading-words-%03d", n), keep: true)
      n += 1
      if send.label == "Send message" { break }
    }
    record("finished", seconds: 2)
    print("READING-PROOF labels=\(labels) frames=\(n)")
    XCTAssertEqual(labels.filter { $0 != "yaml" }, [], "a partial code language label showed")
    XCTAssertTrue(pageText("at the end of the stream").waitForExistence(timeout: 5), "the last fragment never arrived")
  }

  // MARK: - Helpers

  private func startReply(_ text: String) {
    launch()
    openThread("Onboarding copy for the first lesson")
    plus.tap()
    let agent = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Agent")).firstMatch
    XCTAssertTrue(agent.waitForExistence(timeout: 5))
    agent.tap()
    let agy = app.buttons["Antigravity"]
    XCTAssertTrue(agy.waitForExistence(timeout: 5))
    agy.tap()
    field.tap()
    field.typeText(text + "\n")
    wait("the run to start", timeout: 20) { self.send.label == "Stop generation" }
  }

  private func stopReply() {
    if send.label == "Stop generation" { send.tap() }
  }

  /// Screenshots as fast as the device gives them for `seconds`; returns how many.
  @discardableResult
  private func record(_ phase: String, seconds: TimeInterval) -> Int {
    let end = Date().addingTimeInterval(seconds)
    var n = 0
    while Date() < end {
      shot(String(format: "reading-\(phase)-%03d", n), keep: true)
      n += 1
    }
    return n
  }

  /// The reading band of the screen, 25 to 60% of its height, as raw pixels: equal means unmoved.
  private func band() -> Data {
    guard let image = XCUIScreen.main.screenshot().image.cgImage else { return Data() }
    let top = Int(Double(image.height) * 0.25)
    let rect = CGRect(x: 0, y: top, width: image.width, height: Int(Double(image.height) * 0.35))
    guard let crop = image.cropping(to: rect), let data = crop.dataProvider?.data else { return Data() }
    return data as Data
  }

  private func shot(_ name: String, keep: Bool) {
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    shot(name)
  }
}
