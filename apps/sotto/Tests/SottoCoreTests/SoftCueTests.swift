import XCTest

@testable import SottoCore

/// The rules around the built-in model (ADR 0086 decision 5). Every line is made up.
final class SoftCueTests: XCTestCase {
  private func choices(_ text: String) -> [String] { SoftCue.found(in: text).flatMap(\.choices) }

  func testEachSoftCueWakesTheModelWithWhatMayGo() {
    let table: [(String, [String])] = [
      ("Meet on Thursday, actually Friday.", ["Thursday"]),
      ("Bring the red folder, sorry, the green folder.", ["the red folder"]),
      ("Call the baker, wait, the butcher.", ["the baker"]),
      ("Store it in the attic, rather in the cellar.", ["in the attic"]),
      ("The wall is white, or rather cream.", ["white"]),
      ("Feed the cat, I meant the dog.", ["the cat"]),
      ("Wake me at six, make that seven.", ["six"])
    ]
    for (line, wanted) in table {
      XCTAssertTrue(TakeBack.wakes(line), line)
      for run in wanted { XCTAssertTrue(choices(line).contains(run), "\(line) offers \(choices(line))") }
    }
  }

  func testAPlainWordDoesNotWakeTheModel() {
    let plain = [
      "I actually like it.", "Actually, I prefer the window seat.", "The bridge is closed, actually.",
      "Sorry I am late.", "I'm so sorry, the glass broke.", "The lift is broken, sorry for the trouble.",
      "Wait for me at the door.", "Stir the sauce, wait five minutes, then serve.", "Knock twice, wait, then open the door.",
      "I would rather walk.", "Use a pencil rather than a pen.", "The room is big, rather dark.",
      "I meant what I said.", "She knew what I meant, the old house.", "When I wrote Sunday, I meant this Sunday.",
      "Make that a habit.", "I will make that call on Monday.", "They sold two houses and actually kept three.",
      "I'm on the train to Vienna, sorry, Ana.", "I missed the call, sorry, I was driving.", "No cue in this one."
    ]
    for line in plain { XCTAssertFalse(TakeBack.wakes(line), "\(line) offers \(choices(line))") }
  }

  func testWithNoCommaItCountsOnlyBetweenTwoOfAKind() {
    XCTAssertEqual(choices("Lunch is on Wednesday wait Thursday."), ["Wednesday"])
    XCTAssertEqual(choices("The gym opens at 7 actually at 8."), ["at 7"])
    XCTAssertEqual(choices("Ask the crew to wait outside the gate."), [])
    XCTAssertEqual(choices("They left on Monday and actually came back on Tuesday."), [])
  }

  func testWhatGoesNeedsSomethingInItsPlace() {
    // A number whose noun would be lost, a day with no other day, a clause of its own.
    XCTAssertEqual(choices("Order five pizzas, make that six."), [])
    XCTAssertEqual(choices("Come on Thursday evening, actually Friday."), [])
    XCTAssertEqual(choices("Dinner is at eight, sorry, no dogs."), [])
    XCTAssertEqual(choices("We are closed on Sunday, sorry, come back on Monday."), [])
    XCTAssertEqual(choices("The cake is gone, sorry, the kids were hungry."), [])
    XCTAssertEqual(choices("Mix the eggs, wait, add the flour."), [])
    XCTAssertEqual(choices("Bring your coat, actually your scarf too."), [])
  }

  func testMoreSaidIsNotACorrection() {
    let more = [
      "The kids are asleep, actually sound asleep.", "The tickets are cheap, actually free.", "She plays chess, actually professionally.",
      "Her brother came, actually a nice guy.", "We ate at home, actually on the balcony.", "Paul fixed the sink, actually the whole kitchen.",
      "She has two sons, actually twins.", "Try the cheese, actually delicious.",
      "We ran out of bread, sorry, busy morning.", "There is a hole in the roof, sorry, wet floor."
    ]
    for line in more { XCTAssertEqual(choices(line), [], line) }
  }

  func testAWholeSentenceGoesOnlyWhenItStartsAgain() {
    XCTAssertEqual(choices("Close the front window. Sorry, close the back window."), ["Close the front window"])
    XCTAssertEqual(choices("I'll call on Sunday, sorry, I'll call on Saturday."), ["I'll call on Sunday"])
    XCTAssertEqual(choices("I can't come on Saturday, sorry, I have a wedding."), [])
    XCTAssertEqual(choices("The first floor is for guests. Actually, the second floor is empty."), [])
  }

  func testTwoOfAKindAreSettledInCodeAndTheRestIsAsked() {
    func certain(_ line: String) -> String? { SoftCue.found(in: line).first?.certain }
    XCTAssertEqual(certain("Meet on Thursday, actually Friday."), "Thursday")
    XCTAssertEqual(certain("Pick up the kids at four, wait, at five."), "at four")
    XCTAssertEqual(certain("The rent is 900, sorry, 950 a month."), "900")
    XCTAssertEqual(certain("Wear the black shoes, actually the brown shoes."), "the black shoes")
    XCTAssertEqual(certain("Sotto, make this formal, wait, make it friendly."), "make this formal")
    // Without the name the same words could be the next step, so the model is asked.
    XCTAssertNil(certain("Make this formal, wait, make it friendly."))
    XCTAssertNil(certain("Call the baker, wait, the butcher."))
    // Planted: the ends match and the beginnings do not. Cutting here made "I green tea."
    XCTAssertNil(certain("I like tea, actually green tea."))
  }

