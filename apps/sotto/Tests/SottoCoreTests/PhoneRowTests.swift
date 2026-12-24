import XCTest

@testable import SottoCore

final class PhoneRowTests: XCTestCase {
  private let notes = PhoneSpot(field: "notes", showing: 1)

  private func ready(at now: Double = 0, news: PhoneNews? = nil) -> PhoneRow {
    var row = PhoneRow()
    row.modelReady = true
    _ = row.heard(PhoneStatus(at: now, holding: true, news: news), at: now, spot: nil)
    return row
  }
  /// The app answers, and goes on saying that it is there.
  private func tell(_ row: inout PhoneRow, _ state: PhoneNews.State, _ now: Double, record: String? = nil, full: Bool? = nil, holding: Bool = true, spot: PhoneSpot? = nil) -> [PhoneRow.Effect] {
    row.heard(PhoneStatus(at: now, holding: holding, news: PhoneNews(take: "a", state: state, record: record, full: full)), at: now, spot: spot ?? notes)
  }
  private func talking(at now: Double = 10) -> PhoneRow {
    var row = ready(at: now)
    _ = row.press(at: now, newTake: "a")
    _ = tell(&row, .listening, now + 0.02)
    return row
  }
  private func writing() -> PhoneRow {
    var row = talking()
    _ = row.lift(at: 13, spot: notes)
    _ = tell(&row, .saved, 13.3, record: "r")
    return row
  }

  func testAHeldTakeFromTheTouchToTheField() {
    var row = ready(at: 10)
    XCTAssertEqual(row.face(at: 10), .ready)
    XCTAssertEqual(row.press(at: 10, newTake: "a"), [.ask(PhoneAsk(take: "a", kind: .start, at: 10)), .warm], "the models wake while he talks")
    XCTAssertEqual(row.face(at: 10), .listening(handsFree: false))
    XCTAssertEqual(tell(&row, .listening, 10.02), [.tick])
    XCTAssertEqual(tell(&row, .listening, 10.1), [], "one tick")
    XCTAssertEqual(row.lift(at: 13, spot: notes), [.tick, .ask(PhoneAsk(take: "a", kind: .finish, at: 13)), .warm])
    XCTAssertEqual(row.face(at: 13), .writing)
    XCTAssertEqual(tell(&row, .saved, 13.3, record: "r"), [.read(record: "r")])
    XCTAssertEqual(tell(&row, .saved, 13.4, record: "r"), [], "it is read once")
    XCTAssertEqual(row.written("Tea at four.", record: "r", at: 13.6, spot: notes), [.land(record: "r", text: "Tea at four.")])
    XCTAssertEqual(row.face(at: 13.6), .ready)
  }

  func testATapIsHandsFreeAndTheSecondTapEndsIt() {
    var row = talking()
    XCTAssertEqual(row.lift(at: 10.1, spot: notes), [.ask(PhoneAsk(take: "a", kind: .lock, at: 10.1))])
    XCTAssertEqual(row.face(at: 12), .listening(handsFree: true))
    XCTAssertEqual(row.press(at: 20, newTake: "b"), [])
    XCTAssertEqual(row.lift(at: 20.1, spot: notes), [.tick, .ask(PhoneAsk(take: "a", kind: .finish, at: 20.1)), .warm])
  }

  func testVoiceOverStartsAndEndsWithADoubleTap() {
    var row = ready(at: 10)
    let start = row.activate(at: 10, spot: notes, newTake: "a")
    XCTAssertEqual(start, [.ask(PhoneAsk(take: "a", kind: .start, at: 10)), .warm, .ask(PhoneAsk(take: "a", kind: .lock, at: 10))])
    XCTAssertEqual(row.face(at: 11), .listening(handsFree: true))
    XCTAssertEqual(row.activate(at: 15, spot: notes, newTake: "b"), [.tick, .ask(PhoneAsk(take: "a", kind: .finish, at: 15)), .warm])
  }

