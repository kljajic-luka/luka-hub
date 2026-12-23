import XCTest

@testable import SottoCore

/// Where he may have taken words back, and what an answer of the model may change (ADR 0086
/// decision 5, ADR 0087). The lines are made up. Those marked "heard" are what the speech model
/// really wrote when a Mac voice said them, and the answers beside them are what the built-in
/// model really gave (`ops/sotto/spoken.mjs`).
final class SoftCueTests: XCTestCase {
  private func cue(_ text: String) throws -> SoftCue { try XCTUnwrap(SoftCue.found(in: text).first, text) }

  /// Said: "Can you meet me on Thursday, no, actually Friday." Two fixes kept this as he said it,
  /// because the speech model hears a question and a new sentence.
  func testACorrectionHeardAsAQuestionAndANewSentenceIsTakenBack() throws {
    let heard = "Can you meet me on Thursday? No, actually Friday."
    XCTAssertTrue(TakeBack.wakes(heard))
    let found = try cue(heard)
    XCTAssertEqual(found.input, "Can you meet me on Thursday, no, actually Friday.", "the model reads it without the mark he never said")
    XCTAssertEqual(found.settled(rewritten: "Can you meet me on Friday?", picked: "Thursday"), "Can you meet me on Friday?")
    XCTAssertEqual(try cue("Meet on Thursday? No, actually Friday.").settled(rewritten: "Meet on Friday.", picked: "Thursday"), "Meet on Friday.")
  }

  func testEveryCueWithAPauseReachesTheModel() throws {
    // Heard, each with what the model read.
    let table = [
      ("The recipe needs two cups of flour. Wait, three cups of flour.", "The recipe needs two cups of flour, wait, three cups of flour."),
      ("Leave the package in the garage. Scratch that. Leave the package on the back porch.", "Leave the package in the garage, scratch that, Leave the package on the back porch."),
      ("Can you send me the slides? Actually, can you send me the whole folder?", "Can you send me the slides, actually, can you send me the whole folder?"),
      ("Please invite Tobayas, not Tobayas, Thomas, to the planning call.", "Please invite Tobayas, not Tobayas, Thomas, to the planning call."),
      ("Send it to Marco, no wait, to petter.", "Send it to Marco, no wait, to petter."),
      // No comma was heard. He says a word again after the cue, or says two cues in a row.
      ("My flight lands on the 9th no the 10th of March.", "My flight lands on the 9th, no the 10th of March."),
      ("Can you ask Nadia actually ask Nora if she has a charger?", "Can you ask Nadia, actually ask Nora if she has a charger?"),
      ("Book it for Monday no actually Tuesday.", "Book it for Monday, no actually Tuesday.")
    ]
    for (heard, read) in table { XCTAssertEqual(try cue(heard).input, read) }
    XCTAssertEqual(try cue("Bring the mugs, I mean the glasses.").input, "Bring the mugs, I mean the glasses.", "\"I\" keeps its capital")
  }

  func testAPlainWordDoesNotWakeTheModel() {
    // Heard. No pause beside the word, no second cue and no word said again: his sentence goes on.
    for heard in [
      "I have no idea what he actually wants.", "There is no milk left in the fridge.", "Do you want tea or would you rather have coffee?",
      "I asked whether he wanted dessert and he said no.", "Do you know what I mean when I say the tone is off?",
      "The soup was rather salty but the bread was lovely.", "What I mean is that we should start smaller.",
      "Please say sorry to Hannah for me.", "We can make that work if everyone arrives on time.",
      "Nobody actually read the manual before the launch.", "Actually that sounds like a great idea.", "That's not what we agreed on last week."
    ] { XCTAssertFalse(TakeBack.wakes(heard), heard) }
    // Nothing before the cue or nothing after it: nothing to take back and nothing to put there.
    for line in ["No, I can't make it.", "Sorry, I am late.", "I can't make it, sorry.", "We agreed.\nActually, let me check."] { XCTAssertFalse(TakeBack.wakes(line), line) }
  }

  func testBothAnswersHaveToMeanTheSameStretch() throws {
    let line = try cue("Bring tea, actually coffee.")
    XCTAssertEqual(line.choices, ["Bring tea", "tea"])
    XCTAssertEqual(line.settled(rewritten: "Bring coffee.", picked: "tea"), "Bring coffee.")
    // Planted: one of the two sees no correction, or they see another one. His words stay.
    XCTAssertNil(line.settled(rewritten: "Bring coffee.", picked: "nothing"))
    XCTAssertNil(line.settled(rewritten: "Bring tea, actually coffee.", picked: "tea"))
    XCTAssertNil(line.settled(rewritten: "Coffee.", picked: "tea"))
    XCTAssertNil(line.settled(rewritten: nil, picked: "tea"), "no answer in time, or no model on this device")
    XCTAssertNil(line.settled(rewritten: nil, picked: nil))
    // Heard, with a plain "no" and a plain "sorry": the model changed nothing and picked nothing.
    XCTAssertNil(try cue("Is there any coffee left? No, we ran out yesterday.").settled(rewritten: "Is there any coffee left, no, we ran out yesterday?", picked: "nothing"))
    let unsure = "I'm not sure, sorry, but I think Lena has the spare key."
    XCTAssertNil(try cue(unsure).settled(rewritten: unsure, picked: "nothing"))
  }

