import UIKit
import XCTest

/// Session 11b (ADR 0073 F01 B, F04 A, audit S07): reading a reply while it streams, with a real
/// finger. The QA hub replays a long Antigravity reply. Each phase keeps its screenshots in the
/// result bundle (`reading-<phase>-<NNN>`), so a run is also a frame-by-frame recording.
final class ReadingUITests: HubUITestCase {
  /// A finger resting on the text during a live reply stops following, and only Jump to latest resumes it.
  func testRestingFingerHoldsTheLineUntilJumpToLatest() {
    startReply("Explain the cache key")
    // Let the reply run past a screen while the thread follows it.
    record("follow", seconds: 10)
    // A short press, not a drag: before 11b only a moving finger stopped following.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.42)).press(forDuration: 0.3)
    // A tap on the page also lowers a keyboard that is still up, and that resize moves the end of
    // the reply once. Measure from after it: what counts is the output that keeps arriving.
    wait("the keyboard to go down", timeout: 5) { self.app.keyboards.count == 0 }
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    let pressed = rowHashes("reading-pressed")
    let frames = record("held", seconds: 6)
    let jump = app.webViews.buttons["Jump to latest"].firstMatch
    XCTAssertTrue(jump.waitForExistence(timeout: 5), "Jump to latest never offered the unread reply")
    let held = still(pressed, rowHashes("reading-held-end"))
    print("READING-PROOF held still=\(held) frames=\(frames)")
    XCTAssertGreaterThanOrEqual(held, 0.98, "the text under the finger moved while the reply kept coming")
    XCTAssertGreaterThanOrEqual(jump.frame.height, 44)
    jump.tap()
    record("resumed", seconds: 4)
    let resumed = still(pressed, rowHashes("reading-resumed-end"))
    print("READING-PROOF resumed still=\(resumed)")
    XCTAssertLessThan(resumed, 0.5, "Jump to latest did not take the thread back to the reply")

    // A long press selects a word while the reply follows: the selection stops following too.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.5)).press(forDuration: 1.2)
    let selecting = rowHashes("reading-selecting")
    record("selected", seconds: 4)
    let selected = still(selecting, rowHashes("reading-selected-end"))
    let menu = app.menuItems["Copy"].firstMatch.exists || app.buttons["Copy"].firstMatch.exists
    print("READING-PROOF selected still=\(selected) menu=\(menu)")
    XCTAssertGreaterThanOrEqual(selected, 0.98, "the selected words moved while the reply kept coming")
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

  /// One hash per screen row, left of the dock's column; nil for a flat row, which says nothing about position.
  private func rowHashes(_ name: String) -> [UInt32?] {
    let screenshot = XCUIScreen.main.screenshot()
    let attachment = XCTAttachment(screenshot: screenshot)
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    guard let image = screenshot.image.cgImage else { return [] }
    let w = image.width, h = image.height
    var pixels = [UInt8](repeating: 0, count: w * h * 4)
    pixels.withUnsafeMutableBytes { raw in
      let context = CGContext(data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      context?.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
    let cut = Int(Double(w) * 0.82) * 4
    return (0..<h).map { y in
      var hash: UInt32 = 2_166_136_261
      var flat = true
      let base = y * w * 4
      for x in 0..<cut {
        let v = pixels[base + x]
        if v != pixels[base + x % 4] { flat = false }
        hash = (hash ^ UInt32(v)) &* 16_777_619
      }
      return flat ? nil : hash
    }
  }

  /// The share of rows in the upper reading area (12 to 50% of the screen) that are pixel for pixel
  /// where they were: 1 when nothing moved. New words arrive below this area while reading, and a
  /// moved thread matches almost nothing, even when the reply repeats its sentences.
  private func still(_ a: [UInt32?], _ b: [UInt32?]) -> Double {
    guard a.count == b.count, a.count > 0 else { return 0 }
    var same = 0, total = 0
    for y in (a.count * 12 / 100)..<(a.count * 50 / 100) {
      guard let row = a[y] else { continue }
      total += 1
      if b[y] == row { same += 1 }
    }
    return total == 0 ? 0 : Double(same) / Double(total)
  }

  private func shot(_ name: String, keep: Bool) {
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    shot(name)
  }
}
