import XCTest

/// The whole path in a simulator: a synthetic voice, the real recorder, the real files, the real
/// keyboard and the real speech model, into a text field. Started by `sim.mjs`, which makes the
/// simulator and the voices. All text is made up.
final class PhoneUITests: XCTestCase {
  private let own = XCUIApplication(bundleIdentifier: "dev.lukakljajic.sotto.phone")
  private let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
  private let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
  private var environment: [String: String] { ProcessInfo.processInfo.environment }

  override func setUp() { continueAfterFailure = false }

  private func picture(_ name: String) {
    let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  private func launch(voice: String? = nil, show: String? = nil) {
    own.terminate()
    own.launchEnvironment = [:]
    if let voice { own.launchEnvironment["SOTTO_VOICE"] = "\(environment["SOTTO_VOICES"] ?? "")/\(voice).wav" }
    if let show { own.launchEnvironment["SOTTO_SHOW"] = show }
    own.launch()
  }

  private func pill(_ app: XCUIApplication, _ label: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
  }
  private func isSotto(_ app: XCUIApplication, wait: TimeInterval) -> Bool {
    let any = NSPredicate(format: "label IN %@", ["Talk", "Tap to start Sotto", "Finish setup in Sotto", "Allow Full Access", "Listening"])
    return app.descendants(matching: .any).matching(any).matching(NSPredicate(format: "elementType != 48")).firstMatch.waitForExistence(timeout: wait)
  }

  /// Chooses Sotto from the globe's list.
  private func choose(_ app: XCUIApplication) {
    if app.buttons["Continue"].waitForExistence(timeout: 1) { app.buttons["Continue"].tap() }
    for _ in 0..<4 {
      if app.buttons["Next keyboard"].firstMatch.waitForExistence(timeout: 6) {
        app.buttons["Next keyboard"].firstMatch.press(forDuration: 1.2)
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Sotto' AND elementType != 2")).allElementsBoundByIndex.last { $0.isHittable }
        row?.tap()
        if app.descendants(matching: .any).matching(identifier: "sotto.pill").firstMatch.waitForExistence(timeout: 10) || app.links.firstMatch.exists { return }
      }
    }
    print("TREE", app.debugDescription)
    XCTFail("no Sotto keyboard")
  }

  /// Just inside the upper edge, where a button that only looks large does not answer.
  private func atTheEdge(_ button: XCUIElement) -> XCUICoordinate {
    button.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: 4))
  }

  private var field: XCUIElement { own.descendants(matching: .any).matching(identifier: "sotto.try").firstMatch }
  private func text(_ field: XCUIElement) -> String { field.value as? String ?? "" }
  private func wait(_ seconds: TimeInterval, for done: () -> Bool) -> Bool {
    let end = Date().addingTimeInterval(seconds)
    while Date() < end { if done() { return true }; usleep(100_000) }
    return done()
  }

  /// Adds the keyboard and allows Full Access, as he does it.
  func test01_setUpInSettings() {
    launch()
    XCTAssert(own.wait(for: .runningForeground, timeout: 20))
    sleep(2)
    picture("app-before-setup")
    settings.terminate()
    settings.launch()
    func go(_ element: XCUIElement, _ name: String) {
      XCTAssert(element.waitForExistence(timeout: 40), name)
      for _ in 0..<5 where !element.isHittable { settings.swipeUp(velocity: .slow) }
      element.tap()
      sleep(2)
    }
    go(settings.staticTexts["General"].firstMatch, "General")
    let keyboard = settings.buttons["com.apple.settings.general.keyboard"].firstMatch
    go(keyboard.exists ? keyboard : settings.staticTexts["Keyboard"].firstMatch, "Keyboard")
    go(settings.buttons["KEYBOARDS"].firstMatch, "Keyboards")
    let ours = settings.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Sotto'")).firstMatch
    if !ours.waitForExistence(timeout: 3) {
      go(settings.buttons["AddNewKeyboard"].firstMatch, "Add New Keyboard")
      go(ours, "Sotto in the list")
    }
    go(ours, "Sotto")
    let access = settings.switches.firstMatch
    XCTAssert(access.waitForExistence(timeout: 10))
    if access.value as? String == "0" {
      let inner = access.switches.firstMatch
      inner.exists ? inner.tap() : access.tap()
      sleep(2)
      for app in [settings, board] where app.buttons["Allow"].exists { app.buttons["Allow"].tap(); break }
      sleep(2)
    }
    XCTAssertEqual(settings.switches.firstMatch.value as? String, "1")
  }

  func test02_aHeldTakeLandsAtTheCursor() {
    launch(voice: "late")
    XCTAssert(field.waitForExistence(timeout: 20))
    field.tap()
    choose(own)
    picture("real-needs-app")
    pill(own, "Tap to start Sotto").tap()
    XCTAssert(own.staticTexts["Ready"].waitForExistence(timeout: 10))
    picture("real-app-ready")
    let stay = own.buttons["Stay in Sotto"]
    XCTAssertGreaterThanOrEqual(stay.frame.height, 44)
    atTheEdge(stay).tap()
    XCTAssert(stay.waitForNonExistence(timeout: 5), "the edge of the button is the button too")
    field.tap()
    let talk = own.descendants(matching: .any).matching(identifier: "sotto.pill").firstMatch
    XCTAssert(pill(own, "Talk").waitForExistence(timeout: 10))
    picture("real-ready")
    talk.press(forDuration: 4)
    let released = Date()
    XCTAssert(wait(60) { self.text(self.field).lowercased().contains("late") }, text(field))
    print("LANDED after", Date().timeIntervalSince(released))
    sleep(1)
    picture("real-landed")
    // The second take: the model is in memory, and a space goes between the two.
    talk.press(forDuration: 4)
    let again = Date()
    XCTAssert(wait(30) { self.text(self.field).lowercased().components(separatedBy: "late").count == 3 }, text(field))
    print("LANDED AGAIN after", Date().timeIntervalSince(again))
    XCTAssert(text(field).contains(". "), text(field))
  }

  /// Sotto is chosen and the app holds the microphone.
  private func ready(voice: String) -> XCUIElement {
    launch(voice: voice)
    XCTAssert(field.waitForExistence(timeout: 20))
    if own.buttons["Open the microphone"].exists { own.buttons["Open the microphone"].tap() }
    field.tap()
    let pill = own.descendants(matching: .any).matching(identifier: "sotto.pill").firstMatch
    if !pill.waitForExistence(timeout: 5) { choose(own) }
    XCTAssert(self.pill(own, "Talk").waitForExistence(timeout: 10))
    return pill
  }

  func test03_handsFreeAndItsCancel() {
    let talk = ready(voice: "late")
    talk.tap()
    XCTAssert(own.buttons["Cancel"].waitForExistence(timeout: 3))
    sleep(1)
    picture("real-hands-free")
    sleep(1)
    own.buttons["Cancel"].tap()
    XCTAssert(pill(own, "Talk").waitForExistence(timeout: 5))
    sleep(4)
    XCTAssertFalse(text(field).lowercased().contains("late"), "a cancelled take does not land")
    talk.tap()
    sleep(3)
    talk.tap()
    XCTAssert(wait(60) { self.text(self.field).lowercased().contains("late") }, text(field))
  }

  func test04_slidingOffThePillCancels() {
    let talk = ready(voice: "late")
    let from = talk.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    from.press(forDuration: 2.5, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -160)), withVelocity: .slow, thenHoldForDuration: 1)
    sleep(4)
    XCTAssertFalse(text(field).lowercased().contains("late"))
    XCTAssert(pill(own, "Talk").exists)
  }

  func test05_whatHeTookBackIsRemoved() {
    let talk = ready(voice: "thursday")
    talk.press(forDuration: 4)
    XCTAssert(wait(60) { self.text(self.field).contains("Friday") }, text(field))
    print("LANDED corrected", !text(field).contains("Thursday"))
  }

  /// The gate's half minute. `sim.mjs` prints the milliseconds from the take's own row.
  func test06_aTakeOfHalfAMinute() {
    let talk = ready(voice: "long")
    talk.press(forDuration: 31)
    XCTAssert(wait(60) { self.text(self.field).contains("garden") }, text(field))
    sleep(1)
    picture("real-long")
  }

  /// Safari's address field: another app, with Sotto behind it.
  func test07_inAnotherApp() {
    _ = ready(voice: "late")
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    safari.launch()
    sleep(4)
    let address = safari.textFields.firstMatch
    if address.waitForExistence(timeout: 15) { address.tap() } else { safari.buttons["TabBarItemTitle"].tap() }
    sleep(2)
    let talk = safari.descendants(matching: .any).matching(identifier: "sotto.pill").firstMatch
    if !talk.waitForExistence(timeout: 5) { choose(safari) }
    XCTAssert(pill(safari, "Talk").waitForExistence(timeout: 10), "the app holds the microphone from behind")
    picture("real-safari")
    if safari.buttons["Continue"].exists { safari.buttons["Continue"].tap(); safari.textFields.firstMatch.tap(); sleep(1) }
    talk.press(forDuration: 4)
    XCTAssert(wait(60) { self.text(safari.textFields.firstMatch).lowercased().contains("late") }, text(safari.textFields.firstMatch))
    XCTAssert(safari.textFields.firstMatch.exists, "return was not pressed for him")
    sleep(1)
    picture("real-safari-landed")
  }

  /// He leaves in the middle of a hands-free take. It is saved, lands nowhere, and waits in the app.
  func test08_theKeyboardGoesAway() {
    let talk = ready(voice: "late")
    let before = text(field)
    talk.tap()
    sleep(4)
    XCUIDevice.shared.press(.home)
    sleep(62)
    own.activate()
    XCTAssertEqual(text(field), before, "nothing lands later by itself")
    launch()
    XCTAssert(own.staticTexts["Not typed"].waitForExistence(timeout: 60))
    picture("real-takes")
  }

  /// A cancelled take is still there, and the app itself reads it when he asks.
  func test10_theAppReadsATakeWithoutWords() {
    let talk = ready(voice: "late")
    talk.tap()
    sleep(4)
    own.buttons["Cancel"].tap()
    sleep(1)
    launch()
    let write = own.buttons["Write it down"].firstMatch
    XCTAssert(write.waitForExistence(timeout: 10))
    let words = own.staticTexts.matching(NSPredicate(format: "label CONTAINS 'late'"))
    let before = words.count
    XCTAssertGreaterThanOrEqual(write.frame.height, 44)
    atTheEdge(write).tap()
    XCTAssert(wait(60) { words.count > before })
    XCTAssert(own.staticTexts["Not typed"].firstMatch.exists)
    picture("real-read-by-the-app")
  }

  /// He goes to the next field while the words are being written. They do not follow him.
  func test09_anotherFieldInTheSameApp() {
    _ = ready(voice: "long")
    let contacts = XCUIApplication(bundleIdentifier: "com.apple.MobileAddressBook")
    contacts.launch()
    XCTAssert(contacts.buttons["Add"].firstMatch.waitForExistence(timeout: 20))
    contacts.buttons["Add"].firstMatch.tap()
    let (first, last) = (contacts.textFields["First name"], contacts.textFields["Last name"])
    XCTAssert(first.waitForExistence(timeout: 20))
    first.tap()
    let talk = contacts.descendants(matching: .any).matching(identifier: "sotto.pill").firstMatch
    if !talk.waitForExistence(timeout: 5) { choose(contacts) }
    XCTAssert(pill(contacts, "Talk").waitForExistence(timeout: 10))
    let there = last.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    talk.press(forDuration: 25)
    there.tap()
    sleep(12)
    picture("real-other-field")
    print("LANDED first", text(first).contains("garden"), "last", text(last).contains("garden"))
    XCTAssertFalse(text(last).contains("garden"), "not in the field he went to")
  }

  func test11_theSettings() {
    launch()
    XCTAssert(own.buttons["Settings"].waitForExistence(timeout: 20))
    picture("app-home")
    own.buttons["Settings"].tap()
    sleep(2)
    picture("app-settings")
  }

  /// A picture of every state of the row, in the app's own field.
  func test20_pictures() {
    for state in ["no-full-access", "setup", "needs-app", "needs-app-after-a-call", "ready", "listening", "hands-free", "let-go", "writing", "getting-ready", "no-sound", "kept", "replace"] {
      launch(show: state)
      XCTAssert(field.waitForExistence(timeout: 20))
      field.tap()
      if !isSotto(own, wait: 3), own.buttons["Next keyboard"].exists, own.keys.count > 5 { choose(own) }
      sleep(1)
      picture("row-\(state)")
    }
  }
}