  func testTheWaysToCancel() {
    var held = talking()
    held.slide(away: true)
    XCTAssertEqual(held.face(at: 11), .letGo)
    held.slide(away: false)
    XCTAssertEqual(held.face(at: 11), .listening(handsFree: false), "back on the pill it goes on")
    held.slide(away: true)
    // The gesture's own clock runs in `tick`: before it, a take is only a touch.
    _ = held.tick(at: 10.3)
    XCTAssertEqual(held.lift(at: 12, spot: notes), [.tick, .ask(PhoneAsk(take: "a", kind: .cancel, at: 12))])
    XCTAssertEqual(held.phase, .idle)

    var free = talking()
    _ = free.lift(at: 10.1, spot: notes)
    XCTAssertEqual(free.cancel(at: 12), [.tick, .ask(PhoneAsk(take: "a", kind: .cancel, at: 12))])

    // Hands-free, and the second tap slides off the pill: he did not mean to end it.
    var slip = talking()
    _ = slip.lift(at: 10.1, spot: notes)
    _ = slip.press(at: 12, newTake: "b")
    slip.slide(away: true)
    XCTAssertEqual(slip.lift(at: 12.2, spot: notes), [])
    XCTAssertEqual(slip.face(at: 13), .listening(handsFree: true))
  }

  func testATouchIOSTakesAway() {
    var short = talking()
    XCTAssertEqual(short.touchLost(at: 10.1, spot: notes), [.ask(PhoneAsk(take: "a", kind: .discard, at: 10.1))])
    var long = talking()
    XCTAssertEqual(long.touchLost(at: 14, spot: notes), [.tick, .ask(PhoneAsk(take: "a", kind: .finish, at: 14)), .warm], "what he said is kept")
  }

  func testWhatThePillShowsWhenNothingRuns() {
    let table: [(String, (inout PhoneRow) -> Void, PhoneFace, PhoneLine?)] = [
      ("no Full Access", { $0.fullAccess = false }, .noFullAccess, .fullAccess),
      ("no model", { $0.modelThere = false }, .setupNotFinished, nil),
      ("no microphone", { _ = $0.heard(PhoneStatus(at: 10, holding: false, microphoneAllowed: false), at: 10, spot: nil) }, .setupNotFinished, nil),
      ("never opened", { $0 = PhoneRow() }, .needsApp, nil),
      ("the time is over", { _ = $0.heard(PhoneStatus(at: 10, holding: false, ended: .timeOver), at: 10, spot: nil) }, .needsApp, nil),
      ("a call", { _ = $0.heard(PhoneStatus(at: 10, holding: false, ended: .taken), at: 10, spot: nil) }, .needsApp, .taken),
      ("the app was ended", { _ = $0.heard(PhoneStatus(at: 2, holding: true), at: 10, spot: nil) }, .needsApp, nil),
      ("held", { _ in }, .ready, nil),
    ]
    for (name, change, face, line) in table {
      var row = ready(at: 10)
      change(&row)
      XCTAssertEqual(row.face(at: 10), face, name)
      XCTAssertEqual(row.line(at: 10), line, name)
      if face != .ready { XCTAssertEqual(row.press(at: 10, newTake: "a"), [], "\(name): the pill starts nothing") }
    }
  }

  func testAnAppThatDoesNotAnswer() {
    var row = ready(at: 10)
    _ = row.press(at: 10, newTake: "a")
    XCTAssertEqual(row.tick(at: 10.7), [])
    XCTAssertEqual(row.tick(at: 10.8), [.ask(PhoneAsk(take: "a", kind: .discard, at: 10.8))], "a late start is thrown away")
    XCTAssertEqual(row.face(at: 10.8), .needsApp, "whatever its last status said")
    XCTAssertEqual(row.line(at: 10.8), .appGone)
    XCTAssertNil(row.line(at: 16))
    _ = row.heard(PhoneStatus(at: 12, holding: true), at: 12, spot: nil)
    XCTAssertEqual(row.face(at: 12), .ready)
  }

  // MARK: Nothing of another take

  func testNewsOfAnotherTakeChangesNothing() {
    // Planted: an app that is late, or that still speaks of the take before.
    for state in [PhoneNews.State.listening, .saved, .noSound, .cancelled, .failed] {
      let other = PhoneStatus(at: 12, holding: true, news: PhoneNews(take: "b", state: state, record: "old"))
      var asked = ready(at: 10)
      _ = asked.press(at: 10, newTake: "a")
      let before = asked.phase
      XCTAssertEqual(asked.heard(other, at: 10.1, spot: notes), [], "\(state)")
      XCTAssertEqual(asked.phase, before, "\(state): it is no answer to this take")

      var talk = talking()
      let talks = talk.phase
      XCTAssertEqual(talk.heard(other, at: 12, spot: notes), [], "\(state)")
      XCTAssertEqual(talk.phase, talks, "\(state): he goes on talking")

      var write = talking()
      _ = write.lift(at: 13, spot: notes)
      let writes = write.phase
      XCTAssertEqual(write.heard(other, at: 13.1, spot: notes), [], "\(state)")
      XCTAssertEqual(write.phase, writes, "\(state): the words of the other take are not read")
    }
  }

