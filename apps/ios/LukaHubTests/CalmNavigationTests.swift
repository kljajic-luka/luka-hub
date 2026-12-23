import XCTest
@testable import Luka_Hub

final class CalmNavigationTests: XCTestCase {
  /// Plan slice 21 (ADR 0071): nothing stored reads as Calm UI; a stored choice, off or on, wins
  /// and is never rewritten, and the native drafts sit under their own keys through the change.
  func testCalmUiIsOnUnlessAChoiceIsStored() throws {
    let suite = "calm-default-" + UUID().uuidString
    let store = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { store.removePersistentDomain(forName: suite) }
    // What `HubSettings` reads for the Calm UI switch, against this test's own defaults.
    let calm = { HubSettings.storedSwitch(HubSettings.calmUiKey, orElse: true, in: store) }
    let drafts = ComposerDrafts(defaults: store)
    drafts.set("a reply in progress", for: "t1")
    XCTAssertTrue(calm())
    XCTAssertNil(store.object(forKey: HubSettings.calmUiKey), "reading the default stores nothing")
    store.set(false, forKey: HubSettings.calmUiKey)
    XCTAssertFalse(calm())
    store.set(true, forKey: HubSettings.calmUiKey)
    XCTAssertTrue(calm())
    // A `-calmUi NO` launch argument (the UI tests' legacy page) arrives as a string.
    store.set("NO", forKey: HubSettings.calmUiKey)
    XCTAssertFalse(calm())
    store.set("YES", forKey: HubSettings.calmUiKey)
    XCTAssertTrue(calm())
    XCTAssertEqual(drafts.text(for: "t1"), "a reply in progress")
  }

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
    XCTAssertNil(CalmCommand("sheet", ["open": true, "id": "attachment-viewer", "detent": "large", "retarget": true, "fixed": 1]))
    XCTAssertEqual(CalmCommand("sheet", ["open": true, "id": "attachment-viewer", "detent": "large", "retarget": true, "fixed": true]),
                   .open(id: "attachment-viewer", large: true, retarget: true, fixed: true))
    XCTAssertNil(CalmCommand("sheetPainted", ["id": "inbox", "ms": Double.nan]))
  }

  func testFixedSheetDetentAndSendHintCompatibility() {
    var sheet = SheetSession()
    sheet.open("attachment-viewer", large: true, retarget: true, fixed: true)
    XCTAssertTrue(sheet.fixed)
    sheet.close()
    XCTAssertFalse(sheet.fixed)
    XCTAssertEqual(ComposerLogic.State(["canSend": false, "sendHint": "Grok cannot receive files."]).sendHint,
                   "Grok cannot receive files.")
    XCTAssertNil(ComposerLogic.State(["canSend": true]).sendHint)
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
    sheet.userClosed(.web, generation: first)
    XCTAssertEqual(sheet.id, "file")
    sheet.open("inspector", large: true, retarget: true)
    XCTAssertTrue(sheet.large)
  }

  func testOnlyCompletedCurrentUserDismissalIsReported() {
    var sheet = SheetSession()
    sheet.open("projects", large: true, retarget: true)
    XCTAssertNil(sheet.didDismiss())
    XCTAssertEqual(sheet.id, "projects")
    sheet.userClosed(.web, generation: sheet.generation)
    XCTAssertEqual(sheet.didDismiss(), "projects")
    XCTAssertNil(sheet.didDismiss())
    sheet.open("inbox", large: true, retarget: true)
    sheet.userClosed(.web, generation: sheet.generation)
    sheet.close()
    XCTAssertNil(sheet.didDismiss())
    sheet.open("inbox", large: true, retarget: true)
    sheet.userClosed(.web, generation: sheet.generation)
    sheet.open("inbox", large: false, retarget: true)
    XCTAssertNil(sheet.didDismiss())
    XCTAssertEqual(sheet.id, "inbox")
    XCTAssertFalse(sheet.large)
  }

  /// F11: a closing sheet slides away with its content, and the page hears of it once.
  func testAClosingSheetKeepsItsContentUntilItIsGone() {
    var sheet = SheetSession()
    XCTAssertFalse(sheet.close(), "nothing on screen, no picture")
    sheet.open("inspector", large: false, retarget: true)
    XCTAssertEqual(sheet.presented, .web)
    XCTAssertTrue(sheet.hostsWebView)
    // The page closes it (its X): the web view stays in the sheet, under a picture, until it is gone.
    XCTAssertTrue(sheet.close())
    XCTAssertNil(sheet.presented)
    XCTAssertTrue(sheet.hostsWebView)
    XCTAssertEqual(sheet.coverID, "inspector")
    XCTAssertTrue(sheet.isActive, "a sheet on its way out still blocks the edge Back")
    XCTAssertNil(sheet.didDismiss(), "the page closed it itself: nothing to report")
    XCTAssertFalse(sheet.hostsWebView)
    XCTAssertNil(sheet.coverID)
    XCTAssertFalse(sheet.isActive)

    // The reader swipes it away: the live content rides the sheet down, then one report.
    sheet.open("inspector", large: false, retarget: true)
    sheet.userClosed(.web, generation: sheet.generation)
    XCTAssertNil(sheet.presented)
    XCTAssertTrue(sheet.hostsWebView)
    XCTAssertNil(sheet.coverID, "nothing was taken away: no picture")
    XCTAssertEqual(sheet.didDismiss(), "inspector")
    XCTAssertNil(sheet.didDismiss())

    // Opened again while it leaves: the same live content, no picture over it.
    sheet.open("inspector", large: false, retarget: true)
    XCTAssertTrue(sheet.close())
    sheet.open("inspector", large: false, retarget: true)
    XCTAssertNil(sheet.coverID)
    XCTAssertEqual(sheet.presented, .web)
    XCTAssertNil(sheet.didDismiss())
    XCTAssertEqual(sheet.presented, .web, "still wanted after the old one left")
    XCTAssertTrue(sheet.hostsWebView)
  }

  /// F36: one presenter. Settings waits for the page's sheet to leave, and that sheet comes back.
  func testDiscoveryWaitsForToolsAndYieldsToSettings() {
    var sheet = SheetSession()
    sheet.open("tools", large: true, retarget: false)
    sheet.showDiscovery()
    XCTAssertNil(sheet.presented)
    sheet.close()
    XCTAssertNil(sheet.didDismiss())
    XCTAssertEqual(sheet.presented, .discovery)
    XCTAssertFalse(sheet.hostsWebView)
    sheet.showSettings()
    XCTAssertNil(sheet.presented)
    XCTAssertNil(sheet.didDismiss())
    XCTAssertEqual(sheet.presented, .settings)
    sheet.userClosed(.settings, generation: sheet.generation)
    XCTAssertNil(sheet.didDismiss())
    XCTAssertFalse(sheet.isActive)
  }

  func testOneSheetAtATimeAndSettingsTakesItsTurn() {
    var sheet = SheetSession()
    sheet.showSettings()
    XCTAssertEqual(sheet.presented, .settings)
    XCTAssertFalse(sheet.hostsWebView)
    // The page asks for a sheet while Settings is up: it waits.
    sheet.open("output", large: true, retarget: true)
    XCTAssertEqual(sheet.presented, .settings)
    XCTAssertFalse(sheet.hostsWebView)
    sheet.userClosed(.settings, generation: sheet.generation)
    XCTAssertNil(sheet.presented, "Settings leaves first")
    XCTAssertNil(sheet.didDismiss(), "closing Settings tells the page nothing")
    XCTAssertEqual(sheet.presented, .web)
    XCTAssertTrue(sheet.hostsWebView)

    // Settings from inside the page's sheet (Health, iPhone app settings): the sheet steps
    // aside without closing in the page, then comes back when Settings closes.
    sheet.showSettings()
    XCTAssertNil(sheet.presented)
    XCTAssertTrue(sheet.hostsWebView, "the page's sheet leaves with its content")
    sheet.open("output", large: true, retarget: false)
    XCTAssertNil(sheet.didDismiss(), "stepping aside is not a dismissal")
    XCTAssertEqual(sheet.presented, .settings)
    XCTAssertEqual(sheet.id, "output")
    sheet.userClosed(.settings, generation: sheet.generation)
    XCTAssertNil(sheet.didDismiss())
    XCTAssertEqual(sheet.presented, .web)
    XCTAssertEqual(sheet.id, "output")
    XCTAssertTrue(sheet.large)
  }

  /// SwiftUI writes nil to the binding it presented with once a sheet it took away has gone,
  /// with the generation of that sheet. Stepping aside for Settings is not the reader's close:
  /// the page must not hear "dismissed", or Settings opened a second time loses the inspector.
  func testSteppingAsideForSettingsIsNotTheReadersClose() {
    var sheet = SheetSession()
    sheet.open("inspector", large: false, retarget: true)
    for round in 1...2 {
      let generation = sheet.generation
      sheet.showSettings()
      XCTAssertNil(sheet.presented, "round \(round): the inspector steps aside first")
      sheet.userClosed(.web, generation: generation)
      XCTAssertNil(sheet.didDismiss(), "round \(round): the page heard a dismissal for stepping aside")
      XCTAssertEqual(sheet.presented, .settings)
      XCTAssertEqual(sheet.id, "inspector", "round \(round): the inspector was dropped")
      // The reader closes Settings, and SwiftUI writes nil again when it has gone.
      sheet.userClosed(.settings, generation: sheet.generation)
      sheet.userClosed(.settings, generation: sheet.generation)
      XCTAssertNil(sheet.didDismiss())
      XCTAssertEqual(sheet.presented, .web, "round \(round): the inspector did not come back")
    }
    // The reader's own close still reaches the page, once.
    sheet.userClosed(.web, generation: sheet.generation)
    XCTAssertNil(sheet.presented)
    XCTAssertEqual(sheet.didDismiss(), "inspector")
    sheet.userClosed(.web, generation: sheet.generation)
    XCTAssertNil(sheet.didDismiss())
  }

  // MARK: native destinations (ADR 0073 NavA)

  func testNavWireTypes() {
    let report = NavReport(revision: 2, destination: .thread, thread: true, back: .projects, bar: true)
    XCTAssertEqual(CalmCommand("nav", ["revision": 2, "destination": "thread", "thread": true, "back": "projects", "bar": true]),
                   .nav(report))
    XCTAssertEqual(CalmCommand("navWill", ["id": 3]), .navWill(id: 3))
    XCTAssertEqual(CalmCommand("navPainted", ["from": "app", "id": 4]), .navPainted(fromApp: true, id: 4))
    XCTAssertEqual(CalmCommand("navPainted", ["from": "page", "id": 4]), .navPainted(fromApp: false, id: 4))
    // Back never goes to a thread, and a flag is a boolean, not a number.
    XCTAssertNil(CalmCommand("nav", ["revision": 2, "destination": "thread", "thread": true, "back": "thread", "bar": true]))
    XCTAssertNil(CalmCommand("nav", ["revision": 2, "destination": "inbox", "thread": true, "back": "home", "bar": true]))
    XCTAssertNil(CalmCommand("nav", ["revision": 2, "destination": "home", "thread": 1, "back": "home", "bar": true]))
    XCTAssertNil(CalmCommand("nav", ["revision": true, "destination": "home", "thread": false, "back": "home", "bar": true]))
    XCTAssertNil(CalmCommand("navWill", ["id": 0]))
    XCTAssertNil(CalmCommand("navPainted", ["from": "else", "id": 1]))
  }

  /// ADR 0082 slice 07: with a file over the thread the edge belongs to the page.
  func testAnOpenFileTakesTheWayBack() {
    var body: [String: Any] = ["revision": 1, "destination": "thread", "thread": true, "back": "home", "bar": true]
    guard case .nav(let plain)? = CalmCommand("nav", body) else { return XCTFail("an older page's report") }
    XCTAssertFalse(plain.file)
    body["file"] = 1
    XCTAssertNil(CalmCommand("nav", body), "a flag is a boolean")
    body["file"] = true
    body["revision"] = 2
    guard case .nav(let open)? = CalmCommand("nav", body) else { return XCTFail("a report with a file") }
    var state = NavState()
    XCTAssertTrue(state.apply(plain))
    XCTAssertEqual(state.backTarget, .home)
    XCTAssertFalse(state.fileOpen)
    XCTAssertTrue(state.apply(open))
    XCTAssertNil(state.backTarget)
    XCTAssertTrue(state.fileOpen)
  }

  func testOlderReportsNeverWinAndAReloadStartsAgain() {
    var state = NavState()
    XCTAssertFalse(state.canSelect(.home), "no bar before the page reports")
    XCTAssertTrue(state.apply(NavReport(revision: 2, destination: .thread, thread: true, back: .projects, bar: true)))
    XCTAssertFalse(state.apply(NavReport(revision: 1, destination: .home, thread: false, back: .home, bar: true)))
    XCTAssertEqual(state.destination, .thread)
    XCTAssertEqual(state.backTarget, .projects)
    state.reset()
    XCTAssertTrue(state.apply(NavReport(revision: 1, destination: .home, thread: false, back: .home, bar: true)))
    XCTAssertNil(state.backTarget, "Back is from a thread only")
    XCTAssertFalse(state.canSelect(.thread), "no conversation yet")
    XCTAssertTrue(state.canSelect(.projects))
  }

  func testSlidesFollowTheBarsOrder() {
    XCTAssertEqual(NavState.direction(from: .home, to: .thread), 1)
    XCTAssertEqual(NavState.direction(from: .projects, to: .thread), -1)
    XCTAssertEqual(NavState.direction(from: .thread, to: .home), -1)
    XCTAssertEqual(NavState.direction(from: .thread, to: .thread), 1, "another thread comes in like any opened one")
    XCTAssertEqual(NavState.direction(from: .home, to: .home), 0)
  }

  /// F09: where the finger would bring the thread to rest decides, both ways.
  func testEdgeSwipeCommitsOnlyPastHalfOrThrown() {
    let w: CGFloat = 402
    XCTAssertFalse(NavState.commits(translation: 42, velocity: 0, width: w), "a short pull is cancelled")
    XCTAssertFalse(NavState.commits(translation: 180, velocity: 0, width: w))
    XCTAssertTrue(NavState.commits(translation: 220, velocity: 0, width: w))
    XCTAssertTrue(NavState.commits(translation: 90, velocity: 900, width: w), "a flick goes back")
    XCTAssertFalse(NavState.commits(translation: 300, velocity: -400, width: w), "pulled back before release")
    XCTAssertFalse(NavState.commits(translation: 0, velocity: 2000, width: w))
    XCTAssertFalse(NavState.commits(translation: 300, velocity: 0, width: 0))
  }
}
