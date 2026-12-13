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
    // Files in the strip can go without words.
    XCTAssertEqual(ComposerLogic.primary(text: "", state: state { $0.hasAttachments = true }), .send)
    XCTAssertEqual(ComposerLogic.primary(text: "", state: state { $0.hasAttachments = true; $0.running = true }), .queue)
    XCTAssertEqual(
      ComposerLogic.onReturn(text: "", composing: false, dictating: false, shift: false, state: state { $0.hasAttachments = true }), .submit)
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

  // MARK: Tidy up

  func testSmallestEditRebuildsTheTextAndTouchesOnlyWhatChanged() {
    let pairs = [
      ("um so the the tidy", "The um so the the tidy"), ("The tidy um thing", "The tidy thing"), ("", "a"), ("a", ""),
      ("same", "same"), ("aaa", "aa"), ("go 👍🏽 now", "go 👍 now"), ("😀", "😁"), ("čas je", "Čas je"), ("one\ntwo", "one\n\ntwo")
    ]
    for (old, new) in pairs {
      let edit = ComposerLogic.smallestEdit(from: old, to: new)
      XCTAssertEqual((old as NSString).replacingCharacters(in: edit.range, with: edit.text), new, "\(old) -> \(new)")
    }
    let edit = ComposerLogic.smallestEdit(from: "The tidy um thing feels slow", to: "The tidy thing feels slow")
    XCTAssertLessThanOrEqual(edit.range.length, 3)
    XCTAssertEqual(edit.text, "")
  }

  @MainActor
  func testTheStreamNeverBecomesTheDraft() {
    let suite = "composer-tidy-\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    let model = ComposerModel(drafts: ComposerDrafts(defaults: defaults))
    let view = ComposerUITextView(frame: CGRect(x: 0, y: 0, width: 300, height: 60))
    model.textView = view
    model.handle("composer", ["state": ["visible": true, "key": "t1", "canSend": true]])
    let raw = "um so the tidy feels slow"
    view.text = raw
    model.userTyped(raw)
    view.selectedRange = NSRange(location: 5, length: 0)

    // Cancel: his exact text and caret, with the draft untouched all along.
    model.handle("composerTidy", ["phase": "start", "key": "t1"])
    model.handle("composerTidy", ["phase": "text", "key": "t1", "text": "The tidy feels slow", "settled": 8])
    XCTAssertEqual(view.text, "The tidy feels slow")
    XCTAssertEqual(model.text, raw)
    model.userTyped("The tidy feels slow")
    XCTAssertEqual(model.text, raw, "the stream must not be saved as typing")
    XCTAssertEqual(ComposerDrafts(defaults: defaults).text(for: "t1"), raw)
    model.handle("composerTidy", ["phase": "end", "key": "t1", "text": NSNull()])
    XCTAssertEqual(view.text, raw)
    XCTAssertEqual(view.selectedRange, NSRange(location: 5, length: 0))
    XCTAssertFalse(model.isTidying)

    // Done: the tidied text is the draft, with the caret at its end.
    model.handle("composerTidy", ["phase": "start", "key": "t1"])
    model.handle("composerTidy", ["phase": "end", "key": "t1", "text": "The tidy feels slow."])
    XCTAssertEqual(view.text, "The tidy feels slow.")
    XCTAssertEqual(model.text, "The tidy feels slow.")
    XCTAssertEqual(view.selectedRange, NSRange(location: 20, length: 0))

    // Another draft's stream is ignored.
    model.handle("composerTidy", ["phase": "start", "key": "t2"])
    XCTAssertFalse(model.isTidying)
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