  func testWordsOfAnOlderTakeDoNotLand() {
    var row = writing()
    XCTAssertEqual(row.written("Old words.", record: "old", at: 13.5, spot: notes), [.keep(record: "old")])
    XCTAssertEqual(row.face(at: 13.5), .writing, "the new take is still being written")
    XCTAssertEqual(row.written("Tea.", record: "r", at: 13.6, spot: notes), [.land(record: "r", text: "Tea.")])
  }

  func testWritingDoesNotGoOnForEver() {
    var row = writing()
    XCTAssertEqual(row.tick(at: 72.9), [], "a minute from the end of the take")
    XCTAssertEqual(row.tick(at: 73), [.keep(record: "r")])
    XCTAssertEqual(row.line(at: 73), .notWritten)
    XCTAssertEqual(row.written("Tea.", record: "r", at: 74, spot: notes), [.keep(record: "r")], "and it does not land after that")
  }

  // MARK: A signal that is lost

  /// The keyboard and the app with every signal between them lost: each only looks from time to
  /// time. Gives what he said that was not kept, or nil when the take did not start.
  private func startsWithoutSignals(keyboardFirst: Double, appFirst: Double, keyboardEvery: ((PhoneRow) -> Double)? = nil, appEvery: ((PhoneDesk) -> Double)? = nil) -> Double? {
    var row = PhoneRow()
    var desk = PhoneDesk()
    _ = desk.opened(at: 9)
    _ = row.heard(desk.status(at: 9, microphoneAllowed: true), at: 9, spot: nil)
    var asks = row.press(at: 10, newTake: "a").compactMap { effect -> PhoneAsk? in if case .ask(let ask) = effect { ask } else { nil } }
    var written = desk.status(at: 9, microphoneAllowed: true)
    var (nextTick, lastLook, nextApp) = (10 + keyboardFirst, 9.99, 10 + appFirst)
    var kept: Double?
    for step in 0...300 {
      let now = 10 + Double(step) / 100
      if now >= nextApp {
        for ask in asks where desk.asked(ask, at: now).contains(.keep(from: 10)) { kept = now - 10 }
        asks = []
        written = desk.status(at: now, microphoneAllowed: true)
        nextApp = now + (appEvery?(desk) ?? desk.lookEvery ?? 9)
      }
      if now >= nextTick {
        if now - lastLook >= keyboardEvery?(row) ?? row.lookEvery {
          lastLook = now
          _ = row.heard(written, at: now, spot: notes)
        }
        _ = row.tick(at: now)
        nextTick = now + 0.1
      }
      if case .talking(_, _, true) = row.phase { return kept }
      if row.phase == .idle { return nil }
    }
    return nil
  }

  func testATakeStartsWhenEverySignalIsLost() throws {
    var holding = PhoneDesk()
    _ = holding.opened(at: 9)
    // Wherever in its interval the app is when he presses.
    let offsets = stride(from: 0.0, through: try XCTUnwrap(holding.lookEvery), by: 0.05)
    for keyboard in [0.0, 0.05, 0.1] {
      for app in offsets {
        let lost = startsWithoutSignals(keyboardFirst: keyboard, appFirst: app)
        XCTAssertNotNil(lost, "the row gave up on an app that was there: \(keyboard), \(app)")
        XCTAssertLessThanOrEqual(lost ?? 9, 0.26)
      }
    }
    // Planted: each side looks once a second, as the first version did.
    XCTAssertNil(startsWithoutSignals(keyboardFirst: 0.1, appFirst: 0.2, keyboardEvery: { _ in 1 }))
    XCTAssertNil(startsWithoutSignals(keyboardFirst: 0.1, appFirst: 0.9, appEvery: { _ in 1 }))
  }

