import XCTest

@testable import SottoCore

final class AgentAskTests: XCTestCase {
  private func task(_ take: String) -> String? { AgentAsks.find(in: take)?.task }

  func testHandsWorkToAnAgent() {
    let table: [(String, String)] = [
      ("Sotto, have Claude fix the failing test in the hub.", "fix the failing test in the hub"),
      ("Sotto have Claude fix the failing test in the hub", "fix the failing test in the hub"),
      ("Sotto, have Claude Code update the changelog for the release.", "update the changelog for the release"),
      ("Sotto, ask Claude to rename the settings file.", "rename the settings file"),
      ("Sotto, tell Claude to add a test for the empty list.", "add a test for the empty list"),
      ("Sotto, get Claude to bump the version in Mali Ritam.", "bump the version in Mali Ritam"),
      ("Sotto, please have Claude tidy the readme in the hub!", "tidy the readme in the hub"),
      ("Sotto, can you have Claude tidy the readme?", "tidy the readme?"),
      ("Sotto, start a session that fixes the flaky upload test.", "fixes the flaky upload test"),
      ("Sotto, start a Claude session to fix the flaky upload test.", "fix the flaky upload test"),
      ("Sotto, open a new session that updates the docs.", "updates the docs"),
      ("Sotto: start an agent to sort the imports.", "sort the imports"),
      // The speech model writes the name as it hears it.
      ("Sotto, have Cloud fix the failing test.", "fix the failing test"),
    ]
    for (take, expected) in table {
      XCTAssertEqual(task(take), expected, take)
    }
  }

  func testTalkAboutClaudeStaysText() {
    let table = [
      "Claude fixed the failing test in the hub.",
      "We should have Claude fix the failing test.",
      "Sotto, Claude is slow today.",
      "Sotto, tell Claude that the build is red.",
      "Sotto, ask Claude what the limit is.",
      "Sotto, have Claude's answer shortened.",
      "Sotto, have Claude is not a sentence.",
      "Sotto, have Claude help.",
      "Sotto, write that Claude should fix the test.",
      "Sotto, make this a prompt for Claude to fix the test.",
      "Sotto, start the session notes with a title.",
      "Sotto, start a list of what to fix.",
      "Sotto's plan is to have Claude fix the test.",
      "Sotto, have a look at this.",
      "Sotto, make this shorter.",
      "",
    ]
    for take in table {
      XCTAssertNil(AgentAsks.find(in: take), take)
    }
  }

  func testTwoSentencesToSottoAreNotClearEnough() {
    XCTAssertNil(AgentAsks.find(in: "Sotto, have Claude fix the failing test. Sotto, make this shorter."))
    XCTAssertNil(AgentAsks.find(in: "Sotto, make this shorter. Sotto, have Claude fix the failing test."))
    XCTAssertNil(AgentAsks.find(in: "Sotto, have Claude fix the failing test. Sotto, have Claude update the docs."))
  }

  func testWhatElseHeSaidGoesAlong() {
    let ask = AgentAsks.find(in: "The upload test fails since the rename. Sotto, have Claude fix it in the hub. It is in the server tests.")
    XCTAssertEqual(ask?.task, "fix it in the hub")
    XCTAssertEqual(ask?.rest, "The upload test fails since the rename. It is in the server tests.")
  }

  func testOnlyAnAcceptedSpellingOfTheNameCounts() {
    XCTAssertNil(AgentAsks.find(in: "Otto, have Claude fix the failing test."))
    XCTAssertNotNil(AgentAsks.find(in: "Soto, have Claude fix the failing test.", spellings: ["soto"]))
    XCTAssertNil(AgentAsks.find(in: "Soto, have Claude fix the failing test."))
  }

  func testThePromptIsTheTaskHisWordsAndTheRules() {
    let prompt = AgentAsks.prompt(for: AgentAsk(task: "fix the failing test in the hub", rest: "It fails since the rename."))
    XCTAssertEqual(prompt, "Fix the failing test in the hub.\n\nWhat I said with it:\nIt fails since the rename.\n\n" + AgentAsks.rules)
    XCTAssertEqual(AgentAsks.prompt(for: AgentAsk(task: "tidy the readme?", rest: "")), "Tidy the readme?\n\n" + AgentAsks.rules)
  }

  func testTheRulesSayWhatTheSessionMayDo() {
    // ADR 0085 decision 6: it may merge when the checks pass, by the repository's rules, and
    // it never pushes to main or goes around a permission.
    XCTAssertTrue(AgentAsks.rules.contains("You may merge it when the checks pass, if the repository's rules let an agent merge."))
    XCTAssertTrue(AgentAsks.rules.contains("Never push to the main branch and never go around a permission or a check."))
    XCTAssertFalse(AgentAsks.rules.contains("\n"))
  }

  func testASessionNameIsSafeAsAFolderAndABranch() {
    XCTAssertEqual(AgentAsks.sessionName(for: "fix the failing test in the hub", stamp: 0), "sotto-fix-failing-test-hub-000")
    XCTAssertEqual(AgentAsks.sessionName(for: "Fix: the \"Über\" test; rm -rf / && echo $(whoami)", stamp: 46_655), "sotto-fix-ber-test-rm-zzz")
    XCTAssertEqual(AgentAsks.sessionName(for: "…", stamp: 37), "sotto-011")
    for task in ["fix the failing test in the hub", "a", "../../etc/passwd", "--dangerously-skip-permissions now", String(repeating: "long ", count: 40)] {
      let name = AgentAsks.sessionName(for: task, stamp: 123_456)
      XCTAssertTrue(AgentLaunch.isName(name), name)
    }
    XCTAssertNotEqual(AgentAsks.sessionName(for: "fix the test", stamp: 1), AgentAsks.sessionName(for: "fix the test", stamp: 2))
  }
}

final class AgentAskReviewTests: XCTestCase {
  func testASentenceAboutSottoIsNotATask() {
    for take in [
      "Sotto can have Claude fix the failing test.",
      "Sotto will ask Claude to review the pull request.",
      "Sotto could get Claude to write the release notes."
    ] {
      XCTAssertNil(AgentAsks.find(in: take), take)
    }
    XCTAssertNotNil(AgentAsks.find(in: "Sotto can you have Claude fix the failing test"))
    XCTAssertNotNil(AgentAsks.find(in: "Sotto, can you have Claude fix the failing test"))
    XCTAssertNotNil(AgentAsks.find(in: "Sotto have Claude fix the failing test"))
  }

  func testGetNeedsTo() {
    XCTAssertNil(AgentAsks.find(in: "Sotto, get cloud storage prices for the three regions."))
    XCTAssertEqual(AgentAsks.find(in: "Sotto, get Claude to fix the failing test.")?.task, "fix the failing test")
  }

  func testATakeTooLongToShowInFullIsNotATask() {
    let long = Array(repeating: "This sentence is part of a long dictation about something else.", count: 25).joined(separator: " ")
    XCTAssertGreaterThan(long.count, AgentAsks.longestRest)
    XCTAssertNil(AgentAsks.find(in: long + " Sotto, have Claude fix the failing test."))
    XCTAssertNotNil(AgentAsks.find(in: "It broke after the merge. Sotto, have Claude fix the failing test."))
  }
}
