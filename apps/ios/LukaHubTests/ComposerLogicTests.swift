import XCTest
@testable import Luka_Hub

final class ComposerLogicTests: XCTestCase {
  private func state(_ change: (inout ComposerLogic.State) -> Void = { _ in }) -> ComposerLogic.State {
    var s = ComposerLogic.State()
    s.visible = true
    s.key = "t1"
    s.canSend = true
    change(&s)
    return s
  }

  // MARK: Return

  func testReturnSendsText() {
    XCTAssertEqual(ComposerLogic.onReturn(text: "hello", composing: false, dictating: false, shift: false, state: state()), .submit)
  }

  func testReturnNeverSendsAnEmptyField() {
    for text in ["", "   ", "\n\n", " \t "] {
      XCTAssertEqual(ComposerLogic.onReturn(text: text, composing: false, dictating: false, shift: false, state: state()), .nothing, "\(text.debugDescription)")
    }
  }

  func testReturnWhileAnInputMethodComposesIsLeftToTheSystem() {
    XCTAssertEqual(ComposerLogic.onReturn(text: "にほ", composing: true, dictating: false, shift: false, state: state()), .system)
    // Even with Shift held: the input method owns the key until the word is committed.
    XCTAssertEqual(ComposerLogic.onReturn(text: "にほ", composing: true, dictating: false, shift: true, state: state()), .system)
  }

  func testShiftReturnAndDictatedNewLineInsertALine() {
    XCTAssertEqual(ComposerLogic.onReturn(text: "one", composing: false, dictating: false, shift: true, state: state()), .newline)
    XCTAssertEqual(ComposerLogic.onReturn(text: "one", composing: false, dictating: true, shift: false, state: state()), .newline)
    XCTAssertEqual(ComposerLogic.onReturn(text: "", composing: false, dictating: false, shift: true, state: state()), .newline)
  }

  func testReturnQueuesWhileARunWorks() {
    // The page decides send or queue; the bar hands the text over either way.
    XCTAssertEqual(ComposerLogic.onReturn(text: "next", composing: false, dictating: false, shift: false, state: state { $0.running = true }), .submit)
  }

  func testReturnWaitsWhileHistoryLoadsOrASendIsInFlight() {
    XCTAssertEqual(ComposerLogic.onReturn(text: "hi", composing: false, dictating: false, shift: false, state: state { $0.canSend = false }), .nothing)
    XCTAssertEqual(ComposerLogic.onReturn(text: "hi", composing: false, dictating: false, shift: false, state: state { $0.sending = true }), .nothing)
  }

  // MARK: the send button

  func testPrimaryButton() {
    XCTAssertEqual(ComposerLogic.primary(text: "", state: state()), .idle)
    XCTAssertEqual(ComposerLogic.primary(text: "hi", state: state()), .send)
    XCTAssertEqual(ComposerLogic.primary(text: "hi", state: state { $0.canSend = false }), .idle)
    XCTAssertEqual(ComposerLogic.primary(text: "hi", state: state { $0.sending = true }), .sending)
    XCTAssertEqual(ComposerLogic.primary(text: "", state: state { $0.running = true; $0.canStop = true }), .stop)
    XCTAssertEqual(ComposerLogic.primary(text: " ", state: state { $0.running = true; $0.stopping = true }), .stopping)
    XCTAssertEqual(ComposerLogic.primary(text: "also this", state: state { $0.running = true }), .queue)
  }

  // MARK: state and menu from the page

  func testStateFromThePage() {
    let s = ComposerLogic.State([
      "visible": true, "key": "abc", "placeholder": "Ask Claude anything…", "running": true, "canStop": true,
      "canSend": true, "voice": "recording", "voiceElapsed": 75,
      "menu": [
        ["id": "stop", "title": "Stop the run", "destructive": true],
        ["id": "model", "title": "Model", "subtitle": "Opus", "section": true, "children": [
          ["id": "model:opus", "title": "Opus", "checked": true],
          ["id": "model:sonnet", "title": "Sonnet"]
        ]],
        ["title": "no id: dropped"],
        ["id": "tidy", "title": "Tidy up this prompt", "section": true, "disabled": true]
      ]
    ])
    XCTAssertTrue(s.visible)
    XCTAssertEqual(s.key, "abc")
    XCTAssertEqual(s.voiceElapsed, 75)
    XCTAssertEqual(s.menu.map(\.id), ["stop", "model", "tidy"])
    XCTAssertEqual(s.menu[1].children.map(\.checked), [true, false])
    XCTAssertEqual(ComposerLogic.sections(s.menu).map { $0.map(\.id) }, [["stop"], ["model"], ["tidy"]])
    XCTAssertEqual(ComposerLogic.State([:]), ComposerLogic.State())
  }

  func testElapsed() {
    XCTAssertEqual(ComposerLogic.elapsed(0), "0:00")
    XCTAssertEqual(ComposerLogic.elapsed(7), "0:07")
    XCTAssertEqual(ComposerLogic.elapsed(760), "12:40")
  }

  // MARK: drafts

  func testDraftsSurviveAndThePhonesCopyWinsOnce() {
    let suite = "composer-tests-\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    let drafts = ComposerDrafts(defaults: defaults)

    drafts.set("half a thought", for: "t1")
    XCTAssertEqual(ComposerDrafts(defaults: defaults).text(for: "t1"), "half a thought")

    // After a relaunch the page reports an older (or no) draft: the phone's wins, once.
    XCTAssertEqual(drafts.resolve(key: "t1", pageText: "", firstSync: true), "half a thought")
    XCTAssertEqual(drafts.resolve(key: "t1", pageText: "half a", firstSync: true), "half a thought")
    // Later page changes (sent, tidied) are taken as they are.
    XCTAssertEqual(drafts.resolve(key: "t1", pageText: "", firstSync: false), "")
    // A thread the phone has nothing for takes the page's text.
    XCTAssertEqual(drafts.resolve(key: "t2", pageText: "from the page", firstSync: true), "from the page")

    drafts.set("", for: "t1")
    XCTAssertEqual(drafts.text(for: "t1"), "")
    XCTAssertNil(defaults.dictionary(forKey: ComposerDrafts.key))
    drafts.set("x", for: "")
    XCTAssertNil(defaults.dictionary(forKey: ComposerDrafts.key))
  }
}