  func testTheRowLooksOftenOnlyWhileAnAnswerIsDue() {
    var row = ready(at: 10)
    XCTAssertEqual(row.lookEvery, 1)
    _ = row.press(at: 10, newTake: "a")
    XCTAssertEqual(row.lookEvery, 0)
    _ = tell(&row, .listening, 10.1)
    XCTAssertEqual(row.lookEvery, 1)
    _ = row.lift(at: 13, spot: notes)
    XCTAssertEqual(row.lookEvery, 0, "the words wait for this one")
    _ = tell(&row, .saved, 13.3, record: "r")
    XCTAssertEqual(row.lookEvery, 1)
  }

  func testAnAppThatIsEndedInTheMiddle() {
    var talk = talking()
    XCTAssertEqual(talk.tick(at: 16), [])
    _ = talk.tick(at: 17)
    XCTAssertEqual(talk.phase, .idle)
    XCTAssertEqual(talk.line(at: 17), .appGone)
    var save = talking()
    _ = save.lift(at: 12, spot: notes)
    _ = save.tick(at: 16)
    XCTAssertEqual(save.line(at: 16), .appGone)
  }

  func testHowATakeCanEndWithoutWords() {
    for (state, line) in [(PhoneNews.State.noSound, PhoneLine.noSound), (.failed, .notSaved), (.refused, .notStarted), (.silent, nil), (.cancelled, nil)] as [(PhoneNews.State, PhoneLine?)] {
      var row = talking()
      XCTAssertEqual(tell(&row, state, 12.5), [])
      XCTAssertEqual(row.phase, .idle)
      XCTAssertEqual(row.line(at: 12.6), line)
      XCTAssertEqual(row.face(at: 12.6), .ready, "the next take can start")
    }
    var unread = writing()
    XCTAssertEqual(unread.written(nil, record: "r", at: 14, spot: notes), [.keep(record: "r")])
    XCTAssertEqual(unread.line(at: 14), .notWritten)
    var empty = writing()
    XCTAssertEqual(empty.written("  ", record: "r", at: 14, spot: notes), [])
    XCTAssertNil(empty.line(at: 14))
  }

  func testTheAppEndsTheTake() {
    // A call: what he said until then lands, and then the row says why the pill is off.
    var call = talking()
    XCTAssertEqual(tell(&call, .saved, 12, record: "r", holding: false), [.tick, .read(record: "r")])
    var full = talking()
    _ = tell(&full, .saved, 12, record: "r", full: true)
    XCTAssertEqual(full.written("Tea.", record: "r", at: 12.5, spot: notes), [.land(record: "r", text: "Tea.")])
    XCTAssertEqual(full.line(at: 12.6), .full)
  }

  func testGettingReadyIsSaidWhileTheModelLoads() {
    var row = ready(at: 10)
    row.modelReady = false
    XCTAssertEqual(row.face(at: 10), .ready, "he can talk at once")
    _ = row.press(at: 10, newTake: "a")
    _ = tell(&row, .listening, 10.02)
    _ = row.lift(at: 12, spot: notes)
    XCTAssertEqual(row.face(at: 12), .gettingReady)
    XCTAssertEqual(row.line(at: 12), .firstLoad)
    row.modelReady = true
    XCTAssertEqual(row.face(at: 12), .writing)
  }

  // MARK: Nothing lands in another field

  private typealias Rule = (PhoneSpot, PhoneSpot?) -> PhoneSpot.Landing

  /// Every way the place can change between the last word and the text. Gives the names of the
  /// cases where the rule typed although it was the wrong place.
  private func wrongPlaces(_ rule: Rule) -> [String] {
    let cases: [(String, PhoneSpot?)] = [
      ("another field", PhoneSpot(field: "mail", showing: 1)),
      ("the keyboard is gone", nil),
      ("the keyboard came back in the same field", PhoneSpot(field: "notes", showing: 2)),
      ("it came back and the field has no name", PhoneSpot(field: nil, showing: 2)),
      ("the field he is in now has no name", PhoneSpot(field: nil, showing: 1)),
      ("text is selected", PhoneSpot(field: "notes", showing: 1, hasSelection: true)),
    ]
    let nameless = PhoneSpot(field: nil, showing: 1)
    return cases.filter { rule(notes, $0.1) == .land }.map(\.0) + (rule(nameless, notes) == .land ? ["the field he spoke in had no name"] : [])
  }

