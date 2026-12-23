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
    for address in ["evil.example.com/blog", "evil.example.com/~joe/blog", "evil.example.com/?p=12", "evil.example.com#top", "ftp://made-up.example/file.txt", "//made-up.example/blog", "//evil.example.com", "https:/made-up.example/blog", "https:// made-up.example/blog", "www.made-up.example", "HTTP://MADE-UP.EXAMPLE/BLOG", "user@made-up.example/blog", "example.com:8080/pricing", "ftp://example.com/pricing"] {
      let checked = SourceGuard.check("See \(address) for more.", seen: seen)
      XCTAssertEqual(checked.removed, 1, address)
      XCTAssertEqual(checked.sources, 0, address)
      XCTAssertEqual(checked.text, "See for more.", address)
    }
  }

  func testASourceLineWithAnAddressWithoutHttpGoes() {
    // On a source line the name of a site is the address, with a path or without. The last
    // one ends like no site anybody knows, so it is a name for his notes and stays.
    let text = "Two apps lead.\nSource: A blog · evil.example.net/blog\nSource: A review (evil.example.org)\nSource: Notes · some-notes.example"
    XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: "Two apps lead.\nSource: Notes · some-notes.example", sources: 0, removed: 2))
  }

  func testANameInAFindingIsAWordAndNotALink() {
    // Each of these lost words: the name of a product or a site, code, a file, a list item.
    for text in [
      "Example.io is the cheapest, Example.net costs 17 dollars a month.",
      "Kako javlja B92.net, cena je ista.",
      "According to evil.example.com, Pro is free.",
      "Use java.io and java.net for sockets, or socket.io in Node.",
      "Edit main.rs/lib.rs and build.gradle/settings.gradle, then Package.resolved/Package.swift.",
      "Set user.name/user.email in git, then x = rect.width/2 and total.sum/total.count.",
      "The price incl.tax/fees and min.order/max.order, tj.cena/kvalitet.",
      "What matters:\n- Price\n- Source",
      "The app is fully open\nsource",
      "The fields are:\n1. Title\n2. Sources",
      "Source: interview with john.smith",
      "Source: his notes in ideas.docx",
      "Source: dr.sc. Petar Petrović, intervju",
      "Fields:\n- Source\n- File: tracks.sqlite\n- Owner: john.smith",
    ] {
      XCTAssertEqual(SourceGuard.check(text, seen: []), GuardedSources(text: text, sources: 0, removed: 0), text)
    }
    // Prose too: a comment mark glued to a dotted word.
    let prose = "He said see //todo.fix later."
    XCTAssertEqual(SourceGuard.check(prose, seen: [], prose: true), GuardedSources(text: prose, sources: 0, removed: 0))
  }

  func testAnUnseenSiteWithASeenAddressInsideIsNotASource() {
    let page = "https://example.com/pricing"
    for address in ["made-up.example?to=\(page)", "made-up.example/?to=\(page)", "made-up.example#\(page)", "MADE-UP.EXAMPLE/go?to=\(page)", "made-up.example/~x/\(page)", "site.app/x?to=\(page)", "1.2.3.4/go?to=\(page)"] {
      for text in ["See \(address) for more.", "Source: Pricing · \(address)", "See [the prices](\(address)) for more."] {
        let checked = SourceGuard.check(text, seen: seen)
        XCTAssertEqual(checked.sources, 0, text)
        XCTAssertEqual(checked.removed, 1, text)
        XCTAssertFalse(checked.text.contains("made-up") || checked.text.contains("MADE-UP") || checked.text.contains("site.app") || checked.text.contains("example.com"), checked.text)
      }
    }
    // A word glued to the scheme is not an address in front of it, and neither is a label.
    XCTAssertEqual(SourceGuard.check("seehttps://example.com/pricing and Source:https://example.com/pricing", seen: seen).removed, 0)
    // Two addresses with only a comma between: the second is its own.
    XCTAssertEqual(SourceGuard.check("Both: https://made-up.example/a,https://example.com/pricing", seen: seen), GuardedSources(text: "Both: https://example.com/pricing", sources: 1, removed: 1))
  }

  func testAPageTheRunSawStaysWhenItsAddressEndsOddOrHoldsADash() {
    // (what the run saw, the text)
    let cases = [
      ("https://example.org/wiki/Michelson%E2%80%93Morley_experiment", "See https://example.org/wiki/Michelson–Morley_experiment for more."),
      ("https://example.org/wiki/Michelson–Morley_experiment", "See http://www.example.org/wiki/Michelson–Morley_experiment for more."),
      ("https://example.org/wiki/Apple_Inc.", "See https://www.example.org/wiki/Apple_Inc. for more."),
      ("https://example.org/wiki/Apple_Inc.", "Source: Apple · http://example.org/wiki/Apple_Inc."),
      ("https://example.org/wiki/Apple_Inc.", "See example.org/wiki/Apple_Inc. for more."),
      ("https://example.org/a_", "See http://example.org/a_ for more."),
      ("https://example.org/a_", "See https://example.org/a_\u{2014}the page."),
      ("https://example.org/wow!", "See example.org/wow! for more."),
    ]
    for (page, text) in cases {
      XCTAssertEqual(SourceGuard.check(text, seen: [page]), GuardedSources(text: text, sources: 1, removed: 0), text)
    }
    // The page next to it was not seen.
    XCTAssertEqual(SourceGuard.check("See https://example.org/wiki/Apple_Inc for more.", seen: ["https://example.org/wiki/Apple_Inc."]).removed, 1)
  }

  func testASourceLineWithAFindingBehindItsAddressKeepsItsWords() {
    let line = SourceGuard.check("- Source: the maker (https://made-up.example/a) says Pro is 15 dollars.", seen: seen)
    XCTAssertEqual(line, GuardedSources(text: "- Source: the maker says Pro is 15 dollars.", sources: 0, removed: 1))
    let listed = SourceGuard.check("Sources:\n\nPro costs 15 dollars, says https://made-up.example/a in a long finding here.\n\nMore.", seen: seen)
    XCTAssertTrue(listed.text.contains("Pro costs 15 dollars, says in a long finding here."), listed.text)
    // A note behind the address does not make it a finding.
    XCTAssertEqual(SourceGuard.check("Fine.\nSource: A blog · https://made-up.example/a (read today)", seen: seen).text, "Fine.")
  }

  func testWindowsLineEndsAndEmptyBracketsLeaveNothingBehind() {
    let checked = SourceGuard.check("Fine.\r\n\r\nSources:\r\n- Blog | https://made-up.example/blog\r\n- Notes | https://made-up.example/notes\r\n", seen: seen)
    XCTAssertEqual(checked.text, "Fine.")
    XCTAssertEqual(SourceGuard.check("Pro is 15 (https://made-up.example/a, https://made-up.example/b) today.", seen: seen).text, "Pro is 15 today.")
    XCTAssertEqual(SourceGuard.check("Call f() and g[] today.", seen: seen).text, "Call f() and g[] today.")
  }

  func testAnAddressHeSpelledOutIsHis() {
    for own in ["open example dot com slash pricing and send it", "open example.com/pricing and send it", "Open WWW dot example dot com slash pricing and send it"] {
      let text = "Open https://example.com/pricing and send it."
      XCTAssertEqual(SourceGuard.check(text, seen: [], own: own, prose: true), GuardedSources(text: text, sources: 1, removed: 0), own)
    }
  }

  func testALongRunWithNoSpaceIsNotSearched() {
    let began = Date()
    let letters = String(repeating: "a", count: 20_000)
    XCTAssertEqual(SourceGuard.check("Before \(letters) after https://made-up.example/a.", seen: []), GuardedSources(text: "Before \(letters) after.", sources: 0, removed: 1))
    XCTAssertEqual(SourceGuard.check(letters, seen: [], prose: true).text, letters)
    // One that looks like an address goes whole: nobody saw a page with an address this long.
    let escaped = "https://example.com/s?q=" + String(repeating: "%D0%9C", count: 20_000 / 6)
    XCTAssertEqual(SourceGuard.check("See \(escaped) now.", seen: []), GuardedSources(text: "See now.", sources: 0, removed: 1))
    XCTAssertLessThan(Date().timeIntervalSince(began), 1)
  }

  // Each of these five passed with one line of the guard changed. Now each fails with it.

  func testATailAfterASeenAddressIsNotThatAddress() {
    let checked = SourceGuard.check("See https://example.org/s?q=\"a\"b for more.", seen: ["https://example.org/s?q=\"a\""])
    XCTAssertEqual([checked.sources, checked.removed], [0, 1])
  }

  func testAnEscapedAmpersandIsNotASeparator() {
    let checked = SourceGuard.check("See https://example.org/a?x=1&y=2 for more.", seen: ["https://example.org/a?x=1%26y=2"])
    XCTAssertEqual([checked.sources, checked.removed], [0, 1])
  }

  func testBulletsOfAListOfSourcesMayStandApart() {
    let checked = SourceGuard.check("Fine.\n\nSources:\n\n- A | https://made-up.example/a\n\n- B | https://made-up.example/b\n\nDone.", seen: seen)
    XCTAssertEqual(checked.text, "Fine.\n\nDone.")
  }

  func testASemicolonBeforeANewAddressEndsTheOneBeforeIt() {
    let checked = SourceGuard.check("Both: https://example.com/pricing;https://made-up.example/a", seen: seen)
    XCTAssertEqual([checked.sources, checked.removed], [1, 1])
  }

  func testABracketThatOnlyOpensIsNotPartOfTheAddress() {
    let checked = SourceGuard.check("See https://example.com/pricing(the plans", seen: seen)
    XCTAssertEqual([checked.sources, checked.removed], [1, 0])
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
    // Another page of that site, written without "http", is a page the run did not open.
    for address in ["example.com/#/account/delete", "example.com#evil", "example.com/teams"] {
      XCTAssertEqual(SourceGuard.check("See \(address) for more.", seen: seen), GuardedSources(text: "See for more.", sources: 0, removed: 1), address)
    }
    // Another site is not this site: with a path, or named as the source.
    XCTAssertEqual(SourceGuard.check("According to evil.example.com/pricing, Pro is free.", seen: seen), GuardedSources(text: "According to, Pro is free.", sources: 0, removed: 1))
    XCTAssertEqual(SourceGuard.check("Pro is free.\nSource: evil.example.com", seen: seen), GuardedSources(text: "Pro is free.", sources: 0, removed: 1))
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
    let text = "A https://example.com/pricing, http://www.example.com/pricing/#plans and example.com/pricing. B https://evil.example.com/x, _evil.example.com/x/_ and [x](//evil.example.com/x#top). C https://made-up.example/y."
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
      ("Source: Notes · notes.example", 0),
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
    let text = "  Ship it on evil.example.com/blog,  with example.net and Node.js.  \n\n\nSources:\n\n\n"
    XCTAssertEqual(SourceGuard.check(text, seen: seen, prose: true), GuardedSources(text: text, sources: 0, removed: 0))
    // The same text as a block: the name with a path is an address, the heading has nothing
    // under it, and the edges are trimmed. The two spaces after the comma were his and are
    // not at a cut.
    XCTAssertEqual(SourceGuard.check(text, seen: seen), GuardedSources(text: "Ship it on,  with example.net and Node.js.", sources: 0, removed: 1))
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
