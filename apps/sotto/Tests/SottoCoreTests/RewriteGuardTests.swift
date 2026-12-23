import XCTest

@testable import SottoCore

final class RewriteGuardTests: XCTestCase {
  private typealias Loss = GuardLoss

  /// Findings as "kind:what", the way the hub's own tests read them.
  private func kinds(_ findings: [RewriteGuard.Finding]) -> [String] {
    findings.map { $0.loss.kind == .shortened ? "shortened" : "\($0.loss.kind.rawValue):\($0.loss.what)" }
  }

  private func negations(_ text: String) -> [String: [String]] {
    Dictionary(uniqueKeysWithValues: RewriteGuard.negations(in: text).map { ($0.family, $0.words) })
  }

  /// A rewrite that needs no repair comes back as it went in.
  private func assertPasses(_ original: String, _ rewrite: String, _ options: GuardOptions = .rewrite, _ message: String = "", line: UInt = #line) {
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: rewrite, options: options), GuardResult(text: rewrite, losses: [], restoredSentences: 0), message, line: line)
  }

  // MARK: - The hub's guard cases (apps/server/test/tidyStream.test.ts, "the guard")

  func testAFaithfulCleanPasses() {
    let original = "um so the the tidy thing feels slow, like 15 s. could we, uh, could we stream it into the box? don't touch `voiceTidy.ts`, and never auto-send. see ADR 0061."
    let cleaned = "The tidy thing feels slow, like 15 s. Could we stream it into the box? Don't touch `voiceTidy.ts`, and never auto-send. See ADR 0061."
    XCTAssertEqual(RewriteGuard.findings(original: original, rewrite: cleaned), [])
    assertPasses(original, cleaned)
  }

  func testALostNumberCodeSpanPathAndIdAreNamedWithTheSentenceToRestore() {
    let original = "Cap it at 2,400 characters. Keep `mustKeepTokens` as it is. The route is in apps/server/src/server.ts today. It follows ADR 7."
    let cleaned = "Cap it. Keep the token check as it is. The route is in the server today. It follows the ADR."
    let found = RewriteGuard.findings(original: original, rewrite: cleaned)
    XCTAssertEqual(kinds(found).sorted(), ["code:mustKeepTokens", "id:ADR 7", "number:2,400", "path:apps/server/src/server.ts"])
    let number = found.first { $0.loss.what == "2,400" }
    XCTAssertEqual(number?.sentence, "Cap it at 2,400 characters.")
    XCTAssertEqual(number?.twin, "Cap it.")
    let route = found.first { $0.loss.what == "apps/server/src/server.ts" }
    XCTAssertEqual(route?.sentence, "The route is in apps/server/src/server.ts today.")
    XCTAssertEqual(route?.twin, "The route is in the server today.")
    // The hub offers each sentence on a chip. Sotto puts them back itself.
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: cleaned), GuardResult(text: original, losses: [], restoredSentences: 4))
  }

  func testALostNegationIsNamedInEnglishAndInSerbian() {
    let original = "Refactor the adapter. Never push to main. Nemoj da diraš bazu, i uradi to bez novih zavisnosti."
    let cleaned = "Refactor the adapter. Push to main. Diraj bazu, i uradi to sa novim zavisnostima."
    let found = RewriteGuard.findings(original: original, rewrite: cleaned)
    XCTAssertEqual(kinds(found).sorted(), ["negation:Nemoj", "negation:Never", "negation:bez"])
    let never = found.first { $0.loss.what == "Never" }
    XCTAssertEqual(never?.missing, 1)
    XCTAssertEqual(never?.sentence, "Never push to main.")
    XCTAssertEqual(never?.twin, "Push to main.")
    XCTAssertEqual(RewriteGuard.findings(original: "ne radi kako treba i nije brzo", rewrite: "radi kako treba i brzo je").map(\.loss.kind), [.negation, .negation])
  }

  func testTheSentenceThatLostTheNegationIsFoundWhenTheWordAppearsTwice() {
    let original = "Don't change the colors. Also don't rename the files."
    let cleaned = "Don't change the colors. Also rename the files."
    let found = RewriteGuard.findings(original: original, rewrite: cleaned)
    XCTAssertEqual(found.count, 1)
    XCTAssertEqual(found.first?.loss.kind, .negation)
    XCTAssertEqual(found.first?.missing, 1)
    XCTAssertEqual(found.first?.sentence, "Also don't rename the files.")
    XCTAssertEqual(found.first?.twin, "Also rename the files.")
  }

  func testARewordingThatKeepsTheNegationOrASpokenCorrectionIsNoLoss() {
    XCTAssertEqual(RewriteGuard.findings(original: "do not ship it, we can’t test it yet", rewrite: "Don't ship it, we cannot test it yet."), [], "do not, don't, can’t and cannot are one family")
    let corrected = RewriteGuard.findings(original: "sort by date, no wait, by last activity. no, no, by project. ne, ne, po projektu", rewrite: "Sort by project. Po projektu.")
    XCTAssertEqual(corrected.filter { $0.loss.kind == .negation }, [], "\"no wait\" and \"ne, ne\" start a correction")
    XCTAssertEqual(RewriteGuard.findings(original: "and don't, don't log the key", rewrite: "And don't log the key."), [], "a stutter is one negation said twice")
    XCTAssertEqual(negations("there is no test and no, I mean it")["no"], ["no"])
    XCTAssertEqual(negations("notable nonstop knot"), [:])
  }

  func testATextShortenedALotIsFlaggedButNotAShortOneThatOnlyLostItsFiller() {
    let long = Array(repeating: "word", count: 60).joined(separator: " ")
    let third = Array(repeating: "word", count: 20).joined(separator: " ")
    XCTAssertEqual(kinds(RewriteGuard.findings(original: long, rewrite: third)), ["shortened"])
    XCTAssertEqual(RewriteGuard.check(original: long, rewrite: third), GuardResult(text: third, losses: [Loss(kind: .shortened, what: "")], restoredSentences: 0))
    assertPasses(long, Array(repeating: "word", count: 50).joined(separator: " "))
    assertPasses("uh, so, yeah, um, like, fix the login", "Fix the login.", .rewrite, "under 120 characters there is only filler to lose")
  }

  func testAFileNameWrittenOutAsItsPathIsKept() {
    assertPasses("look at server.ts", "Look at apps/server/src/server.ts.")
  }

  func testARegroupedTextMaySayARepeatedPointOnceAndStillCatchesALostOne() {
    let regroup = GuardOptions(checkShortened: true, checkNegations: true, mergesRepeats: true)
    let original = "Streak never resets on a missed day. The flame stays. The streak never resets on a missed day. Don't add a popup."
    let merged = "Streak:\nThe streak never resets on a missed day.\nThe flame stays.\n\nPopups:\nDon't add a popup."
    XCTAssertEqual(RewriteGuard.findings(original: original, rewrite: merged, options: regroup), [])
    let fewer = RewriteGuard.findings(original: original, rewrite: merged)
    XCTAssertEqual(kinds(fewer), ["negation:never"], "without the allowance, one \"never\" fewer is a finding")
    XCTAssertNil(fewer.first?.twin, "no sentence lost it, so none is offered to put back")
    // The word named is the one of the sentence that lost it, in both ways of counting.
    for options in [GuardOptions.rewrite, GuardOptions(checkShortened: false, checkNegations: true, mergesRepeats: true)] {
      XCTAssertEqual(
        kinds(RewriteGuard.findings(original: "Don't call the office. Do not pay the plumber today.", rewrite: "Don't call the office. Do pay the plumber today.", options: options)),
        ["negation:not"],
        "mergesRepeats \(options.mergesRepeats)"
      )
    }
    // A long sentence split in two: the piece that carries the "without" counts, not a short one.
    let long = "the export button goes next to the share button and it works without a connection to the server because people are on a train"
    let split = "Export:\nThe export button goes next to the share button.\nShare button:\nThe share button.\n\nOffline:\nIt works without a connection to the server because people are on a train."
    XCTAssertEqual(RewriteGuard.findings(original: long, rewrite: split, options: regroup), [])
    XCTAssertEqual(kinds(RewriteGuard.findings(original: long, rewrite: split.replacingOccurrences(of: "without", with: "with"), options: regroup)), ["negation:without"])
    // With one more word the carrying piece is no longer the closest one. It still counts.
    XCTAssertEqual(RewriteGuard.findings(original: long, rewrite: split.replacingOccurrences(of: "It works", with: "It then works"), options: regroup), [])
    let lost = "Streak:\nThe streak never resets on a missed day.\nThe flame stays.\n\nPopups:\nAdd a popup."
    let found = RewriteGuard.findings(original: original, rewrite: lost, options: regroup)
    XCTAssertEqual(found.first?.loss, Loss(kind: .negation, what: "Don't"))
    XCTAssertEqual(found.first?.missing, 1)
    XCTAssertEqual(found.first?.sentence, "Don't add a popup.")
    XCTAssertEqual(found.first?.twin, "Add a popup.")
  }

  func testSentencesDoNotBreakOnListNumbersOrAbbreviations() {
    XCTAssertEqual(RewriteGuard.sentences(in: "First thing. Second thing? Third!\nNew line here"), ["First thing.", "Second thing?", "Third!", "New line here"])
    XCTAssertEqual(RewriteGuard.sentences(in: "1. Do this e.g. with care. 2. Then stop."), ["1. Do this e.g. with care.", "2. Then stop."])
    XCTAssertEqual(RewriteGuard.closestSentence("Never push to main.", ["Refactor it.", "Push to main."]), "Push to main.")
    XCTAssertNil(RewriteGuard.closestSentence("Something else entirely.", ["Refactor it."]))
  }

  // MARK: - The hub's literal cases (apps/server/test/promptTidy.test.ts)

  func testPathsAreFoundButNotLinksFractionsOrBranchNames() {
    let text = "Look at apps/web/src/App.tsx and voiceTidy.ts, see https://x.dev/a/b.md, and/or 1/2, feat/prompt-tidy."
    XCTAssertEqual(RewriteGuard.paths(in: text).sorted(), ["apps/web/src/App.tsx", "voiceTidy.ts"])
  }

  func testNumbersCodeSpansAndLinksAreWatched() {
    XCTAssertEqual(
      RewriteGuard.literals(in: "Use `VOICE_TIDY_MIN_WORDS`, 25 words, 1,500 ms, step 3 of https://a.dev/x."),
      [Loss(kind: .code, what: "VOICE_TIDY_MIN_WORDS"), Loss(kind: .link, what: "https://a.dev/x"), Loss(kind: .number, what: "25"), Loss(kind: .number, what: "1,500"), Loss(kind: .number, what: "3")],
      "a single digit is a count or an hour, and the full stop is not part of the link"
    )
    XCTAssertEqual(RewriteGuard.literals(in: "1. one"), [], "a list marker")
  }

  func testADroppedNumberIsFlaggedAnd1500PassesFor1Comma500() {
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "wait 1,500 ms then 30 s", rewrite: "Wait 1500 ms.")), ["number:30"])
    assertPasses("wait 1,500 ms then 30 s", "Wait 1500 ms, then 30 s.")
  }

  // MARK: - Sotto: dictated prose and a spoken direction

  func testDictatedProseWithAPriceAndADate() {
    let original = "So the quote for the kitchen is 4,850 euros, and they can start on 14 January 2027. We pay 30% up front."
    XCTAssertEqual(
      RewriteGuard.literals(in: original),
      [Loss(kind: .number, what: "4,850"), Loss(kind: .number, what: "14"), Loss(kind: .number, what: "2027"), Loss(kind: .number, what: "30%")]
    )
    assertPasses(original, "The kitchen quote is 4850 euros and they can start on 14 January 2027. We pay 30% up front.")
    // The year went: the sentence that carried it comes back whole.
    let dropped = RewriteGuard.check(original: original, rewrite: "The kitchen quote is 4,850 euros, and they can start on 14 January. We pay 30% up front.")
    XCTAssertEqual(dropped, GuardResult(text: original, losses: [], restoredSentences: 1))
  }

  func testEveryKindOfLiteralIsListedOnceInTheOrderTheGuardLooks() {
    let text = "Run `swift test` in apps/sotto, read docs/notes/plan.md and https://example.com/guide, then ADR-0084 and ADR 84 again by 17:30."
    XCTAssertEqual(
      RewriteGuard.literals(in: text),
      [
        Loss(kind: .code, what: "swift test"),
        Loss(kind: .link, what: "https://example.com/guide"),
        Loss(kind: .number, what: "17:30"),
        Loss(kind: .path, what: "docs/notes/plan.md"),
        Loss(kind: .id, what: "ADR-0084"),
      ],
      "apps/sotto has one slash and no dot, so it is not taken for a path. ADR 84 is the same record as ADR-0084, and its digits are the id's, not a number."
    )
    XCTAssertEqual(
      RewriteGuard.literals(in: "See (https://example.com/a), <https://example.com/b> and [https://example.com/c]."),
      [Loss(kind: .link, what: "https://example.com/a"), Loss(kind: .link, what: "https://example.com/b"), Loss(kind: .link, what: "https://example.com/c")],
      "the bracket around a link is not part of it"
    )
    // A code span and a number that read the same are named once.
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "Set the limit to `15` and wait 15 minutes.", rewrite: "Set the limit and wait a few minutes.")), ["code:15"])
  }

  func testARewriteThatDropsNotGetsTheSentenceBackOrIsReported() {
    let original = "Tell the landlord we are not renewing the lease in March. We still want the deposit back."
    let flipped = "Tell the landlord we are renewing the lease in March. We still want the deposit back."
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: flipped), GuardResult(text: original, losses: [], restoredSentences: 1))
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: flipped, options: .tighten).restoredSentences, 1, "a tighter take may not lose it either")
    // No sentence of the rewrite is close enough to stand for the original one: report it.
    let reworded = "Lease renewal in March confirmed; deposit to be returned."
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: reworded), GuardResult(text: reworded, losses: [Loss(kind: .negation, what: "not")], restoredSentences: 0))
  }

  func testARewriteThatChanges15To50GetsTheSentenceBackOrIsReported() {
    let original = "Book the table for 15 people at eight. Ask for the quiet room."
    XCTAssertEqual(
      RewriteGuard.check(original: original, rewrite: "Book the table for 50 people at eight. Ask for the quiet room."),
      GuardResult(text: original, losses: [], restoredSentences: 1)
    )
    let reworded = "Reserve a quiet room for 50 at eight."
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: reworded), GuardResult(text: reworded, losses: [Loss(kind: .number, what: "15")], restoredSentences: 0))
    // A digit fell off, and the sentence is too far from the original to stand in for it.
    let timeout = RewriteGuard.check(original: "The timeout is 1500 milliseconds and the retry count is 3.", rewrite: "Timeout: 150 ms, 3 retries.", options: .tighten)
    XCTAssertEqual(timeout, GuardResult(text: "Timeout: 150 ms, 3 retries.", losses: [Loss(kind: .number, what: "1500")], restoredSentences: 0))
  }

  func testANumberIsKeptOnlyAsAWholeNumber() {
    let kept: [(String, String)] = [
      ("15", "Book it for 15."), ("15", "15 people"), ("15", "(15)"), ("15", "15s"), ("15", "15, 20 and 25"),
      ("1,500", "1500 ms"), ("1500", "1,500 ms"), ("30%", "30% up front"), ("17:30", "at 17:30."),
    ]
    for (number, rewrite) in kept {
      XCTAssertEqual(RewriteGuard.check(original: "It is \(number) now", rewrite: rewrite).losses, [], "\(number) is in \"\(rewrite)\"")
    }
    let lost = ["150 people", "in 2015", "15,000 people", "15.5 people", "at 3:15", "1,015 people"]
    for rewrite in lost {
      XCTAssertEqual(RewriteGuard.check(original: "It is 15 now", rewrite: rewrite).losses, [Loss(kind: .number, what: "15")], "15 is not in \"\(rewrite)\"")
    }
    XCTAssertEqual(RewriteGuard.check(original: "It is 500 now", rewrite: "1,500 ms").losses, [Loss(kind: .number, what: "500")])
  }

  func testATranslationToSerbianKeepsItsLinkAndNumber() {
    let original = "Please do not send the report before 17:00. The draft is at https://example.com/reports/q4 and it has 12 pages."
    let serbian = "Molim te, nemoj da šalješ izveštaj pre 17:00. Nacrt je na https://example.com/reports/q4 i ima 12 strana."
    assertPasses(original, serbian, .translate)
    // Why a translation turns the negation check off: "not" became "nemoj", a different family.
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: serbian).losses, [Loss(kind: .negation, what: "not")])
    // What is written the same in every language must still be there.
    let lost = "Molim te, nemoj da šalješ izveštaj pre 17:00. Nacrt je na sajtu i ima mnogo strana."
    XCTAssertEqual(
      RewriteGuard.check(original: original, rewrite: lost, options: .translate),
      GuardResult(text: lost, losses: [Loss(kind: .link, what: "https://example.com/reports/q4"), Loss(kind: .number, what: "12")], restoredSentences: 0)
    )
  }

  func testATranslationStillKeepsCodeAndPaths() {
    let original = "Run `npm test` and then open docs/notes/plan.md."
    assertPasses(original, "Pokreni `npm test` i onda otvori docs/notes/plan.md.", .translate)
    XCTAssertEqual(
      RewriteGuard.check(original: original, rewrite: "Pokreni testove i onda otvori plan.", options: .translate).losses,
      [Loss(kind: .code, what: "npm test"), Loss(kind: .path, what: "docs/notes/plan.md")]
    )
  }

  func testATighterRewriteAt40PercentPassesForTightenAndIsShortenedForRewrite() {
    let original = "So, I think what we should do is move the weekly review to Thursday at 15:30, because Friday is always too busy for everybody on the team, and honestly it does not make sense to keep it there any more."
    let tighter = "Move the weekly review to Thursday at 15:30. Friday is too busy and does not work."
    let share = Double(tighter.utf16.count) / Double(original.utf16.count)
    XCTAssertEqual(share, 0.4, accuracy: 0.02)
    assertPasses(original, tighter, .tighten, "shorter is the point")
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: tighter), GuardResult(text: tighter, losses: [Loss(kind: .shortened, what: "")], restoredSentences: 0))
  }

  func testTheLengthFloorIs60PercentFrom120Characters() {
    let original = String(repeating: "a", count: 120)
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: String(repeating: "a", count: 71)).losses, [Loss(kind: .shortened, what: "")])
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: String(repeating: "a", count: 72)).losses, [], "0.6 itself is not under the floor")
    XCTAssertEqual(RewriteGuard.check(original: String(repeating: "a", count: 119), rewrite: "a").losses, [], "too short to judge")
    XCTAssertEqual(RewriteGuard.check(original: "  " + original + "\n", rewrite: "\n" + String(repeating: "a", count: 72) + "  ").losses, [], "space around either text does not count")
    XCTAssertEqual(
      RewriteGuard.check(original: original, rewrite: "  " + String(repeating: "a", count: 71) + " \n\n ").losses,
      [Loss(kind: .shortened, what: "")],
      "padding does not make a short rewrite long enough"
    )
    XCTAssertEqual(RewriteGuard.check(original: "\n  " + String(repeating: "a", count: 119) + "  \n", rewrite: "a").losses, [], "padding does not make a short original long enough to judge")
    // Lengths are UTF-16 units, as in the hub: a school bag is two of them.
    let bags = String(repeating: "🎒", count: 60)
    XCTAssertEqual(RewriteGuard.check(original: bags, rewrite: String(repeating: "🎒", count: 35)).losses, [Loss(kind: .shortened, what: "")], "60 bags are 120 units")
    XCTAssertEqual(RewriteGuard.check(original: bags, rewrite: String(repeating: "🎒", count: 36)).losses, [])
  }

  func testEmojiAndSerbianLettersGoThroughUntouched() {
    let original = "Čekaj me u 18:45 ispred škole 🎒. Đaci ne dolaze, žurka je otkazana 😅."
    assertPasses(original, original)
    XCTAssertEqual(RewriteGuard.sentences(in: original), ["Čekaj me u 18:45 ispred škole 🎒.", "Đaci ne dolaze, žurka je otkazana 😅."])
    // A repair cuts the text at a sentence, never inside an emoji or a letter with a mark.
    let noTime = "Čekaj me ispred škole 🎒. Đaci ne dolaze, žurka je otkazana 😅."
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: noTime), GuardResult(text: original, losses: [], restoredSentences: 1))
    let noNegation = "Čekaj me u 18:45 ispred škole 🎒. Đaci dolaze, žurka je otkazana 😅."
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: noNegation), GuardResult(text: original, losses: [], restoredSentences: 1))
    XCTAssertEqual(negations("Nećemo stići na vreme 😢, a ni oni NEĆE")["nije"], ["Nećemo", "NEĆE"])
    XCTAssertEqual(negations("necu da čekam")["nije"], ["necu"], "typed without the marks")
    XCTAssertEqual(negations("nešto se dešava, nekad i često"), [:], "ne at the start of a longer word is not a negation")
    XCTAssertEqual(RewriteGuard.literals(in: "🎉 Stiže 25 gostiju u 19:30, žurka košta 1.200 dinara 🎈"), [Loss(kind: .number, what: "25"), Loss(kind: .number, what: "19:30"), Loss(kind: .number, what: "1.200")])
  }

  // MARK: - Repairs

  func testTwoLossesInOneSentenceAreOneRepair() {
    let original = "Send 250 euros to the plumber by 17:00 on Friday. Then call the office."
    let rewrite = "Send the money to the plumber on Friday. Then call the office."
    XCTAssertEqual(kinds(RewriteGuard.findings(original: original, rewrite: rewrite)), ["number:250", "number:17:00"])
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: rewrite), GuardResult(text: original, losses: [], restoredSentences: 1))
  }

  func testASentenceTheRewriteKeptWordForWordIsNeverReplaced() {
    // The closest sentence left is another sentence of the original. Putting the lost one in
    // its place would lose "today" where no rule can see it.
    let original = "Call the client about the invoice today. Call the client about the invoice for 15 euros."
    let rewrite = "Call the client about the invoice today."
    XCTAssertEqual(RewriteGuard.findings(original: original, rewrite: rewrite).first?.twin, rewrite)
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: rewrite), GuardResult(text: rewrite, losses: [Loss(kind: .number, what: "15")], restoredSentences: 0))
  }

  func testARepairThatWouldLoseSomethingElseIsNotMade() {
    // One rewrite sentence stands for two of the original. Either one put back drops the other's number.
    let original = "The deposit is 200 euros for the flat. The rent is 950 euros for the flat."
    let rewrite = "The rent is 950 euros and the deposit for the flat."
    XCTAssertEqual(RewriteGuard.findings(original: original, rewrite: rewrite).first?.twin, rewrite)
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: rewrite), GuardResult(text: rewrite, losses: [Loss(kind: .number, what: "200")], restoredSentences: 0))
  }

  func testLossesComeAsLiteralsThenNegationsThenShortened() {
    let original = "We should never ship on a Friday, because the last three times it broke and nobody was around to fix it until Monday morning. The budget is 4,000 euros."
    // Not one word in common, so no sentence can be put back and everything is reported.
    let rewrite = "Go ahead any day."
    XCTAssertEqual(
      RewriteGuard.check(original: original, rewrite: rewrite).losses,
      [Loss(kind: .number, what: "4,000"), Loss(kind: .negation, what: "never"), Loss(kind: .negation, what: "nobody"), Loss(kind: .shortened, what: "")]
    )
    XCTAssertEqual(
      RewriteGuard.check(original: original, rewrite: rewrite, options: .tighten).losses,
      [Loss(kind: .number, what: "4,000"), Loss(kind: .negation, what: "never"), Loss(kind: .negation, what: "nobody")]
    )
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: rewrite, options: .translate).losses, [Loss(kind: .number, what: "4,000")])
  }

  func testAnEmptyRewriteOrAnEmptyOriginal() {
    XCTAssertEqual(RewriteGuard.check(original: "Pay 250 euros by Friday.", rewrite: ""), GuardResult(text: "", losses: [Loss(kind: .number, what: "250")], restoredSentences: 0))
    assertPasses("", "Anything at all, even 15 of them.")
    assertPasses("", "")
  }

  func testTheDirectionsTurnTheRightChecksOff() {
    XCTAssertEqual(GuardOptions.rewrite, GuardOptions(checkShortened: true, checkNegations: true))
    XCTAssertEqual(GuardOptions.tighten, GuardOptions(checkShortened: false, checkNegations: true))
    XCTAssertEqual(GuardOptions.translate, GuardOptions(checkShortened: false, checkNegations: false))
    XCTAssertFalse(GuardOptions.rewrite.mergesRepeats || GuardOptions.tighten.mergesRepeats || GuardOptions.translate.mergesRepeats)
    XCTAssertEqual(RewriteGuard.lengthFloor, 0.6)
    XCTAssertEqual(RewriteGuard.lengthFloorMinCharacters, 120)
    XCTAssertEqual(RewriteGuard.twinFloor, 0.5)
  }

  // MARK: - Numbers as people say them

  func testANumberGluedToLettersAndASingleDigitAreWatched() {
    XCTAssertEqual(
      RewriteGuard.literals(in: "On the 15th at 7pm, 3x a week, 15km for 20k."),
      [Loss(kind: .number, what: "15"), Loss(kind: .number, what: "7"), Loss(kind: .number, what: "3"), Loss(kind: .number, what: "20")],
      "the number is named without its letters, and once"
    )
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "Meet me on March 15th at 7pm.", rewrite: "Meet me on March 5th at 9pm.")), ["number:15", "number:7"])
    XCTAssertEqual(
      kinds(RewriteGuard.findings(original: "Call me at 5. We need 3 rooms for 2 nights.", rewrite: "Call me at 6. We need 4 rooms for 9 nights.")),
      ["number:5", "number:3", "number:2"]
    )
    let glued = RewriteGuard.findings(original: "Run 15km, take 20mg, budget 20k, timeout 15s, 3x faster.", rewrite: "Run 50km, take 200mg, budget 2k, timeout 50s, 9x faster.")
    XCTAssertEqual(kinds(glued), ["number:15", "number:20", "number:3"])
    XCTAssertEqual(glued.map(\.missing), [2, 2, 1], "15 and 20 were each said twice")
    assertPasses("Meet me on March 15th at 7pm.", "Meet me on 15 March at 7 pm.", .rewrite, "the letters may go, the number stays")
    XCTAssertEqual(RewriteGuard.literals(in: "Use h264 on an A4 page with utf8, v2, rev1,5, v3.1 and step_3."), [], "letters before the digits make a name")
    let original = "Meet me on March 15th at 7pm. Bring the keys."
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: "Meet me on March 5th at 7pm. Bring the keys."), GuardResult(text: original, losses: [], restoredSentences: 1))
  }

  func testASmallNumberSpelledOutIsKept() {
    assertPasses("We need 3 rooms for 2 nights.", "We need three rooms for two nights.")
    assertPasses("Treba nam 3 sobe na 2 noći.", "Trebaju nam tri sobe na dve noći.")
    assertPasses("Finish the 5th chapter.", "Finish the fifth chapter.")
    let words: [(String, [String])] = [
      ("0", ["zero", "nula"]), ("1", ["one", "first", "jedan", "jedna", "jedno"]), ("2", ["two", "second", "dva", "dve", "dvije"]),
      ("3", ["three", "third", "tri"]), ("4", ["four", "fourth", "četiri", "cetiri"]), ("5", ["five", "fifth", "pet"]),
      ("6", ["six", "sixth", "šest", "sest"]), ("7", ["seven", "seventh", "sedam"]), ("8", ["eight", "eighth", "osam"]),
      ("9", ["nine", "ninth", "devet"]), ("10", ["ten", "tenth", "deset"]), ("11", ["eleven", "eleventh", "jedanaest"]),
      ("12", ["twelve", "twelfth", "dvanaest"]),
    ]
    for (digit, spelled) in words {
      for word in spelled {
        XCTAssertEqual(RewriteGuard.findings(original: "Count \(digit) of them.", rewrite: "Count \(word.capitalized) of them."), [], "\(digit) as \(word)")
      }
    }
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "We need 3 rooms.", rewrite: "We need four rooms.")), ["number:3"])
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "We need 13 rooms.", rewrite: "We need three rooms.")), ["number:13"])
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "We need 3 rooms and 3 desks.", rewrite: "We need three rooms and 4 desks.")), ["number:3"], "one word keeps one 3")
    assertPasses("We need 3 rooms by 5.", "We need three rooms by 5, or by 6 at the latest.", .rewrite, "a new number next to the word changes nothing")
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "We pay 5% up front.", rewrite: "We pay five up front.")), ["number:5%"], "a word is no percentage")
    // Only the rewrite's words are read as numbers: "one" and "pet" are plain words too.
    XCTAssertEqual(RewriteGuard.literals(in: "The red one is for my pet."), [])
  }

  func testANumberThatNumbersAListItemIsNotANumberSaid() {
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "Buy milk and 2 eggs.", rewrite: "1. Buy milk\n2) Buy eggs")), ["number:2"], "the rewrite's list number is not the 2 eggs")
    assertPasses("Buy milk and 2 eggs.", "1. Buy milk\n2. Buy 2 eggs")
    // A list typed on one line and set on three is the same list.
    assertPasses("1. Open the door. 2. Stop the server. 3. Wait for me.", "1. Open the door.\n2. Stop the server.\n3. Wait for me.")
    XCTAssertEqual(RewriteGuard.literals(in: "1. Open the door. 2. Stop the server.\n1) Wait\n2) Go"), [], "a list may start again at 1")
    // Numbers that do not count like a list are numbers said.
    XCTAssertEqual(RewriteGuard.literals(in: "15. marta imamo sastanak."), [Loss(kind: .number, what: "15")], "a Serbian date")
    XCTAssertEqual(RewriteGuard.literals(in: "Dolazimo sutra. 15. marta imamo sastanak."), [Loss(kind: .number, what: "15")])
    XCTAssertEqual(RewriteGuard.literals(in: "1. Open the door. 3. Wait for me."), [Loss(kind: .number, what: "1"), Loss(kind: .number, what: "3")], "2 is missing, so nothing here is taken for a list")
    XCTAssertEqual(RewriteGuard.literals(in: "2. Stop the server. 3. Wait for me."), [Loss(kind: .number, what: "2"), Loss(kind: .number, what: "3")], "a list starts at 1")
    XCTAssertEqual(
      RewriteGuard.literals(in: "1) one\n  2) two\n100) is no list number\n3.5 neither\n4.is none"),
      [Loss(kind: .number, what: "100"), Loss(kind: .number, what: "3.5"), Loss(kind: .number, what: "4")]
    )
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "15. marta imamo sastanak.", rewrite: "16. marta imamo sastanak.")), ["number:15"])
  }

  func testANumberSaidTwiceAndChangedOnceIsALoss() {
    let original = "Pay 15 euros now. Then pay 15 euros later for the flat."
    let changed = "Pay 15 euros now. Then pay 50 euros later for the flat."
    let found = RewriteGuard.findings(original: original, rewrite: changed)
    XCTAssertEqual(kinds(found), ["number:15"])
    XCTAssertEqual(found.first?.missing, 1)
    XCTAssertEqual(found.first?.sentence, "Then pay 15 euros later for the flat.", "the sentence that lost it, not the first that says it")
    XCTAssertEqual(found.first?.twin, "Then pay 50 euros later for the flat.")
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: changed), GuardResult(text: original, losses: [], restoredSentences: 1))
    XCTAssertEqual(
      kinds(RewriteGuard.findings(original: "Start at 17:00 and end at 19:00. Dinner is at 19:00.", rewrite: "Start at 17:00 and end at 17:00. Dinner is at 19:00.")),
      ["number:19:00"],
      "17:00 is there once more than it was"
    )
    // One spoken sentence with no full stop: no twin can tell, the count does.
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "pay 15 euros now then pay 15 euros later", rewrite: "Pay 15 euros now. Then pay 50 euros later.")), ["number:15"])
    // A repeat said once, with no other number in its place, is what a rewrite is for.
    assertPasses("Pay 15 euros now. I mean 15 euros, yes.", "Pay 15 euros now.")
    // Said once with a new number next to it: reported, and no sentence is offered, since the twin of both still says 15.
    let merged = RewriteGuard.findings(original: "Pay 15 euros now. I mean pay 15 euros.", rewrite: "Pay 15 euros now, by 6.")
    XCTAssertEqual(kinds(merged), ["number:15"])
    XCTAssertEqual(merged.first?.sentence, "Pay 15 euros now.")
    XCTAssertNil(merged.first?.twin)
    // A number that moved to another sentence, with nothing in its place, is still there.
    assertPasses("Pay 15 euros now. Call Ana tomorrow.", "Pay now. Call Ana tomorrow about the 15 euros.")
    assertPasses("Pay 15 euros now and 20 later. Then call at 17:00.", "Pay 15 euros now, then call at 17:00. The other 20 later.", .rewrite, "the 20 is in a piece of its own sentence")
    // The new number stands in a sentence of its own: the sentence named is still the one that lost the 15.
    let elsewhere = RewriteGuard.findings(original: "Pay 15 euros now. Then pay 15 euros later.", rewrite: "Pay 15 euros now. Then pay later. Call at 6.")
    XCTAssertEqual(elsewhere.first?.sentence, "Then pay 15 euros later.")
    XCTAssertEqual(elsewhere.first?.twin, "Then pay later.")
    let gone = RewriteGuard.findings(original: "Pay 15 euros now. Then pay 15 euros later.", rewrite: "Pay euros now. Then pay euros later.")
    XCTAssertEqual(gone.map(\.missing), [2])
    XCTAssertEqual(
      RewriteGuard.check(original: "Pay 15 euros now. Then pay 15 euros later.", rewrite: "Pay euros now. Then pay euros later."),
      GuardResult(text: "Pay 15 euros now. Then pay euros later.", losses: [], restoredSentences: 1),
      "with one 15 back, the other is a repeat said once"
    )
    let both = RewriteGuard.findings(original: original, rewrite: "Pay 50 euros now. Then pay 50 euros later for the flat.")
    XCTAssertEqual(both.map(\.missing), [2])
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: "Pay 50 euros now. Then pay 50 euros later for the flat."), GuardResult(text: original, losses: [], restoredSentences: 2))
  }

  func testANumberInsideALinkAPathAnIdOrACodeSpanIsNotTheNumber() {
    let cases: [(String, String, String)] = [
      ("Pay 2026 euros, see https://example.com/2026/report.", "Pay 2027 euros, see https://example.com/2026/report.", "number:2026"),
      ("Move 61 files, as ADR 61 says.", "Move 16 files, as ADR 61 says.", "number:61"),
      ("Copy 3 files into docs/3/notes.md.", "Copy 4 files into docs/3/notes.md.", "number:3"),
      ("Wait 30 seconds, then run `sleep 30`.", "Wait 50 seconds, then run `sleep 30`.", "number:30"),
    ]
    for (original, rewrite, loss) in cases {
      XCTAssertEqual(kinds(RewriteGuard.findings(original: original, rewrite: rewrite)), [loss], rewrite)
    }
    // The other way round: the digits of the rewrite's link or id do not stand in for a lost number.
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "Pay 2026 euros.", rewrite: "Pay, see https://example.com/2026/report and ADR 2026.")), ["number:2026"])
    XCTAssertEqual(RewriteGuard.literals(in: "Run ` sleep 30 ` from docs/3/notes.md, see ftp://example.com/7 and ADR-12."), [
      Loss(kind: .code, what: "sleep 30"), Loss(kind: .path, what: "docs/3/notes.md"), Loss(kind: .id, what: "ADR-12"),
    ])
    XCTAssertEqual(
      RewriteGuard.literals(in: "We are open 24/7 and need 1/2 a day."),
      [Loss(kind: .number, what: "24"), Loss(kind: .number, what: "7"), Loss(kind: .number, what: "1"), Loss(kind: .number, what: "2")],
      "a fraction is no path, so its numbers are read"
    )
  }

  func testTwoNumbersThatChangedPlacesAreALoss() {
    let original = "The deposit is 200 euros and the rent is 950 euros."
    let swapped = "The deposit is 950 euros and the rent is 200 euros."
    let found = RewriteGuard.findings(original: original, rewrite: swapped)
    XCTAssertEqual(kinds(found), ["number:200", "number:950"])
    XCTAssertEqual(found.map(\.twin), [swapped, swapped])
    XCTAssertEqual(RewriteGuard.check(original: original, rewrite: swapped), GuardResult(text: original, losses: [], restoredSentences: 1))
    assertPasses(original, "The rent is 950 euros and the deposit is 200 euros.", .rewrite, "turned around with their words")
    assertPasses(original, "The deposit is 200 euros, the rent is 950 euros.", .rewrite, "a word between them went")
    assertPasses(original, "Deposit and 200, 950 rent.", .rewrite, "side by side, each still next to its own word")
    assertPasses(original, "The security is 200 euros while the lease is 950 euros.", .rewrite, "other words, and nothing of one number went to the other")
    assertPasses("Pay 200 to Ana at 5 and 200 to Marko.", "Pay 200 to Ana and 200 to Marko at 5.", .rewrite, "two 200s cannot be told apart")
    assertPasses("Between 5 and 10.", "between 5 and 10", .rewrite, "the same two words stand next to both")
    let oneWay: [(String, String)] = [
      ("Pay 200 euros for the deposit and 950 euros for the rent.", "Pay 950 euros for the deposit and 200 euros for the rent."),
      ("Pay the deposit of 200 euros and 950.", "Pay the deposit of 950 euros and 200."),
      (original, "The rent is 200 euros while the lease is 950 euros."),
    ]
    XCTAssertEqual(
      kinds(RewriteGuard.findings(original: "Rent 950 and deposit 200.", rewrite: "Rent 200 and deposit 950.")),
      ["number:950", "number:200"],
      "two words on each side: with three, \"rent\" would stand next to both numbers and tell nothing"
    )
    for (said, rewrite) in oneWay {
      XCTAssertEqual(kinds(RewriteGuard.findings(original: said, rewrite: rewrite)), ["number:200", "number:950"], "the words of one number went to the other: \(rewrite)")
    }
    // In two sentences each twin holds another number than its sentence did.
    let two = "The deposit is 200 euros. The rent is 950 euros."
    XCTAssertEqual(kinds(RewriteGuard.findings(original: two, rewrite: "The deposit is 950 euros. The rent is 200 euros.")), ["number:200", "number:950"])
  }

  func testADecimalCommaIsNotAThousandsComma() {
    let keys: [(String, String)] = [
      ("1500", "1500"), ("1,500", "1500"), ("1.500", "1500"), ("15,000", "15000"), ("1,234,567", "1234567"), ("1.234.567", "1234567"),
      ("1,234.56", "1234.56"), ("1.234,56", "1234.56"), ("1,5", "1.5"), ("1.5", "1.5"), ("12,5", "12.5"), ("15,00", "15.00"), ("24,00", "24.00"),
      ("0,500", "0.500"), ("1,50", "1.50"), ("1,5000", "1.5000"), ("1234,567", "1234.567"), ("30%", "30%"), ("12,5%", "12.5%"), ("2,400%", "2400%"),
      ("17:30", "17:30"), ("15.5.2027", "15.5.2027"), ("1,500,5", "1,500,5"), ("0101", "0101"),
    ]
    for (written, key) in keys {
      XCTAssertEqual(RewriteGuard.numberKey(written), key, written)
    }
    let changed: [(String, String, String)] = [
      ("Dodaj 1,5 kg brašna.", "Dodaj 15 kg brašna.", "1,5"),
      ("Add 15 grams of salt.", "Add 1,5 grams of salt.", "15"),
      ("Kurs je 12,5 dinara.", "Kurs je 1,25 dinara.", "12,5"),
      ("The price is 1500 dinars.", "The price is 15,00 dinars.", "1500"),
      ("Cap it at 2,400 characters.", "Cap it at 24,00 characters.", "2,400"),
      ("Cap it at 2,400 characters.", "Cap it at 2,4 characters.", "2,400"),
      ("Pola kile je 0,500 kg.", "Pola kile je 500 kg.", "0,500"),
    ]
    for (original, rewrite, number) in changed {
      XCTAssertEqual(kinds(RewriteGuard.findings(original: original, rewrite: rewrite)), ["number:\(number)"], rewrite)
    }
    let kept: [(String, String)] = [
      ("Košta 1.200 dinara.", "Košta 1200 dinara."), ("Košta 1.200 dinara.", "It costs 1,200 dinars."), ("Kurs je 12,5 dinara.", "The rate is 12.5 dinars."),
      ("Ukupno 1.234,50 dinara.", "1,234.50 dinars in total."), ("We pay 30 up front.", "We pay 30% up front."),
    ]
    for (original, rewrite) in kept {
      XCTAssertEqual(kinds(RewriteGuard.findings(original: original, rewrite: rewrite, options: .translate)), [], rewrite)
    }
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "We pay 30% up front.", rewrite: "We pay 30 up front.")), ["number:30%"], "a percentage is kept as a percentage")
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "We pay 30 of the 30% by 5.", rewrite: "We pay the 30% by 6.")), ["number:30", "number:5"], "the one 30% is the percentage's, and a 6 came in")
  }

  // MARK: - Negations that moved, and more ways to say no

  func testANotThatMovedToAnotherSentenceIsALoss() {
    let original = "We are not renewing the lease. It is impossible to stay there."
    let moved = "We are renewing the lease. We can't stay there."
    let found = RewriteGuard.findings(original: original, rewrite: moved)
    XCTAssertEqual(kinds(found), ["negation:not"])
    XCTAssertEqual(found.first?.missing, 1)
    XCTAssertEqual(found.first?.sentence, "We are not renewing the lease.")
    XCTAssertEqual(found.first?.twin, "We are renewing the lease.")
    XCTAssertEqual(
      RewriteGuard.check(original: original, rewrite: moved),
      GuardResult(text: "We are not renewing the lease. We can't stay there.", losses: [], restoredSentences: 1),
      "a \"not\" the rewrite added is not a loss"
    )
    XCTAssertEqual(
      kinds(RewriteGuard.findings(original: "Do not call the landlord. Call the bank and do tell them.", rewrite: "Do call the landlord. Do not call the bank and do tell them.")),
      ["negation:not"],
      "the other sentence is close, but it is what \"Call the bank\" became"
    )
  }

  func testASentenceSplitInTwoKeepsItsNegations() {
    assertPasses("Do not push and do not pull.", "Do not push. Do not pull.")
    assertPasses("Bring the blue one tomorrow and I do not want the red one.", "Bring the blue one tomorrow. I do not want the red one.", .rewrite, "the first piece is the twin, the second holds the \"not\"")
    let lost = RewriteGuard.findings(original: "Do not push and do not pull.", rewrite: "Do not push. Do pull.")
    XCTAssertEqual(lost.map(\.missing), [1])
    XCTAssertEqual(lost.first?.twin, "Do not push.")
    // A piece far from the sentence is not its piece.
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "We are not renewing the lease.", rewrite: "We are renewing the lease. Nothing else, and not a word more.")), ["negation:not"])
  }

  func testNeAndNoBeforeAVerbOrAsAnAnswerAreNegations() {
    let lost: [(String, String, String)] = [
      ("Ne mislim da treba da platimo 15 evra.", "Mislim da treba da platimo 15 evra.", "Ne"),
      ("Ne čekaj me ispred škole.", "Čekaj me ispred škole.", "Ne"),
      ("Ne cekaj me ispred skole.", "Cekaj me ispred skole.", "Ne"),
      ("There is no wait at the clinic on Friday.", "There is a wait at the clinic on Friday.", "no"),
      ("Should we pay him? No.", "Should we pay him? Yes.", "No"),
      ("Da li da platimo?\nNe, sačekaj.", "Da li da platimo?\nDa, sačekaj.", "Ne"),
    ]
    for (original, rewrite, word) in lost {
      XCTAssertEqual(kinds(RewriteGuard.findings(original: original, rewrite: rewrite)), ["negation:\(word)"], original)
    }
    // A correction still is none: the speaker stops after the word, or says it twice.
    let corrections = ["sort by date, no wait, by project", "sort by date, no, wait, by project", "po datumu, ne, čekaj, po projektu", "po datumu, ne čekaj, po projektu", "po datumu ne mislim, po projektu", "by date, no actually by project", "by date, no sorry by project", "by date no i mean by project", "by date, no. by project", "by date no", "po datumu, ne"]
    for said in corrections {
      XCTAssertEqual(negations(said), [:], said)
    }
    XCTAssertEqual(negations("by date no ne po projektu"), ["ne": ["ne"]], "\"no\" before another \"no\" starts a correction, the last one stands")
    XCTAssertEqual(negations("po datumu ne no by project"), ["no": ["no"]])
    XCTAssertEqual(negations("by date no не по пројекту"), ["ne": ["не"]])
    XCTAssertEqual(negations("Is it done?    No, not yet")["no"], nil, "four spaces after the question mark is too far to be its answer")
  }

  func testSerbianInCyrillicIsRead() {
    XCTAssertEqual(
      kinds(RewriteGuard.findings(original: "Не могу да дођем у петак. Немој да зовеш.", rewrite: "Могу да дођем у петак. Зови.")),
      ["negation:Не", "negation:Немој"]
    )
    assertPasses("Не могу да дођем у петак. Немој да зовеш, никад без најаве.", "Ne mogu da dođem u petak. Nemoj da zoveš, nikad bez najave.", .tighten, "the same words in Latin letters")
    XCTAssertEqual(negations("по датуму, не, чекај, по пројекту. Не мислим, по пројекту."), [:], "a correction in Cyrillic")
    let forms: [(String, [String])] = [
      ("ne", ["не"]),
      ("nije", ["није", "нисам", "ниси", "нисмо", "нисте", "нису", "нећу", "неће", "нећеш", "нећемо", "нећете", "немам", "нема", "немаш", "немамо", "немате", "немају"]),
      ("nikad", ["никад", "никада"]),
      ("nemoj", ["немој", "немојте", "немојмо"]),
      ("bez", ["без"]),
    ]
    for (family, words) in forms {
      for word in words {
        XCTAssertEqual(negations("Они \(word.capitalized) то раде")[family], [word.capitalized], word)
      }
    }
  }

  func testEveryFormOfANegationIsRead() {
    let forms: [(String, [String])] = [
      ("not", ["not", "cannot", "don't", "isn’t", "won't", "dont", "doesnt", "didnt", "cant", "wont", "isnt", "arent", "wasnt", "werent", "shouldnt", "couldnt", "wouldnt", "havent", "hasnt", "hadnt", "mustnt"]),
      ("never", ["never"]),
      ("no", ["no", "nobody", "none", "nothing", "neither"]),
      ("without", ["without"]),
      ("unless", ["unless"]),
      ("avoid", ["avoid", "avoids", "avoided", "avoiding"]),
      ("stop", ["stop", "stops", "stopped", "stopping"]),
      ("ne", ["ne"]),
      ("nije", ["nije", "nisam", "nisi", "nismo", "niste", "nisu", "neću", "necu", "neće", "nece", "nećeš", "neces", "nećemo", "necemo", "nećete", "necete", "nemam", "nema", "nemaš", "nemas", "nemamo", "nemate", "nemaju"]),
      ("nikad", ["nikad", "nikada"]),
      ("nemoj", ["nemoj", "nemojte", "nemojmo"]),
      ("bez", ["bez"]),
    ]
    for (family, words) in forms {
      for word in words {
        // The word comes back with a straight quote, however it was typed.
        XCTAssertEqual(negations("They \(word.uppercased()) do that")[family], [word.uppercased().replacingOccurrences(of: "’", with: "'")], word)
      }
    }
    XCTAssertEqual(negations("the want, the cant'a, nonet, unlessed, stopper, avoidance, bezbedno, nikadar"), [:], "none of these is one of the words")
    let lost: [(String, String, String)] = [
      ("Nobody should call him.", "Somebody should call him.", "Nobody"),
      ("I dont want the red one.", "I want the red one.", "dont"),
      ("None of the keys work.", "All of the keys work.", "None"),
      ("Send it unless he calls.", "Send it if he calls.", "unless"),
      ("Avoid the highway on Friday.", "Take the highway on Friday.", "Avoid"),
      ("Stop sending the weekly report.", "Keep sending the weekly report.", "Stop"),
      ("Nikad ne šalji izveštaj petkom.", "Uvek šalji izveštaj petkom.", "Nikad"),
    ]
    for (original, rewrite, word) in lost {
      XCTAssertTrue(kinds(RewriteGuard.findings(original: original, rewrite: rewrite)).contains("negation:\(word)"), original)
    }
    assertPasses("Nobody should call him.", "No one should call him.", .rewrite, "nobody and no one are one family")
  }

  func testCurlyQuotesAreReadAsStraight() {
    XCTAssertEqual(RewriteGuard.findings(original: "and don’t, don’t log the key", rewrite: "And don’t log the key."), [], "a stutter with curly quotes is still one negation")
    XCTAssertEqual(RewriteGuard.closestSentence("Don’t wait", ["Wait here now", "don't"]), "don't", "the same word with either quote")
  }

  // MARK: - Literals

  func testALostNumberWhoseDigitsSitInAnotherLostNumberIsNamedAndRepaired() {
    let first = "Book the table for 15 people. The meeting is at 15:30 on Friday."
    let changed = "Book the table for 50 people. The meeting is at 16:30 on Friday."
    XCTAssertEqual(kinds(RewriteGuard.findings(original: first, rewrite: changed)), ["number:15", "number:15:30"])
    XCTAssertEqual(RewriteGuard.check(original: first, rewrite: changed), GuardResult(text: first, losses: [], restoredSentences: 2))
    let second = "It began in 2015 for us. Bring 15 chairs to the hall."
    XCTAssertEqual(RewriteGuard.check(original: second, rewrite: "It began in 2016 for us. Bring 50 chairs to the hall."), GuardResult(text: second, losses: [], restoredSentences: 2))
  }

  func testAPathInsideALostCodeSpanOrAnIdInsideALostPathIsOneLoss() {
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "Run `npm test -- apps/web/src/App.tsx` first.", rewrite: "Run the tests first.")), ["code:npm test -- apps/web/src/App.tsx"])
    XCTAssertEqual(kinds(RewriteGuard.findings(original: "Read docs/adr/ADR-0061.md first.", rewrite: "Read the record first.")), ["path:docs/adr/ADR-0061.md"])
    XCTAssertEqual(
      kinds(RewriteGuard.findings(original: "Run `npm test`, then read docs/adr/ADR-0061.md.", rewrite: "Run the tests, then read ADR 61.")),
      ["code:npm test", "path:docs/adr/ADR-0061.md"],
      "only a loss that holds another one stands for it"
    )
  }

  func testAnIdIsTheSameRecordHoweverItIsWritten() {
    for rewrite in ["It follows ADR-61.", "It follows adr 061.", "It follows ADR0061."] {
      assertPasses("It follows ADR 0061.", rewrite)
    }
    let lost = RewriteGuard.findings(original: "ADR 70 is about storage. This one follows ADR 7 closely.", rewrite: "ADR 70 is about storage. This one follows ADR 17 closely.")
    XCTAssertEqual(kinds(lost), ["id:ADR 7"])
    XCTAssertEqual(lost.first?.sentence, "This one follows ADR 7 closely.", "the sentence with that record, not the first with those letters")
    XCTAssertEqual(
      RewriteGuard.check(original: "ADR 70 is about storage. This one follows ADR 7 closely.", rewrite: "ADR 70 is about storage. This one follows ADR 17 closely.").restoredSentences,
      1
    )
  }

  func testAPathIsKeptInAnyCase() {
    assertPasses("Open docs/Notes/Plan.md now.", "Open docs/notes/plan.md now.")
    assertPasses("Run `Swift Test` now.", "Run `swift test` now.")
  }

  // MARK: - Sentences

  func testAnEllipsisEndsASentenceAndAnAbbreviationDoesNot() {
    XCTAssertEqual(RewriteGuard.sentences(in: "Wait… Then go."), ["Wait…", "Then go."])
    for short in ["e.g.", "i.e.", "etc.", "vs.", "approx.", "np.", "npr.", "npR.", "tj.", "itd.", "sl."] {
      XCTAssertEqual(RewriteGuard.sentences(in: "Take one \(short) the red one."), ["Take one \(short) the red one."], short)
    }
    XCTAssertEqual(RewriteGuard.sentences(in: "Wait for Metc. Then go."), ["Wait for Metc.", "Then go."], "only the whole abbreviation")
    XCTAssertEqual(RewriteGuard.sentences(in: "  First.\t Second one.  \n\n  Third  "), ["First.", "Second one.", "Third"])
  }

  func testAHeadingIsNeverTheTwinInARegroupedText() {
    let regroup = GuardOptions(checkShortened: true, checkNegations: true, mergesRepeats: true)
    let found = RewriteGuard.findings(original: "The streak never resets on a missed day.", rewrite: "Streak:\nThe streak resets on a skipped day.", options: regroup)
    XCTAssertEqual(kinds(found), ["negation:never"])
    XCTAssertEqual(found.first?.twin, "The streak resets on a skipped day.", "\"Streak:\" shares its one word with the sentence and would pass for it")
    // A line of the original that looks like a heading is still its own twin when it is kept.
    XCTAssertEqual(RewriteGuard.findings(original: "Never on Friday:\nwe ship 15 fixes.", rewrite: "Never on Friday:\nWe ship 15 fixes.", options: regroup), [])
    let two = RewriteGuard.findings(original: "Never push to main. Never delete the branch.", rewrite: "Push to main. Delete the branch.", options: regroup)
    XCTAssertEqual(two.map(\.missing), [2], "one for each sentence that lost it")
  }

  // MARK: - What a repair may not do

  func testARepairGoesToTheTwinsOwnPlace() {
    // The twin's words also end the sentence before it.
    let first = "He said: Pay 50 euros. Pay 15 euros to Ana."
    XCTAssertEqual(RewriteGuard.check(original: first, rewrite: "He said: Pay 50 euros. Pay 50 euros."), GuardResult(text: first, losses: [], restoredSentences: 1))
    XCTAssertEqual(
      RewriteGuard.check(original: "Remember what I told you, send it today. Send it by 17:30 to the office.", rewrite: "Remember what I told you, Send it today. Send it today."),
      GuardResult(text: "Remember what I told you, Send it today. Send it by 17:30 to the office.", losses: [], restoredSentences: 1)
    )
    // Lines, tabs and two spaces around the twin stay as they were.
    XCTAssertEqual(
      RewriteGuard.check(original: "Call the office. Pay 15 euros to Ana. Then rest.", rewrite: "Call the office.\n\n  Pay 50 euros to Ana.\t Then rest."),
      GuardResult(text: "Call the office.\n\n  Pay 15 euros to Ana.\t Then rest.", losses: [], restoredSentences: 1)
    )
  }

  func testATwinThatStandsForTwoSentencesIsNotReplaced() {
    // Putting the first sentence back in its place would delete the second one's words.
    let rewrite = "The rent for the flat is 590 euros and the flat is too cold in winter."
    XCTAssertEqual(
      RewriteGuard.check(original: "The rent is 950 euros for the flat. Tell her the flat is too cold in winter.", rewrite: rewrite),
      GuardResult(text: rewrite, losses: [Loss(kind: .number, what: "950")], restoredSentences: 0)
    )
    // A sentence kept word for word is its own twin, also when an earlier sentence holds all its words.
    let kept = "Pay Ana 15 euros for the keys. Do it today."
    XCTAssertEqual(RewriteGuard.check(original: kept, rewrite: "Pay Ana 50 euros for the keys, do it today. Do it today."), GuardResult(text: kept, losses: [], restoredSentences: 1))
    // Said twice in the original, the twin stands for one sentence only.
    XCTAssertEqual(
      RewriteGuard.check(original: "Never push to main. Never push to main.", rewrite: "Push to main."),
      GuardResult(text: "Never push to main.", losses: [Loss(kind: .negation, what: "Never")], restoredSentences: 1),
      "one sentence is back, and one \"never\" fewer than was said is still reported"
    )
  }

  func testARepairThatBringsANewLossIsNotMade() {
    // The twin of the first sentence took the time of the second. Putting the first back fixes two losses and makes one.
    let rewrite = "Pay the plumber on Friday at 17:00. Call the office."
    XCTAssertEqual(
      RewriteGuard.check(original: "Pay the plumber 250 euros by 18:00 on Friday. Call the office at 17:00.", rewrite: rewrite),
      GuardResult(text: rewrite, losses: [Loss(kind: .number, what: "250"), Loss(kind: .number, what: "18:00")], restoredSentences: 0)
    )
  }

  func testARepairThatMakesALossBiggerIsNotMade() {
    // The twin of the first sentence holds a "not" that is not its own. With it gone two would be missing where one was.
    XCTAssertEqual(
      RewriteGuard.check(
        original: "Pay the plumber 250 euros by 18:00 on Friday. Do not call the office. We are not in a hurry.",
        rewrite: "Do not pay the plumber on Friday. Call the office. Take your time."
      ),
      GuardResult(
        text: "Do not pay the plumber on Friday. Do not call the office. Take your time.",
        losses: [Loss(kind: .number, what: "250"), Loss(kind: .number, what: "18:00")],
        restoredSentences: 1
      )
    )
  }

  func testARefusedRepairIsTriedAgainAfterAnotherOne() {
    // Putting the first sentence back would lose 17:00, until the second sentence is back with its own.
    let original = "Pay the plumber 250 euros by 18:00 on Friday. Do not call the office at 17:00."
    XCTAssertEqual(
      RewriteGuard.check(original: original, rewrite: "Pay the plumber on Friday at 17:00. Call the office."),
      GuardResult(text: original, losses: [], restoredSentences: 2)
    )
  }

  func testARepairThatGainsNothingIsNotMade() {
    // Put back under the rewrite's "1.", the sentence's own "2." would number a list item and still not be said.
    let rewrite = "1. Call them today.\nThe office is closed."
    XCTAssertEqual(
      RewriteGuard.check(original: "Call them today. 2. The office is closed.", rewrite: rewrite),
      GuardResult(text: rewrite, losses: [Loss(kind: .number, what: "2")], restoredSentences: 0)
    )
  }

  func testATranslationIsNeverRepaired() {
    // The numbers alone make the sentences twins. The original sentence is in the wrong language.
    let rewrite = "Pozovi 555 0101 u 17:00."
    XCTAssertEqual(
      RewriteGuard.check(original: "Call 555 0101 at 17:30.", rewrite: rewrite, options: .translate),
      GuardResult(text: rewrite, losses: [Loss(kind: .number, what: "17:30")], restoredSentences: 0)
    )
    XCTAssertEqual(RewriteGuard.check(original: "Call 555 0101 at 17:30.", rewrite: "Call 555 0101 at 17:00.", options: .tighten).restoredSentences, 1)
  }
}
