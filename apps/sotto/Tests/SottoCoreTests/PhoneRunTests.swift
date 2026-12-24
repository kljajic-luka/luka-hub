import XCTest

@testable import SottoCore

/// A text field in another process, as a keyboard sees it: only a part of it, and sometimes late.
private struct Field {
  var id: String?
  var showing = 1
  /// Before the cursor, all of it.
  var real = ""
  var selected = ""
  var after = ""
  /// What iOS does not show.
  var hiddenSelection = ""
  /// How many characters in front iOS leaves out until the text got shorter.
  var unseen = 0
  var showsLastSentenceOnly = false
  var deletes = "characters"
  /// Smart punctuation: straight quotes come out curly.
  var curls = false
  /// A field that takes no more than this many characters. iOS first shows a keyboard all it
  /// typed, and this much later what is there.
  var longest = Int.max
  var tellsAfter: TimeInterval = 0
  var lag: TimeInterval = 0
  var deleted = 0
  private var shown: [(at: TimeInterval, spot: PhoneSpot)] = []

  init(id: String? = "notes") { self.id = id }

  private var visible: String {
    if showsLastSentenceOnly {
      let sentences = real.components(separatedBy: ". ")
      if let last = sentences.last, !last.isEmpty { return last }
      return real
    }
    return real.count > unseen ? String(real.dropFirst(unseen)) : real
  }
  private var truth: PhoneSpot { PhoneSpot(field: id, showing: showing, before: visible, selected: selected, after: after) }

  mutating func changed(at now: TimeInterval) { shown.append((now, truth)) }
  func spot(at now: TimeInterval) -> PhoneSpot { shown.last { $0.at + lag <= now }?.spot ?? shown.first?.spot ?? truth }

  mutating func delete(_ count: Int, at now: TimeInterval) {
    for _ in 0..<count {
      deleted += 1
      if !hiddenSelection.isEmpty { hiddenSelection = ""; continue }
      switch deletes {
      case "nothing": break
      case "scalars": real.unicodeScalars.removeLast()
      default: if !real.isEmpty { real.removeLast() }
      }
    }
    changed(at: now)
  }
  mutating func type(_ text: String, at now: TimeInterval) {
    selected = ""
    real += curls ? text.replacingOccurrences(of: "\"", with: "\u{201D}") : text
    changed(at: now)
    guard real.count > longest else { return }
    real = String(real.prefix(longest))
    changed(at: now + tellsAfter)
  }
}

/// Wrong versions of the rules, planted around the row. The table has to notice each of them.
private enum Planted: CaseIterable {
  /// No undo window.
  case sendsAtOnce
  /// Keep comes back only after the take went.
  case keepsTooLate
  /// Whatever arrives counts for the take on the row.
  case takesAnyAnswer
  /// The place is not looked at again when the result comes.
  case trustsThePlace
  /// The field is not looked at between the deletes and the typing.
  case writesBlind
  /// Undo does not look first.
  case undoesBlind
  /// The keyboard going away is not told.
  case staysWhenHidden
  /// Nobody counts the seconds without a first step.
  case waitsForEver
  /// A result that says something was lost lands like any other.
  case hidesTheLoss
  /// The Ask button is one more pill.
  case forgetsTheButton
  /// An ask that does not work is typed, like a take with the name.
  case typesTheAsk
  /// The × counts only once something was sent.
  case cannotStopAnAsk
}

/// The keyboard around the row, with a clock and a field of its own.
private struct Desk {
  var planted: Planted?
  /// The field as a wrong version believes it is: every key did what it should.
  var believed = Field()
  var row = PhoneRow()
  var field = Field()
  var stream = PhoneStream()
  var record = TakeRecord(id: "t1", createdAt: Date(timeIntervalSince1970: 0), seconds: 3, mode: .held, outcome: .nowhereToType)
  var bodies: [Data] = []
  var landings = 0
  var closed = false
  var kept = false
  var isVisible = true
  var undoing = false

  mutating func run(_ effects: [PhoneRow.Effect], at now: TimeInterval) {
    for effect in effects {
      switch effect {
      case .land(_, let text):
        believed.type(Landing.text(text, after: believed.real.last), at: now)
        field.type(Landing.text(text, after: field.spot(at: now).before.last), at: now)
        landings += 1
        record.outcome = .landed
      case .type(let text):
        believed.type(text, at: now)
        field.type(text, at: now)
        if !undoing { landings += 1 }
      case .delete(let count):
        believed.delete(count, at: now)
        field.delete(count, at: now)
      case .send(_, let body): bodies.append(body)
      case .answerCard: break
      case .close: closed = true
      case .keep:
        kept = true
        if planted == .typesTheAsk, record.asked == true, let words = record.text { field.type(words, at: now) }
      case .note(_, let note): note.write(into: &record)
      case .ask, .warm, .tick, .read: break
      }
    }
  }

  func spot(_ now: TimeInterval) -> PhoneSpot? { isVisible ? field.spot(at: now) : nil }

  /// The take was spoken into the field as it is now, and its words are there at zero.
  mutating func written(_ transcript: String, asks: Bool = false) {
    row.modelReady = true
    record.text = transcript
    field.changed(at: -10)
    believed.id = field.id
    (believed.showing, believed.real, believed.selected, believed.after) = (field.showing, field.spot(at: -5).before, field.selected, field.after)
    _ = row.heard(PhoneStatus(at: -5, holding: true), at: -5, spot: nil)
    _ = row.press(at: -5, asks: asks && planted != .forgetsTheButton, newTake: "a")
    _ = row.heard(PhoneStatus(at: -4.9, holding: true, news: PhoneNews(take: "a", state: .listening)), at: -4.9, spot: nil)
    _ = row.lift(at: -1, spot: field.spot(at: -1))
    run(row.heard(PhoneStatus(at: -0.5, holding: true, news: PhoneNews(take: "a", state: .saved, record: "t1")), at: -0.5, spot: nil), at: -0.5)
    run(row.written(transcript, record: "t1", at: 0, spot: spot(0)), at: 0)
    if planted == .sendsAtOnce { run(row.tick(at: PhoneRun.undoWindow, spot: spot(0)), at: 0) }
  }

