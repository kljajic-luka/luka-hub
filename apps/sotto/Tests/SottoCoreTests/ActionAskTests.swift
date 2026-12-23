import XCTest
@testable import SottoCore

final class ActionAskTests: XCTestCase {
  private func ask(_ take: String) -> ConnectorAsk? { ActionAsks.find(in: take) }

  func testAsksForTheCalendar() {
    for take in [
      "Sotto, when am I free on Thursday?",
      "Sotto, am I free tomorrow afternoon?",
      "Sotto, what's on my calendar today?",
      "Sotto, what do I have on Friday?",
      "Sotto, do I have any meetings tomorrow?",
      "Sotto, when is my next meeting?",
      "Sotto, add lunch with Ana to my calendar on Friday at one.",
      "Sotto, schedule a meeting with Ana tomorrow at ten.",
      "Sotto, put the dentist appointment on Monday at nine in my calendar.",
      "Sotto, invite Ana to the review on Monday at three."
    ] {
      XCTAssertEqual(ask(take)?.topic, .calendar, take)
      XCTAssertEqual(ask(take)?.needsScreen, false, take)
    }
  }

  func testAsksAboutMail() {
    for take in [
      "Sotto, send Ana a mail that I will be ten minutes late.",
      "Sotto, email Ana that Friday works.",
      "Sotto, reply to Ana that Friday works.",
      "Sotto, answer the mail from Ana, I can do Friday.",
      "Sotto, check my inbox for the invoice from the printer.",
      "Sotto, do I have any mail from Ana?",
      "Sotto, do I have any mail about the invoice?",
      "Sotto, is there any new mail?",
      "Sotto, what did Ana write me about the offer?",
      "Sotto, did Ana mail me back?",
      "Sotto, save a draft to Ana about the trip."
    ] {
      XCTAssertEqual(ask(take)?.topic, .mail, take)
      XCTAssertEqual(ask(take)?.needsScreen, false, take)
    }
  }

  func testAnAskAboutWhatIsInFrontNeedsTheScreen() {
    for take in [
      "Sotto, answer this, I can do Friday.",
      "Sotto, reply to this, Friday works for me.",
      "Sotto, reply that Friday works.",
      "Sotto, answer him that I am in.",
      "Sotto, draft a reply to this."
    ] {
      XCTAssertEqual(ask(take)?.needsScreen, true, take)
      XCTAssertEqual(ask(take)?.topic, .mail, take)
    }
  }

  func testAsksAboutFiles() {
    XCTAssertEqual(ask("Sotto, find the budget in my drive.")?.topic, .files)
    XCTAssertEqual(ask("Sotto, what is in my spreadsheet for March?")?.topic, .files)
  }

  func testWhatShapesTextStaysARewrite() {
    for take in [
      "Sotto, make this a mail to Ana.",
      "Sotto, write a mail to Ana about Friday.",
      "Sotto, make this shorter.",
      "Sotto, translate this to German.",
      "Sotto, answer this question: what is the capital of France?",
      "Sotto, answer in German.",
      "Sotto, look up the price of a train to Vienna.",
      "Sotto, find the cheapest flight to Lisbon.",
      "Sotto, what is the tallest mountain in Europe?",
      "Sotto, send this to the printer.",
      "Sotto, forward this to Ana.",
      "Sotto, how do I write a mail about a delay?",
      "Sotto, delete the mail from Ana.",
      "Sotto, add a paragraph about the meeting notes format.",
      // What an independent review found: each of these once started a reading run.
      "Sotto, what did Shakespeare write?",
      "Sotto, what should I write here?",
      "Sotto, what do I have to change here?",
      "Sotto, create an event handler for the save button.",
      "Sotto, add a meeting summary section.",
      "Sotto, write a draft of the intro.",
      "Sotto, respond to the comments more politely.",
      "Sotto, answer the following in German.",
      "Sotto, how do I share a folder in Google Drive?",
      "Sotto, check my email for typos.",
      "Sotto, invite the reader to subscribe.",
      "Sotto, reply to the first point with a counterexample.",
      "Sotto, schedule the tasks in a table."
    ] {
      XCTAssertNil(ask(take), take)
    }
  }

  func testTalkAboutMailIsText() {
    for take in [
      "I will reply to Ana tomorrow.",
      "My calendar is full on Thursday.",
      "Sotto can check my inbox when it is ready.",
      "Sotto will send the mail after the press."
    ] {
      XCTAssertNil(ask(take), take)
    }
  }

  func testTheRestOfTheTakeGoesAlong() {
    let found = ask("We spoke about the trip yesterday. Sotto, send Ana a mail with the dates.")
    XCTAssertEqual(found?.said, "send Ana a mail with the dates.")
    XCTAssertEqual(found?.rest, "We spoke about the trip yesterday.")
  }

  func testTwoSentencesToSottoAreNotClearEnough() {
    XCTAssertNil(ask("Sotto, when am I free on Thursday? Sotto, send Ana a mail."))
    XCTAssertNil(ask("Sotto, make this shorter. Sotto, when am I free on Thursday?"))
  }
}
