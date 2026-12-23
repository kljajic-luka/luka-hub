import XCTest

@testable import SottoCore

final class PhoneDeskTests: XCTestCase {
  private func open(at now: Double = 0, minutes: Int = 15) -> PhoneDesk {
    var desk = PhoneDesk(minutes: minutes)
    _ = desk.opened(at: now)
    return desk
  }
  private func ask(_ kind: PhoneAsk.Kind, _ at: Double, _ take: String = "a") -> PhoneAsk { PhoneAsk(take: take, kind: kind, at: at) }

  func testATakeFromStartToDisk() {
    var desk = open()
    XCTAssertEqual(desk.asked(ask(.start, 10), at: 10.02), [.keep(from: 10), .tell], "audio is kept from the touch")
    XCTAssertEqual(desk.news, PhoneNews(take: "a", state: .listening))
    desk.heard(anything: true, hearing: true, at: 10.5)
    XCTAssertEqual(desk.asked(ask(.finish, 14), at: 14.02), [.save(take: "a", how: .normal, mode: .held, until: 14)])
    XCTAssertEqual(desk.news?.state, .listening, "the keyboard hears nothing before the take is on disk")
    XCTAssertEqual(desk.saved(take: "a", how: .normal, record: "r", at: 14.3), [.tell])
    XCTAssertEqual(desk.news, PhoneNews(take: "a", state: .saved, record: "r"))
    XCTAssertEqual(desk.hold.closesAt, 14.3 + 900)
  }

  func testWhatIsNotStarted() {
    // Closed, too late, from a clock before a restart, or while another take runs.
    var closed = PhoneDesk()
    XCTAssertEqual(closed.asked(ask(.start, 10), at: 10), [.tell])
    XCTAssertEqual(closed.news?.state, .refused)
    for late in [11.1, 60, 9_000] {
      var desk = open()
      XCTAssertEqual(desk.asked(ask(.start, 10), at: late), [.tell], "he is no longer holding the pill")
      XCTAssertNil(desk.running)
    }
    var early = open()
    _ = early.asked(ask(.start, 500), at: 10)
    XCTAssertNil(early.running)
    var busy = open()
    _ = busy.asked(ask(.start, 10), at: 10)
    XCTAssertEqual(busy.asked(ask(.start, 11, "b"), at: 11), [.tell])
    XCTAssertEqual(busy.running?.id, "a")
    XCTAssertEqual(busy.asked(ask(.finish, 12, "b"), at: 12), [])
  }

  func testATakeThatIsNotOnDiskYetIsNotDisturbed() {
    // Planted: he presses again before the last take is written. A start here would take its place.
    var desk = open()
    _ = desk.asked(ask(.start, 10), at: 10)
    _ = desk.asked(ask(.finish, 12), at: 12)
    XCTAssertEqual(desk.asked(ask(.start, 12.1, "b"), at: 12.1), [.tell])
    XCTAssertNil(desk.running)
    XCTAssertEqual(desk.news, PhoneNews(take: "b", state: .refused))
    // Another take's end is not this one's.
    XCTAssertEqual(desk.saved(take: "b", how: .normal, record: "other", at: 12.2), [])
    XCTAssertTrue(desk.isTaking)
    XCTAssertEqual(desk.saved(take: "a", how: .normal, record: "r", at: 12.3), [.tell])
    XCTAssertEqual(desk.news, PhoneNews(take: "a", state: .saved, record: "r"))
    XCTAssertFalse(desk.isTaking)
  }

  func testAStartThatComesTwiceDoesNotRefuseItsOwnTake() {
    var desk = open()
    _ = desk.asked(ask(.start, 10), at: 10)
    XCTAssertEqual(desk.asked(ask(.start, 10), at: 10.5), [.tell])
    XCTAssertEqual(desk.news?.state, .listening)
    XCTAssertEqual(desk.running?.began, 10)
    _ = desk.asked(ask(.finish, 12), at: 12)
    XCTAssertEqual(desk.asked(ask(.start, 10), at: 12.1), [.tell])
    XCTAssertEqual(desk.news?.state, .listening, "nor while it is being saved")
  }

