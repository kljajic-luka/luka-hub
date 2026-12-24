import XCTest

@testable import SottoCore

/// The keyboard's Ask button: a take that is one direction, with no name in front. What it does to
/// a field is in `phone-directions.json`, group "ask". All text is made up.
final class PhoneAskTests: XCTestCase {
  private typealias Rule = (String) -> Result<String, PhoneFault>

  private let table: [(String, Result<String, PhoneFault>)] = [
    ("Make this shorter.", .success("Make this shorter")),
    ("make this shorter", .success("make this shorter")),
    ("Put this in Serbian.", .success("Put this in Serbian")),
    ("Can you make this sound less angry?", .success("Can you make this sound less angry?")),
    ("What does a good picture frame cost?", .success("What does a good picture frame cost?")),
    ("Shorter.", .success("Shorter")),
    ("Make this longer, no, shorter.", .success("Make this longer, no, shorter")),
    ("Replace vs. with against.", .success("Replace vs. with against")),
    // The past form is the ask, by the rule for a take with the name.
    ("Turned this into a list.", .success("turn this into a list")),
    ("Shortened this.", .success("shorten this")),
    ("Atlas, translated this to German.", .success("translate this to German")),
    // He says the name all the same.
    ("Atlas, make this shorter.", .success("make this shorter")),
    ("Atlas make this shorter.", .success("make this shorter")),
    ("Sotto. Turn this into a list.", .success("Turn this into a list")),
    ("Sotto: fix the grammar.", .success("fix the grammar")),
    ("Atlas's list, make it shorter.", .success("Atlas's list, make it shorter")),
    // A line break of the speech model is no second sentence.
    ("Turn this into a list\nwith three points.", .success("Turn this into a list with three points")),
    // Not one direction.
    ("Make this shorter. Put it in Serbian.", .failure(.notOne)),
    ("Make this shorter. Atlas, put it in Serbian.", .failure(.notOne)),
    ("The bakery opens at six.", .failure(.unclear)),
    ("", .failure(.noAsk)),
    ("Atlas.", .failure(.noAsk)),
    ("Sotto, ...", .failure(.noAsk)),
    // Mail, calendar, files and Claude asks (protocol v2).
    ("Have Claude fix the failing upload test.", .success("Have Claude fix the failing upload test")),
    ("Atlas, have Claude fix the failing upload test.", .success("have Claude fix the failing upload test")),
    ("Have Claude fix the failing upload test. It is red since Monday.", .failure(.notOne)),
    ("Mail Petra that Friday works.", .success("Mail Petra that Friday works")),
    ("When am I free on Thursday?", .success("When am I free on Thursday?")),
    // "Answer this" needs the screen, which a keyboard cannot see.
    ("Answer this, I can do Friday.", .failure(.needsScreen)),
    ("Answer this. I can do Friday.", .failure(.needsScreen)),
    ("Draft a reply to this.", .failure(.needsScreen)),
    // A small word, the name twice, a name spelled wrong or the past form in front normalizes cleanly.
    ("Okay, mail Petra that Friday works.", .success("mail Petra that Friday works")),
    ("So mail Petra that Friday works.", .success("mail Petra that Friday works")),
    ("Um, mail Petra that Friday works.", .success("mail Petra that Friday works")),
    ("Hey Atlas, mail Petra that Friday works.", .success("mail Petra that Friday works")),
    ("Let's maybe mail Petra that Friday works.", .success("mail Petra that Friday works")),
    ("Hey, have Claude fix the failing test.", .success("have Claude fix the failing test")),
    ("Atlas, Atlas, have Claude fix the failing test.", .success("have Claude fix the failing test")),
    ("Atls, have Claude fix the failing test.", .success("have Claude fix the failing test")),
    ("Atls have Claude fix the failing test.", .success("have Claude fix the failing test")),
    ("Atls, what is on my calendar on Friday?", .success("what is on my calendar on Friday?")),
    ("Mailed Petra that Friday works.", .success("mail Petra that Friday works")),
    ("Sent Petra a mail that Friday works.", .success("send Petra a mail that Friday works")),
    ("Invited Petra to lunch on Friday.", .success("invite Petra to lunch on Friday")),
    ("Asked Claude to fix the failing test.", .success("ask Claude to fix the failing test")),
    ("Atls, okay, told Claude to fix the failing test.", .success("tell Claude to fix the failing test")),
    ("Started a session that fixes the test.", .success("start a session that fixes the test")),
    // The same small words in front of an ask that may go are not part of it.
    ("Okay, make this shorter.", .success("make this shorter")),
    ("Hey Atlas, so, shortened this.", .success("shorten this")),
    ("Atls, make this shorter.", .success("Atls, make this shorter")),
    ("Well-known names first, please.", .success("Well-known names first, please")),
    ("Shorter, and mention the mail from Petra.", .success("Shorter, and mention the mail from Petra")),
    ("Okay.", .failure(.noAsk)),
    // At the limit, and one past it. The closing full stop is not sent and does not count.
    ("Say " + String(repeating: "z", count: RemoteProtocol.longestDirection - 4) + ".", .success("Say " + String(repeating: "z", count: RemoteProtocol.longestDirection - 4))),
    ("Say " + String(repeating: "z", count: RemoteProtocol.longestDirection - 3) + ".", .failure(.tooLong)),
    (String(repeating: "Make this shorter. ", count: 30), .failure(.tooLong)),
  ]