  func testWordsLandOnlyWhereHeSpoke() {
    XCTAssertEqual(wrongPlaces(PhoneSpot.landing), [])
    XCTAssertEqual(PhoneSpot.landing(spoken: notes, now: notes), .land)
    XCTAssertEqual(PhoneSpot.landing(spoken: PhoneSpot(field: nil, showing: 1), now: PhoneSpot(field: nil, showing: 1)), .land)
    XCTAssertEqual(PhoneSpot.landing(spoken: notes, now: PhoneSpot(field: "notes", showing: 1, hasSelection: true)), .ask)
  }

  func testAPlantedRuleThatTypesAnywayIsCaught() {
    XCTAssertEqual(wrongPlaces { _, _ in .land }.count, 7)
    XCTAssertEqual(wrongPlaces { $1?.field == $0.field ? .land : .keep }, ["the keyboard came back in the same field", "text is selected"])
    // The first version of the rule: names are compared only when both are there.
    let bothNamed: Rule = { spoken, now in
      guard let now, now.showing == spoken.showing else { return .keep }
      if let before = spoken.field, let after = now.field, before != after { return .keep }
      return now.hasSelection ? .ask : .land
    }
    XCTAssertEqual(wrongPlaces(bothNamed), ["the field he is in now has no name", "the field he spoke in had no name"])
  }

  func testTheRowKeepsTheWordsWhenThePlaceChanged() {
    var other = writing()
    XCTAssertEqual(other.written("Tea.", record: "r", at: 14, spot: PhoneSpot(field: "mail", showing: 1)), [.keep(record: "r")])
    XCTAssertEqual(other.line(at: 14), .keptInApp)

    var hidden = writing()
    XCTAssertEqual(hidden.hidden(at: 13.4), [])
    XCTAssertEqual(hidden.written("Tea.", record: "r", at: 14, spot: PhoneSpot(field: "notes", showing: 2)), [.keep(record: "r")], "nothing lands later by itself")

    var gone = talking()
    XCTAssertEqual(gone.hidden(at: 12), [.ask(PhoneAsk(take: "a", kind: .finish, at: 12))], "the take is saved, not lost")
    XCTAssertEqual(tell(&gone, .saved, 12.3, record: "r"), [], "and it is not read here")
    XCTAssertEqual(gone.written("Tea.", record: "r", at: 14, spot: notes), [.keep(record: "r")])
  }

  func testSelectedTextIsReplacedOnlyByAPress() {
    let selected = PhoneSpot(field: "notes", showing: 1, hasSelection: true)
    var row = writing()
    XCTAssertEqual(row.written("Tea.", record: "r", at: 14, spot: selected), [])
    XCTAssertEqual(row.face(at: 60), .replace, "it waits as long as it takes")
    XCTAssertEqual(row.line(at: 60), .selected)
    var pressed = row
    XCTAssertEqual(pressed.replace(spot: selected, at: 61), [.land(record: "r", text: "Tea.")])
    var moved = row
    XCTAssertEqual(moved.replace(spot: PhoneSpot(field: "mail", showing: 1), at: 61), [.keep(record: "r")])
    var dropped = row
    XCTAssertEqual(dropped.cancel(at: 61), [.keep(record: "r")])
    XCTAssertEqual(row.hidden(at: 61), [.keep(record: "r")])
  }

  // MARK: The other keys

  func testDeleteGoesFasterAndThenByWord() {
    XCTAssertEqual(PhoneDelete.step(held: 0, before: "one two").characters, 1)
    XCTAssertEqual(PhoneDelete.step(held: 1, before: "one two").characters, 1)
    for (before, count) in [("one two", 3), ("one two  ", 5), ("one\n", 1), ("one\n  ", 2), ("one", 3), ("", 1), ("naïve café", 4)] {
      XCTAssertEqual(PhoneDelete.step(held: 3, before: before).characters, count, before)
    }
    XCTAssertEqual(PhoneDelete.step(held: 3, before: nil).characters, 1)
  }

  func testReturnSaysWhatTheFieldAsksFor() {
    XCTAssertNil(PhoneReturn.title(0))
    XCTAssertEqual(PhoneReturn.title(7), "send")
    XCTAssertEqual(PhoneReturn.title(6), "search")
    XCTAssertNil(PhoneReturn.title(99))
  }
}