  func testAKeyboardSeenBeforeTheTakeIsNotGone() {
    // The file still holds the time of the take before. The two seconds count from this start.
    var desk = open()
    _ = desk.asked(ask(.start, 100), at: 100)
    desk.heard(anything: true, hearing: true, at: 100.1)
    XCTAssertEqual(desk.tick(at: 100.2, keyboardSeen: 40, hearing: true), [])
    XCTAssertEqual(desk.tick(at: 101.9, keyboardSeen: 40, hearing: true), [])
    XCTAssertEqual(desk.tick(at: 102, keyboardSeen: 40, hearing: true), [.save(take: "a", how: .normal, mode: .held, until: 102)])
  }

  func testATakeEndsWhenTheKeyboardIsGone() {
    // Planted: a keyboard iOS ended in the middle of a hands-free take. Without the rule the
    // microphone would go on being kept until the limit.
    var desk = open()
    _ = desk.asked(ask(.start, 10), at: 10)
    _ = desk.asked(ask(.lock, 10.2), at: 10.2)
    desk.heard(anything: true, hearing: true, at: 11)
    var ended: Double?
    for tenth in stride(from: 10.0, to: 40, by: 0.1) where ended == nil {
      if desk.tick(at: tenth, keyboardSeen: min(tenth, 15), hearing: true) != [] { ended = tenth }
    }
    XCTAssertEqual(ended ?? 0, 17, accuracy: 0.11)
    var there = open()
    _ = there.asked(ask(.start, 10), at: 10)
    there.heard(anything: true, hearing: true, at: 10.1)
    for tenth in stride(from: 10.0, to: 40, by: 0.1) { XCTAssertEqual(there.tick(at: tenth, keyboardSeen: tenth, hearing: true), []) }
  }

  func testATakeEndsByItself() {
    for (mode, anything, hearing, at, how) in [
      (TakeMode.handsFree, true, false, 14.0, PhoneDesk.How.silent),
      (.held, false, false, 12.5, .noSound),
      (.held, true, true, 310, .full),
    ] {
      var desk = open()
      _ = desk.asked(ask(.start, 10), at: 10)
      if mode == .handsFree { _ = desk.asked(ask(.lock, 10.1), at: 10.1) }
      desk.heard(anything: anything, hearing: hearing, at: 10.2)
      XCTAssertEqual(desk.tick(at: at - 0.1, keyboardSeen: at, hearing: hearing), [])
      XCTAssertEqual(desk.tick(at: at, keyboardSeen: at, hearing: hearing), [.save(take: "a", how: how, mode: mode, until: at)])
    }
  }

  func testACallSavesTheTakeAndEndsTheHold() {
    var desk = open()
    _ = desk.asked(ask(.start, 10), at: 10)
    XCTAssertEqual(desk.closed(.taken, at: 12), [.save(take: "a", how: .normal, mode: .held, until: 12), .closeMicrophone, .tell])
    XCTAssertEqual(desk.saved(take: "a", how: .normal, record: "r", at: 12.1), [.tell])
    let status = desk.status(at: 13, microphoneAllowed: true)
    XCTAssertFalse(status.holding)
    XCTAssertEqual(status.ended, .taken)
    XCTAssertEqual(status.news?.record, "r", "what he said until then still lands")
    XCTAssertEqual(desk.closed(.timeOver, at: 14), [])
  }

  func testTheMicrophoneClosesWhenTheTimeIsOver() {
    var desk = open(minutes: 5)
    XCTAssertEqual(desk.tick(at: 299, keyboardSeen: nil, hearing: false), [])
    XCTAssertEqual(desk.tick(at: 300, keyboardSeen: nil, hearing: false), [.closeMicrophone, .tell])
    XCTAssertEqual(desk.hold.ended, .timeOver)
    XCTAssertEqual(desk.tick(at: 301, keyboardSeen: nil, hearing: false), [])
  }