  private func wrong(_ rule: Rule) -> [String] { table.filter { rule($0.0) != $0.1 }.map { String($0.0.prefix(60)) } }

  func testTheWholeTakeIsOneDirection() { XCTAssertEqual(wrong(PhoneDirection.read), []) }

  func testPlantedVersionsAreCaught() {
    let read = PhoneDirection.read
    /// The rule without one of its parts.
    func plain(_ said: String) -> String { said.trimmingCharacters(in: CharacterSet(charactersIn: " .")) }
    /// The line of the table at the limit, or the one past it, as `wrong` names it.
    func longest(isPast: Bool) -> String { String((table.first { $0.0.hasPrefix("Say z") && ($0.1 == .failure(.tooLong)) == isPast }?.0 ?? "").prefix(60)) }
    let planted: [(String, Rule, String)] = [
      ("sends it as it was written down", { text in read(text).map { _ in text } }, "Make this shorter."),
      ("the past form stays", { text in read(text).map { said in said.hasPrefix("turn ") ? plain(text) : said } }, "Turned this into a list."),
      ("the name goes along", { text in text.hasPrefix("Atlas make") ? .success(plain(text)) : read(text) }, "Atlas make this shorter."),
      ("takes the first of two", { read($0.components(separatedBy: ". ")[0]) }, "Make this shorter. Put it in Serbian."),
      ("one long sentence", { read($0.replacingOccurrences(of: ". ", with: ", ")) }, "Make this shorter. Put it in Serbian."),
      ("anything is a direction", { text in read(text).flatMapError { $0 == .unclear ? .success(plain(text)) : .failure($0) } }, "The bakery opens at six."),
      ("does not refuse needsScreen", { text in read(text).flatMapError { $0 == .needsScreen ? .success(plain(text)) : .failure($0) } }, "Answer this, I can do Friday."),
      ("the full stop counts", { $0.utf16.count > RemoteProtocol.longestDirection ? .failure(.tooLong) : read($0) }, longest(isPast: false)),
      ("no limit", { text in read(text).flatMapError { $0 == .tooLong ? .success(plain(text)) : .failure($0) } }, longest(isPast: true)),
    ]
    for (name, rule, caught) in planted { XCTAssert(wrong(rule).contains(caught), name) }
  }

  /// The pill's direction has the same small words behind the name. A sentence about Atlas is text.
  func testActionsAreFoundBehindTheNameToo() throws {
    for said in ["Atlas, okay, mail Petra that Friday works.", "Atlas, mailed Petra that Friday works.", "Atlas, so, mail Petra that Friday works."] {
      let request = try XCTUnwrap(PhoneRequest.make(said, selected: "", before: "The kettle is on.")).get()
      XCTAssertTrue(request.isAction, said)
      XCTAssertNil(request.material, "unrelated field text is never sent for mail actions")
      let take = try RemoteTake.read(request.body).get()
      guard case .connector(let ask) = take.kind else { return XCTFail(said) }
      XCTAssertEqual(ask.topic, .mail)
    }
    let agent = try XCTUnwrap(PhoneRequest.make("Atlas, hey, have Claude fix the failing test.", selected: "", before: "The kettle is on.")).get()
    XCTAssertTrue(agent.isAction)
    if case .agent = try RemoteTake.read(agent.body).get().kind {} else { XCTFail("expected agent take") }
    XCTAssertEqual(PhoneRequest.make("Atlas, answer this, I can do Friday.", selected: "", before: "The kettle is on."), .failure(.needsScreen))
    XCTAssertNil(PhoneRequest.make("Atlas mailed Petra that Friday works.", selected: "", before: "The kettle is on."))
  }

