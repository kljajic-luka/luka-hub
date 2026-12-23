import XCTest

@testable import SottoCore

final class DirectionsTests: XCTestCase {
  private func said(_ transcript: String, spellings: [String] = []) -> [String] {
    Directions.split(transcript, spellings: spellings).directions.map(\.said)
  }

  func testASentenceThatStartsWithTheNameIsADirection() {
    let split = Directions.split("The build is green and the card is small. Sotto, make this tighter.")
    XCTAssertEqual(split.text, "The build is green and the card is small.")
    XCTAssertEqual(split.directions, [Direction(said: "make this tighter")])
    XCTAssertFalse(split.isPlain)
  }

  func testTheNameInsideASentenceIsText() {
    let planted = [
      "The Sotto card should be small.",
      "I think the Sotto card is ready.",
      "We open the menu and Sotto shows the list.",
      "Ask whether Sotto, the app, is running.",
      "That is what I call Sotto."
    ]
    for line in planted {
      let split = Directions.split(line)
      XCTAssertTrue(split.isPlain, line)
      XCTAssertEqual(split.text, line)
    }
  }

  func testSootTheMascotIsNeverTheName() {
    for line in ["Soot, the mascot, looks up.", "Soot is on the card.", "soot make this tighter.", "Draw Soot a little smaller."] {
      XCTAssertTrue(Directions.split(line, spellings: ["soto"]).isPlain, line)
    }
  }

  func testSoToIsNeverAccepted() {
    // Not as written, and not through a settings file that lists it.
    let lines = ["So, to make this work we need one more test.", "So to be clear, the card stays small.", "So to. Make this tighter."]
    for line in lines {
      XCTAssertTrue(Directions.split(line).isPlain, line)
      XCTAssertTrue(Directions.split(line, spellings: ["so to", "so, to", "so-to", "so", "to"]).isPlain, line)
    }
    XCTAssertEqual(Directions.accepted(["so to", "So, to", "so-to", "to", "so", "Soto", " SOTO ", "s0to", "sotto"]), ["atlas", "sotto", "soto"])
  }

  func testMeasuredSpellingsCountOnlyAtTheStart() {
    XCTAssertEqual(said("It is late. Soto, make this tighter.", spellings: ["Soto"]), ["make this tighter"])
    XCTAssertEqual(said("It is late. Soto, make this tighter."), [], "a spelling nobody measured")
    XCTAssertEqual(said("We met in Soto last year.", spellings: ["Soto"]), [])
  }

  // MARK: Atlas, the name he says (ADR 0088)

  func testAtlasIsANameOnEveryDevice() {
    // As the speech model writes it: with a comma, without one, in the past form, after a sentence.
    XCTAssertEqual(said("Atlas, make this shorter."), ["make this shorter"])
    XCTAssertEqual(said("Atlas put this in Serbian."), ["put this in Serbian"])
    XCTAssertEqual(said("Atlas turned this into a list."), ["turn this into a list"])
    XCTAssertEqual(said("We could meet on Friday. Atlas, make this more polite."), ["make this more polite"])
    XCTAssertEqual(said("Sotto, make this shorter."), ["make this shorter"], "the old name still counts")
    XCTAssertNotNil(AgentAsks.find(in: "Atlas, have Claude fix the failing test."))
    XCTAssertNotNil(ActionAsks.find(in: "Atlas, when am I free on Thursday?"))
  }

  func testTalkAboutAnAtlasStaysText() {
    for line in ["Atlas is the name we picked.", "Atlas has that feature already.", "Atlas does this for us.", "Atlas needs this by Friday.", "Atlas search is failing again.", "Atlas works well today.", "The atlas is on the shelf.", "Atlas, the book I mean, is heavy.", "Atlas's cover is torn.", "Atlases make good presents."] {
      XCTAssertTrue(Directions.split(line).isPlain, line)
    }
    // Everyday words near it can not be made a spelling of it.
    XCTAssertEqual(Directions.accepted(["also", "last", "at", "alas", "alias"]), ["atlas", "sotto"])
  }

  func testATakeAboutAtlasDoesNotHideTheAskBesideIt() {
    XCTAssertEqual(AgentAsks.find(in: "Atlas went down last night. Atlas, have Claude find out why it failed.")?.rest, "Atlas went down last night.")
    XCTAssertNotNil(ActionAsks.find(in: "Atlas went down last night. Sotto, when am I free on Thursday?"))
    // Two asks in one take are still not clear enough.
    XCTAssertNil(AgentAsks.find(in: "Atlas, make this shorter. Atlas, have Claude find out why it failed."))
  }

