import XCTest

/// iPhone audit session 17 (ADR 0075 F68, ADR 0073 F70 A, M11): the page's own words follow the
/// iPhone's text size, and a theme change never shows a blank or half-drawn frame. Run with
/// `node ops/qa/iphone-sim.mjs --themes`: the host changes Dynamic Type and the appearance, and
/// records the screen, when a test asks through `QA_CONTROL_URL`. Every test puts the text size
/// and the appearance back.
final class AppearanceUITests: HubUITestCase {
  private var controlURL: String { ProcessInfo.processInfo.environment["QA_CONTROL_URL"] ?? "" }
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

  /// The sizes swept, by their short name and `simctl ui content_size` name.
  private static let sizes: [(String, String)] = [
    ("l", "large"), ("xl", "extra-large"), ("ax3", "accessibility-extra-large"), ("ax5", "accessibility-extra-extra-extra-large")
  ]

  @discardableResult
  private func control(_ action: String, timeout: TimeInterval = 20) -> Bool {
    guard let url = URL(string: "\(controlURL)/\(action)") else { return false }
    var ok = false
    let done = expectation(description: action)
    var request = URLRequest(url: url)
    request.timeoutInterval = timeout
    URLSession.shared.dataTask(with: request) { _, response, _ in
      ok = (response as? HTTPURLResponse)?.statusCode == 200
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: timeout + 2)
    return ok
  }

  override func setUpWithError() throws {
    try super.setUpWithError()
    try XCTSkipIf(controlURL.isEmpty || ProcessInfo.processInfo.environment["QA_THEMES"] != "1", "Use --themes")
  }

  override func tearDownWithError() throws {
    control("record-stop")
    control("size-large")
    try super.tearDownWithError()
  }

  private func button(_ label: String) -> XCUIElement { app.webViews.buttons[label].firstMatch }

