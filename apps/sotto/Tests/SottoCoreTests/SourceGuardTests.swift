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

  // MARK: - An address without "http"

  func testAnAddressWithoutHttpIsStillAnAddress() {
    for address in ["made-up.example/blog", "ftp://made-up.example/file.txt", "//made-up.example/blog", "https:/made-up.example/blog", "https:// made-up.example/blog", "evil.example.com", "example.net", "www.made-up.example", "HTTP://MADE-UP.EXAMPLE/BLOG", "user@made-up.example/blog", "example.com:8080/pricing", "ftp://example.com/pricing"] {
      let checked = SourceGuard.check("See \(address) for more.", seen: seen)
      XCTAssertEqual(checked.removed, 1, address)
      XCTAssertEqual(checked.sources, 0, address)
      XCTAssertEqual(checked.text, "See for more.", address)
    }
  }

  func testASourceLineWithAnAddressWithoutHttpGoes() {
    // The last one has no path and no common ending. On a source line a dotted name is the address.
    let text = "Two apps lead.\nSource: A blog · made-up.example/blog\nSource: A review (made-up.example/review)\nSource: Notes · some-notes.example"
    XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: "Two apps lead.", sources: 0, removed: 3))
  }

  func testOrdinaryWordsWithADotAreNotAddresses() {
    let text = [
      "Open notes.md and Cards.swift in Sotto.app/Contents, version 5.6 or v2.1.340, e.g. at 3 p.m. or 4 a.m./p.m.",
      "It works.Then we go on, with Node.js/Express and README.md/AGENTS.md, and/or 1/2, see apps/web/src/App.tsx.",
      "Mail joe@example.com or first.last@example.com. Call SourceGuard.check(text) on card.text in com.apple.Sotto.",
      "ASP.NET and 1.0.dev are no sites, and neither is St.Louis/Chicago or a // comment.",
      "Source: Next.js docs, README.md and iOS 18.2 notes",
      "Write https:// and not http:// e.g. in a link, and mail joe@www.example.com.",
    ].joined(separator: "\n")
    XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: text, sources: 0, removed: 0))
    XCTAssertEqual(SourceGuard.check(text, seen: []), GuardedSources(text: text, sources: 0, removed: 0))
  }

  func testTheNameOfASiteTheRunWasOnIsAName() {
    let text = "According to example.com, Pro is 15 dollars.\nSource: example.com · https://example.com/pricing"
    XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: text, sources: 1, removed: 0))
    // With a scheme or "www." it is a link to the home page, which the run did not open.
    XCTAssertEqual(SourceGuard.check("See www.example.com for more.", seen: seen).removed, 1)
    // Another site is not this site.
    XCTAssertEqual(SourceGuard.check("According to evil.example.com, Pro is free.", seen: seen), GuardedSources(text: "According to, Pro is free.", sources: 0, removed: 1))
  }

  // MARK: - One address inside another

  func testASeenAddressInsideAnotherAddressDoesNotMakeItSeen() {
    for address in ["www.made-up.example/go?to=https://example.com/pricing", "www.made-up.example/https://example.com/pricing", "made-up.example/go?to=https://example.com/pricing", "https://made-up.example/go?to=https://example.com/pricing", "//made-up.example/https://example.com/pricing"] {
      XCTAssertEqual(SourceGuard.check("Source: Pricing · \(address)", seen: seen), GuardedSources(text: "", sources: 0, removed: 1), address)
      XCTAssertEqual(SourceGuard.check("See \(address) for more.", seen: seen), GuardedSources(text: "See for more.", sources: 0, removed: 1), address)
    }
    XCTAssertEqual(SourceGuard.key("www.made-up.example/go?to=https://example.com/pricing"), "made-up.example/go?to=https://example.com/pricing")
  }

  func testRemovingAnAddressLeavesALongerSeenOneWhole() {
    let cases = [
      ("The maker (https://example.com) lists the plans at https://example.com/pricing today.", "The maker lists the plans at https://example.com/pricing today."),
      ("Source: Pricing · https://example.com · https://example.com/pricing", "Source: Pricing · https://example.com/pricing"),
      ("Both https://example.com/pricing and https://example.com/pricing/teams say so.", "Both https://example.com/pricing and say so."),
      ("Twice: https://example.com/pricing, https://example.com, https://example.com/pricing.", "Twice: https://example.com/pricing, https://example.com/pricing."),
    ]
    for (text, left) in cases {
      XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: left, sources: 1, removed: 1), text)
    }
  }

  // MARK: - What goes as a whole line

  func testALineWithAFindingKeepsItsWordsAndLosesTheLink() {
    let text = [
      "- App A costs 15 dollars a month (https://example.com/pricing?plan=pro).",
      "- App B is free for one Mac, says https://made-up.example/b.",
      "- Neither sends audio to a server.",
      "1. App C is new, per [a review](https://made-up.example/c).",
      "* [App D is the fastest](https://made-up.example/d)",
      "Source: Pricing · https://example.com/pricing",
    ].joined(separator: "\n")
    let left = [
      "- App A costs 15 dollars a month.",
      "- App B is free for one Mac, says.",
      "- Neither sends audio to a server.",
      "1. App C is new, per a review.",
      "* App D is the fastest",
      "Source: Pricing · https://example.com/pricing",
    ].joined(separator: "\n")
    XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: left, sources: 1, removed: 4))
  }

  func testOnlyALineThatIsNothingButASourceGoesWhole() {
    // (the block, what is left of it)
    let cases = [
      ("Fine.\nSource: A review · https://made-up.example/a", "Fine."),
      ("Fine.\n**Source:** A review · https://made-up.example/a", "Fine."),
      ("Fine.\n- Source: [A review](https://made-up.example/a)", "Fine."),
      ("Fine.\n\n## Sources\n\n1. A review: https://made-up.example/a", "Fine."),
      ("Fine.\n\n**Sources:**\nA review · https://made-up.example/a", "Fine."),
      ("Fine.\nhttps://made-up.example/a", "Fine."),
      ("Fine.\n- <https://made-up.example/a>", "Fine."),
      ("Fine.\n1. https://made-up.example/a", "Fine."),
      // A list after the sources is not a list of sources.
      ("Sources:\n- A review | https://made-up.example/a\n\nAlso:\n- App B is free, says https://made-up.example/b.", "Also:\n- App B is free, says."),
      // One seen address keeps the line. The other address goes alone.
      ("Sources: https://made-up.example/a, https://example.com/pricing", "Sources: https://example.com/pricing"),
    ]
    for (text, left) in cases {
      let checked = SourceGuard.check(text, seen: seen)
      XCTAssertEqual(checked.text, left, text)
      XCTAssertEqual(checked.removed, text.components(separatedBy: "made-up.example").count - 1, text)
    }
  }

  // MARK: - A seen page in every spelling

  func testAPageTheRunOpenedStaysHoweverItIsWritten() {
    let law = "https://example.org/wiki/Moore's_law"
    // (what the run saw, the text)
    let cases = [
      (law, "Source: Moore's law · \(law)"),
      (law, "See \(law) for more, or '\(law)'."),
      (law, "See https://example.org/wiki/Moore%27s_law for more."),
      ("https://example.com/pricing", "He wrote “https://example.com/pricing” and ‘https://example.com/pricing’."),
      ("https://example.com/pricing", "It is on https://example.com/pricing\u{2014}the plans page."),
      ("https://example.com/pricing", "{https://example.com/pricing} |https://example.com/pricing| <https://example.com/pricing> **https://example.com/pricing**"),
      ("https://example.com/pricing", "Seehttps://example.com/pricing, HTTPS://EXAMPLE.COM/pricing and example.com/pricing/."),
      ("https://example.com/pricing", "See [the prices](https://example.com/pricing \"Prices\") and ![a chart](https://example.com/pricing#chart)."),
      ("https://example.org/wiki/A_(b_(c))", "See (https://example.org/wiki/A_(b_(c)))."),
      ("https://example.org/a_", "See https://example.org/a_."),
      ("https://example.org/wow!", "See https://example.org/wow!"),
      ("https://example.org/s?ids[]=1&ids[]=2", "See https://example.org/s?ids[]=1&ids[]=2."),
      ("https://example.org/s?q=\"a\"", "See https://example.org/s?q=\"a\"."),
      ("https://example.org/s?a=1&b=2", "See https://example.org/s?a=1&amp;b=2 or https://example.org/s?b=2&a=1."),
      ("https://example.org/wiki/%D0%9C%D1%83%D1%80", "See https://example.org/wiki/Мур for more."),
      ("https://example.org/wiki/Мур", "See https://example.org/wiki/%D0%9C%D1%83%D1%80 for more."),
      ("https://example.org/a%2Fb", "See https://example.org/a%2fb for more."),
      ("https://пример.example/цена", "See https://пример.example/цена for more."),
      ("https://example.org:8443/a", "See https://example.org:8443/a for more."),
      ("https://example.org./a", "See https://example.org/a for more."),
    ]
    for (page, text) in cases {
      XCTAssertEqual(SourceGuard.check(text, seen: [page]), GuardedSources(text: text, sources: 1, removed: 0), text)
    }
  }

  func testAnotherSpellingThatIsAnotherPageWasNotSeen() {
    // (what the run saw, an address that is not that page)
    let cases = [
      ("https://example.org/a/b", "https://example.org/a%2Fb"),
      ("https://example.org/a", "https://example.org:8443/a"),
      ("https://example.org/a", "ftp://example.org/a"),
      ("https://example.org/a", "https://example.org/A"),
      ("https://example.org/a", "https://example.org/a's"),
      ("https://example.org/a", "https://example.org/a[1]"),
      ("https://example.org/a", "https://example.org/a_(b)"),
      ("https://example.org/a_", "https://example.org/a_b"),
      ("https://example.org/a?x=1", "https://example.org/a?x=1&y=2"),
      // The same letters to the eye, with a Cyrillic "а" in the host.
      ("https://made-up.example/a", "https://mаde-up.example/a"),
      ("https://example.org/a", "https://example.org.evil.example/a"),
      ("https://example.org/a", "https://example.org%2Fa.evil.example/"),
    ]
    for (page, address) in cases {
      let checked = SourceGuard.check("See \(address) for more.", seen: [page])
      XCTAssertEqual(checked.removed, 1, address)
      XCTAssertEqual(checked.sources, 0, address)
    }
  }

  // MARK: - What a removed address leaves behind

  func testTheWrappingOfARemovedAddressGoesWithIt() {
    let address = "https://made-up.example/a"
    // (the text, what is left)
    let cases = [
      ("See <\(address)> for more.", "See for more."),
      ("See (\(address)) for more.", "See for more."),
      ("See [\(address)] for more.", "See for more."),
      ("See \"\(address)\" for more.", "See for more."),
      ("See `\(address)` for more.", "See for more."),
      ("See **\(address)** for more.", "See for more."),
      ("See “\(address)” for more.", "See for more."),
      ("See (the review, \(address)) for more.", "See (the review) for more."),
      ("See [\(address)](\(address)) for more.", "See for more."),
      ("See [the review](<\(address)> \"A review\") for more.", "See the review for more."),
      ("See ![a chart](\(address)) for more.", "See a chart for more."),
      ("See \(address), \(address)#top and \(address)/.", "See, and."),
      ("\(address) says so.", "says so."),
      ("It says so: \(address)", "It says so"),
      ("One, \(address), two.", "One, two."),
      ("Keep  the   spaces (\(address)) of his text.", "Keep  the   spaces of his text."),
    ]
    for (text, left) in cases {
      XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: left, sources: 0, removed: 1), text)
    }
  }

  func testACommaBeforeANewAddressEndsTheOneBeforeIt() {
    let checked = SourceGuard.check("Both: https://example.com/pricing,https://made-up.example/a", seen: seen)
    XCTAssertEqual(checked, GuardedSources(text: "Both: https://example.com/pricing", sources: 1, removed: 1))
  }

  func testEachPageCountsOnceHoweverOftenItIsWritten() {
    let text = "A https://example.com/pricing, http://www.example.com/pricing/#plans and example.com/pricing. B https://made-up.example/x, _made-up.example/x/_ and [x](//made-up.example/x#top). C https://made-up.example/y."
    let left = "A https://example.com/pricing, http://www.example.com/pricing/#plans and example.com/pricing. B, and x. C."
    XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: left, sources: 1, removed: 2))
  }

  // MARK: - His own words

  func testWhatHeSaidHimselfIsHisInAnySpelling() {
    let own = "Compare example.org/x with http://localhost:3000/a and notes.example please."
    // (the text, the sources in it)
    let cases = [
      ("See https://example.org/x for more.", 1),
      ("See http://localhost:3000/a for more.", 1),
      ("Source: Notes · notes.example", 1),
      ("See example.org/x, https://www.example.org/x/ and http://localhost:3000/a.", 2),
    ]
    for (text, sources) in cases {
      XCTAssertEqual(SourceGuard.check(text, seen: [], own: own), GuardedSources(text: text, sources: sources, removed: 0), text)
      XCTAssertEqual(SourceGuard.check(text, seen: [], own: own, prose: true).removed, 0, text)
    }
    // Nobody else may write an address without a real host, also when the run claims it saw one.
    XCTAssertEqual(SourceGuard.check("See http://localhost:3000/a for more.", seen: ["http://localhost:3000/a"]).removed, 1)
  }

  // MARK: - Prose

  func testProseLosesTheLinkAndKeepsEveryWord() {
    // (the result, what is left of it, the links removed)
    let cases = [
      ("It costs a lot. Pro is 15 dollars a month (https://made-up.example/review).", "It costs a lot. Pro is 15 dollars a month.", 1),
      ("- Pro is 15 dollars, says https://made-up.example/review.\n- Free for one Mac.", "- Pro is 15 dollars, says.\n- Free for one Mac.", 1),
      // In a block these lines would go whole. Here they are his words.
      ("Source: my notes · https://made-up.example/notes\n\nSources:\n- [A review](www.made-up.example/a)\n- B | //made-up.example/b", "Source: my notes\n\nSources:\n- A review\n- B", 3),
      // A line that was nothing but the address has nothing left.
      ("The link:\nhttps://made-up.example/x\n\nThanks.", "The link:\n\nThanks.", 1),
      ("Pro is 15 dollars (https://example.com/pricing), says ftp://made-up.example/a.", "Pro is 15 dollars (https://example.com/pricing), says.", 1),
    ]
    for (text, left, removed) in cases {
      let checked = SourceGuard.check(text, seen: seen, prose: true)
      XCTAssertEqual(checked.text, left, text)
      XCTAssertEqual(checked.removed, removed, text)
    }
  }

  func testProseWithNothingToRemoveComesBackAsItWentIn() {
    // A name without "http", "//" or "www." is a word he said: no scheme, no link.
    let text = "  Ship it on made-up.example/blog,  with example.net and Node.js.  \n\n\nSources:\n\n\n"
    XCTAssertEqual(SourceGuard.check(text, seen: seen, prose: true), GuardedSources(text: text, sources: 0, removed: 0))
    // The same text as a block: the names are addresses, the heading has nothing under it, and the
    // edges are trimmed. The two spaces after the comma were his and are not at a cut.
    XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: "Ship it on,  with and Node.js.", sources: 0, removed: 2))
    let linked = "\tSee https://example.com/pricing#plans  now. \n"
    XCTAssertEqual(SourceGuard.check(linked, seen: seen, prose: true), GuardedSources(text: linked, sources: 1, removed: 0))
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