  func testAfterAStrongCueOneAnswerIsEnough() throws {
    // Heard. Two cues in a row: the model's own version was right and its pick was "nothing".
    let twice = try cue("Please print the first page. No no, print the last page.")
    XCTAssertEqual(twice.settled(rewritten: "Print the last page.", picked: "nothing"), "Please print the last page.")
    // Heard. "X, not X, Y": the pick was right, and the model's own version lost a word of his.
    let again = try cue("Please invite Tobayas, not Tobayas, Thomas, to the planning call.")
    XCTAssertEqual(again.settled(rewritten: "Invite Thomas to the planning call.", picked: "Tobayas"), "Please invite Thomas, to the planning call.")
    // Planted: neither answer names a stretch of his.
    XCTAssertNil(twice.settled(rewritten: "Print the final page.", picked: "nothing"))
    XCTAssertNil(again.settled(rewritten: "Invite Thomas to the planning call.", picked: "nothing"))
  }

  func testTheCutStartsAtTheWordHeSaysAgain() throws {
    // Heard, with the answers the model gave: its pick stops one word short, or goes too far.
    XCTAssertEqual(try cue("Forward the invoice to Petra, no, to Paula.").settled(rewritten: "Forward the invoice to Paula.", picked: "Petra"), "Forward the invoice to Paula.")
    XCTAssertEqual(
      try cue("Leave the package in the garage. Scratch that. Leave the package on the back porch.").settled(rewritten: "Leave the package on the back porch.", picked: "garage"),
      "Leave the package on the back porch.")
    XCTAssertEqual(
      try cue("meet me at the library, sorry, at the cafe across from the library.").settled(rewritten: "Meet me at the cafe across from the library.", picked: "the library"),
      "meet me at the cafe across from the library.", "his own first letter stays")
    // The same word again in the middle of his sentence keeps the case it had there.
    XCTAssertEqual(try cue("Bring the tea. No. The coffee.").settled(rewritten: "Bring the coffee.", picked: "tea"), "Bring the coffee.")
  }

  func testACueWordTheModelLeftBehindDoesNotCount() throws {
    // Heard. The model took out the right words and left "wait" in its own version.
    let heard = "Thanks for the update. I'll bring the projector, wait, the speakers, to the hall on Thursday. Let me know if anything else is missing."
    XCTAssertEqual(
      try cue(heard).settled(rewritten: "I'll bring the speakers, wait, to the hall on Thursday.", picked: "the projector"),
      "Thanks for the update. I'll bring the speakers, to the hall on Thursday. Let me know if anything else is missing.")
  }

  func testANewStatementAfterTheCueReplacesNothing() throws {
    /// The verbs the system's tagger finds in the line (`TakeBackModel.verbs`), given here by hand.
    func verbs(_ words: String...) -> (String) -> [Range<String.Index>] {
      { text in words.flatMap { text.ranges(of: $0) } }
    }
    // What follows has a verb of its own and what would go has none. The model fell for these.
    let lift = try cue("Take the stairs, wait, the lift works again.")
    XCTAssertNil(lift.settled(rewritten: "Take the lift works again.", picked: "the stairs", verbs: verbs("Take", "works")))
    XCTAssertNil(try cue("The call is at three, wait, two people dropped out.").settled(rewritten: "The call is at two people dropped out.", picked: "three", verbs: verbs("is", "dropped")))
    // Planted: without the verbs the same answers would land.
    XCTAssertEqual(lift.settled(rewritten: "Take the lift works again.", picked: "the stairs"), "Take the lift works again.")
    // A verb after the next pause is another clause, and a sentence that starts again has its verb twice.
    XCTAssertEqual(try cue("Give Boris, actually Lena, the key before she leaves.").settled(rewritten: "Give Lena, the key before she leaves.", picked: "Boris", verbs: verbs("Give", "leaves")), "Give Lena, the key before she leaves.")
    XCTAssertEqual(
      try cue("Turn off the radio, sorry, turn off the heater.").settled(rewritten: "Turn off the heater.", picked: "Turn off the radio", verbs: verbs("Turn", "turn")), "Turn off the heater.")
  }