  /// The message bar's own gesture: a drag down on it puts the keyboard away.
  private func putKeyboardAway() {
    guard app.keyboards.firstMatch.exists else { return }
    let bar = app.otherElements["composer-bar"]
    bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
      .press(forDuration: 0.05, thenDragTo: bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 2.5)))
    wait("the keyboard to go") { !self.app.keyboards.firstMatch.exists }
    idle(0.5)
  }
  private var dark: Bool { ProcessInfo.processInfo.environment["QA_APPEARANCE"] == "dark" }

  private func openSample(_ title: String) {
    // A tap can land on the next row while the long list settles: check the thread's title in
    // its header and try once more.
    for attempt in 0..<2 {
      openSampleOnce(title)
      let header = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", String(title.prefix(12)))).firstMatch
      if header.exists || attempt == 1 { return }
    }
  }

  private func openSampleOnce(_ title: String) {
    let projects = app.buttons["nav-projects"]
    XCTAssertTrue(projects.waitForExistence(timeout: 20), "the app's bar never appeared")
    projects.tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    if !row.waitForExistence(timeout: 10) {
      shot("failure-appearance-open")
      return XCTFail("no row for \(title) on Projects")
    }
    // At the largest sizes the list is several screens long: scroll until the row is in reach.
    for _ in 0..<12 where !row.isHittable || row.frame.maxY > app.frame.height - 140 || row.frame.minY < 120 {
      let down = row.frame.minY < 120
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? 0.3 : 0.7))
      from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: down ? 240 : -240)))
      idle(0.5)
    }
    idle(0.6)
    row.tap()
    if !field.waitForExistence(timeout: 20) {
      shot("failure-appearance-open-\(title.prefix(12))")
      XCTFail("the thread's message bar never appeared")
    }
    idle(1.2)
  }

  /// Every page button on screen: the shortest height and how many stick out of the window.
  private func pageButtons() -> (min: CGFloat, outside: Int, count: Int) {
    let window = app.windows.firstMatch.frame
    var shortest = CGFloat.greatestFiniteMagnitude
    var outside = 0
    var count = 0
    for b in app.webViews.buttons.allElementsBoundByIndex {
      let f = b.frame
      guard f.height > 1, f.width > 1, f.maxY > window.minY + 40, f.minY < window.maxY - 40, !b.label.isEmpty else { continue }
      count += 1
      shortest = min(shortest, f.height)
      if f.minX < window.minX - 1 || f.maxX > window.maxX + 1 { outside += 1 }
    }
    return (count == 0 ? 0 : shortest, outside, count)
  }

  /// What the reader sees over the message bar (F68): the edge's controls (Soot, the status, the
  /// project and the engine) end at or above the bar's top, and no two page controls a finger
  /// can reach draw over each other.
  /// Overlaps are asserted on Home only: in a thread a capped card and the edge scroll inside
  /// themselves, and XCUITest reports a control's whole frame, not the part its box shows (WebKit
  /// exposes no scroll views to cut it with), so there they are printed and pictured; the
  /// clip-aware check is `ops/qa/scripts/type-scale.mjs --app`.
  private func layout(_ size: String, _ place: String, file: StaticString = #filePath, line: UInt = #line) {
    // The edge's controls, of any element type (on Home the project and engine menus are not
    // reported as buttons).
    let bar = app.otherElements["composer-bar"]
    if let geometry = readCardLayout(), bar.exists {
      // A scrollable edge's accessibility children can extend past its visible bounds. Use
      // the WebKit boxes when this test has the layout probe, and compare to the native bar.
      let under = app.webViews.firstMatch.frame.minY + geometry.footerBottom - bar.frame.minY
      print(String(format: "TYPE-PROOF layout size=%@ place=%@ footerUnderBar=%.1f hold=%.1f edge=%.1f",
                   size, place, under, geometry.holdHeight, geometry.edge?.height ?? 0))
      if under > 1 { shot("failure-layout-\(size)-\(place)") }
      XCTAssertLessThanOrEqual(under, 1, "\(size) \(place): the footer ends under the message bar's top", file: file, line: line)
      return
    }
    let starts = ["Project:", "Agent:", "Soot", "Needs you"]
    let isEdge = { (l: String) in starts.contains { l.hasPrefix($0) } }
    let edgeWords = NSPredicate(format: starts.map { "label BEGINSWITH '\($0)'" }.joined(separator: " OR "))
    let edge = app.webViews.descendants(matching: .any).matching(edgeWords).allElementsBoundByIndex.filter { $0.frame.height > 1 }
    var under: CGFloat = -.greatestFiniteMagnitude
    var parts: [String] = []
    if bar.exists {
      // The edge stacks from the bottom, so a control scrolled out of it keeps a frame above, not
      // below: any frame below the bar's top is drawn under the glass.
      for b in edge { under = max(under, b.frame.maxY - bar.frame.minY) }
      parts = edge.map { String(format: "%@ y%.0f-%.0f", String($0.label.prefix(12)), $0.frame.minY, $0.frame.maxY) }
    }
    // The header sits over the page's scrolling content: a row scrolled under it is hidden there,
    // not drawn over it. Header controls are left out and the rest are cut at the header's bottom.
    // Hittability tells a row scrolled out of Home's story room from one on screen. In a thread a
    // control half folded into a scrolling card has no valid hit point and XCTest fails on asking,
    // so there (overlaps are only printed) every control in the window counts.
    let window = app.windows.firstMatch.frame
    let buttons = app.webViews.buttons.allElementsBoundByIndex.filter {
      $0.frame.height > 1 && !$0.label.isEmpty && $0.frame.intersects(window) && (!place.hasPrefix("home") || $0.isHittable)
    }
    let inHeader = { (l: String) in l == "Settings" || l.hasPrefix("Back") || l.hasSuffix("Thread menu") || l == "Open projects and threads" }
    let headerBottom = buttons.filter { inHeader($0.label) }.map(\.frame.maxY).max() ?? 0
    let shown: [(label: String, frame: CGRect)] = buttons.compactMap { b in
      guard !inHeader(b.label) else { return nil }
      let f = b.frame.intersection(CGRect(x: -1e4, y: headerBottom, width: 2e4, height: 2e4))
      return f.isNull || f.height < 2 ? nil : (b.label, f)
    }
    let centre = { (r: CGRect) in CGPoint(x: r.midX, y: r.midY) }
    var overlaps: [String] = []
    for (i, a) in shown.enumerated() {
      for b in shown[(i + 1)...] {
        let x = a.frame.intersection(b.frame)
        if !x.isNull, x.width > 2, x.height > 2, !a.frame.contains(b.frame), !b.frame.contains(a.frame),
           a.frame.contains(centre(b.frame)) || b.frame.contains(centre(a.frame)) {
          overlaps.append("\(a.label.prefix(24)) × \(b.label.prefix(24))")
        }
      }
    }
    // A row a finger can reach (so not scrolled out of its box) over the middle of the project or
    // engine menu: the row is drawn over it and takes its taps. A row's frame ignores the box
    // that clips it, so a row half out of its box may only graze the menu's edge; that is not it.
    for b in shown where !isEdge(b.label) {
      for e in edge where b.frame.contains(centre(e.frame)) {
        overlaps.append("\(b.label.prefix(24)) × \(e.label.prefix(24))")
      }
    }
    print(String(format: "TYPE-PROOF layout size=%@ place=%@ edgeUnderBar=%.0f edge=%d overlaps=%d", size, place, under, edge.count, overlaps.count) + (overlaps.isEmpty ? "" : " " + overlaps.joined(separator: "; ")))
    if under > 1 || !overlaps.isEmpty { shot("failure-layout-\(size)-\(place)") }
    if under > 1 { print("TYPE-PROOF layout-edge bar=\(Int(bar.frame.minY)) " + parts.joined(separator: "; ")) }
    XCTAssertLessThanOrEqual(under, 1, "\(size) \(place): the edge ends under the message bar's top", file: file, line: line)
    if place.hasPrefix("home") {
      XCTAssertTrue(overlaps.isEmpty, "\(size) \(place): controls draw over each other: \(overlaps)", file: file, line: line)
    }
  }

  /// VoiceOver reads in the accessibility tree's order. At the accessibility sizes, where rows wrap
  /// and stack, it must still read the thread top to bottom: its title, the plan, the hold, then the
  /// edge above the bar.
  private func readingOrder(_ size: String, file: StaticString = #filePath, line: UInt = #line) {
    // One snapshot of the app's tree (the page's elements are inside it), its labels in the order
    // VoiceOver walks them.
    var labels: [String] = []
    func walk(_ e: XCUIElementSnapshot) {
      if !e.label.isEmpty { labels.append(e.label) }
      e.children.forEach(walk)
    }
    guard let root = try? app.snapshot() else {
      return XCTFail("\(size): no accessibility tree for the page", file: file, line: line)
    }
    walk(root)
    let marks = ["Lesson plan for week two", "Week two of the beginner lessons", "is not set up", "Project: Rhythm"]
    let at = marks.map { m in labels.firstIndex { $0.contains(m) } }
    print("TYPE-PROOF reading-order size=\(size) labels=\(labels.count) " + zip(marks, at).map { "\($0.0.prefix(14))=\($0.1 ?? -1)" }.joined(separator: " "))
    let found = at.compactMap { $0 }
    XCTAssertEqual(found.count, marks.count, "\(size): not every mark is in the accessibility tree", file: file, line: line)
    XCTAssertEqual(found, found.sorted(), "\(size): VoiceOver would read the thread out of order", file: file, line: line)
  }

  private func proof(_ size: String, _ place: String, reply: XCUIElement?, base: CGFloat?) {
    let r = reply?.exists == true ? reply!.frame : .zero
    let ratio = base.map { $0 > 0 ? r.height / $0 : 0 } ?? 0
    let buttons = pageButtons()
    let fieldFrame = field.exists ? field.frame : .zero
    print(String(format: "TYPE-PROOF size=%@ place=%@ reply=%.0fx%.0f ratio=%.2f field=%.0f minButton=%.0f outside=%d buttons=%d",
                 size, place, r.width, r.height, ratio, fieldFrame.height, buttons.min, buttons.outside, buttons.count))
  }

  /// F68: at each size the plan, a question, a failure, Projects and Home, with the native bar.
  /// The page's reply grows with the text size; nothing sticks out sideways; targets stay 44 pt.
  func test01_pageTextFollowsEveryTextSize() throws {
    control("size-large")
    launch(calmChoice: false)
    openSample("Lesson plan for week two")
    let reply = pageText("Here is a plan for week two")
    XCTAssertTrue(reply.waitForExistence(timeout: 10), "no plan reply")
    let base = reply.frame.height
    let tag = dark ? "dark" : "light"
    var ratios: [String: CGFloat] = [:]
    for (size, name) in Self.sizes {
      XCTAssertTrue(control("size-\(name)"), "the host did not change the text size")
      idle(2)
      openSample("Lesson plan for week two")
      ratios[size] = reply.frame.height / max(1, base)
      proof(size, "plan", reply: reply, base: base)
      if size.hasPrefix("ax") { layout(size, "plan") }
      shot("type-\(size)-\(tag)-plan")
      let buttons = pageButtons()
      XCTAssertEqual(buttons.outside, 0, "\(size): a page button sticks out of the window")
      for b in ["composer-plus", "composer-mic", "composer-send"] {
        XCTAssertGreaterThanOrEqual(app.buttons[b].frame.height, 44, "\(size): \(b) under 44 pt")
      }
      // The + menu over the plan.
      plus.tap()
      idle(1)
      shot("type-\(size)-\(tag)-plus-menu")
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
      idle(0.6)
      openSample("Metronome click sound")
      proof(size, "question", reply: nil, base: nil)
      if size.hasPrefix("ax") { layout(size, "question") }
      shot("type-\(size)-\(tag)-question")
      if button("Reply").exists {
        button("Reply").tap()
        idle(1.2)
        shot("type-\(size)-\(tag)-reply")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)).tap()
        idle(0.6)
      }
      openSample("Sync the practice log to iCloud")
      proof(size, "failure", reply: nil, base: nil)
      if size.hasPrefix("ax") { layout(size, "failure") }
      shot("type-\(size)-\(tag)-failure")
      app.buttons["nav-projects"].tap()
      idle(1)
      proof(size, "projects", reply: nil, base: nil)
      shot("type-\(size)-\(tag)-projects")
      app.buttons["nav-home"].tap()
      idle(1.2)
      proof(size, "home", reply: nil, base: nil)
      if size.hasPrefix("ax") { layout(size, "home") }
      shot("type-\(size)-\(tag)-home")
      if size == "ax5" || size == "l" {
        field.tap()
        wait("the keyboard") { self.app.keyboards.firstMatch.exists }
        idle(0.8)
        proof(size, "home-keyboard", reply: nil, base: nil)
        if size.hasPrefix("ax") { layout(size, "home-keyboard") }
        shot("type-\(size)-\(tag)-home-keyboard")
        XCTAssertLessThanOrEqual(field.frame.maxY, app.keyboards.firstMatch.frame.minY + 1, "\(size): the field is under the keyboard")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)).tap()
        idle(0.8)
      }
    }
    print("TYPE-PROOF ratios \(ratios.sorted { $0.key < $1.key }.map { "\($0.key)=\(String(format: "%.2f", $0.value))" }.joined(separator: " "))")
    // The page follows: the reply at the largest size is well over twice its default height.
    XCTAssertGreaterThan(ratios["ax5"] ?? 0, 2.5, "the page's reply did not grow with the text size")
    XCTAssertGreaterThan(ratios["xl"] ?? 0, 1.05, "the page's reply did not grow at extra large")
  }

  /// F68: VoiceOver's reading order at AX3, read from the accessibility tree (not VoiceOver).
  func test08_readingOrderAtAX3() throws {
    control("size-accessibility-extra-large")
    launch(calmChoice: false)
    openSample("Lesson plan for week two")
    idle(1)
    readingOrder("ax3")
    shot("type-ax3-\(dark ? "dark" : "light")-reading-order")
    control("size-large")
  }

  private func launchPlan() throws {
    // The fixture ID is supplied by the same throwaway hub. Launching the plan directly keeps
    // this layout test independent of how many screens the Projects list takes at AX5.
    var url = try XCTUnwrap(URLComponents(string: hubURL))
    url.queryItems = [URLQueryItem(name: "thread", value: try XCTUnwrap(threads["Lesson plan for week two"]))]
    launch(["-appearanceProbe", "YES"], calmChoice: false, at: try XCTUnwrap(url.string))
    XCTAssertTrue(field.waitForExistence(timeout: 20), "the plan's composer never appeared")
    idle(1)
  }

  private struct WebRect: Decodable {
    let x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat
    var frame: CGRect { CGRect(x: x, y: y, width: width, height: height) }
  }

  private struct CardLayout: Decodable {
    let main: WebRect, edge: WebRect?
    let spaceTop: CGFloat, footerBottom: CGFloat, edgeScroll: CGFloat, holdHeight: CGFloat
  }

  private func readCardLayout() -> CardLayout? {
    guard probe.exists else { return nil }
    let label = probe.label.split(separator: " ", maxSplits: 2)
    guard let json = label.dropFirst(2).first else { return nil }
    return try? JSONDecoder().decode(CardLayout.self, from: Data(json.utf8))
  }

  private func cardLayout() throws -> CardLayout {
    try XCTUnwrap(readCardLayout(), "no WebKit card geometry")
  }

  private func inWindow(_ rect: WebRect) -> CGRect {
    let web = app.webViews.firstMatch.frame
    return rect.frame.offsetBy(dx: web.minX, dy: web.minY)
  }

  private func visibleArea(_ reply: XCUIElement, in room: CGRect) -> CGFloat {
    guard reply.exists else { return 0 }
    let clipped = reply.frame.intersection(room)
    return clipped.isNull ? 0 : clipped.width * clipped.height
  }

  private func drag(in frame: CGRect, by distance: CGFloat) {
    let window = app.coordinate(withNormalizedOffset: .zero)
    let shift = min(max(distance, 16 - frame.height), frame.height - 16) / 2
    let start = window.withOffset(CGVector(dx: frame.midX, dy: frame.midY - shift))
    start.press(forDuration: 0.05, thenDragTo: window.withOffset(CGVector(dx: frame.midX, dy: frame.midY + shift)))
    idle(0.6)
  }

  /// The hold and mobile edge share a bounded footer, the edge scrolls, and the reader can
  /// scroll back to the reply. Compare the clipped reply area to the same visible default reply.
  func test09_readAboveScrollableCards() throws {
    let tag = dark ? "dark" : "light"
    var baseline: CGFloat = 0
    for (size, name) in Self.sizes {
      XCTAssertTrue(control("size-\(name)"))
      try launchPlan()
      let reply = pageText("Here is a plan for week two")
      XCTAssertTrue(reply.waitForExistence(timeout: 10), "no plan reply")
      let info = try cardLayout()
      let room = inWindow(info.main)
      let opening = visibleArea(reply, in: room)
      if size.hasPrefix("ax") {
        XCTAssertGreaterThanOrEqual(room.height, 200, "\(size): cards leave too little room to read")
        let reservedForCards = info.spaceTop - info.main.frame.maxY
        XCTAssertLessThanOrEqual(reservedForCards, 0.45 * info.spaceTop + 2, "\(size): cards exceed their share")
        XCTAssertGreaterThan(info.holdHeight, 1, "\(size): missing hold card")
        let edge = try XCTUnwrap(info.edge)
        XCTAssertGreaterThan(edge.height, 30, "\(size): missing status edge")
        XCTAssertLessThanOrEqual(info.footerBottom, info.spaceTop + 1, "\(size): cards are under the bar")
        shot("type-cards-\(size)-\(tag)-before-scroll")
        drag(in: inWindow(edge), by: edge.height)
        let moved = try cardLayout().edgeScroll - info.edgeScroll
        print(String(format: "TYPE-PROOF edge size=%@ height=%.1f scrollDelta=%.1f", size, edge.height, moved))
        XCTAssertGreaterThan(abs(moved), 10, "\(size): the edge did not scroll")
        shot("type-cards-\(size)-\(tag)-edge-scrolled")
      }
      for _ in 0..<8 {
        let frame = reply.frame
        if visibleArea(reply, in: room) >= min(room.height, frame.height) * frame.width * 0.95 { break }
        drag(in: room, by: room.midY - frame.midY)
      }
      let visible = visibleArea(reply, in: room)
      if size == "l" { baseline = visible }
      XCTAssertGreaterThan(baseline, 0)
      XCTAssertGreaterThan(visible, 0, "\(size): the reply could not be brought into view")
      print(String(format: "TYPE-PROOF reply size=%@ room=%.1f openingArea=%.0f openingRatio=%.2f visibleArea=%.0f visibleRatio=%.2f",
                   size, room.height, opening, opening / max(1, baseline), visible, visible / max(1, baseline)))
      if size.hasPrefix("ax") {
        XCTAssertGreaterThan(visible, baseline, "\(size): the reading pane does not show enough of the reply")
        shot("type-cards-\(size)-\(tag)-reply-scrolled")
      }
    }
  }

  /// F68: launched at the largest size (no live change), in portrait and landscape, with the
  /// keyboard up; the thread's bar, field and reply stay inside the window.
  func test02_launchAtTheLargestSizeAndTurn() throws {
    control("size-accessibility-extra-extra-extra-large")
    try launchPlan()
    defer { XCUIDevice.shared.orientation = .portrait }
    let tag = dark ? "dark" : "light"
    shot("type-launch-ax5-\(tag)-plan")
    proof("ax5-launch", "plan", reply: pageText("Here is a plan for week two"), base: nil)
    XCUIDevice.shared.orientation = .landscapeLeft
    idle(2)
    proof("ax5-launch", "plan-landscape", reply: nil, base: nil)
    layout("ax5-launch", "plan-landscape")
    XCTAssertGreaterThan(try cardLayout().holdHeight, 1, "landscape: no hold card before typing")
    shot("type-launch-ax5-\(tag)-plan-landscape")
    XCTAssertEqual(pageButtons().outside, 0, "a page button sticks out in landscape")
    field.tap()
    wait("the keyboard") { self.app.keyboards.firstMatch.exists }
    idle(0.8)
    shot("type-launch-ax5-\(tag)-landscape-keyboard")
    layout("ax5-launch", "plan-landscape-keyboard")
    let tight = try cardLayout()
    XCTAssertLessThanOrEqual(tight.footerBottom, tight.spaceTop + 1, "landscape: the footer extends into the bar")
    XCTAssertEqual(tight.holdHeight, 0, "landscape: the hold card did not fold")
    XCTAssertEqual(tight.edge?.height ?? 0, 0, "landscape: the edge did not fold")
    XCTAssertLessThanOrEqual(field.frame.maxY, app.keyboards.firstMatch.frame.minY + 1, "landscape: the field is under the keyboard")
    putKeyboardAway()
    let restored = try cardLayout()
    XCTAssertGreaterThan(restored.holdHeight, 1, "landscape: the hold card did not come back")
    XCTAssertGreaterThan(restored.edge?.height ?? 0, 1, "landscape: the edge did not come back")
    XCUIDevice.shared.orientation = .portrait
    idle(1.5)
    app.buttons["nav-projects"].tap()
    idle(1)
    shot("type-launch-ax5-\(tag)-projects")
    app.buttons["nav-home"].tap()
    idle(1)
    shot("type-launch-ax5-\(tag)-home")
  }

  /// An app from before session 17 (`-webType YES` leaves out the type bridge): the page keeps
  /// its default sizes at the largest text size, as it did, and nothing breaks.
  func test03_olderShellKeepsThePagesDefaultText() throws {
    control("size-large")
    launch(["-webType", "YES"], calmChoice: false)
    openSample("Lesson plan for week two")
    let reply = pageText("Here is a plan for week two")
    XCTAssertTrue(reply.waitForExistence(timeout: 10), "no plan reply")
    let base = reply.frame.height
    control("size-accessibility-extra-extra-extra-large")
    idle(2)
    openSample("Lesson plan for week two")
    let ratio = reply.frame.height / max(1, base)
    proof("ax5-older-shell", "plan", reply: reply, base: base)
    shot("type-older-shell-ax5-plan")
    XCTAssertLessThan(abs(ratio - 1), 0.05, "an older shell's page changed its text size")
  }

  /// F70 A, M11: both directions of a system appearance change, recorded frame by frame, over
  /// the plan with the + menu open, a thread with Soot, Projects and Home.
  func test04_systemAppearanceChangeRecorded() throws {
    control("size-large")
    let start = dark ? "dark" : "light"
    let other = dark ? "light" : "dark"
    launch(calmChoice: false)
    openSample("Lesson plan for week two")
    let flip = { (name: String) in
      XCTAssertTrue(self.control("record-start-\(name)"), "no recording")
      self.idle(1)
      self.control("appearance-\(other)")
      self.idle(2.5)
      self.control("appearance-\(start)")
      self.idle(2.5)
      self.control("record-stop")
    }
    plus.tap()
    idle(1)
    flip("os-plus-menu")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    idle(0.6)
    flip("os-plan")
    openSample("Practice streaks on the home screen")
    flip("os-thread")
    app.buttons["nav-projects"].tap()
    idle(1)
    flip("os-projects")
    app.buttons["nav-home"].tap()
    idle(1)
    flip("os-home")
    print("THEME-PROOF recorded os-plus-menu os-plan os-thread os-projects os-home")
  }

  // The iPhone has no Appearance switch of its own (Calm and the older layout alike: the
  // inspector is the Session overview): the app follows the system. A theme saved on another
  // surface takes the same one-step change, covered by `AppearanceLogicTests` and in Chromium by
  // `ops/qa/scripts/theme-switch.mjs`.

  /// The open question on the native bar's cap (F68): the bar at the largest size, capped as
  /// shipped and uncapped (`-qaNavUncapped YES`, debug builds), measured side by side.
  func test06_nativeBarAtTheLargestSize() throws {
    control("size-accessibility-extra-extra-extra-large")
    for (name, extra) in [("capped", [String]()), ("uncapped", ["-qaNavUncapped", "YES"])] {
      launch(extra, calmChoice: false)
      openSample("Lesson plan for week two")
      let bar = app.otherElements["nav-bar"]
      XCTAssertTrue(bar.waitForExistence(timeout: 10), "no bar")
      let window = app.windows.firstMatch.frame
      let tabs = ["home", "thread", "projects"].map { app.buttons["nav-\($0)"].frame }
      print(String(format: "TYPE-PROOF navbar=%@ height=%.0f share=%.2f tabMinHeight=%.0f field=%.0f fieldTop=%.0f",
                   name, bar.frame.height, bar.frame.height / window.height, tabs.map(\.height).min() ?? 0, field.frame.height, field.frame.minY))
      shot("type-navbar-ax5-\(name)-plan")
      app.buttons["nav-home"].tap()
      idle(1)
      shot("type-navbar-ax5-\(name)-home")
      app.terminate()
    }
  }

  /// Measures when the window should flip after a system change: at once, on the next turn, or
  /// after the system's own cross-fade (`-qaThemeDelay`, debug builds). One recording each.
  func test07_systemChangeFlipTiming() throws {
    control("size-large")
    let start = dark ? "dark" : "light"
    let other = dark ? "light" : "dark"
    for (name, delay) in [("now", "0"), ("next", "0.05"), ("after", "0.6")] {
      launch(["-qaThemeDelay", delay], calmChoice: false)
      openSample("Practice streaks on the home screen")
      XCTAssertTrue(control("record-start-timing-\(name)"), "no recording")
      idle(1)
      control("appearance-\(other)")
      idle(2.5)
      control("appearance-\(start)")
      idle(2.5)
      control("record-stop")
      app.terminate()
    }
    print("THEME-PROOF recorded timing-now timing-next timing-after")
  }
}
