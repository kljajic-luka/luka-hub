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
    XCTAssertEqual(row.lift(at: 13, spot: notes), [.tick, .ask(PhoneAsk(take: "a", kind: .finish, at: 13))])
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
    XCTAssertEqual(row.lift(at: 20.1, spot: notes), [.tick, .ask(PhoneAsk(take: "a", kind: .finish, at: 20.1))])
  }

  func testVoiceOverStartsAndEndsWithADoubleTap() {
    var row = ready(at: 10)
    let start = row.activate(at: 10, spot: notes, newTake: "a")
    XCTAssertEqual(start, [.ask(PhoneAsk(take: "a", kind: .start, at: 10)), .warm, .ask(PhoneAsk(take: "a", kind: .lock, at: 10))])
    XCTAssertEqual(row.face(at: 11), .listening(handsFree: true))
    XCTAssertEqual(row.activate(at: 15, spot: notes, newTake: "b"), [.tick, .ask(PhoneAsk(take: "a", kind: .finish, at: 15))])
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
    XCTAssertEqual(long.touchLost(at: 14, spot: notes), [.tick, .ask(PhoneAsk(take: "a", kind: .finish, at: 14))], "what he said is kept")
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
      ("text is selected", PhoneSpot(field: "notes", showing: 1, hasSelection: true)),
    ]
    return cases.filter { rule(notes, $0.1) == .land }.map(\.0)
  }

  func testWordsLandOnlyWhereHeSpoke() {
    XCTAssertEqual(wrongPlaces(PhoneSpot.landing), [])
    XCTAssertEqual(PhoneSpot.landing(spoken: notes, now: notes), .land)
    XCTAssertEqual(PhoneSpot.landing(spoken: PhoneSpot(field: nil, showing: 1), now: PhoneSpot(field: nil, showing: 1)), .land)
    XCTAssertEqual(PhoneSpot.landing(spoken: notes, now: PhoneSpot(field: "notes", showing: 1, hasSelection: true)), .ask)
  }

  func testAPlantedRuleThatTypesAnywayIsCaught() {
    XCTAssertEqual(wrongPlaces { _, _ in .land }.count, 5)
    XCTAssertEqual(wrongPlaces { $1?.field == $0.field ? .land : .keep }, ["the keyboard came back in the same field", "text is selected"])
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