  func testTheTextIsHisWithOneStretchTakenOut() throws {
    let line = "Hello there. Meet on Thursday, actually Friday at noon. See you."
    let found = try cue(line)
    XCTAssertEqual(found.settled(rewritten: "Meet on Friday at noon.", picked: "Thursday"), "Hello there. Meet on Friday at noon. See you.")
    // Planted: a version with a new word, a moved word, a word gone elsewhere or the cue gone alone.
    for bad in ["Meet on Saturday at noon.", "Meet at noon on Friday.", "Meet on Friday.", "Meet on Thursday Friday at noon.", "", "nothing"] {
      XCTAssertNil(found.settled(rewritten: bad, picked: "nothing"), bad)
      XCTAssertEqual(found.settled(rewritten: bad, picked: "Thursday").map { TakeBack.checked($0, original: line) }, nil, bad)
    }
    // Whatever lands passes the last check too: his words, in his order, fewer of them.
    let result = try XCTUnwrap(found.settled(rewritten: "Meet on Friday at noon.", picked: "Thursday"))
    XCTAssertEqual(TakeBack.checked(result, original: line), result)
    XCTAssertEqual(TakeBack.checked("Hello there. Meet on Saturday at noon. See you.", original: line), line)
    let sample = "Send tea, no wait, coffee."
    for bad in ["Send more coffee.", "Coffee send.", "Send coffees.", "Sotto, send coffee.", "", sample] {
      XCTAssertEqual(TakeBack.checked(bad, original: sample), sample, bad)
    }
    let named = "I told Sotto, make tea, no wait, coffee."
    for bad in ["I told coffee.", "Sotto, make coffee."] { XCTAssertEqual(TakeBack.checked(bad, original: named), named, bad) }
  }

  func testTheNameIsNeverTakenOutAndNeverMade() throws {
    let line = "Sotto, make this formal, wait, make it friendly."
    let found = try cue(line)
    XCTAssertFalse(found.input.contains("Sotto"))
    let result = try XCTUnwrap(found.settled(rewritten: "Make it friendly.", picked: "make this formal"))
    XCTAssertEqual(result, "Sotto, make it friendly.")
    XCTAssertEqual(TakeBack.checked(result, original: line), result)
    // A measured spelling is the name too.
    XCTAssertFalse(try XCTUnwrap(SoftCue.found(in: line.replacingOccurrences(of: "Sotto", with: "Soto"), spellings: ["soto"]).first).input.contains("Soto"))
    // Planted: a cut that would make a direction out of a sentence is refused by the last check.
    let planted = "Ask Bruno, actually Sotto, make tea."
    XCTAssertEqual(TakeBack.checked("Sotto, make tea.", original: planted), planted)
  }

  func testEachCueInATakeIsAskedAboutOnItsOwn() throws {
    let line = "I'm not sure, sorry, it was late. Reserve the court for Tuesday, no, for Monday."
    let cues = SoftCue.found(in: line)
    XCTAssertEqual(cues.map(\.input), ["I'm not sure, sorry, it was late.", "Reserve the court for Tuesday, no, for Monday."])
    XCTAssertEqual(cues[1].settled(rewritten: "Reserve the court for Monday.", picked: "Tuesday"), "I'm not sure, sorry, it was late. Reserve the court for Monday.")
  }

  func testLettersOfMoreThanOneUnitKeepTheirPlace() throws {
    let line = "Das Café war schön 👍🏽. Meet Zoë on Thursday, actually Friday."
    XCTAssertEqual(try cue(line).settled(rewritten: "Meet Zoë on Friday.", picked: "Thursday"), "Das Café war schön 👍🏽. Meet Zoë on Friday.")
  }

  func testALongTakeDoesNotKeepHimWaiting() throws {
    let long = (0..<900).map { "word\($0)" }.joined(separator: " ")
    let start = ProcessInfo.processInfo.systemUptime
    let cues = SoftCue.found(in: "\(long), actually green, \(long), wait, blue, \(long), or rather red.")
    XCTAssertEqual(cues.count, 3)
    // The model gets a short list however long the take is.
    XCTAssertLessThanOrEqual(try XCTUnwrap(cues.map(\.choices.count).max()), 13)
    XCTAssertLessThan(ProcessInfo.processInfo.systemUptime - start, 1.5)
  }

  // MARK: The spoken sets

  private struct Spoken: Decodable {
    struct Line: Decodable {
      let heard: String
      let want: String?
    }
    let correct: [Line]
    let keep: [Line]
  }

  private func spoken(_ file: String) throws -> Spoken {
    let ops = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../ops/sotto/\(file)")
    return try JSONDecoder().decode(Spoken.self, from: Data(contentsOf: ops))
  }

  /// What should land is always something the last check lets through: his words, fewer of them.
  func testEveryWantedLineIsHisOwnWordsWithSomeRemoved() throws {
    for file in ["spoken-tuning.json", "spoken-held.json"] {
      let set = try spoken(file)
      XCTAssertEqual([set.correct.count, set.keep.count], [20, 20], file)
      // No line is printed here: the held-back half is never read line by line. Capitals are
      // left out, as in the score: the speech model does not always start with one.
      let broken = set.correct.filter { line in
        guard let want = line.want else { return true }
        var rest = TakeBack.tokens(line.heard.lowercased())[...]
        let words = TakeBack.tokens(want.lowercased())
        for word in words {
          guard let at = rest.firstIndex(of: word) else { return true }
          rest = rest[(at + 1)...]
        }
        return words.isEmpty || words.count >= TakeBack.tokens(line.heard).count
      }
      XCTAssertEqual(broken.count, 0, file)
    }
  }

  /// Code only finds the place. On the half to tune on, every spoken correction reaches the model.
  func testEverySpokenCorrectionReachesTheModel() throws {
    for line in try spoken("spoken-tuning.json").correct { XCTAssertTrue(TakeBack.wakes(line.heard), line.heard) }
  }
}