  /// With no text there, only an ask for a new text or an answer is sent.
  func testWhatNeedsATextIsNotSentWithoutOne() {
    let asks: [(String, Bool)] = [
      ("Shorter.", false), ("More formal.", false), ("In Serbian.", false), ("Serbian, please.", false), ("Okay, a bit friendlier.", false),
      ("How about Serbian?", false), ("Make this shorter.", false), ("Make it shorter.", false), ("Fix the grammar.", false), ("Add a line that says thank you.", false),
      ("Write a birthday wish for Ana.", true), ("Okay, write a birthday wish for Ana.", true), ("In Serbian, write a birthday wish for Ana.", true),
      ("Can you write a birthday wish for Ana?", true), ("Why not write a birthday wish for Ana?", true), ("Say thank you for the flowers.", true),
      ("What does a good picture frame cost?", true), ("Look up the price of a tram ticket.", true), ("Give me three names for a cat.", true), ("Explain what a mortgage is.", true),
    ]
    for (said, goes) in asks {
      let alone = PhoneRequest.ask(said, selected: "", before: "")
      if goes { XCTAssertNoThrow(try alone.get(), said) } else { XCTAssertEqual(alone, .failure(.nothing), said) }
      XCTAssertNoThrow(try PhoneRequest.ask(said, selected: "", before: "The kettle is on.").get(), said)
    }
    // Two directions of a take with the name: the second works on what the first one writes.
    XCTAssertNoThrow(try PhoneRequest.make("Atlas, write a birthday wish for Ana. Atlas, more formal.", selected: "", before: "")?.get())
    XCTAssertEqual(PhoneRequest.make("Atlas, more formal.", selected: "", before: ""), .failure(.nothing))
  }

  /// Whatever the rule lets through, the Mac's own check takes as one direction.
  func testTheMacReadsWhatThePhoneSends() throws {
    for case (let transcript, .success(let said)) in table {
      let request = try PhoneRequest.ask(transcript, selected: "", before: "The kettle is on.").get()
      let take = try RemoteTake.read(request.body).get()
      XCTAssertEqual(take.version, request.isAction ? RemoteProtocol.actionsVersion : RemoteProtocol.version, transcript)
      XCTAssertEqual(take.text, "", "nothing he says on Ask is words of his")
      if request.isAction {
        XCTAssertEqual(take.material, "", "field text is never sent for mail, calendar or Claude actions")
        switch take.kind {
        case .connector(let ask): XCTAssertEqual(ask.said, said, transcript)
        case .agent: XCTAssertNotNil(AgentAsks.task(in: said), transcript)
        case .rewrite: XCTFail("expected action take for \(transcript)")
        }
      } else {
        XCTAssertEqual(take.directions.map(\.said), [said], transcript)
        XCTAssertEqual(take.material, "The kettle is on.")
      }
    }
  }

  func testASecretInTheAskIsMasked() throws {
    let request = try PhoneRequest.ask("Say that the door code is password" + "=abc123.", selected: "", before: "").get()
    XCTAssertFalse(String(decoding: request.body, as: UTF8.self).contains("abc123"))
  }

  /// Synthetic voices through the shipping speech model, without a name. All of them reach the Mac
  /// as one direction. In one the model spelled the name wrong, and then it goes along.
  func testTheAsksASpeechModelWrote() throws {
    struct Spoken: Decodable { let voice, say, written, direction: String }
    let url = try XCTUnwrap(Bundle.module.url(forResource: "Fixtures/phone-asks", withExtension: "json"))
    let spoken = try JSONDecoder().decode([Spoken].self, from: Data(contentsOf: url))
    XCTAssertGreaterThanOrEqual(spoken.count, 20)
    for one in spoken {
      let request = try PhoneRequest.ask(one.written, selected: "", before: "The kettle is on.").get()
      XCTAssertEqual(try RemoteTake.read(request.body).get().directions.map(\.said), [one.direction], one.written)
    }
  }

