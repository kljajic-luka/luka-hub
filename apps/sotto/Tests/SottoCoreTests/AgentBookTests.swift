import XCTest

@testable import SottoCore

final class AgentBookTests: XCTestCase {
  private let start = Date(timeIntervalSince1970: 1_800_000_000)

  private func session(_ id: String, _ state: AgentState) -> AgentSession { AgentSession(id: id, name: "listed-\(id)", state: state) }

  private func book() -> AgentBook {
    var book = AgentBook()
    book.add(id: "da889c3b", name: "sotto-a", project: "luka-ai-hub", at: start)
    book.add(id: "5d727d85", name: "sotto-b", project: "MaliRitam", at: start.addingTimeInterval(60))
    return book
  }

  func testANewSessionIsWorking() {
    let book = book()
    XCTAssertEqual(book.entries.map(\.state), [.working, .working])
    XCTAssertTrue(book.hasWork)
    XCTAssertEqual(book.waiting, 0)
  }

  func testOnlyItsOwnSessionsAreKept() {
    var book = book()
    // The CLI lists every background session on the Mac. The one Sotto did not start stays out.
    let news = book.merge([session("da889c3b", .working), session("5d727d85", .working), session("ffff0000", .needsYou)], at: start.addingTimeInterval(90))
    XCTAssertEqual(news, [])
    XCTAssertEqual(book.entries.map(\.id), ["da889c3b", "5d727d85"])
  }

  func testAChangeIsToldOnce() {
    var book = book()
    var news = book.merge([session("da889c3b", .needsYou), session("5d727d85", .working)], at: start.addingTimeInterval(90))
    XCTAssertEqual(news, [.needsYou("sotto-a")])
    XCTAssertEqual(book.waiting, 1)
    news = book.merge([session("da889c3b", .needsYou), session("5d727d85", .done)], at: start.addingTimeInterval(120))
    XCTAssertEqual(news, [.done("sotto-b")])
    XCTAssertFalse(book.hasWork, "nothing works any more: the CLI is not asked by a clock")
    news = book.merge([session("da889c3b", .working), session("5d727d85", .done)], at: start.addingTimeInterval(150))
    XCTAssertEqual(news, [], "going back to work is no news")
    XCTAssertTrue(book.hasWork)
    XCTAssertEqual(AgentNews.needsYou("sotto-a").line, "Claude needs you · sotto-a")
  }

  func testASessionRemovedByHandLeaves() {
    var book = book()
    for step in 0..<AgentBook.goneAfter { _ = book.merge([session("5d727d85", .working)], at: start.addingTimeInterval(90 + Double(step))) }
    XCTAssertEqual(book.entries.map(\.id), ["5d727d85"])
  }

  func testAFinishedSessionLeavesAfterADay() {
    var book = book()
    _ = book.merge([session("da889c3b", .done), session("5d727d85", .needsYou)], at: start.addingTimeInterval(100))
    _ = book.merge([session("da889c3b", .done), session("5d727d85", .needsYou)], at: start.addingTimeInterval(100 + 23 * 3600))
    XCTAssertEqual(book.entries.count, 2)
    _ = book.merge([session("da889c3b", .done), session("5d727d85", .needsYou)], at: start.addingTimeInterval(200 + 24 * 3600))
    XCTAssertEqual(book.entries.map(\.id), ["5d727d85"], "one that needs him stays however old")
  }

  func testTheRowsPutWhatNeedsHimFirst() {
    var book = book()
    book.add(id: "cf904445", name: "sotto-c", project: "luka-ai-hub", at: start.addingTimeInterval(120))
    _ = book.merge([session("da889c3b", .done), session("5d727d85", .working), session("cf904445", .needsYou)], at: start.addingTimeInterval(200))
    XCTAssertEqual(book.rows.map(\.name), ["sotto-c", "sotto-b", "sotto-a"])
    XCTAssertEqual(AgentBook.title(of: book.rows[0]), "Needs you · sotto-c · luka-ai-hub")
  }

  func testAnIDThatIsNotOneIsNotKept() {
    var book = AgentBook()
    book.add(id: "$(whoami)", name: "x", project: "y", at: start)
    book.add(id: "da889c3b", name: "x", project: "y", at: start)
    book.add(id: "da889c3b", name: "again", project: "y", at: start)
    XCTAssertEqual(book.entries.map(\.name), ["x"])
  }

  func testItSurvivesBeingSaved() throws {
    var book = book()
    _ = book.merge([session("da889c3b", .needsYou), session("5d727d85", .working)], at: start.addingTimeInterval(90))
    let again = try JSONDecoder().decode(AgentBook.self, from: JSONEncoder().encode(book))
    XCTAssertEqual(again, book)
  }
}

final class AgentBookReviewTests: XCTestCase {
  func testOneEmptyListDoesNotEmptyTheBook() {
    var book = AgentBook()
    let start = Date(timeIntervalSince1970: 1_000)
    book.add(id: "0a1b2c3d", name: "sotto-fix-test-abc", project: "hub", at: start)
    XCTAssertEqual(book.merge([], at: start.addingTimeInterval(10)), [])
    XCTAssertEqual(book.entries.count, 1, "another profile or a starting service gives an empty list too")
    XCTAssertEqual(book.merge([], at: start.addingTimeInterval(20)), [])
    XCTAssertEqual(book.entries.count, 1)
    _ = book.merge([AgentSession(id: "0a1b2c3d", name: "sotto-fix-test-abc", state: .working)], at: start.addingTimeInterval(30))
    XCTAssertNil(book.entries.first?.missed, "seen again: the count starts over")
    for step in 0..<AgentBook.goneAfter { _ = book.merge([], at: start.addingTimeInterval(40 + Double(step))) }
    XCTAssertEqual(book.entries, [], "gone from three lists in a row: removed by hand")
  }
}
