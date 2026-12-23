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
    XCTAssertEqual(choices("She slept through Monday and actually worked on Tuesday."), [])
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
    XCTAssertEqual(choices("I can't lend you the bike, sorry, I need it myself."), [])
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

  /// Luka's own words on 2026-12-23, which slice 12 left as he said them: people say "no" first.
  func testANoInFrontOfTheCueBelongsToTheCorrection() {
    func fixed(_ line: String) -> String {
      guard let cue = SoftCue.found(in: line).first, let sure = cue.certain, let text = cue.settled(sure) else { return line }
      return TakeBack.checked(text, original: line)
    }
    let table = [
      ("Meet on Thursday, no, actually Friday.", "Meet on Friday."),
      ("Meet on Thursday no actually Friday.", "Meet on Friday."),
      ("Meet on Thursday. No, actually, Friday.", "Meet on Friday."),
      ("Meet on Thursday, no, sorry, Friday.", "Meet on Friday."),
      ("Meet on Thursday, no, Friday.", "Meet on Friday."),
      ("Meet on Thursday, no, on Friday.", "Meet on Friday."),
      ("Meet on Thursday, no, Friday, at noon.", "Meet on Friday at noon."),
      ("Meet on Thursday, no, actually Friday. The lamp is on and the kettle is off.", "Meet on Friday. The lamp is on and the kettle is off."),
      ("Plant six, no, make that seven.", "Plant seven."),
      ("Send the map to Marko, no, Petar.", "Send the map to Petar."),
      ("Send the map to Marko, no, sorry, Petar.", "Send the map to Petar."),
      ("Lend Marko, no, actually Petar, the ladder.", "Lend Petar the ladder."),
      ("Send the map to Marko, no, to Petar.", "Send the map to Petar."),
      ("The boat leaves from Split, no, actually from Zadar.", "The boat leaves from Zadar."),
      ("We go there by train, no, by bus.", "We go there by bus."),
      ("Feed the goats in the evening, no, in the morning.", "Feed the goats in the morning."),
      ("The fair is on the 3rd, no, the 4th of May.", "The fair is on the 4th of May."),
      ("The aunts come on Sunday morning, no, Monday evening.", "The aunts come on Monday evening."),
      ("They planted sixty trees, no, seventy trees yesterday.", "They planted seventy trees yesterday."),
      ("The well is on the left, no, on the right.", "The well is on the right."),
      ("Fill the small jug, no, the good jug.", "Fill the good jug."),
      ("Hang the blue curtain, no, the grey curtain.", "Hang the grey curtain."),
      ("Sotto, make this formal, no, make it friendly.", "Sotto, make it friendly.")
    ]
    for (line, wanted) in table {
      XCTAssertTrue(TakeBack.wakes(line), line)
      XCTAssertEqual(fixed(line), wanted, line)
    }
  }

  func testAPlainNoTakesNothingBack() {
    let plain = [
      "No, actually I like it.", "I told him no, actually twice.", "The answer is no, sorry.", "The answer is no, actually.",
      "Is it on Monday? No, Tuesday.", "Is it on Monday? No, actually Tuesday.",
      "Not on Monday, no, on Tuesday.", "It isn't Monday, no, actually Tuesday.", "It was never six, no, seven.",
      "Monday, no, Tuesday, yes.", "On Monday, yes, on Tuesday, no, on Wednesday, yes.", "Monday, no, Tuesday, no, Wednesday, maybe.",
      "Tea, no sugar.", "There is no Monday, no Tuesday, only work.", "Two said yes, two said no, three left.",
      "We have no bread, no, really.", "I like it, no, I love it.", "Rain on Monday. No, Tuesday was worse.",
      "She came at six. No, five people came.", "Nobody came on Monday, no, sorry, Tuesday.",
      "He said no, Monday is fine.", "Bring tea, no, wait here.",
      // Planted (the review of this fix): each of these lost a word he meant.
      "Is the party on Monday. No, Tuesday.", "I wonder if they open at six. No, seven.", "She asked whether it was Monday. No, Tuesday.",
      "He thinks it's two. No, three.", "He shouted Marko, no, Petar.", "“It opens Monday.” “No, Tuesday.”", "\"It opens Monday.\" \"No, Tuesday.\"",
      "I'm at the lake with Ana, no, Petar, come later.", "Monday, no, Tuesday, okay.", "For the picnic, Monday, no, Tuesday, fine.",
      // A second order may be one more thing to do, so it never takes back the first.
      "Take the ferry. No, take care of the dog.", "Hold the rope. No, hold on, somebody waves.", "Stop at the mill, no, stop worrying about rain.",
      "They walked two by two, no, by lamplight.", "So is the match on Monday. No, Tuesday.", "Mia, is the match on Monday. No, Tuesday.",
      "I heard the fair is on Monday. No, Tuesday.", "The sign says at two, no, at three, according to Ana.", "I like the cake, no, actually the cream tastes better.",
      "I hardly swim on Monday, no, on Tuesday.", "I doubt it opens on Monday, no, on Tuesday.", "Any day except Monday, no, Tuesday."
    ]
    for line in ["Bring the rope. No, wait for me at the gate.", "Go ahead, no, wait here."] { XCTAssertFalse(TakeBack.wakes(line), line) }
    XCTAssertTrue(TakeBack.detected("Bring the rope, no wait, the ladder."))
    for line in plain { XCTAssertFalse(TakeBack.wakes(line), "\(line) offers \(choices(line))") }
    // With no pause before it, the "no" is what he says and the cue stands alone, as before.
    XCTAssertEqual(choices("Say no, actually say yes."), ["Say no"])
  }

  /// Planted (the review of this fix): every start was tried against the whole sentence, and
  /// 11,500 characters with no comma took 3.2 s. These took 2.1 s, and 0.05 s since.
  func testALongTakeWithNoFullStopStaysQuick() {
    let run = Array(repeating: "and then we walked along the river", count: 170).joined(separator: " ")
    let start = ProcessInfo.processInfo.systemUptime
    _ = TakeBack.wakes("\(run) no, actually the river \(run)") || TakeBack.wakes("\(run), no, the river \(run)")
    XCTAssertLessThan(ProcessInfo.processInfo.systemUptime - start, 0.5)
  }

  /// Planted (the review of slice 12): code alone made "I'll be there at five minutes late." of
  /// the first of these, because a number stood on both sides of the cue.
  func testANumberOrADayThatOpensANewStatementReplacesNothing() {
    let plain = [
      "I'll be there at six, sorry, five minutes late.", "The train leaves at nine, sorry, ten minutes late.",
      "We close at six, sorry, two hours ago.", "I have lived here since 2010, actually 14 years now.",
      "The call is at three, wait, two people dropped out.", "We can meet on Monday, actually Tuesday suits me better.",
      "The bus was due at four, sorry, twenty minutes.", "I moved here in 2010, actually 14 years.",
      "The table is for six, wait, eight guests arrived.", "We start at three, sorry, two of the chairs broke.",
      "My flight is on Sunday, sorry, Monday morning got cancelled.", "The bus runs from two to three, sorry, three to four."
    ]
    for line in plain { XCTAssertEqual(choices(line), [], line) }
    // The same shapes where the new number does end the thought.
    XCTAssertEqual(choices("Bake it for thirty, I meant forty minutes."), ["thirty"])
    XCTAssertEqual(choices("The invoice is for 310, sorry, 130 euros."), ["310"])
    XCTAssertEqual(choices("The train leaves at nine, sorry, ten in the evening."), ["nine"])
    XCTAssertEqual(choices("The bus runs from two to three, sorry, from three to four."), ["from two to three"])
  }

  /// Planted (the review of slice 12): "The rent is 1,200, sorry, 2,300 euros." landed as
  /// "The rent is 1,2,300 euros."
  func testANumberIsNeverCutInTheMiddle() {
    let table = [
      ("The rent is 1,200, sorry, 2,300 euros.", "The rent is 2,300 euros."),
      ("The rent is 1,200, actually 2,300, with heating.", "The rent is 2,300 with heating."),
      ("It costs 1,250, wait, 2,350 euros.", "It costs 2,350 euros."),
      ("The bill is twenty five, sorry, thirty six euros.", "The bill is thirty six euros."),
      ("The bill is twenty-five, sorry, thirty-six euros.", "The bill is thirty-six euros."),
      ("We need two hundred, make that three hundred chairs.", "We need three hundred chairs."),
      ("We need a hundred, make that two hundred chairs.", "We need two hundred chairs."),
      ("We need two hundred and ten, make that three hundred and ten chairs.", "We need three hundred and ten chairs."),
      ("It is two point five, sorry, three point five metres.", "It is three point five metres."),
      ("Call me at 9 30, sorry, 10 45.", "Call me at 10 45."),
      ("The code is 12 34, sorry, 56 78.", "The code is 56 78.")
    ]
    for (line, wanted) in table {
      let cue = SoftCue.found(in: line).first
      XCTAssertEqual(cue?.choices.count, 1, line)
      XCTAssertEqual(cue?.certain.flatMap { cue?.settled($0) }, wanted, line)
    }
    // Only the end of a long number said again: nobody can tell what the whole is.
    XCTAssertEqual(choices("Call 555 12 34, sorry, 35."), [])
  }

  /// Planted (the review of slice 12): "I talked to the nurse helped more."
  func testANewThingWithAVerbOfItsOwnReplacesNothing() {
    let plain = [
      "I talked to the doctor, actually the nurse helped more.", "We went to the beach, actually the water felt warm.",
      "I put the box in the garage, sorry, the shelf broke.", "I like the first song, actually the second song bored me.",
      "Let's take the car, wait, the keys got lost.", "Bring the laptop, wait, the charger broke.",
      "I saw Peter, wait, Ana called.", "Ask Tom, wait, Ben from work quit.", "Ask the cook, wait, the waiter at the bar knows.",
      "I left it at home, sorry, at work everyone needs one."
    ]
    for line in plain { XCTAssertEqual(choices(line), [], line) }
    XCTAssertEqual(choices("I like the first song, actually the second song."), ["the first song"])
    XCTAssertEqual(choices("Ask the cook, wait, the waiter at the bar."), ["the cook"])
    XCTAssertEqual(choices("Tell the driver, wait, the guide to come at ten."), ["the driver"])
  }

  /// One line for each rule that refuses, which only that rule holds back. Take a rule out and
  /// its line fails (the review of slice 12 found 14 that nothing held).
  func testEachRefusalHasALineOfItsOwn() {
    let table: [(String, [String])] = [
      ("Bake it for ten, wait five minutes.", []),
      ("She said, wait, the door.", []),
      ("We need help, wait, more.", []),
      ("Buy milk, wait, eggs, bread too.", []),
      ("Ask the manager, wait, the car, it rolls away.", []),
      ("Please drink tea, or rather drink coffee.", ["drink tea"]),
      ("Bring ice, wait, in a box.", []),
      ("Drive to Bergen from Oslo, wait, to Narvik.", []),
      ("The ferry goes by five, sorry, at six.", ["by five"]),
      ("Drink tea at home, or rather drink coffee.", ["Drink tea at home"]),
      ("Bring a lamp for the desk, or rather the chair by the door.", ["the desk"]),
      ("Add milk, wait, stir.", []),
      ("It was a good dinner, or rather the best.", ["a good dinner"]),
      ("Take the bag with the red handle, wait, the box.", ["the red handle"]),
      ("She plays chess, wait, slowly.", []),
      ("Drive to Rome tomorrow, wait, on Monday.", ["tomorrow"]),
      ("The bus runs from two to three, sorry, four to five.", []),
      ("Put it on the table, wait, on the.", []),
      ("Dinner is at six, wait, two of us.", []),
      ("The bell rings at six, sorry, five times.", []),
      ("We can meet on Monday, actually Tuesday at the lake suits us.", []),
      ("The winners are six, seven, sorry, eight.", ["seven"])
    ]
    for (line, wanted) in table { XCTAssertEqual(choices(line), wanted, line) }
  }

  /// Before the reach was bounded this took more than four seconds, outside the deadline.
  func testALongTakeWithNoFullStopDoesNotKeepHimWaiting() {
    let long = (0..<900).map { "word\($0)" }.joined(separator: " ")
    let start = ProcessInfo.processInfo.systemUptime
    XCTAssertFalse(SoftCue.found(in: "\(long), actually green, \(long), wait, blue, \(long), or rather red.").isEmpty)
    XCTAssertLessThan(ProcessInfo.processInfo.systemUptime - start, 1.5)
  }

  func testLettersOfMoreThanOneUnitKeepTheirPlace() {
    let line = "Das Café war schön 👍🏽. Meet Zoë on Thursday, actually Friday."
    XCTAssertEqual(SoftCue.found(in: line).first?.settled("Thursday"), "Das Café war schön 👍🏽. Meet Zoë on Friday.")
  }

  func testACommaOfAListStays() {
    let line = "Invite Ana, actually Ben, Carl and Dora."
    XCTAssertEqual(SoftCue.found(in: line).first?.settled("Ana"), "Invite Ben, Carl and Dora.")
  }

  /// No plain line may be changed by code alone, where no model could still say no.
  func testNoPlainLineIsSettledInCode() throws {
    for file in ["tuning-soft-cues.json", "golden-takebacks.json"] {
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

  // MARK: The tuning lines. The lines that score are not read here: a rule that a test holds to
  // them would be tuned on them.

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
    let missed = try lines("tuning-soft-cues.json").correct.filter { pair in
      !SoftCue.found(in: pair[0]).contains { cue in cue.choices.contains { cue.settled($0) == pair[1] } }
    }
    XCTAssertEqual(missed.map(\.[0]), [
      // Two new words for one, after a cue that is often plain: "the garage, sorry, the shelf broke".
      "Hang the picture in the bedroom, actually the living room.",
      "The bus to Bergen, sorry, to Oslo leaves soon.",
      "The house has two hundred and ten, sorry, two hundred and twenty square metres."
    ])
  }

  /// Nearly every plain line stops in code. These are the ones where only the model says no.
  func testOnlyThesePlainLinesReachTheModel() throws {
    XCTAssertEqual(try lines("tuning-soft-cues.json").keep.filter { TakeBack.wakes($0) }, [
      "I broke the vase, sorry, my fault.",
      "I can't find the keys, sorry, both sets.",
      "Count to ten, wait, count slower.",
      "Look at the sky, wait, look at that cloud.",
      "Nobody came, actually nobody at all.",
      "Hold my bag, wait, both bags."
    ])
  }
}