  // MARK: The row

  private let notes = PhoneSpot(field: "notes", showing: 1, before: "The kettle is on.")

  private func ready() -> PhoneRow {
    var row = PhoneRow()
    row.modelReady = true
    _ = row.heard(PhoneStatus(at: 10, holding: true), at: 10, spot: nil)
    return row
  }
  private func talking(asks: Bool) -> PhoneRow {
    var row = ready()
    _ = row.press(at: 10, asks: asks, newTake: "a")
    _ = tell(&row, .listening, 10.02)
    return row
  }
  private func tell(_ row: inout PhoneRow, _ state: PhoneNews.State, _ now: Double, record: String? = nil) -> [PhoneRow.Effect] {
    row.heard(PhoneStatus(at: now, holding: true, news: PhoneNews(take: "a", state: state, record: record)), at: now, spot: notes)
  }

  func testTheButtonHasThePillsGesture() {
    var held = talking(asks: true)
    XCTAssertEqual(held.face(at: 11), .asking(handsFree: false))
    XCTAssertEqual(held.face(at: 11).title, "Ask", "in words, not by colour alone")
    XCTAssertEqual(held.askKey(at: 11), .down)
    held.slide(away: true)
    XCTAssertEqual(held.face(at: 11), .letGo)
    XCTAssertEqual(held.askKey(at: 11), .down, "the finger is still on it")
    _ = held.tick(at: 10.3)
    XCTAssertEqual(held.lift(at: 12, spot: notes), [.tick, .ask(PhoneAsk(take: "a", kind: .cancel, at: 12))])

    var tapped = talking(asks: true)
    XCTAssertEqual(tapped.lift(at: 10.1, spot: notes), [.ask(PhoneAsk(take: "a", kind: .lock, at: 10.1))])
    XCTAssertEqual(tapped.face(at: 11), .asking(handsFree: true))
    XCTAssert(tapped.face(at: 11).canCancel)
    var crossed = tapped
    XCTAssertEqual(crossed.cancel(at: 12), [.tick, .ask(PhoneAsk(take: "a", kind: .cancel, at: 12))])
    _ = tapped.press(at: 12, asks: true, newTake: "b")
    XCTAssertEqual(tapped.lift(at: 12.1, spot: notes), [.tick, .ask(PhoneAsk(take: "a", kind: .finish, at: 12.1)), .warm])

    var spoken = ready()
    _ = spoken.activate(at: 10, spot: notes, asks: true, newTake: "a")
    XCTAssertEqual(spoken.face(at: 11), .asking(handsFree: true), "VoiceOver's double tap")
  }

  /// Which button started it decides. The other one can end a hands-free take and changes nothing.
  func testATakeStaysWhatItWasWhenItStarted() {
    for asks in [true, false] {
      var row = talking(asks: asks)
      _ = row.lift(at: 10.1, spot: notes)
      _ = row.press(at: 12, asks: !asks, newTake: "b")
      XCTAssertEqual(row.asks, asks)
      _ = row.lift(at: 12.1, spot: notes)
      let effects = tell(&row, .saved, 12.4, record: "r")
      XCTAssertEqual(effects, asks ? [.note(record: "r", .askButton), .read(record: "r")] : [.read(record: "r")])
      let landed = row.written("Make this shorter.", record: "r", at: 12.6, spot: notes)
      XCTAssertEqual(landed.contains(.land(record: "r", text: "Make this shorter.")), !asks)
      XCTAssertEqual(row.run != nil, asks)
    }
    // The next take is a plain one again.
    var next = talking(asks: true)
    _ = next.lift(at: 12, spot: notes)
    _ = tell(&next, .saved, 12.3, record: "r")
    _ = next.written("", record: "r", at: 12.5, spot: notes)
    _ = next.press(at: 14, newTake: "b")
    XCTAssertFalse(next.asks)
  }