  /// No plain line may be changed by code alone, where no model could still say no.
  func testNoPlainLineIsSettledInCode() throws {
    for file in ["golden-soft-cues.json", "tuning-soft-cues.json", "golden-takebacks.json"] {
      for line in try lines(file).keep { XCTAssertTrue(SoftCue.found(in: line).allSatisfy { $0.certain == nil }, line) }
    }
  }

  func testTheTextIsHisWithOneRunTakenOut() throws {
    func settled(_ line: String, _ picked: String) -> String? { SoftCue.found(in: line).first?.settled(picked) }
    XCTAssertEqual(settled("Hello there. Meet on Thursday, actually Friday. See you.", "Thursday"), "Hello there. Meet on Friday. See you.")
    XCTAssertEqual(settled("Give Boris, actually Lena, the spare key.", "Boris"), "Give Lena the spare key.", "the second comma closed the aside")
    XCTAssertEqual(settled("We leave on the fifth. Actually, on the sixth.", "on the fifth"), "We leave on the sixth.")
    XCTAssertEqual(settled("Close the front window. Sorry, close the back window.", "Close the front window"), "Close the back window.")
    // Planted: an answer that is none of the runs changes nothing, whatever the model writes.
    let line = "Meet on Thursday, actually Friday."
    for bad in ["nothing", "", "Friday", "Meet", "thursday", "Meet on Thursday", "Meet on Friday."] { XCTAssertNil(settled(line, bad), bad) }
  }

  func testTheNameIsNeverTakenOutAndNeverMade() throws {
    let line = "Sotto, make this formal, wait, make it friendly."
    let cue = try XCTUnwrap(SoftCue.found(in: line).first)
    XCTAssertFalse(cue.input.contains("Sotto"))
    let result = try XCTUnwrap(cue.settled("make this formal"))
    XCTAssertEqual(result, "Sotto, make it friendly.")
    XCTAssertEqual(TakeBack.checked(result, original: line), result)
    // A measured spelling is the name too.
    XCTAssertFalse(try XCTUnwrap(SoftCue.found(in: line.replacingOccurrences(of: "Sotto", with: "Soto"), spellings: ["soto"]).first).input.contains("Soto"))
    // Planted: a cut that would make a direction out of a sentence is refused by the guard.
    let planted = "Ask Bruno, actually Sotto, make tea."
    XCTAssertEqual(TakeBack.checked("Sotto, make tea.", original: planted), planted)
  }

  func testAPlainCueElsewhereInTheTakeStaysAndIsNoReasonToRefuse() throws {
    let line = "I actually liked it. Reserve the court for Tuesday, sorry, for Monday."
    let cues = SoftCue.found(in: line)
    XCTAssertEqual(cues.count, 1)
    let result = try XCTUnwrap(cues[0].settled("for Tuesday"))
    XCTAssertEqual(result, "I actually liked it. Reserve the court for Monday.")
    XCTAssertEqual(TakeBack.checked(result, original: line), result)
    // Once it is carried out nothing is left to ask, so a second pass cannot take more.
    XCTAssertFalse(TakeBack.wakes(result))
    // A hard cue that is still in the answer is refused, as before.
    let hard = "Bring tea, no wait, coffee and a cup, no wait, a mug."
    XCTAssertEqual(TakeBack.checked("Bring coffee and a cup, no wait, a mug.", original: hard), hard)
  }

  // MARK: The two files of made-up lines

  private struct Lines: Decodable {
    let correct: [[String]]
    let keep: [String]
  }

  private func lines(_ file: String) throws -> Lines {
    let ops = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../ops/sotto/\(file)")
    return try JSONDecoder().decode(Lines.self, from: Data(contentsOf: ops))
  }

  /// How often code offers the right cut. The model can only be as good as this.
  func testTheRulesOfferTheRightCut() throws {
    for (file, atLeast) in [("golden-soft-cues.json", 28), ("tuning-soft-cues.json", 82)] {
      let set = try lines(file)
      let reachable = set.correct.filter { pair in
        SoftCue.found(in: pair[0]).contains { cue in cue.choices.contains { cue.settled($0) == pair[1] } }
      }
      XCTAssertGreaterThanOrEqual(reachable.count, atLeast, file)
    }
  }

  /// Most plain lines never reach the model, so it cannot get them wrong.
  func testMostPlainLinesNeverReachTheModel() throws {
    let scored = try lines("golden-soft-cues.json").keep.filter { TakeBack.wakes($0) }
    XCTAssertEqual(scored.count, 0, "\(scored)")
    let tuned = try lines("tuning-soft-cues.json").keep
    XCTAssertLessThanOrEqual(tuned.filter { TakeBack.wakes($0) }.count, tuned.count / 4)
  }
}
