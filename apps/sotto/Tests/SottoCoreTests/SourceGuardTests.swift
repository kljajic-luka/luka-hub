import XCTest

@testable import SottoCore

final class SourceGuardTests: XCTestCase {
  private let seen = ["https://example.com/pricing", "https://www.example.org/docs/start/", "http://news.example.net/a?id=7"]

  func testALinkTheRunSawStays() {
    let text = "Pro costs 15 dollars a month.\nSource: Pricing · https://example.com/pricing"
    XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: text, sources: 1, removed: 0))
  }

  func testALinkFromMemoryIsRemovedAndCounted() {
    let text = "Pro costs 15 dollars a month.\nSource: Pricing · https://example.com/pricing\nSource: A review · https://made-up.example/review"
    let checked = SourceGuard.check(text, seen: seen)
    XCTAssertEqual(checked.text, "Pro costs 15 dollars a month.\nSource: Pricing · https://example.com/pricing")
    XCTAssertEqual(checked.sources, 1)
    XCTAssertEqual(checked.removed, 1)
  }

  func testTheSamePageInAnotherSpellingIsTheSamePage() {
    // The scheme, "www.", a closing slash, upper case in the host and a fragment do not make another page.
    for address in ["http://example.com/pricing", "https://www.example.com/pricing/", "https://EXAMPLE.com/pricing#plans", "www.example.com/pricing", "https://example.org/docs/start", "https://news.example.net/a?id=7"] {
      XCTAssertEqual(SourceGuard.check("See \(address) for more.", seen: seen).removed, 0, address)
    }
  }

  func testAnotherPageOfASeenSiteWasNotSeen() {
    for address in ["https://example.com", "https://example.com/pricing/teams", "https://example.com/Pricing", "https://news.example.net/a?id=8", "https://news.example.net/a", "https://sub.example.com/pricing", "https://example.com.evil.example/pricing"] {
      let checked = SourceGuard.check("See \(address) for more.", seen: seen)
      XCTAssertEqual(checked.removed, 1, address)
      XCTAssertEqual(checked.text, "See for more.", address)
    }
  }

  func testAMarkdownLinkKeepsItsTitle() {
    let checked = SourceGuard.check("Read [the review](https://made-up.example/review) and [the prices](https://example.com/pricing).", seen: seen)
    XCTAssertEqual(checked.text, "Read the review and [the prices](https://example.com/pricing).")
    XCTAssertEqual(checked.sources, 1)
    XCTAssertEqual(checked.removed, 1)
  }

  func testAListOfSourcesLosesItsUnseenLinesAndItsHeadingWhenNothingIsLeft() {
    let text = "It ships in May.\n\nSources:\n- Blog | https://made-up.example/blog\n- [Notes](https://made-up.example/notes)"
    let checked = SourceGuard.check(text, seen: seen)
    XCTAssertEqual(checked.text, "It ships in May.")
    XCTAssertEqual(checked.removed, 2)
    XCTAssertEqual(checked.sources, 0)
    let mixed = "It ships in May.\n\nSources:\n- Blog | https://made-up.example/blog\n- Docs | https://www.example.org/docs/start/"
    XCTAssertEqual(SourceGuard.check(mixed, seen: seen).text, "It ships in May.\n\nSources:\n- Docs | https://www.example.org/docs/start/")
  }

  func testHisOwnLinkIsHis() {
    let own = "Compare it with https://mine.example/notes please."
    let checked = SourceGuard.check("Your notes at https://mine.example/notes say the same.", seen: [], own: own)
    XCTAssertEqual(checked.removed, 0)
    XCTAssertEqual(checked.sources, 1)
  }

  func testNothingSeenMeansNoLinkStays() {
    let checked = SourceGuard.check("Source: Docs · https://example.com/pricing\nSee also (https://example.org/x).", seen: [])
    XCTAssertEqual(checked.text, "See also.")
    XCTAssertEqual(checked.removed, 2)
  }

  func testTheSameUnseenAddressTwiceCountsOnce() {
    let checked = SourceGuard.check("A https://made-up.example/x and again https://made-up.example/x.", seen: seen)
    XCTAssertEqual(checked.removed, 1)
    XCTAssertEqual(checked.text, "A and again.")
  }

  func testAnAddressWithALoginInItNeverPasses() {
    let checked = SourceGuard.check("Open https://example.com@evil.example/pricing now.", seen: seen + ["https://example.com@evil.example/pricing"])
    XCTAssertEqual(checked.removed, 1)
    XCTAssertEqual(checked.text, "Open now.")
  }

  func testPunctuationAfterAnAddressIsNotPartOfIt() {
    XCTAssertEqual(SourceGuard.addresses(in: "See https://example.com/pricing. Then (https://example.org/a_(b)), and https://example.net/x?y=1!"), ["https://example.com/pricing", "https://example.org/a_(b)", "https://example.net/x?y=1"])
    XCTAssertEqual(SourceGuard.key("HTTPS://WWW.Example.com:443/Path/?q=1#top"), "example.com/Path?q=1")
    XCTAssertNil(SourceGuard.key("https://localhost/x"))
  }

  func testTextWithoutLinksIsLeftAlone() {
    let text = "Version 2.1 costs 15 dollars.\n\nIt is e.g. faster."
    XCTAssertEqual(SourceGuard.check(text, seen: []), GuardedSources(text: text, sources: 0, removed: 0))
  }

  func testTheRecordedResearchRunPassesItsOwnSources() throws {
    let url = try XCTUnwrap(Bundle.module.url(forResource: "claude-research", withExtension: "ndjson", subdirectory: "Fixtures"))
    var parser = ClaudeStreamParser()
    let events = parser.feed(try Data(contentsOf: url)) + parser.finish()
    let seen = ClaudeStream.seenAddresses(in: events)
    XCTAssertFalse(seen.isEmpty)
    guard case .answer(let answer, _) = ClaudeStream.outcome(events: events, exitCode: 0) else { return XCTFail("the fixture has an answer") }
    let checked = SourceGuard.check(answer, seen: seen)
    XCTAssertEqual(checked.removed, 0, "every link in the recorded answer was seen by the run")
    XCTAssertGreaterThan(checked.sources, 0)
    XCTAssertEqual(SourceGuard.check(answer, seen: []).sources, 0)
  }
}