  func testAtlasCanBeTakenBackInsideASentence() {
    XCTAssertEqual(TakeBack.checked("We deploy to Render on Friday.", original: "We deploy to Atlas, sorry, to Render on Friday."), "We deploy to Render on Friday.")
    // The name of a direction is not his to lose.
    XCTAssertEqual(TakeBack.checked("Make this shorter.", original: "Atlas, make this shorter."), "Atlas, make this shorter.")
  }

  func testWithoutACommaOnlyAnAskIsADirection() {
    // The speech model often writes no comma after the name.
    XCTAssertEqual(said("Sotto make this tighter."), ["make this tighter"])
    XCTAssertEqual(said("Sotto research dictation apps."), ["research dictation apps"])
    XCTAssertEqual(said("Sotto can you make this shorter?"), ["can you make this shorter?"])
    XCTAssertEqual(said("Sotto could you put this in Serbian."), ["could you put this in Serbian"])
    XCTAssertEqual(said("Sotto what is the newest macOS called?"), ["what is the newest macOS called?"])
    XCTAssertEqual(said("Sotto please fix the grammar."), ["please fix the grammar"])
    // A question to Sotto, not about it.
    XCTAssertEqual(said("Sotto is this too long?"), ["is this too long?"])
    XCTAssertEqual(said("Sotto does this read well?"), ["does this read well?"])
    XCTAssertEqual(said("Sotto should I cut the last line?"), ["should I cut the last line?"])
    XCTAssertEqual(said("Sotto could we make this a list?"), ["could we make this a list?"])
    // A written comma: the speech model heard a pause after the name.
    XCTAssertEqual(said("Sotto, is this too long?"), ["is this too long?"])
    XCTAssertEqual(said("Sotto, back this with sources."), ["back this with sources"])
  }

  func testThePastFormOfAnAskIsTheAsk() {
    // How the speech model writes "Sotto, check ..." said without a pause (2026-12-23).
    XCTAssertEqual(said("Sotto checked the release notes."), ["check the release notes"])
    XCTAssertEqual(said("Soto turned this into a checklist.", spellings: ["soto"]), ["turn this into a checklist"])
    XCTAssertEqual(said("Sotto backed this with sources."), ["back this with sources"])
    XCTAssertEqual(said("Sotto summarized the tradeoffs."), ["summarize the tradeoffs"])
    XCTAssertEqual(said("Sotto translated that into Serbian."), ["translate that into Serbian"])
    XCTAssertEqual(said("Sotto trimmed this."), ["trim this"])
    XCTAssertEqual(said("Sotto tried a shorter one."), ["try a shorter one"])
    XCTAssertEqual(said("Sotto added a list."), ["add a list"])
    XCTAssertEqual(said("Sotto Checked, please."), ["check, please"])
    // The web rule reads the ask and not the past form.
    XCTAssertTrue(Directions.split("Sotto researched dictation apps.").directions[0].needsWeb)
    XCTAssertTrue(Directions.split("Sotto looked up the price.").directions[0].needsWeb)
    // Every ask that takes "ed" is found, and nothing that is no ask.
    for word in ["landed", "crashed", "needed", "stopped", "red", "ed", "used-up", "checks", "uses", "checking"] {
      XCTAssertNil(Directions.plainForm(word), word)
    }
    // Only right after the name at the start of a sentence.
    for line in ["I checked the notes.", "The notes Sotto checked are fine.", "We saw that Sotto turned it off.", "Soot checked the notes.", "Sotto checks the notes.", "Sotto landed the wrong text.", "Sotto checked is a state."] {
      XCTAssertTrue(Directions.split(line, spellings: ["soto"]).isPlain, line)
    }
  }

  func testASentenceAboutSottoNeverLeavesAsADirection() {
    // Each of these once went to the engine with the sentence before it as the text.
    let about = [
      "Sotto card should be small.", "Sotto is a menu bar app.", "Sotto should never press Return.", "Sotto can land a card.",
      "Sotto doesn’t send plain takes.", "Sotto and the hub share nothing.", "Sotto never presses Return.",
      "Sotto types the result at the cursor.", "Sotto also keeps every take.", "Sotto only sends a take with a direction.",
      "Sotto uses the local Claude CLI.", "Sotto still crashes on the second take.", "Sotto itself stays local.",
      "Sotto just landed the wrong text.", "Sotto works well today.", "Sotto 03 is merged.", "Sotto slice three is merged.",
      "Sotto research needs a fix.", "Sotto voce means quietly.", "Sotto check is failing.", "Sotto, the app I mean, is small.",
      "Sotto, which lives in the menu bar, is small.", "Sotto, is a menu bar app.", "Sotto feels slow today."
    ]
    for line in about {
      XCTAssertTrue(Directions.split(line).isPlain, line)
      let take = "The landlord wants 900 euros by Friday. " + line
      XCTAssertTrue(Directions.split(take).isPlain, take)
    }
  }