  func testCancelledIsSavedAndDiscardedIsNot() {
    var desk = open()
    _ = desk.asked(ask(.start, 10), at: 10)
    XCTAssertEqual(desk.asked(ask(.cancel, 12), at: 12), [.save(take: "a", how: .cancelled, mode: .held, until: 12)])
    _ = desk.saved(take: "a", how: .cancelled, record: "r", at: 12)
    XCTAssertEqual(desk.news?.state, .cancelled)
    _ = desk.asked(ask(.start, 20, "b"), at: 20)
    XCTAssertEqual(desk.asked(ask(.discard, 20.1, "b"), at: 20.1), [.throwAway])
    XCTAssertFalse(desk.isTaking)
  }

  func testATakeThatIsNotOnDiskIsNotCalledSaved() {
    var desk = open()
    _ = desk.asked(ask(.start, 10), at: 10)
    _ = desk.asked(ask(.finish, 12), at: 12)
    _ = desk.saved(take: "a", how: .normal, record: nil, at: 12)
    XCTAssertEqual(desk.news?.state, .failed)
  }

  func testAnOldStatusIsNotTrusted() {
    let status = PhoneStatus(at: 100, holding: true)
    for (now, holds) in [(100, true), (106, true), (106.1, false), (9_000, false), (99.5, true), (3, false)] as [(Double, Bool)] {
      XCTAssertEqual(status.isHolding(at: now), holds, "\(now)")
    }
    XCTAssertFalse(PhoneStatus(at: 100, holding: false).isHolding(at: 100))
  }

  func testTheWireHoldsNoWords() throws {
    let ask = String(decoding: try JSONEncoder().encode(ask(.start, 1)), as: UTF8.self)
    let news = PhoneNews(take: "a", state: .saved, record: "r", full: true)
    let status = try JSONEncoder().encode(PhoneStatus(at: 1, holding: true, ended: .taken, news: news))
    XCTAssertEqual(try JSONDecoder().decode(PhoneStatus.self, from: status).news, news)
    for key in ["text", "words", "original"] {
      XCTAssertFalse((ask + String(decoding: status, as: UTF8.self)).contains(key))
    }
  }

  func testWavComesBackAsItWasSaved() throws {
    let samples = (0..<1_600).map { sin(Float($0) / 20) * 0.7 }
    let back = try XCTUnwrap(Wav.decode(Wav.encode(samples)))
    XCTAssertEqual(back.count, samples.count)
    for (a, b) in zip(back, samples) { XCTAssertEqual(a, b, accuracy: 0.000_1) }
    XCTAssertNil(Wav.decode(Data("not a sound file".utf8)))
    XCTAssertNil(Wav.decode(Data(repeating: 0, count: 100)))
  }

  func testWhichTakesTheAppReads() {
    let now = Date(timeIntervalSince1970: 10_000)
    var take = TakeRecord(id: "a", createdAt: now.addingTimeInterval(-61), seconds: 3, mode: .held)
    XCTAssertTrue(PhoneLeftOver.isOne(take, at: now))
    XCTAssertFalse(PhoneLeftOver.isOne(take, at: now.addingTimeInterval(-10)), "the keyboard may still be at it")
    take.outcome = .cancelled
    XCTAssertFalse(PhoneLeftOver.isOne(take, at: now), "a cancelled take is read only when he asks")
    XCTAssertTrue(PhoneLeftOver.canBeRead(take))
    take.text = "Tea at four."
    XCTAssertFalse(PhoneLeftOver.canBeRead(take))
    take.text = nil
    take.numbersOnly = true
    XCTAssertFalse(PhoneLeftOver.canBeRead(take))
  }
}