  mutating func tick(_ now: TimeInterval) {
    if planted == .waitsForEver, now > 1.5 { return }
    run(row.tick(at: now, spot: spot(now)), at: now)
  }
  mutating func hear(_ heard: [PhoneHeard], at now: TimeInterval, take: String = "t1") {
    for var one in heard {
      if planted == .hidesTheLoss, case .answer(var answer) = one {
        answer.lost = 0
        one = .answer(answer)
      }
      run(row.answered(one, record: planted == .takesAnyAnswer ? "t1" : take, at: now, spot: planted == .trustsThePlace ? believed.spot(at: now) : spot(now)), at: now)
    }
  }
  mutating func line(_ json: String, at now: TimeInterval) { hear(stream.feed(Data("event: x\ndata: \(json)\n\n".utf8)), at: now) }
  /// The keyboard looks again many times a second while the field is being changed, and goes on
  /// looking for as long as there is a run.
  mutating func settle(from now: TimeInterval, until end: TimeInterval) {
    var time = now
    while row.run != nil, time + 0.02 < end {
      time += 0.02
      run(row.sees(planted == .writesBlind ? believed.spot(at: time) : spot(time), at: time), at: time)
    }
  }
}

final class PhoneRunTests: XCTestCase {
  private let polite = "Sotto, make this shorter. We could meet on Friday, if that suits you."
  private let step = #"{"label":"Sent to Claude","step":"sent","type":"step","v":1}"#
  private func result(_ text: String, more: String = "") -> String { #"{"blocks":[],"changed":true,"directions":[{"done":true}],"linksRemoved":0,"lost":0,"ms":1,"text":"\#(text)","type":"result","v":1\#(more)}"# }

  // MARK: The table

  private func string(_ value: Any?) -> String {
    if let text = value as? String { return text }
    if let parts = value as? [Any] { return parts.map { string($0) }.joined() }
    if let run = value as? [String: Any], let text = run["repeat"] as? String, let count = run["count"] as? Int { return String(repeating: text, count: count) }
    return ""
  }

  private func place(_ given: [String: Any], in field: inout Field) {
    field.id = given["id"] as? String
    field.showing = given["showing"] as? Int ?? 1
    let before = string(given["before"])
    field.real = given["real"] as? String ?? before
    field.showsLastSentenceOnly = given["window"] != nil
    if !field.showsLastSentenceOnly { field.unseen = field.real.count - before.count }
    field.selected = string(given["selected"])
    field.after = string(given["after"])
    field.hiddenSelection = given["hiddenSelection"] as? String ?? ""
    field.deletes = given["fieldDeletes"] as? String ?? "characters"
    field.lag = given["lag"] as? TimeInterval ?? 0
  }

  private func lineName(_ line: PhoneLine?) -> String? {
    switch line {
    case nil: nil
    case .step(let label): label
    case .asks(let said): "asks \(said)"
    case .wouldReplace: "selected"
    case .fault(let fault, let kept): fault == .silent && kept ? "silentKept" : fault.rawValue
    default: line.map { "\($0)" }
    }
  }

  private func rowName(_ row: PhoneRow, at now: TimeInterval) -> String {
    switch row.face(at: now) {
    case .keep: "heard"
    case .asked: "asked"
    case .working: "working"
    case .putIn: "ready"
    case .replace: "choosing"
    case .listening, .asking: "talking"
    default: row.run == nil ? "idle" : "landed"
    }
  }

  func testEveryCaseOfTheTable() throws { XCTAssertEqual(try wrong(nil), []) }

  func testThePlantedVersionsAreCaught() throws {
    for planted in Planted.allCases { XCTAssertNotEqual(try wrong(planted), [], "\(planted)") }
  }

  /// What came out differently from the table.
  private func wrong(_ planted: Planted?) throws -> [String] {
    var wrong: [String] = []
    func check(_ isRight: Bool, _ what: String) { if !isRight { wrong.append(what) } }
    // Its made-up passwords are written with \u003d, so that a scanner for secrets does not stop on them.
    let url = try XCTUnwrap(Bundle.module.url(forResource: "Fixtures/phone-directions", withExtension: "json"))
    let cases = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [[String: Any]])
    XCTAssertGreaterThan(cases.count, 150)
    for one in cases {
      let name = one["name"] as! String, given = one["given"] as! [String: Any], events = one["events"] as! [[String: Any]], expect = one["expect"] as! [String: Any]
      var desk = Desk()
      desk.planted = planted
      place(given["atEnd"] as! [String: Any], in: &desk.field)
      desk.row.hasAddress = given["address"] as? Bool ?? true
      var transcript = given["transcript"] as? String ?? ""
      if let split = given["split"] as? [String: Any] {
        transcript = ((split["directions"] as? [Any] ?? []).map { "Sotto, \(string($0))." } + [string(split["text"])]).joined(separator: " ")
      }
      var last = 0.0
      for (index, event) in events.enumerated() {
        let now = (event["at"] as! NSNumber).doubleValue
        last = now
        let next = index + 1 < events.count ? (events[index + 1]["at"] as! NSNumber).doubleValue : now + 4
        switch event["do"] as! String {
        case "written": desk.written(transcript, asks: given["button"] as? String == "ask")
        case "tick": desk.tick(now)
        case "keep":
          if planted == .keepsTooLate { desk.run(desk.row.tick(at: PhoneRun.undoWindow, spot: desk.spot(now)), at: now) }
          desk.run(desk.row.keepWords(spot: desk.spot(now)!, at: now), at: now)
        case "stop" where planted == .cannotStopAnAsk && desk.row.face(at: now) == .asked: break
        case "stop": desk.run(desk.row.cancel(at: now), at: now)
        case "press": desk.run(desk.row.putIn(spot: desk.spot(now)!, at: now), at: now)
        case "pressPill": desk.run(desk.row.press(at: now, newTake: "b"), at: now)
        case "hidden" where planted == .staysWhenHidden: break
        case "hidden":
          desk.isVisible = false
          desk.run(desk.row.hidden(at: now), at: now)
        case "field", "fieldDuringDelete":
          place(event["now"] as! [String: Any], in: &desk.field)
          desk.field.changed(at: now)
          desk.run(desk.row.sees(desk.spot(now), at: now), at: now)
        case "undo":
          if let there = event["fieldAtPress"] as? [String: Any] { place(there, in: &desk.field); desk.field.changed(at: now) }
          desk.undoing = true
          desk.run(desk.row.undo(spot: planted == .undoesBlind ? desk.believed.spot(at: now) : desk.spot(now)!, at: now), at: now)
          if let there = event["fieldAfter"] as? [String: Any] { place(there, in: &desk.field); desk.field.changed(at: now) }
        case "ping": desk.hear(desk.stream.feed(Data("event: ping\ndata: {}\n\n".utf8)), at: now)
        case "line":
          let json = String(decoding: try JSONSerialization.data(withJSONObject: event["line"]!), as: UTF8.self)
          let take = event["take"] as! String
          if take == "t1" { desk.line(json, at: now) } else { desk.hear([PhoneStream.line(Data(json.utf8))], at: now, take: take) }
        case "raw": desk.hear(desk.stream.feed(Data((event["text"] as! String + (index + 1 < events.count ? "" : "\n\n")).utf8)), at: now)
        case "bytes":
          let count = event["count"] as! Int
          if let lines = event["lines"] as? Int {
            for _ in 0..<lines { desk.hear(desk.stream.feed(Data((": " + String(repeating: "x", count: count / lines + 1) + "\n").utf8)), at: now) }
          } else {
            desk.line(#"{"v":1,"type":"step","label":"x","pad":""# + String(repeating: "x", count: count) + #""}"#, at: now)
          }
        case "closed": desk.hear(desk.stream.closed(), at: now)
        case "failed":
          let codes = ["notConnectedToInternet": -1009, "cannotFindHost": -1003, "serverCertificateUntrusted": -1202]
          desk.hear([.fault(PhoneFault(network: codes[event["error"] as! String]!))], at: now)
        case "http":
          let body = event["body"].flatMap { $0 is NSNull ? nil : try? JSONSerialization.data(withJSONObject: $0) } ?? Data("<html>".utf8)
          desk.hear([.fault(try XCTUnwrap(PhoneStream.fault(status: event["status"] as! Int, isStream: false, body: body), name))], at: now)
        case let other: XCTFail("\(name): \(other)")
        }
        desk.settle(from: now, until: next)
      }

      if let row = expect["row"] as? String { check(rowName(desk.row, at: last) == row, "\(name): row \(rowName(desk.row, at: last))") }
      if let line = expect["line"] { check(lineName(desk.row.line(at: last)) == line as? String, "\(name): line \(lineName(desk.row.line(at: last)) ?? "none")") }
      if let line = expect["lineAt5_5"] as? String { check(lineName(desk.row.line(at: 5.5)) == line, "\(name): later line") }
      if let requests = expect["requests"] as? Int { check(desk.bodies.count == requests, "\(name): \(desk.bodies.count)") }
      if let body = expect["body"] as? [String: Any] { check(try desk.bodies.first.map { try JSONSerialization.jsonObject(with: $0) as? NSDictionary } == body as NSDictionary, "\(name): body") }
      let there = desk.field.spot(at: last + 5)
      if let before = expect["before"] { check(sameUnits(there.before, string(before)), "\(name): before \(there.before.suffix(60))") }
      if let real = expect["real"] as? String { check(desk.field.real == real, "\(name): \(desk.field.real)") }
      if let selected = expect["selected"] { check(there.selected == string(selected), "\(name): \(there.selected)") }
      if let after = expect["after"] { check(there.after == string(after), "\(name): \(there.after)") }
      if let landings = expect["landings"] as? Int { check(desk.landings == landings, "\(name): \(desk.landings)") }
      if let undo = expect["undo"] as? Bool { check(desk.row.canUndo == undo, "\(name): \(desk.row.canUndo)") }
      if let deletes = expect["deletes"] as? Int { check(desk.field.deleted == deletes, "\(name): \(desk.field.deleted)") }
      if let most = expect["deletesAtMost"] as? Int { check(desk.field.deleted <= most, "\(name): deleted \(desk.field.deleted)") }
      if let result = expect["result"] as? String { check(desk.record.kept == result, "\(name): the record has \(desk.record.kept ?? "nothing")") }
      if expect["closed"] as? Bool == true { check(desk.closed, name) }
      if expect["kept"] as? Bool == true { check(desk.kept || PhoneNote.canTryAgain(desk.record), name) }
    }
    return wrong
  }

  // MARK: The limits, at the limit and one past it

  func testEveryLimitOfTheProtocol() {
    func made(_ work: PhoneRequest.Work, _ asked: [String]) -> PhoneFault? {
      if case .failure(let fault) = PhoneRequest.make(work, asked: asked) { return fault }
      return nil
    }
    func letters(_ count: Int) -> String { String(repeating: "z", count: count) }
    let ask = ["make this shorter"]
    for (limit, make) in [
      (RemoteProtocol.longestText, { made(.words(letters($0)), ask) }),
      (RemoteProtocol.longestMaterial, { made(.before(letters($0)), ask) }),
      (RemoteProtocol.longestMaterial, { made(.selection(letters($0)), ask) }),
      (RemoteProtocol.longestDirection, { made(.nothing, [letters($0)]) }),
      (RemoteProtocol.mostDirections, { made(.words("Tea."), Array(repeating: ask[0], count: $0)) }),
    ] as [(Int, (Int) -> PhoneFault?)] {
      XCTAssertNil(make(limit), "\(limit)")
      XCTAssertEqual(make(limit + 1), .tooLong, "\(limit) and one")
    }
    // A line of exactly the limit is read, and one byte more is not.
    let frame = #"{"label":"x","pad":"","type":"step","v":1}"#
    func line(_ count: Int) -> [PhoneHeard] {
      var stream = PhoneStream()
      return stream.feed(Data(("data: " + frame.replacingOccurrences(of: #""pad":"""#, with: #""pad":"\#(letters(count - frame.utf8.count))""#) + "\n").utf8))
    }
    XCTAssertEqual(line(RemoteProtocol.lineBytes), [.step("x")])
    XCTAssertEqual(line(RemoteProtocol.lineBytes + 1), [.fault(.failed)])
    var endless = PhoneStream()
    XCTAssertEqual(endless.feed(Data(letters(RemoteProtocol.lineBytes + 100).utf8)), [.fault(.failed)], "a line that never ends does not fill the memory")
    var full = PhoneStream()
    let comment = Data((":" + letters(65_534) + "\n").utf8)
    for _ in 0..<16 { XCTAssertEqual(full.feed(comment), []) }
    XCTAssertEqual(full.feed(Data(":".utf8)), [.fault(.failed)])
  }

  func testALetterCutInTwoPacketsArrivesWhole() {
    let bytes = Data("event: result\ndata: \(result("Ž at čaj 🌧️"))\n\n".utf8)
    var stream = PhoneStream()
    XCTAssertEqual(bytes.flatMap { stream.feed(Data([$0])) }, [.answer(PhoneAnswer(text: "Ž at čaj 🌧️"))])
    XCTAssertEqual(stream.feed(bytes), [], "nothing counts after the last line")
    XCTAssertEqual(stream.closed(), [])
  }

  // MARK: The field

  func testALongTextGoesInBatchesAndMixedLettersOneByOne() {
    var desk = Desk()
    let text = String(repeating: "Tea at four. ", count: 400) + "👨‍👩‍👧‍👦 e\u{301} 🇭🇷"
    desk.field.real = text
    desk.field.lag = 0.03
    desk.written("Sotto, make this shorter.")
    desk.tick(1.5)
    desk.line(step, at: 2)
    desk.line(result("Tea."), at: 3)
    desk.settle(from: 3, until: 6)
    XCTAssertEqual(desk.field.real, "Tea.")
    XCTAssertEqual(desk.field.deleted, text.count)
    desk.undoing = true
    desk.run(desk.row.undo(spot: desk.spot(7)!, at: 7), at: 7)
    desk.settle(from: 7, until: 10)
    XCTAssert(sameUnits(desk.field.real, text), "exactly, in every unit")
  }

  /// A press of delete, a key, or another app in the middle: nothing is put right by a guess.
  func testTheKeyboardGoesAwayInTheMiddleOfADelete() {
    var desk = Desk()
    desk.field.real = "Tea at four."
    desk.field.lag = 0.1
    desk.written("Sotto, make this shorter.")
    desk.tick(1.5)
    desk.line(result("Tea."), at: 3)
    XCTAssertEqual(desk.field.deleted, 1)
    desk.isVisible = false
    desk.run(desk.row.hidden(at: 3.05), at: 3.05)
    desk.settle(from: 3.05, until: 6)
    XCTAssertEqual(desk.field.deleted, 1)
    XCTAssertEqual(desk.landings, 0)
    XCTAssertEqual(desk.record.kept, "Tea.")
    XCTAssertEqual(desk.record.material, "Tea at four.", "and what was there waits in the app too")
  }

  /// Three sentences landed and iOS shows the last, or the field cut them short. There is no Undo,
  /// so the app keeps his text and the result until somebody has seen the field.
  func testWhatWasNotSeenToLandStaysInTheApp() {
    let long = "I like tea. It is warm. It keeps me awake."
    for change: (inout Field) -> Void in [
      { $0.showsLastSentenceOnly = true }, { $0.longest = 20 }, { ($0.longest, $0.tellsAfter) = (20, 0.1) }, { ($0.longest, $0.tellsAfter) = (20, 0.9) },
    ] {
      var one = desk("I like tea.", change)
      one.line(result(long), at: 3)
      one.settle(from: 3, until: 6)
      XCTAssertEqual(one.field.real, String(long.prefix(one.field.longest)))
      XCTAssertFalse(one.row.canUndo)
      XCTAssertEqual(one.row.line(at: 4.5), .unsure)
      XCTAssertEqual(one.record.kept, long)
      XCTAssertEqual(PhoneNote.textBefore(one.record), "I like tea.")
      XCTAssert(PhoneNote.needsALook(one.record))
      XCTAssertEqual(one.record.outcome, .landed)
    }
    // Seen whole: nothing is left to look at.
    var seen = desk("I like tea.")
    seen.line(result(long), at: 3)
    seen.settle(from: 3, until: 6)
    XCTAssert(seen.row.canUndo)
    XCTAssertNil(PhoneNote.textBefore(seen.record))
    XCTAssertFalse(PhoneNote.needsALook(seen.record))
  }

  /// He goes on at once. What landed is all there, so nothing has to be looked at.
  func testTypingOnAtOnceIsNoReasonToWorry() {
    for (more, isThere) in [(" And", true), ("", false)] {
      var one = desk("Tea at four.")
      one.line(result("Tea."), at: 3)
      one.settle(from: 3, until: 3.2)
      XCTAssert(one.row.canUndo)
      XCTAssertEqual(one.record.kept, "Tea.", "not before the field has kept it")
      if more.isEmpty { one.field.delete(1, at: 3.3) } else { one.field.type(more, at: 3.3) }
      one.settle(from: 3.3, until: 6)
      XCTAssertFalse(one.row.canUndo)
      XCTAssertEqual(one.record.kept == nil, isThere)
      XCTAssertEqual(one.row.line(at: 4), isThere ? .more : .unsure)
    }
  }

  /// The deletes went through and the result did not. The app shows what was deleted.
  func testAFieldThatRefusesTheResult() {
    var full = desk("Tea at four.")
    full.field.longest = 0
    full.line(result("Tea at four with Ana."), at: 3)
    full.settle(from: 3, until: 6)
    XCTAssertEqual(full.field.real, "")
    XCTAssertEqual(full.record.kept, "Tea at four with Ana.")
    XCTAssertEqual(PhoneNote.textBefore(full.record), "Tea at four.")
    // Without a result nothing was deleted, and there is nothing to show.
    var silent = desk("Tea at four.")
    silent.tick(5.5)
    XCTAssertEqual(silent.record.material, "Tea at four.")
    XCTAssertNil(PhoneNote.textBefore(silent.record))
  }

  /// The landing emptied the record. An Undo that stops halfway needs both texts there again.
  func testAnUndoThatStopsHalfwayLosesNothing() {
    let old = "Tea at four with Ana."
    for refuses in [false, true] {
      var one = desk(old) { $0.lag = 0.05 }
      one.line(result("Tea."), at: 3)
      one.settle(from: 3, until: 5)
      XCTAssert(one.row.canUndo)
      XCTAssertNil(one.record.kept)
      if refuses { one.field.longest = 0 }
      one.undoing = true
      one.run(one.row.undo(spot: one.spot(5)!, at: 5), at: 5)
      XCTAssertEqual(one.record.material, old, "before the first delete: iOS may end the keyboard at any time")
      if refuses {
        one.settle(from: 5, until: 8)
      } else {
        // All the deletes went, and nothing was typed yet.
        one.settle(from: 5, until: 5.1)
        one.isVisible = false
        one.run(one.row.hidden(at: 5.1), at: 5.1)
      }
      XCTAssertEqual(one.field.real, "", "\(refuses)")
      XCTAssertEqual(one.record.kept, "Tea.")
      XCTAssertEqual(PhoneNote.textBefore(one.record), old)
    }
    var whole = desk(old)
    whole.line(result("Tea."), at: 3)
    whole.settle(from: 3, until: 5)
    whole.run(whole.row.undo(spot: whole.spot(5)!, at: 5), at: 5)
    whole.settle(from: 5, until: 8)
    XCTAssertEqual(whole.field.real, old)
    XCTAssertNil(whole.record.kept, "it is back in the field")
    XCTAssertNil(whole.record.material)
  }

  /// By his press, over a selection the direction was not about: the record gets that text first.
  func testASelectionThatGoesIsInTheRecord() {
    var own = Desk()
    own.field.selected = "Call Ana"
    own.field.showsLastSentenceOnly = true
    own.written(polite)
    own.tick(1.5)
    own.line(result("Friday. At four."), at: 3)
    XCTAssertNil(own.record.material)
    own.run(own.row.putIn(spot: own.spot(4)!, at: 4), at: 4)
    own.settle(from: 4, until: 6)
    XCTAssertEqual(own.field.real, "Friday. At four.")
    XCTAssertEqual(own.record.kept, "Friday. At four.")
    XCTAssertEqual(PhoneNote.textBefore(own.record), "Call Ana")
  }

  /// iOS moves him to another field that shows the same words.
  func testAnotherFieldInTheMiddleOfAChange() {
    for change: (inout Field) -> Void in [{ $0.id = "mail" }, { $0.showing = 2 }] {
      var first = desk("Tea at four.")
      first.line(result("Tea."), at: 3)
      XCTAssertEqual(first.field.deleted, 1)
      change(&first.field)
      first.field.changed(at: 3.01)
      first.settle(from: 3.01, until: 6)
      XCTAssertEqual(first.field.deleted, 1, "the rest of the delete stays out of it")
      XCTAssertEqual(first.landings, 0)
      var last = desk("Tea")
      last.line(result("Coffee."), at: 3)
      last.settle(from: 3, until: 3.03)
      XCTAssertEqual(last.field.real, "", "only the typing is left")
      change(&last.field)
      last.field.changed(at: 3.03)
      last.settle(from: 3.03, until: 6)
      XCTAssertEqual(last.landings, 0)
    }
  }

  func testASelectionIOSDoesNotShowIsNeverTheSamePlace() {
    let blind = PhoneSpot(field: "notes", showing: 1, hasSelection: true, before: "A")
    XCTAssertFalse(blind.isSame(as: blind))
    let seen = PhoneSpot(field: "notes", showing: 1, before: "A", selected: "b")
    XCTAssert(seen.isSame(as: seen))
    for other in [
      PhoneSpot(field: "mail", showing: 1, before: "A", selected: "b"), PhoneSpot(field: "notes", showing: 2, before: "A", selected: "b"),
      PhoneSpot(field: "notes", showing: 1, before: "B", selected: "b"), PhoneSpot(field: "notes", showing: 1, before: "A", selected: "c"),
      PhoneSpot(field: "notes", showing: 1, before: "A", selected: "b", after: "c"), PhoneSpot(field: nil, showing: 1, before: "A", selected: "b"),
    ] { XCTAssertFalse(seen.isSame(as: other)) }
  }

  private func desk(_ before: String, _ change: (inout Field) -> Void = { _ in }) -> Desk {
    var desk = Desk()
    desk.field.real = before
    change(&desk.field)
    desk.written("Sotto, make this shorter.")
    desk.tick(1.5)
    return desk
  }

  /// A text of one letter looks the same one shorter. It has to be seen to change.
  func testADeleteThatDidNothingIsNoticedInAnyText() {
    var stuck = desk("zzzzzzzz") { $0.deletes = "nothing" }
    stuck.line(result("Tea."), at: 3)
    stuck.settle(from: 3, until: 6)
    XCTAssertEqual(stuck.field.deleted, 1)
    XCTAssertEqual(stuck.field.real, "zzzzzzzz")
  }

  /// Nothing tells whether there was more in front, so it is said each time, and not after Undo.
  func testHeHearsThatOnlyTheShownTextWasChanged() {
    var one = desk("Two lemons.")
    one.line(result("Lemons."), at: 3)
    one.settle(from: 3, until: 4)
    XCTAssertEqual(one.row.line(at: 4), .more)
    one.run(one.row.undo(spot: one.spot(4)!, at: 4), at: 4)
    one.settle(from: 4, until: 5)
    XCTAssertEqual(one.field.real, "Two lemons.")
    XCTAssertNil(one.row.line(at: 5))
  }

  func testTheTextBehindTheCursorMovesDuringADelete() {
    var moved = desk("Tea at four.") { $0.after = " Bye." }
    moved.line(result("Tea."), at: 3)
    moved.field.after = " Bye now."
    moved.field.changed(at: 3.01)
    moved.settle(from: 3.01, until: 6)
    XCTAssertEqual(moved.field.deleted, 1)
    XCTAssertEqual(moved.landings, 0)
  }

  /// Some fields take a made up character apart. Then it stops at that one, not further in front.
  func testAMadeUpCharacterGoesAlone() {
    var apart = desk("Tea at four 👍🏽 today") { $0.deletes = "scalars" }
    apart.line(result("Tea."), at: 3)
    apart.settle(from: 3, until: 6)
    XCTAssertEqual(apart.field.deleted, " today".count + 1)
    XCTAssertEqual(apart.landings, 0)
  }

  func testUndoSaysWhenTheTextCameBackDifferent() {
    var curly = desk("She said \"yes\" at four.") { $0.curls = true }
    curly.line(result("She did."), at: 3)
    curly.settle(from: 3, until: 5)
    XCTAssert(curly.row.canUndo)
    curly.run(curly.row.undo(spot: curly.spot(5)!, at: 5), at: 5)
    curly.settle(from: 5, until: 8)
    XCTAssertEqual(curly.row.line(at: 6.5), .unsure)
    XCTAssertNil(curly.record.usedOriginal)
  }

  /// The same words before the cursor, and still another place.
  func testUndoAtAnotherPlaceDoesNothing() {
    for change: (inout PhoneSpot) -> Void in [{ $0.field = "mail" }, { $0.showing = 2 }, { $0.after = "More" }] {
      var landed = desk("Tea at four.")
      landed.line(result("Tea."), at: 3)
      landed.settle(from: 3, until: 5)
      var there = landed.spot(5)!
      change(&there)
      XCTAssertEqual(landed.row.undo(spot: there, at: 5), [])
      XCTAssertEqual(landed.row.line(at: 5), .notUndone)
    }
  }

  func testAPressOverANewSelectionIsToldFirst() {
    var ready = desk("Tea at four.")
    ready.field.type(" And", at: 2)
    ready.line(result("Tea."), at: 3)
    XCTAssertEqual(ready.row.line(at: 3), .moved)
    let over = PhoneSpot(field: "notes", showing: 1, before: "Tea ", selected: "at four")
    XCTAssertEqual(ready.row.putIn(spot: over, at: 4), [])
    XCTAssertEqual(ready.row.line(at: 4), .wouldReplace)
    XCTAssertEqual(ready.row.putIn(spot: over, at: 5), [.note(record: "t1", .changing(result: "Tea.", was: "at four")), .type("Tea.")])
  }

  /// iOS 27 shows "One. Two. Three." as "One.  Three." and says nothing about the middle.
  func testASelectionThatIsNotShownWholeIsNotReplaced() {
    for (selected, isWhole) in [
      ("Milk\nEggs\nTea", true), ("Is it warm? Yes! Good.", true), ("The oven is warm.  Call Ana.", false), (String(repeating: "tea ", count: 124), false),
    ] {
      XCTAssertEqual(PhoneSpot.isWhole(selected), isWhole, selected)
      XCTAssertEqual(PhoneRequest.make("Sotto, make this shorter.", selected: selected, before: "") == .failure(.partly), !isWhole, selected)
      var kept = desk("") { $0.selected = selected }
      XCTAssertEqual(kept.bodies.count, isWhole ? 1 : 0)
      kept.line(result("Tea."), at: 3)
      XCTAssertEqual(kept.landings, isWhole ? 1 : 0, selected)
      // His own words over it land by his press alone, and Undo is there only when it can bring it back.
      var own = Desk()
      own.field.selected = selected
      own.written(polite)
      own.tick(1.5)
      own.line(result("Friday?"), at: 3)
      XCTAssertEqual(own.row.line(at: 3), .wouldReplace)
      own.run(own.row.putIn(spot: own.spot(4)!, at: 4), at: 4)
      own.settle(from: 4, until: 6)
      XCTAssertEqual(own.field.real, "Friday?")
      XCTAssertEqual(own.row.canUndo, isWhole, selected)
    }
  }

  /// iOS cuts the text in front of the cursor to 300 units, through a word.
  func testACutWordInFrontIsLeftAlone() throws {
    let shown = String(("arden " + String(repeating: "tea and ", count: 60)).prefix(299)) + "."
    var cut = desk(shown)
    XCTAssertEqual(cut.bodies.count, 1)
    guard case .success(let take) = RemoteTake.read(cut.bodies[0]) else { return XCTFail() }
    XCTAssert(take.material.hasPrefix("tea and"))
    cut.line(result("Tea."), at: 3)
    cut.settle(from: 3, until: 6)
    XCTAssertEqual(cut.field.real, "arden Tea.")
  }

  /// The stream ends itself. The run does not count on that.
  func testASecondAnswerChangesNothing() {
    let second = PhoneHeard.answer(PhoneAnswer(text: "Coffee."))
    var landed = desk("Tea at four.")
    landed.line(result("Tea."), at: 3)
    landed.settle(from: 3, until: 5)
    XCTAssertEqual(landed.row.answered(second, record: "t1", at: 5, spot: landed.spot(5)), [])
    XCTAssert(landed.row.canUndo)
    var ready = desk("Tea at four.")
    ready.field.type(" And", at: 2)
    ready.line(result("Tea."), at: 3)
    XCTAssertEqual(ready.row.answered(second, record: "t1", at: 5, spot: ready.spot(5)), [])
    XCTAssertEqual(ready.row.putIn(spot: ready.spot(6)!, at: 6), [.type(" Tea.")])
  }

  /// The Mac changed nothing, and his own words would go over a selection. That needs his press.
  func testUnchangedWordsDoNotReplaceASelection() {
    let same = result("We could meet on Friday, if that suits you.").replacingOccurrences(of: #""changed":true"#, with: #""changed":false"#)
    var over = Desk()
    over.field.selected = "Call Ana"
    over.written(polite)
    over.tick(1.5)
    over.line(same, at: 3)
    over.settle(from: 3, until: 5)
    XCTAssertEqual(over.landings, 0)
    XCTAssertEqual(over.field.selected, "Call Ana")
    XCTAssertEqual(over.row.face(at: 5), .putIn)
    XCTAssertEqual(over.row.line(at: 5), .wouldReplace)
  }

  /// The words took a while to be written down, and he is gone by then.
  func testATakeWhoseKeyboardWentAwayStartsNoRun() {
    for leave: (inout Desk) -> Void in [{ $0.isVisible = false }, { $0.field.showing = 2 }, { $0.field.id = "mail" }] {
      var gone = Desk()
      gone.row.modelReady = true
      gone.record.text = polite
      gone.field.changed(at: -10)
      _ = gone.row.heard(PhoneStatus(at: -5, holding: true), at: -5, spot: nil)
      _ = gone.row.press(at: -5, newTake: "a")
      _ = gone.row.lift(at: -1, spot: gone.field.spot(at: -1))
      _ = gone.row.heard(PhoneStatus(at: -0.5, holding: true, news: PhoneNews(take: "a", state: .saved, record: "t1")), at: -0.5, spot: nil)
      leave(&gone)
      gone.field.changed(at: -0.2)
      gone.run(gone.row.written(polite, record: "t1", at: 0, spot: gone.spot(0)), at: 0)
      XCTAssertEqual(gone.row.phase, .idle)
      for time in [1.5, 2, 6] { gone.tick(time) }
      XCTAssertEqual(gone.bodies.count, 0)
      XCTAssertEqual(gone.landings, 0)
      XCTAssert(gone.kept)
      XCTAssert(PhoneNote.canTryAgain(gone.record))
    }
  }

  /// The answer comes after the 4 seconds and before the clock's next look. It is late all the same.
  func testALateAnswerIsLateWithoutATick() {
    for (after, lands) in [(3.95, "Friday?"), (4.05, polite)] {
      var late = Desk()
      late.written(polite)
      late.tick(1.5)
      late.line(result("Friday?"), at: 1.5 + after)
      late.settle(from: 1.5 + after, until: 8)
      XCTAssertEqual(late.field.real, lands)
      XCTAssertEqual(late.landings, 1)
    }
  }

  /// Without a comma the split sees no direction in some of these. Protocol v2 still turns them
  /// into valid action requests without leaking unrelated field text.
  func testActionsAreRecognizedWithoutACommaToo() throws {
    for (said, isAgent) in [
      ("Sotto email Petra that Friday works.", false),
      ("Sotto when am I free on Thursday?", false),
      ("Sotto what's on my calendar tomorrow?", false),
      ("Sotto have Claude fix the failing upload test.", true),
    ] {
      let request = try XCTUnwrap(PhoneRequest.make(said, selected: "", before: "The kettle is on.")).get()
      XCTAssertTrue(request.isAction, said)
      XCTAssertNil(request.material, said)
      let take = try RemoteTake.read(request.body).get()
      if isAgent {
        if case .agent = take.kind {} else { XCTFail("expected agent take for \(said)") }
      } else {
        if case .connector = take.kind {} else { XCTFail("expected connector take for \(said)") }
      }
    }
  }

  /// The Mac counts what was lost. The phone counts too, with its own list.
  func testASecretThatDidNotComeBackWaitsForALook() throws {
    guard case .success(let request) = PhoneRequest.make("Sotto, make this shorter. The door code is password" + "=abc123 for tonight.", selected: "", before: "") else { return XCTFail() }
    XCTAssertFalse(String(decoding: request.body, as: UTF8.self).contains("abc123"))
    XCTAssertFalse(request.result(PhoneAnswer(text: "The door code.")).isClean)
  }

  /// Swift says these two are the same text. A delete that counts one of them would not.
  func testTwoSpellingsOfALetterAreTwoPlaces() {
    let one = PhoneSpot(field: "notes", showing: 1, before: "Cafe\u{301}"), other = PhoneSpot(field: "notes", showing: 1, before: "Caf\u{E9}")
    XCTAssertEqual(one, other, "the planted rule: Swift's own ==")
    XCTAssertFalse(one.isSame(as: other))
  }

  // MARK: What the app keeps

  func testARecordHasWhatAnotherTryNeedsAndLosesItWhenItLanded() {
    var desk = Desk()
    desk.field.real = "Tea at four."
    desk.written("Sotto, make this shorter.")
    desk.tick(1.5)
    desk.tick(5.5)
    XCTAssertEqual(desk.record.runFailure, "silent")
    XCTAssertEqual(desk.record.material, "Tea at four.")
    XCTAssert(PhoneNote.canTryAgain(desk.record))
    PhoneNote.result("Tea.").write(into: &desk.record)
    XCTAssertFalse(PhoneNote.canTryAgain(desk.record))
    PhoneNote.typed.write(into: &desk.record)
    XCTAssertEqual(desk.record.material, "Tea at four.")
    PhoneNote.landed.write(into: &desk.record)
    XCTAssertNil(desk.record.material)
    XCTAssertNil(desk.record.kept)
    var kept = Desk()
    kept.written(polite)
    kept.run(kept.row.keepWords(spot: kept.spot(1)!, at: 1), at: 1)
    XCTAssertFalse(PhoneNote.canTryAgain(kept.record), "he chose his words")
    for fault in PhoneFault.allCases { XCTAssertFalse(fault.text.contains(where: { "\u{2013}\u{2014}".contains($0) })) }
  }

  /// iOS can end the keyboard while the Mac works. Nobody writes the fault down then.
  func testARunThatIsNeverHeardOfAgainCanBeTriedAgain() {
    var cut = desk("Tea at four.")
    cut.line(step, at: 2)
    XCTAssertEqual(cut.record.runFailure, "lost")
    XCTAssert(PhoneNote.canTryAgain(cut.record))
    // Every way a run ends well takes it back.
    cut.line(result("Tea."), at: 3)
    XCTAssertNil(cut.record.runFailure)
    for (text, before) in [("Tea at four.", "Tea at four."), ("Tea at four.", "")] {
      for changed in ["true", "false"] {
        var same = Desk()
        same.field.real = before
        same.written(before.isEmpty ? "Sotto, make this shorter. Tea at four." : "Sotto, make this shorter.")
        same.tick(1.5)
        same.line(result(text).replacingOccurrences(of: #""changed":true"#, with: #""changed":\#(changed)"#), at: 3)
        same.settle(from: 3, until: 5)
        XCTAssertEqual(same.field.real, "Tea at four.")
        XCTAssertNil(same.record.runFailure, "\(before) \(changed)")
      }
    }
  }

  func testTheModelMayGoWhileTheMacWorks() {
    var row = PhoneRow()
    row.modelReady = true
    XCTAssertFalse(row.needsModel)
    _ = row.heard(PhoneStatus(at: 0, holding: true), at: 0, spot: nil)
    _ = row.press(at: 0, newTake: "a")
    XCTAssert(row.needsModel)
    _ = row.lift(at: 2, spot: PhoneSpot(field: "notes", showing: 1))
    XCTAssert(row.needsModel)
    let working = desk("Tea at four.")
    XCTAssertEqual(working.row.phase, .directing)
    XCTAssertFalse(working.row.needsModel)
  }

  /// What was sent once is sent the same way again, whatever the rules for a selection say of it.
  func testAnotherTrySendsWhatWasSentTheFirstTime() throws {
    for before in ["Milk is out.  Buy eggs.", String(repeating: "tea ", count: 124) + "now.", String(repeating: "tea and ", count: 37) + "milk", " Tea at four. "] {
      var silent = desk(before)
      silent.tick(5.5)
      XCTAssert(PhoneNote.canTryAgain(silent.record))
      let again = try PhoneRequest.again(silent.record).get()
      XCTAssertEqual(again.body, silent.bodies[0], before)
    }
    // Of exactly the length at which iOS cuts what is in front of the cursor. A selection is not cut.
    let selected = desk("") { $0.selected = String(repeating: "tea ", count: 74) + "milk" }
    XCTAssertEqual(selected.record.material?.utf16.count, 300)
    XCTAssertEqual(try PhoneRequest.again(selected.record).get().body, selected.bodies[0])
    var words = Desk()
    words.written(polite)
    words.tick(1.5)
    XCTAssertEqual(try PhoneRequest.again(words.record).get().body, words.bodies[0])
    var none = Desk()
    none.written("Sotto, write a birthday wish.")
    none.tick(1.5)
    XCTAssertEqual(try PhoneRequest.again(none.record).get().body, none.bodies[0])
    none.record.text = "Tea."
    XCTAssertEqual(PhoneRequest.again(none.record), .failure(.unclear), "a reason, never nothing")
  }

  // MARK: What the speech model really writes

  /// Synthetic voices through the shipping speech model and the take-back model. What is missed
  /// lands as plain text and nothing is sent. The name rule itself is not this test's.
  func testTheDirectionsASpeechModelWrote() throws {
    struct Spoken: Decodable { let voice, say, written, afterTakeBack: String, direction: [String] }
    let url = try XCTUnwrap(Bundle.module.url(forResource: "Fixtures/phone-spoken", withExtension: "json"))
    let spoken = try JSONDecoder().decode([Spoken].self, from: Data(contentsOf: url))
    XCTAssertGreaterThanOrEqual(spoken.count, 20)
    for one in spoken {
      XCTAssertEqual(Directions.split(one.afterTakeBack).directions.map(\.said), one.direction, one.written)
      var desk = Desk()
      desk.field.real = "The kettle is on."
      desk.written(one.afterTakeBack)
      desk.tick(1.5)
      XCTAssertEqual(desk.bodies.count, one.direction.isEmpty ? 0 : 1, one.written)
      guard let body = desk.bodies.first else {
        XCTAssertEqual(desk.field.real, "The kettle is on. \(one.afterTakeBack)")
        continue
      }
      guard case .success(let take) = RemoteTake.read(body) else { XCTFail(one.written); continue }
      XCTAssertEqual(take.directions.map(\.said), one.direction)
    }
  }
}
