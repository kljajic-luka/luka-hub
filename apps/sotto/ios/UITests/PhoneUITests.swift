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

  /// The ways the stand-in for the hub behaves, by its ports (`standin.mjs`).
  private enum Hub: Int { case quick = 48611, slow, silent, off, long }

  /// How many takes it got, and how long the last text was.
  private func seen(_ hub: Hub) -> (takes: Int, units: Int) {
    let data = (try? Data(contentsOf: URL(string: "http://127.0.0.1:\(hub.rawValue)/seen")!)) ?? Data()
    let seen = (try? JSONDecoder().decode([String: Int].self, from: data)) ?? [:]
    return (seen["takes"] ?? -1, seen["units"] ?? -1)
  }

  /// The direction it got last.
  private func asked(_ hub: Hub) -> String { (try? String(contentsOf: URL(string: "http://127.0.0.1:\(hub.rawValue)/asked")!, encoding: .utf8)) ?? "" }

  private func launch(voice: String? = nil, show: String? = nil, hub: Hub? = nil, noHub: Bool = false, trial: String? = nil, limit: Int? = nil) {
    own.terminate()
    own.launchEnvironment = [:]
    if let voice { own.launchEnvironment["SOTTO_VOICE"] = "\(environment["SOTTO_VOICES"] ?? "")/\(voice).wav" }
    if let show { own.launchEnvironment["SOTTO_SHOW"] = show }
    if let hub { own.launchEnvironment["SOTTO_HUB"] = "http://127.0.0.1:\(hub.rawValue)" }
    if noHub { own.launchEnvironment["SOTTO_HUB"] = "" }
    if let trial { own.launchEnvironment["SOTTO_TRIAL"] = trial }
    if let limit { own.launchEnvironment["SOTTO_LIMIT"] = "\(limit)" }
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
        // On a phone with a home button the list goes with the finger, so it slides to Sotto, the lowest row.
        if app.frame.height < 700 {
          let globe = app.buttons["Next keyboard"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
          globe.press(forDuration: 1.2, thenDragTo: globe.withOffset(CGVector(dx: -10, dy: -124)), withVelocity: .slow, thenHoldForDuration: 0.5)
          if app.descendants(matching: .any).matching(identifier: "sotto.pill").firstMatch.waitForExistence(timeout: 10) { return }
          continue
        }
        app.buttons["Next keyboard"].firstMatch.press(forDuration: 1.2)
        // Not the title at the top of Sotto's own screen.
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Sotto' AND elementType != 2")).allElementsBoundByIndex.last { $0.isHittable && $0.frame.minY > 100 }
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
      // On a small phone the row is not there before it is scrolled to.
      for _ in 0..<4 where !element.waitForExistence(timeout: 8) { settings.swipeUp(velocity: .slow) }
      XCTAssert(element.waitForExistence(timeout: 8), name)
      for _ in 0..<5 where !element.isHittable { settings.swipeUp(velocity: .slow) }
      element.tap()
      sleep(2)
    }
    go(settings.staticTexts["General"].firstMatch, "General")
    let keyboard = settings.buttons["com.apple.settings.general.keyboard"].firstMatch
    let named = settings.staticTexts["Keyboard"].firstMatch
    for _ in 0..<3 where !(keyboard.waitForExistence(timeout: 3) || named.exists) { settings.swipeUp(velocity: .slow) }
    go(keyboard.exists ? keyboard : named, "Keyboard")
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
  private func ready(voice: String, hub: Hub? = nil, trial: String? = nil, limit: Int? = nil) -> XCUIElement {
    launch(voice: voice, hub: hub, trial: trial, limit: limit)
    XCTAssert(field.waitForExistence(timeout: 20))
    if own.buttons["Open the microphone"].exists { own.buttons["Open the microphone"].tap() }
    // Behind the last letter, where he would go on.
    field.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.95)).tap()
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

  // MARK: Takes with a direction (slice 14)

  private var line: XCUIElement { own.descendants(matching: .any).matching(identifier: "sotto.line").firstMatch }

  /// "... Sotto make this friendlier": one status line, and the result lands with no press.
  func test12_aDirectionLandsByItselfAndUndoBringsHisWordsBack() {
    let before = seen(.quick).takes
    XCTAssertGreaterThanOrEqual(before, 0, "the stand-in runs")
    let talk = ready(voice: "ask", hub: .quick)
    talk.press(forDuration: 6)
    let released = Date()
    XCTAssert(own.buttons["Keep"].waitForExistence(timeout: 60))
    XCTAssertEqual(seen(.quick).takes, before, "nothing leaves in the undo window")
    XCTAssert(wait(10) { self.text(self.field) == "The tram was late." }, text(field))
    print("LANDED after", Date().timeIntervalSince(released))
    XCTAssertEqual(seen(.quick).takes, before + 1)
    XCTAssert(own.buttons["Undo"].waitForExistence(timeout: 3))
    picture("real-ask-undo")
    own.buttons["Undo"].tap()
    XCTAssert(wait(5) { self.text(self.field) == "The tram was late and I missed the start of the play." }, text(field))
    XCTAssert(own.buttons["Undo"].waitForNonExistence(timeout: 3))
    XCTAssertEqual(seen(.quick).takes, before + 1, "one take is sent once")
  }

  func test13_keepSendsNothingAndAPlainTakeNeitherDoes() {
    let before = seen(.quick).takes
    let talk = ready(voice: "ask", hub: .quick)
    talk.press(forDuration: 6)
    XCTAssert(own.buttons["Keep"].waitForExistence(timeout: 60))
    own.buttons["Keep"].tap()
    XCTAssert(wait(5) { self.text(self.field).contains("Sotto") }, text(field))
    let plain = ready(voice: "late", hub: .quick)
    plain.press(forDuration: 4)
    XCTAssert(wait(60) { self.text(self.field).lowercased().contains("late") }, text(field))
    sleep(4)
    XCTAssertEqual(seen(.quick).takes, before)
  }

  /// The text in the field is what the direction is about.
  func test14_theTextBeforeTheCursorIsRewrittenAndComesBack() {
    let old = "We need rope 👨‍👩‍👧‍👦, a lamp and two buckets. Cafe\u{301} at six."
    let talk = ready(voice: "only", hub: .quick, trial: old)
    talk.press(forDuration: 3)
    XCTAssert(wait(60) { self.text(self.field) == "We need rope 👨‍👩‍👧‍👦,." }, text(field))
    XCTAssert(own.buttons["Undo"].waitForExistence(timeout: 3))
    own.buttons["Undo"].tap()
    XCTAssert(wait(5) { Array(self.text(self.field).utf16) == Array(old.utf16) }, text(field))
  }

  /// A long text: how much of it iOS shows, and that no more than that goes and comes back.
  func test15_aLongTextBeforeTheCursor() {
    let old = (1...60).map { "Line \($0) says that the garden needs water and the gate is open." }.joined(separator: " ")
    let talk = ready(voice: "only", hub: .quick, trial: old)
    talk.press(forDuration: 3)
    XCTAssert(wait(60) { self.text(self.field) != old && self.own.buttons["Undo"].exists }, String(text(field).prefix(80)))
    let (gone, came) = (seen(.quick).units, old.utf16.count - text(field).utf16.count)
    XCTAssert([17, 18].contains(gone - came), "what it saw went, and no more: \(gone) \(came)")  // "Line 4 says that."
    print("LANDED long: field", old.utf16.count, "shown", seen(.quick).units, "left", text(field).utf16.count)
    own.buttons["Undo"].tap()
    XCTAssert(wait(10) { self.text(self.field) == old }, String(text(field).suffix(80)))
    sleep(2)
    XCTAssertFalse(line.exists && line.label.contains("check"), line.exists ? line.label : "")
  }

  /// iOS shows only the last sentence. He hears that the one before it stays.
  func test24_onlyTheLastSentenceIsChangedAndHeIsTold() {
    let old = "The oven is warm. Bread needs flour, salt and a long rest on the shelf."
    let talk = ready(voice: "only", hub: .quick, trial: old)
    talk.press(forDuration: 3)
    XCTAssert(wait(60) { self.text(self.field) == "The oven is warm. Bread needs flour, salt." }, text(field))
    XCTAssert(wait(2) { self.line.exists && self.line.label == "Only the text iOS shows was changed." }, line.exists ? line.label : "no line")
    picture("real-ask-more")
    own.buttons["Undo"].tap()
    XCTAssert(wait(5) { self.text(self.field) == old }, text(field))
  }

  /// iOS shows the first and the last sentence of a selection. So this one stays as it is.
  func test16_aSelectionThatIOSDoesNotShowWhole() {
    let long = (1...60).map { "Line \($0) says that the garden needs water and the gate is open." }.joined(separator: " ")
    for old in ["The oven is warm. Bread needs flour, salt and a long rest. Call Ana.", long, String(repeating: "and then the garden needs water ", count: 60)] {
      let before = seen(.quick).takes
      let talk = ready(voice: "only", hub: .quick, trial: old)
      selectAll()
      talk.press(forDuration: 3)
      XCTAssert(wait(60) { self.line.exists && self.line.label.contains("only part") }, line.exists ? line.label : "no line")
      if old != long { picture("real-ask-partly") }
      sleep(3)
      XCTAssertEqual(seen(.quick).takes, before, "nothing is sent")
      XCTAssertEqual(text(field), old, "nothing is replaced")
    }
  }

  func test23_aSelectionIsReplacedAndComesBack() {
    let old = "We need rope and a lamp and two buckets"
    let talk = ready(voice: "only", hub: .quick, trial: old)
    selectAll()
    talk.press(forDuration: 3)
    XCTAssert(wait(60) { self.text(self.field) == "We need rope and." }, text(field))
    XCTAssert(own.buttons["Undo"].waitForExistence(timeout: 3))
    own.buttons["Undo"].tap()
    XCTAssert(wait(5) { self.text(self.field) == old }, text(field))
  }

  private func selectAll() {
    field.press(forDuration: 1.2)
    if !own.menuItems["Select All"].waitForExistence(timeout: 3) { field.tap() }
    own.menuItems["Select All"].firstMatch.tap()
    sleep(1)
  }

  /// He goes on while the Mac works. The result waits for his press.
  func test17_aChangedFieldWaitsForAPress() {
    let talk = ready(voice: "only", hub: .slow, trial: "The kettle is on and the tea is late.")
    talk.press(forDuration: 3)
    XCTAssert(own.buttons["Cancel"].waitForExistence(timeout: 60), "the × of a run")
    XCTAssert(wait(5) { self.line.exists && self.line.label == "Sent to Claude" }, line.exists ? line.label : "no line")
    picture("real-ask-working")
    own.buttons["Delete"].firstMatch.tap()
    XCTAssert(own.buttons["Put it in"].waitForExistence(timeout: 15))
    XCTAssertEqual(text(field), "The kettle is on and the tea is late", "nothing lands by itself")
    picture("real-ask-ready")
    own.buttons["Put it in"].tap()
    XCTAssert(wait(5) { self.text(self.field) == "The kettle is on and the tea is late The kettle is on." }, text(field))
  }

  /// The Mac says nothing. His words land, and the app has another try.
  func test18_aSilentMacAndAnotherTry() {
    let talk = ready(voice: "ask", hub: .silent)
    talk.press(forDuration: 6)
    XCTAssert(wait(70) { self.text(self.field).contains("Sotto make this friendlier") }, text(field))
    XCTAssertEqual(line.label, "Your Mac did not answer.")
    picture("real-ask-silent")
    sleep(3)
    XCTAssertEqual(text(field).components(separatedBy: "tram").count, 2, "once")
    launch(hub: .quick)
    let again = own.buttons["Try again"].firstMatch
    XCTAssert(again.waitForExistence(timeout: 20))
    picture("app-try-again")
    again.tap()
    XCTAssert(own.staticTexts["The tram was late."].waitForExistence(timeout: 15))
    picture("app-result")
  }

  /// Two spaces of his own in the text: another try sends it all the same.
  func test25_anotherTryWithTwoSpacesInTheText() {
    let talk = ready(voice: "only", hub: .silent, trial: "We need rope  and a lamp and two buckets")
    talk.press(forDuration: 3)
    XCTAssert(wait(70) { self.line.exists && self.line.label == "Your Mac did not answer." }, line.exists ? line.label : "no line")
    let before = seen(.quick).takes
    launch(hub: .quick)
    let again = own.buttons["Try again"].firstMatch
    XCTAssert(again.waitForExistence(timeout: 20))
    again.tap()
    XCTAssert(own.staticTexts["We need rope and."].firstMatch.waitForExistence(timeout: 15))
    XCTAssertEqual(seen(.quick).takes, before + 1)
  }

  /// The field cuts the result short. Without Undo, his own text and the whole result are in the app.
  func test26_aFieldThatCutsTheResultShort() {
    let old = "We need rope and a lamp and two buckets"
    let new = "Rope is there. A lamp is here. Two buckets stand outside."
    let talk = ready(voice: "only", hub: .long, trial: old, limit: 45)
    talk.press(forDuration: 3)
    XCTAssert(wait(60) { self.text(self.field) == String(new.prefix(45)) }, text(field))
    XCTAssert(wait(3) { self.line.exists && self.line.label == "Please check the text. The take is in Sotto." }, line.exists ? line.label : "no line")
    XCTAssertFalse(own.buttons["Undo"].exists)
    picture("real-ask-unseen")
    launch()
    XCTAssert(own.staticTexts["The text was: \(old)"].firstMatch.waitForExistence(timeout: 20))
    XCTAssert(own.staticTexts[new].firstMatch.exists)
    XCTAssert(own.staticTexts["Please check the text"].firstMatch.exists)
    picture("app-text-before")
  }

  /// The same result in a field that takes all of it: Undo stays, and he is not told to check.
  func test27_aResultOfSeveralSentencesIsSeenToStay() {
    let old = "The boat needs paint and a longer rope"
    let talk = ready(voice: "only", hub: .long, trial: old)
    talk.press(forDuration: 3)
    XCTAssert(wait(60) { self.text(self.field) == "Rope is there. A lamp is here. Two buckets stand outside." }, text(field))
    sleep(2)
    XCTAssertFalse(line.exists && line.label.contains("check"), line.exists ? line.label : "")
    XCTAssert(own.buttons["Undo"].exists)
    own.buttons["Undo"].tap()
    XCTAssert(wait(5) { self.text(self.field) == old }, text(field))
    sleep(2)
    XCTAssertFalse(line.exists && line.label.contains("check"), line.exists ? line.label : "")
    launch()
    XCTAssert(own.staticTexts["Recent takes"].waitForExistence(timeout: 20))
    XCTAssertFalse(own.staticTexts["The text was: \(old)"].exists, "it is in the field again")
  }

  /// The × ends the run. The words stay in the app.
  func test19_theCrossEndsARun() {
    let talk = ready(voice: "only", hub: .slow, trial: "The kettle is on and the tea is late.")
    talk.press(forDuration: 3)
    XCTAssert(own.buttons["Cancel"].waitForExistence(timeout: 60))
    sleep(1)
    own.buttons["Cancel"].tap()
    sleep(8)
    XCTAssertEqual(text(field), "The kettle is on and the tea is late.")
    XCTAssert(own.buttons["Try again"].firstMatch.exists || { launch(); return own.buttons["Try again"].firstMatch.waitForExistence(timeout: 10) }())
  }

  func test21_theAddressInTheSettings() {
    launch(hub: .quick)
    XCTAssert(own.buttons["Settings"].waitForExistence(timeout: 20))
    own.buttons["Settings"].tap()
    let says = own.staticTexts["sotto.hub.says"]
    for _ in 0..<5 where !(own.buttons["Check"].exists && own.buttons["Check"].isHittable) { own.swipeUp() }
    XCTAssert(own.buttons["Check"].waitForExistence(timeout: 5))
    own.buttons["Check"].tap()
    XCTAssert(wait(10) { says.label == "Your Mac answers." }, says.label)
    picture("app-settings-mac")
  }

  // MARK: The Ask button

  private var ask: XCUIElement { own.descendants(matching: .any).matching(identifier: "sotto.ask").firstMatch }

  /// Three asks without a name. Each lands by itself, and Undo brings the text back.
  func test28_asksWithoutANameLandByThemselves() {
    let old = "We need rope and a lamp and two buckets"
    for (voice, direction) in [("shorter", "Make this shorter"), ("list", "Turn this into a list"), ("serbian", "Put this in Serbian")] {
      let before = seen(.quick).takes
      _ = ready(voice: voice, hub: .quick, trial: old)
      XCTAssertGreaterThanOrEqual(ask.frame.width, 44)
      XCTAssertGreaterThanOrEqual(ask.frame.height, 44)
      XCTAssertEqual(ask.label, "Ask Sotto")
      ask.press(forDuration: 3)
      let released = Date()
      XCTAssert(wait(60) { self.line.exists && self.line.label == direction }, line.exists ? line.label : "the row shows what was heard")
      XCTAssertEqual(seen(.quick).takes, before, "nothing leaves in the undo window")
      XCTAssertFalse(own.buttons["Keep"].exists, "his words are never typed")
      if voice == "shorter" { picture("real-ask-button-heard") }
      XCTAssert(wait(10) { self.text(self.field) == "We need rope and." }, text(field))
      print("LANDED ask", voice, "after", Date().timeIntervalSince(released))
      XCTAssertEqual(seen(.quick).takes, before + 1)
      XCTAssertEqual(asked(.quick), direction, "the Mac got it whole, without the full stop")
      XCTAssert(own.buttons["Undo"].waitForExistence(timeout: 3))
      if voice == "shorter" { picture("real-ask-button-undo") }
      own.buttons["Undo"].tap()
      XCTAssert(wait(5) { self.text(self.field) == old }, text(field))
    }
  }

  /// The Mac says nothing. The field stays as it is, and the app has another try.
  func test29_anAskAndASilentMac() {
    let old = "We need rope and a lamp and two buckets"
    _ = ready(voice: "shorter", hub: .silent, trial: old)
    ask.press(forDuration: 3)
    XCTAssert(wait(70) { self.line.exists && self.line.label == "Your Mac did not answer. Your words are in Sotto." }, line.exists ? line.label : "no line")
    XCTAssertEqual(text(field), old)
    sleep(2)
    picture("real-ask-button-silent")
    XCTAssertEqual(text(field), old)
    launch(hub: .quick)
    let again = own.buttons["Try again"].firstMatch
    XCTAssert(again.waitForExistence(timeout: 20))
    again.tap()
    XCTAssert(own.staticTexts["We need rope and."].firstMatch.waitForExistence(timeout: 15))
    XCTAssert(asked(.quick).lowercased().contains("shorter"), asked(.quick))
  }

  /// Hands-free, and the × while the row shows what was heard: nothing is sent, nothing is typed.
  func test30_theCrossBeforeAnAskIsSent() {
    let old = "We need rope and a lamp and two buckets"
    let before = seen(.quick).takes
    _ = ready(voice: "shorter", hub: .quick, trial: old)
    ask.tap()
    XCTAssert(own.buttons["Cancel"].waitForExistence(timeout: 3))
    sleep(1)
    picture("real-ask-button-hands-free")
    sleep(1)
    ask.tap()
    XCTAssert(wait(60) { self.line.exists && self.line.label.lowercased().contains("shorter") }, line.exists ? line.label : "no line")
    own.buttons["Cancel"].tap()
    XCTAssert(wait(2) { self.line.exists && self.line.label == "Stopped. Your words are in Sotto." }, line.exists ? line.label : "no line")
    sleep(3)
    XCTAssertEqual(seen(.quick).takes, before)
    XCTAssertEqual(text(field), old)
  }

  func test31_slidingOffTheAskButtonCancels() {
    let old = "We need rope and a lamp and two buckets"
    let before = seen(.quick).takes
    _ = ready(voice: "shorter", hub: .quick, trial: old)
    let from = ask.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    from.press(forDuration: 2, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -160)), withVelocity: .slow, thenHoldForDuration: 1)
    sleep(5)
    XCTAssertEqual(text(field), old)
    XCTAssertEqual(seen(.quick).takes, before)
    XCTAssert(pill(own, "Talk").exists)
  }

  /// Without the hub's address the row is as it was, and a take is typed.
  func test32_noButtonWithoutAnAddress() {
    launch(voice: "late", noHub: true)
    XCTAssert(field.waitForExistence(timeout: 20))
    if own.buttons["Open the microphone"].exists { own.buttons["Open the microphone"].tap() }
    field.tap()
    if !own.descendants(matching: .any).matching(identifier: "sotto.pill").firstMatch.waitForExistence(timeout: 5) { choose(own) }
    XCTAssert(pill(own, "Talk").waitForExistence(timeout: 10))
    sleep(1)
    XCTAssertFalse(ask.exists)
    picture("real-no-ask-button")
    launch(hub: .quick)
  }

  /// The times of a take are in the list only when he asks for them.
  func test33_theTimesOfATake() {
    let talk = ready(voice: "late")
    talk.press(forDuration: 4)
    XCTAssert(wait(60) { self.text(self.field).lowercased().contains("late") }, text(field))
    func times(_ on: Bool) {
      launch()
      XCTAssert(own.buttons["Settings"].waitForExistence(timeout: 20))
      own.buttons["Settings"].tap()
      let shows = own.switches["Show times"].firstMatch
      for _ in 0..<6 where !(shows.exists && shows.isHittable) { own.swipeUp() }
      XCTAssert(shows.waitForExistence(timeout: 5))
      XCTAssertEqual(shows.value as? String, on ? "0" : "1", "off until he turns it on")
      shows.switches.firstMatch.exists ? shows.switches.firstMatch.tap() : shows.tap()
      XCTAssert(wait(3) { shows.value as? String == (on ? "1" : "0") })
      own.buttons["Done"].tap()
    }
    let line = own.staticTexts.matching(identifier: "sotto.times").firstMatch
    times(true)
    XCTAssert(line.waitForExistence(timeout: 5))
    XCTAssert(line.label.hasPrefix("audio ") && line.label.hasSuffix(" ms"), line.label)
    picture("app-times")
    times(false)
    XCTAssert(line.waitForNonExistence(timeout: 5))
  }

  /// A picture of each state with the Ask button.
  func test34_picturesOfTheAskButton() {
    for state in ["ready", "talking", "listening", "hands-free", "let-go", "heard", "not-one", "undo"] {
      launch(show: "ask-button-\(state)")
      // Below the steps of the setup on a small phone.
      if !field.waitForExistence(timeout: 5) { own.swipeUp() }
      XCTAssert(field.waitForExistence(timeout: 20))
      field.tap()
      if !isSotto(own, wait: 2), own.buttons["Next keyboard"].exists, own.keys.count > 5 { choose(own) }
      sleep(1)
      picture("ask-button-\(state)")
    }
  }

  /// A picture of each new state, in the app's own field.
  func test22_picturesOfADirection() {
    for state in ["ask-heard", "ask-working", "ask-ready", "ask-undo", "ask-silent", "ask-later"] {
      launch(show: state)
      XCTAssert(field.waitForExistence(timeout: 20))
      field.tap()
      if !isSotto(own, wait: 2), own.buttons["Next keyboard"].exists, own.keys.count > 5 { choose(own) }
      sleep(1)
      picture(state)
    }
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