  func testAFullStopInsideASentenceDoesNotStartOne() {
    let lines = [
      "I compared Wispr Flow vs. Sotto on speed.", "We tried a few apps, e.g. Sotto works well here.",
      "The call is at 5 p.m. Sotto demo comes first.", "I asked Mr. Sotto for the invoice.", "Use U.S. Sotto pricing.",
      "I was thinking... Sotto feels slow today.", "He asked \"why? Sotto feels slow\" twice.", "We open the menu and\nSotto shows the list."
    ]
    for line in lines { XCTAssertTrue(Directions.split(line).isPlain, line) }
    // An abbreviation in front does not hide a real direction on its own line or after a real end.
    XCTAssertEqual(said("We tried Handy, Flow etc. It was fine. Sotto, make this tighter."), ["make this tighter"])
  }

  func testAClosingMarkAfterTheFullStopStillEndsTheSentence() {
    XCTAssertEqual(said("He said \"stop.\" Sotto, make this tighter."), ["make this tighter"])
    XCTAssertEqual(said("(See the note.) Sotto, make this tighter."), ["make this tighter"])
    XCTAssertEqual(said("I was thinking… Sotto, make this tighter."), ["make this tighter"])
  }

  func testOnlyANearMissOfTheNameIsASpelling() {
    XCTAssertEqual(Directions.accepted(["also", "auto", "the", "and", "soot", "Soto", "sato", "photo"]), ["atlas", "sotto", "soto", "sato"])
    let listed = ["soot", "also"]
    XCTAssertTrue(Directions.split("Soot looks up from the card. Soot, make him smaller.", spellings: listed).isPlain)
    XCTAssertTrue(Directions.split("The build is green. Also, make the card small.", spellings: listed).isPlain)
    XCTAssertEqual(Directions.distance("sotto", "soto"), 1)
    XCTAssertEqual(Directions.distance("", "abc"), 3)
    XCTAssertEqual(Directions.distance("abc", ""), 3)
  }

  func testALongerWordThatBeginsWithTheNameIsText() {
    for line in ["Sotto's card is small.", "Sotto-like apps exist.", "Sottovoce means quietly.", "Sotto2 is not a thing."] {
      XCTAssertTrue(Directions.split(line).isPlain, line)
    }
  }

  func testTheNameAloneAsksForNothing() {
    XCTAssertTrue(Directions.split("Sotto.").isPlain)
    XCTAssertTrue(Directions.split("Sotto").isPlain)
    XCTAssertTrue(Directions.split("Sotto, ...").isPlain)
    XCTAssertEqual(Directions.split("Sotto. Make this tighter.").text, "Sotto. Make this tighter.")
  }

  func testEveryDirectionNeedsTheNameAgain() {
    let split = Directions.split("First point. Sotto, make this tighter. Second point stays. Sotto: put it in Serbian! And this is text again.")
    XCTAssertEqual(split.directions.map(\.said), ["make this tighter", "put it in Serbian!"])
    XCTAssertEqual(split.text, "First point. Second point stays. And this is text again.")
  }

  func testADirectionRunsToTheEndOfItsSentenceOnly() {
    let split = Directions.split("Sotto, make this tighter. The meeting is at 15:30 on Friday.")
    XCTAssertEqual(split.directions.map(\.said), ["make this tighter"])
    XCTAssertEqual(split.text, "The meeting is at 15:30 on Friday.")
  }

  func testCaseQuotesAndLineBreaks() {
    XCTAssertEqual(said("sotto, make this tighter"), ["make this tighter"])
    XCTAssertEqual(said("SOTTO, make this tighter."), ["make this tighter"])
    XCTAssertEqual(said("\"Sotto, make this tighter.\""), ["make this tighter.\""], "the quote is the engine's to read")
    let split = Directions.split("Line one\nSotto, shorten it\nLine two. Line three.")
    XCTAssertEqual(split.directions.map(\.said), ["shorten it"])
    XCTAssertEqual(split.text, "Line one\nLine two. Line three.")
  }

  func testNumbersAndAbbreviationsDoNotEndASentence() {
    let split = Directions.split("Version 3.5 costs 12.50 euros. Sotto, check that.")
    XCTAssertEqual(split.text, "Version 3.5 costs 12.50 euros.")
    XCTAssertEqual(split.directions.map(\.said), ["check that"])
  }

  func testATakeWithNoNameIsUntouched() {
    let text = "Nothing here asks for anything. It just lands."
    XCTAssertEqual(Directions.split(text), TakeSplit(text: text, directions: []))
    XCTAssertEqual(Directions.split(""), TakeSplit(text: "", directions: []))
    XCTAssertEqual(Directions.split("  Spaces around.  ").text, "Spaces around.")
  }