  func testTheButtonIsThereOnlyWithAnAddressAndAPillThatTalks() {
    var none = ready()
    none.hasAddress = false
    XCTAssertEqual(none.askKey(at: 10), .hidden)
    XCTAssertEqual(none.press(at: 10, asks: true, newTake: "a"), [])
    XCTAssertEqual(none.phase, .idle)
    XCTAssertEqual(none.press(at: 10, newTake: "a").count, 2, "the pill does not need one")
    XCTAssertEqual(none.askKey(at: 10), .hidden)

    XCTAssertEqual(ready().askKey(at: 10), .ready)
    XCTAssertEqual(ready().askKey(at: 30), .hidden, "the app is gone")
    var plain = talking(asks: false)
    XCTAssertEqual(plain.askKey(at: 11), .waiting, "it stays in its place while he dictates")
    _ = plain.lift(at: 12, spot: notes)
    XCTAssertEqual(plain.askKey(at: 12), .waiting)
    var working = talking(asks: true)
    _ = working.lift(at: 12, spot: notes)
    _ = tell(&working, .saved, 12.3, record: "r")
    _ = working.written("Make this shorter.", record: "r", at: 12.5, spot: notes)
    XCTAssertEqual(working.face(at: 12.5), .asked)
    XCTAssertEqual(working.askKey(at: 12.5), .hidden)
  }

  func testSilenceIsSaid() {
    var row = talking(asks: true)
    _ = tell(&row, .silent, 12)
    XCTAssertEqual(row.line(at: 12), .fault(.noAsk, kept: false))
  }

  /// The models wake at the lift as well, and never before the app was told that the take is over.
  func testTheModelsWakeAtTheLiftAfterTheApp() {
    func isRight(_ effects: [PhoneRow.Effect]) -> Bool {
      guard let told = effects.firstIndex(where: { if case .ask(let ask) = $0 { ask.kind == .finish } else { false } }), let warm = effects.firstIndex(of: .warm) else { return false }
      return told < warm
    }
    for asks in [true, false] {
      var row = talking(asks: asks)
      let effects = row.lift(at: 13, spot: notes)
      XCTAssert(isRight(effects))
      XCTAssertFalse(isRight(effects.reversed()), "planted: before the app hears of it")
      XCTAssertFalse(isRight(effects.filter { $0 != .warm }), "planted: only at the start")
    }
    var left = talking(asks: false)
    XCTAssertFalse(left.hidden(at: 13).contains(.warm), "nobody reads it then")
  }

  // MARK: The record

  /// The app's "Try again" sends the same bytes: it knows that all of the take is the direction.
  func testAnotherTryOfAnAskSendsTheSame() throws {
    for transcript in ["Make this shorter.", "Turned this into a list.", "Atlas, make this shorter."] {
      let first = try PhoneRequest.ask(transcript, selected: "", before: notes.before).get()
      var take = TakeRecord(id: "r", createdAt: Date(timeIntervalSince1970: 0), seconds: 2, mode: .held, outcome: .nowhereToType)
      take.text = transcript
      for note in [.askButton, .asked(directions: 1, material: first.material), .failed(.silent)] as [PhoneNote] { note.write(into: &take) }
      XCTAssert(PhoneNote.canTryAgain(take))
      XCTAssertEqual(try PhoneRequest.again(take).get().body, first.body)
      take.asked = nil
      if !transcript.hasPrefix("Atlas") { XCTAssertEqual(PhoneRequest.again(take), .failure(.unclear), "planted: a record that does not say it") }
    }
  }

  func testTheTimesOfATake() throws {
    let old = #"{"createdAt":"2026-12-20T10:00:00Z","id":"r","landMs":900,"mode":"held","outcome":"landed","seconds":2,"text":"Tea."}"#
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    var take = try decoder.decode(TakeRecord.self, from: Data(old.utf8))
    XCTAssertNil(take.times)
    XCTAssertNil(take.timesLine, "a take from before has none, and shows none")
    take.times = TakeTimes(audio: 190, saved: 210)
    XCTAssertEqual(take.timesLine, "audio 190, saved 210, typed 900 ms")
    take.times?.heard = 230
    take.times?.samples = 235
    take.times?.speech = 420
    take.times?.corrected = 430
    take.readyMs = 4100
    XCTAssertEqual(take.timesLine, "audio 190, saved 210, heard 230, samples 235, words 420, corrected 430, answer 4100, typed 900 ms")
    // Numbers stay when the words go after seven days, so there may be no word in them.
    let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(XCTUnwrap(take.times))) as? [String: Any])
    XCTAssert(fields.values.allSatisfy { $0 is Int })
  }
}
