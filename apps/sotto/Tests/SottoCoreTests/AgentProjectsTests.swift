import XCTest

@testable import SottoCore

final class AgentProjectsTests: XCTestCase {
  private let hub = AgentProject(path: "/Users/someone/projects/luka-ai-hub")
  private let app = AgentProject(path: "/Users/someone/projects/MaliRitam")
  private let dock = AgentProject(path: "/Users/someone/projects/luka-hub-dock")
  private let notes = AgentProject(path: "/Users/someone/notes-app")

  private func match(_ task: String, window: String? = nil, _ projects: [AgentProject]) -> FolderMatch {
    AgentProjects.match(task: task, windowTitle: window, projects: projects)
  }

  func testWordsOfAName() {
    XCTAssertEqual(AgentProjects.words(of: "luka-ai-hub"), ["luka", "ai", "hub"])
    XCTAssertEqual(AgentProjects.words(of: "MaliRitam"), ["mali", "ritam"])
    XCTAssertEqual(AgentProjects.words(of: "App.swift — luka-ai-hub"), ["app", "swift", "luka", "ai", "hub"])
    XCTAssertEqual(AgentProjects.words(of: "HTTPServer2"), ["httpserver2"])
  }

  func testASpokenPlaceNamesTheFolder() {
    let both = [hub, app]
    XCTAssertEqual(match("fix the failing test in the hub", both), .spoken(hub))
    XCTAssertEqual(match("fix the failing test in the hub repo", both), .spoken(hub))
    XCTAssertEqual(match("update the hub project readme", both), .spoken(hub))
    XCTAssertEqual(match("bump the version in Mali Ritam", both), .spoken(app))
    XCTAssertEqual(match("bump the version in MaliRitam", both), .spoken(app))
    XCTAssertEqual(match("bump the Mali Ritam version", both), .spoken(app))
    XCTAssertEqual(match("fix the luka ai hub tests", both), .spoken(hub))
    XCTAssertEqual(match("add a test for our hub", both), .unclear, "\"for\" names who it is for as often as where")
  }

  func testAWordThatIsNotSaidAsAPlaceNamesNothing() {
    // "Notes" and "hub" are ordinary words too. Alone they say nothing about where.
    XCTAssertEqual(match("summarize my notes", [hub, notes]), .unclear)
    XCTAssertEqual(match("write a hub and spoke diagram", [hub, app]), .unclear)
    XCTAssertEqual(match("fix the failing test", [hub, app]), .unclear)
  }

  func testAWordTwoFoldersShareNamesNeither() {
    XCTAssertEqual(match("fix the failing test in the hub", [hub, dock]), .unclear)
    XCTAssertEqual(match("fix the failing test in the dock", [hub, dock]), .spoken(dock))
    XCTAssertEqual(match("fix the failing test in luka ai hub", [hub, dock]), .spoken(hub))
  }

  func testTwoNamedFoldersAreNeverGuessedBetween() {
    XCTAssertEqual(match("copy the lint rule from the hub repo to Mali Ritam", [hub, app]), .unclear)
    XCTAssertEqual(match("copy the lint rule from the hub repo to Mali Ritam", window: "luka-ai-hub", [hub, app]), .unclear)
  }

  func testTheWindowInFrontNamesTheFolderWhenHeNamedNone() {
    XCTAssertEqual(match("fix the failing test", window: "App.swift — luka-ai-hub", [hub, app]), .window(hub))
    XCTAssertEqual(match("fix the failing test", window: "someone@mac: ~/projects/MaliRitam", [hub, app]), .window(app))
    XCTAssertEqual(match("fix the failing test", window: "Inbox", [hub, app]), .unclear)
    XCTAssertEqual(match("fix the failing test", window: nil, [hub, app]), .unclear)
    // A title with a word of a name is not the name.
    XCTAssertEqual(match("fix the failing test", window: "hub ideas", [hub, app]), .unclear)
    // What he said wins over where he is.
    XCTAssertEqual(match("fix the failing test in the hub", window: "MaliRitam", [hub, app]), .spoken(hub))
  }

  func testNoFoldersNoMatch() {
    XCTAssertEqual(match("fix the failing test in the hub", window: "luka-ai-hub", []), .unclear)
  }

  func testShortPath() {
    XCTAssertEqual(AgentProjects.short("/Users/someone/projects/luka-ai-hub", home: "/Users/someone"), "~/projects/luka-ai-hub")
    XCTAssertEqual(AgentProjects.short("/Users/someone", home: "/Users/someone"), "~")
    XCTAssertEqual(AgentProjects.short("/Users/someonelse/x", home: "/Users/someone"), "/Users/someonelse/x")
  }
}

final class AgentProjectsReviewTests: XCTestCase {
  private let hub = AgentProject(path: "/Users/test/projects/luka-ai-hub")
  private let notes = AgentProject(path: "/Users/test/notes")

  func testAWordAboutSomethingElseNamesNoFolder() {
    XCTAssertEqual(AgentProjects.match(task: "write a note for Luka about the release", windowTitle: nil, projects: [hub, notes]), .unclear)
    XCTAssertEqual(AgentProjects.match(task: "send the summary to the hub team", windowTitle: nil, projects: [hub, notes]), .unclear)
    XCTAssertEqual(AgentProjects.match(task: "tidy up my notes about the launch", windowTitle: nil, projects: [hub, notes]), .unclear, "a folder of one word has to be said as a place")
  }

  func testAFolderOfOneWordSaidAsAPlace() {
    XCTAssertEqual(AgentProjects.match(task: "fix the links in notes", windowTitle: nil, projects: [hub, notes]), .spoken(notes))
    XCTAssertEqual(AgentProjects.match(task: "fix the links", windowTitle: "notes — index.md", projects: [hub, notes]), .window(notes))
  }
}