  func testOnlyDirectionsLeaveNoText() {
    let split = Directions.split("Sotto, what does a ticket to Belgrade cost?")
    XCTAssertEqual(split.text, "")
    XCTAssertEqual(split.directions.map(\.said), ["what does a ticket to Belgrade cost?"])
  }

  func testCodeDecidesWhichDirectionsNeedTheWeb() {
    for said in [
      "research Wispr Flow", "back this with research on dictation apps", "what does Wispr Flow cost?", "What's the newest macOS called",
      "look up the population of Novi Sad", "look it up", "find out when the keynote is", "check what the latest Swift version is",
      "add sources", "who wrote this library", "how much does it cost", "search for a better word online", "fact check this"
    ] {
      XCTAssertTrue(Direction(said: said).needsWeb, said)
    }
    for said in [
      "make this tighter", "fix the grammar", "put this in Serbian", "make this a prompt for Codex", "make this a numbered list",
      "can you make this shorter", "rewrite this so it sounds calm", "translate this to German", "make it sound less like a search engine wrote it"
    ] {
      XCTAssertFalse(Direction(said: said).needsWeb, said)
    }
  }

  func testADirectionThatShapesTheTextIsNoLookUpWhateverItNames() {
    // Each of these got the web tools, and its rewrite was thrown away as a look-up's text.
    for said in [
      "make this look upbeat", "make this an Outlook update", "find outdated words and fix them", "bring back that formal tone",
      "put back this sentence at the end", "make this a prompt for Codex to research the crash",
      "make this a prompt for Codex to search the repo for dead code", "turn this into a prompt for the research agent",
      "make this a prompt for Claude to find out why", "rewrite this for the web team", "make this sound like the latest release notes",
      "translate this and keep open source in English", "say that this is the latest build", "how about a numbered list",
      "what if this was tighter", "why not make this shorter", "how about making this shorter", "can you rewrite this for the web team",
      "please make this sound like the newest docs"
    ] {
      XCTAssertFalse(Direction(said: said).needsWeb, said)
    }
    // A second ask in the same direction is read on its own.
    for said in [
      "make this tighter and look up the price", "make this tighter and then research the price", "rewrite this and add sources",
      "why not look up the price", "please research Wispr Flow", "can you look up the price", "what does it cost and who makes it"
    ] {
      XCTAssertTrue(Direction(said: said).needsWeb, said)
    }
  }

  func testAResearchBlockAndALookUpBlockAreMarkedApart() {
    XCTAssertEqual(Direction(said: "research Wispr Flow").webKind, "Research")
    XCTAssertEqual(Direction(said: "back this with research").webKind, "Research")
    XCTAssertEqual(Direction(said: "add sources for this").webKind, "Research")
    XCTAssertEqual(Direction(said: "what does Wispr Flow cost?").webKind, "Look up")
  }


  func testAnAskThatShapesTheTextComesBeforeAnyPhraseInIt() {
    for said in [
      "make this look up to date", "say we'll look into it", "write that we will find out soon", "tell them to back it up first",
      // He talks about his own text.
      "where I said Friday make it Monday", "when I say Codex I mean the CLI, fix that",
      // A part with no verb of its own belongs to the ask before it.
      "rewrite this for the design and web teams", "fix the grammar and the citations", "format the title and the sources",
      "make this tighter and mention the latest build", "add GPT4 and Web3 to the list",
      // A prompt, and everything after it, is a text to write.
      "make this a prompt for Codex to research the crash and look up the logs"
    ] {
      XCTAssertFalse(Direction(said: said).needsWeb, said)
    }
  }

  func testEachAskOfADirectionIsReadOnItsOwn() {
    for said in [
      "make this tighter then look up the price", "make this tighter, research the price", "fix this, cite sources",
      "rewrite this and add sources", "make this tighter plus look up the price", "look up the price and make this a prompt for Codex",
      "what is a prompt injection", "check what's included in the Pro plan", "check the web for the price", "tell me the latest version"
    ] {
      XCTAssertTrue(Direction(said: said).needsWeb, said)
    }
  }

  func testCodeKnowsWhichDirectionsChangeHisText() {
    for said in ["make this tighter", "tell them we ship on Friday", "add the current price", "make this tighter and look up the price", "turn this into a prompt for Codex"] {
      XCTAssertTrue(Directions.shapes(said), said)
    }
    for said in ["what does Wispr Flow cost?", "tell me the price of Wispr Flow", "research dictation apps", "look up the price", "explain the plan"] {
      XCTAssertFalse(Directions.shapes(said), said)
    }
  }
}
