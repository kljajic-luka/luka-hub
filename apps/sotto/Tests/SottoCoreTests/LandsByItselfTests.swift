import XCTest

@testable import SottoCore

/// A clean result lands by itself only where the take ended (ADR 0086 decision 6).
final class LandsByItselfTests: XCTestCase {
  private let said = "Please keep the focus in the file list when the preview closes. Sotto, make this tighter."
  private let words = "Please keep the focus in the file list when the preview closes."
  private let tighter = "Keep file list focus when the preview closes."
  private let quiet = HandTimes(key: -100, click: -100, modifier: 0)
  private let waits: [DeckEffect] = [.announce("Card ready. Shift plus Control to insert.")]

  private func finish(_ text: String = "") -> EngineFinish {
    EngineFinish(isError: false, text: text, durationMs: 1200, apiDurationMs: 900, turns: 1, usage: EngineUsage(inputTokens: 700, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0), terminalReason: "completed", apiErrorStatus: nil, permissionDenials: 0)
  }

  private func reply(_ text: String, _ lines: [String] = ["done"]) -> EngineOutcome {
    .answer("<result>\n\(text)\n</result>\n" + lines.enumerated().map { "<direction n=\"\($0.offset + 1)\">\($0.element)</direction>" }.joined(separator: "\n"), finish())
  }

  private func spot(process: Int32 = 7, field: UInt? = 70, location: Int? = 20, length: Int? = 0, count: Int? = 40, around: String? = "words before, words after", canSelect: Bool = true) -> LandingSpot {
    LandingSpot(target: InsertionTarget(process: process, field: field, location: location, length: length), count: count, around: around, canSelect: canSelect)
  }

  /// A working card whose take ended at `spot`, released at `now`.
  private func open(_ deck: inout CardDeck, take: String = "take-1", said: String? = nil, on spot: LandingSpot?, at now: TimeInterval = 0) -> Int {
    let said = said ?? self.said
    _ = deck.open(take: take, transcript: said, split: Directions.split(said), at: now)
    let id = deck.cards.last!.id
    deck.mark(card: id, endedOn: spot, releasedAt: now)
    _ = deck.tick(at: now + CardDeck.undoWindow)
    return id
  }

  private func ready(on spot: LandingSpot?) -> (CardDeck, Int) {
    var deck = CardDeck()
    let id = open(&deck, on: spot)
    let effects = deck.finished(card: id, reply(tighter), at: 4)
    XCTAssertEqual(effects.last, .landIfStill(card: id))
    return (deck, id)
  }

  private func landed(start: Int = 20, count: Int = 85) -> LandedText {
    LandedText(process: 7, field: 70, start: start, text: tighter, count: count, original: words, wasSelected: false)
  }

  /// A deck whose one card landed by itself at second 4.
  private func landedDeck() -> (CardDeck, Int) {
    var (deck, id) = ready(on: spot())
    _ = deck.stayed(card: id, on: spot(), hands: quiet)
    _ = deck.landedByItself(card: id, undo: landed(), at: 4)
    return (deck, id)
  }

  private func lands(_ effects: [DeckEffect]) -> Bool {
    effects.contains { if case .land = $0 { return true } else { return false } }
  }

  // MARK: The rule

  func testACleanRewriteLandsAtOnceWhereTheTakeEnded() {
    var (deck, id) = ready(on: spot())
    XCTAssertEqual(deck.stayed(card: id, on: spot(), hands: quiet), [.land(card: id, text: tighter)])
    XCTAssertEqual(deck.landKey(), [], "it is on its way: the key must not land it a second time")
    XCTAssertEqual(deck.stayed(card: id, on: spot(), hands: quiet), [], "and it is asked once")
    XCTAssertEqual(deck.landedByItself(card: id, undo: landed(), at: 4.1), [.announce("Landed. Shift plus Control to undo.")])
    let face = CardFace(deck.card(id)!, at: 5)
    XCTAssertEqual(face.title, "Landed")
    XCTAssertEqual(face.footer, .landed(from: "Claude", undo: true))
    XCTAssertFalse(face.attention)
    XCTAssertEqual(deck.card(id)?.open, false, "one line, unless he holds it open")
  }

  /// The planted case and its relatives: one fact is different or missing, and nothing lands.
  func testNothingLandsWhenAFactChangedOrIsMissing() {
    let emptyBox = spot(location: 0, count: 0, around: "")
    let rows: [(String, LandingSpot?, LandingSpot?, HandTimes)] = [
      ("the cursor moved", spot(), spot(location: 5), quiet),
      ("he selected something", spot(), spot(length: 4), quiet),
      ("another field", spot(), spot(field: 71), quiet),
      ("another app", spot(), spot(process: 8), quiet),
      ("he typed and stayed at the end", spot(), spot(location: 23, count: 43), quiet),
      ("he typed further down and came back", spot(), spot(count: 43), quiet),
      ("he typed over a word and came back: same place, same length", spot(), spot(around: "words before, other after"), quiet),
      ("he typed and deleted it again", spot(), spot(), HandTimes(key: 2, click: -100, modifier: 0)),
      ("he clicked a moment ago and the app may not have said so yet", spot(), spot(), HandTimes(key: -100, click: 3.9, modifier: 0)),
      ("he clicked another conversation, whose empty box is the same field to the app", emptyBox, emptyBox, HandTimes(key: -100, click: 1, modifier: 0)),
      ("no focused field now", spot(), nil, quiet),
      ("no place at the end of the take", nil, spot(), quiet),
      ("the app gives no field, the same both times", spot(field: nil), spot(field: nil), quiet),
      ("no insertion point, the same both times", spot(location: nil, length: nil), spot(location: nil, length: nil), quiet),
      ("no length of the selection", spot(length: nil), spot(length: nil), quiet),
      ("no length of the text", spot(count: nil), spot(count: nil), quiet),
      ("no text around the cursor", spot(around: nil), spot(around: nil), quiet),
      ("a cursor behind the end of the text", spot(location: 90), spot(location: 90), quiet),
      ("Undo could not select what landed", spot(canSelect: false), spot(canSelect: false), quiet)
    ]
    for (name, ended, now, hands) in rows {
      var (deck, id) = ready(on: ended)
      XCTAssertEqual(deck.stayed(card: id, on: now, hands: hands), waits, name)
      XCTAssertEqual(CardFace(deck.card(id)!, at: 4).footer, .insert(from: "Claude"), name)
      XCTAssertEqual(deck.landKey(), [.land(card: id, text: tighter)], "\(name): the key still lands it")
    }
  }

  /// Two wrong rules that let the planted cases through, so the table above does test the rule.
  func testARuleThatOnlyLooksAtTheAppOrComparesTwoUnknownsIsWrong() {
    func onlyTheApp(_ ended: LandingSpot, _ now: LandingSpot) -> Bool { ended.target.process == now.target.process }
    XCTAssertTrue(onlyTheApp(spot(), spot(location: 5)))
    XCTAssertFalse(Landing.cursorStayed(from: spot(), releasedAt: 0, to: spot(location: 5), hands: quiet))
    func plainEquality(_ ended: LandingSpot, _ now: LandingSpot) -> Bool { ended == now }
    XCTAssertTrue(plainEquality(spot(field: nil), spot(field: nil)))
    XCTAssertFalse(Landing.cursorStayed(from: spot(field: nil), releasedAt: 0, to: spot(field: nil), hands: quiet))
  }

  func testAnEmptyBoxHeStayedInTakesTheResult() {
    let emptyBox = spot(location: 0, count: 0, around: "")
    var (deck, id) = ready(on: emptyBox)
    // His click into the box came before the take ended.
    let hands = HandTimes(key: -100, click: -2, modifier: 0)
    XCTAssertEqual(deck.stayed(card: id, on: emptyBox, hands: hands), [.land(card: id, text: tighter)])
  }

  func testAnAccentWrittenAnotherWayIsAnotherText() {
    XCTAssertEqual("caf\u{e9}", "cafe\u{301}", "Swift calls these equal")
    XCTAssertFalse(Landing.cursorStayed(from: spot(around: "caf\u{e9}"), releasedAt: 0, to: spot(around: "cafe\u{301}"), hands: quiet))
  }

  func testALossACutLinkAFailedDirectionOrAFailedRunWaitsForTheKey() {
    // Put together here, so no line of the source holds a whole web address.
    let link = "https" + ":" + "/" + "/" + "made-up.example/page"
    let numbers = "The timeout is 1500 milliseconds and the retry count is 3. Sotto, make this tighter."
    let two = "The card stays small. Sotto, make this tighter. Sotto, check what a ticket costs."
    let rows: [(String, String, EngineOutcome)] = [
      ("a lost number", numbers, reply("Timeout: 150 ms, 3 retries.")),
      ("a link the run never saw, taken out of the rewrite", said, reply("Keep file list focus when the preview closes, see \(link) for more.")),
      ("a failed direction", two, reply("Card stays small.", ["done", "failed: needs a login"])),
      ("a failed run", said, .failed(.rateLimited, nil)),
      ("an empty answer", said, .answer("", finish())),
      ("a chat line", said, .answer("I can't do that from here.", finish()))
    ]
    for (name, said, outcome) in rows {
      var deck = CardDeck()
      let id = open(&deck, said: said, on: spot())
      let effects = deck.finished(card: id, outcome, at: 4)
      XCTAssertFalse(effects.contains(.landIfStill(card: id)), name)
      XCTAssertFalse(lands(deck.stayed(card: id, on: spot(), hands: quiet)), "\(name): also when somebody asks")
      XCTAssertEqual(CardDeck.keyCard(of: deck.visible), id, "\(name): the key has it")
    }
  }

  func testAPlainTakeOverASelectionKeepsItsConfirmCard() {
    var deck = CardDeck()
    _ = deck.confirmInsertion(take: "plain", text: "Draft", target: InsertionTarget(process: 7, field: 70, location: 20, length: 5), at: 0)
    let id = deck.cards[0].id
    deck.mark(card: id, endedOn: spot(length: 5), releasedAt: 0)
    XCTAssertFalse(lands(deck.stayed(card: id, on: spot(length: 5), hands: quiet)))
    for second in stride(from: 1.0, through: 599, by: 7) { XCTAssertEqual(deck.tick(at: second), []) }
    XCTAssertEqual(CardFace(deck.card(id)!, at: 2).title, "Replace selection?")
    XCTAssertEqual(deck.landKey(), [.land(card: id, text: "Draft")])
  }

  func testResearchLandsAsAMarkedBlockWithTheText() {
    var deck = CardDeck()
    let id = open(&deck, said: "We should price it like the others. Sotto, what does a Pro plan cost?", on: spot())
    _ = deck.finished(card: id, .answer("<extra n=\"1\" title=\"Pro plan\">\nPro costs 15 dollars a month.\n</extra>\n<direction n=\"1\">done</direction>", finish()), at: 40)
    let kind = deck.card(id)!.extras[0].kind
    XCTAssertEqual(deck.stayed(card: id, on: spot(), hands: quiet), [.land(card: id, text: "We should price it like the others.\n\n[Sotto · \(kind)]\nPro costs 15 dollars a month.")])
  }

  func testNothingLandsInsideTheUndoWindowOrAfterEsc() {
    var deck = CardDeck()
    _ = deck.open(take: "t", transcript: said, split: Directions.split(said), at: 0)
    let id = deck.cards[0].id
    deck.mark(card: id, endedOn: spot(), releasedAt: 0)
    XCTAssertEqual(deck.stayed(card: id, on: spot(), hands: quiet), [])
    _ = deck.escape(at: 1)
    XCTAssertEqual(deck.finished(card: id, reply(tighter), at: 4), [])
    XCTAssertEqual(deck.stayed(card: id, on: spot(), hands: quiet), [])
  }

  func testASelectionIsReplacedOnlyWhenTheCardHoldsIt() {
    func card(holding selected: String?) -> (CardDeck, Int) {
      var deck = CardDeck()
      var split = Directions.split(said)
      split.screen = ScreenContext(selectedText: selected)
      _ = deck.open(take: "t", transcript: said, split: split, at: 0)
      let id = deck.cards[0].id
      deck.mark(card: id, endedOn: spot(length: 9), releasedAt: 0)
      _ = deck.tick(at: 2)
      _ = deck.finished(card: id, reply("Short."), at: 4)
      return (deck, id)
    }
    var (held, id) = card(holding: "A longer sentence that he selected.")
    XCTAssertEqual(held.stayed(card: id, on: spot(length: 9), hands: quiet), [.land(card: id, text: "Short.")])
    // Planted: the app did not give the selection at the take, only that there is one.
    var (unread, other) = card(holding: nil)
    XCTAssertEqual(unread.stayed(card: other, on: spot(length: 9), hands: quiet), waits)
    // A picture in the selection: Undo has only the text and could not bring it back.
    var (picture, third) = card(holding: "The chart shows growth. \u{FFFC} It goes on.")
    XCTAssertEqual(picture.stayed(card: third, on: spot(length: 9), hands: quiet), waits)
    XCTAssertEqual(picture.landKey(), [.land(card: third, text: "Short.")], "the key still replaces it")
  }

  // MARK: Where the take ended

  func testThePlaceIsReadTwiceAndHasToBeTheSame() {
    let numbers = spot(around: nil)
    let silent = LandingSpot(target: InsertionTarget(process: 7, field: nil, location: nil, length: nil), count: nil)
    let rows: [(String, LandingSpot?, LandingSpot?, HandTimes, Bool)] = [
      ("the same twice", numbers, spot(), quiet, true),
      ("the cursor moved while he waited for the words", numbers, spot(location: 5), quiet, false),
      ("a key went down in between", numbers, spot(), HandTimes(key: 10.2, click: 0, modifier: 10), false),
      ("a click that left everything as it was: it may be another conversation", numbers, spot(), HandTimes(key: 0, click: 10.2, modifier: 10), false),
      ("nothing told at the end, then asked once: a Chromium app", silent, spot(), quiet, true),
      ("the same, and he clicked in between", silent, spot(), HandTimes(key: 0, click: 10.2, modifier: 10), false),
      ("the same, and he typed in between", silent, spot(), HandTimes(key: 10.2, click: 0, modifier: 10), false),
      ("the same, and another take began or a card was landed by the key", silent, spot(), HandTimes(key: 0, click: 0, modifier: 11), false),
      ("the same, and the key of a hands-free take came up", silent, spot(), HandTimes(key: 0, click: 0, modifier: 10.2), true),
      ("the same, and another app came in front", silent, spot(process: 8), quiet, false),
      ("the app never tells", silent, silent, quiet, false),
      ("no reading at the end", nil, spot(), quiet, false),
      ("no reading at the card", numbers, nil, quiet, false),
      ("the card's reading has no text", numbers, numbers, quiet, false)
    ]
    for (name, release, card, hands, known) in rows {
      XCTAssertEqual(Landing.placeOfTake(atRelease: release, releasedAt: 10, atCard: card, hands: hands) != nil, known, name)
    }
  }

  // MARK: Two cards

  func testATakeDictatedWhileTheRunWorksMovesTheCursor() {
    var (deck, id) = ready(on: spot())
    // His plain take landed in the same field: 12 characters more, and the cursor after them.
    XCTAssertEqual(deck.stayed(card: id, on: spot(location: 32, count: 52), hands: quiet), waits)
  }

  func testOfTwoCardsFromOnePlaceOnlyTheFirstLands() {
    var deck = CardDeck()
    let first = open(&deck, take: "a", on: spot())
    let second = open(&deck, take: "b", on: spot(), at: 2)
    XCTAssertEqual(deck.finished(card: first, reply(tighter), at: 5).last, .landIfStill(card: first))
    _ = deck.stayed(card: first, on: spot(), hands: quiet)
    // The first is on its way and the field may still show the old place: the second waits.
    XCTAssertEqual(deck.finished(card: second, reply(tighter), at: 5.05).last, waits[0])
    XCTAssertEqual(deck.stayed(card: second, on: spot(), hands: quiet), waits)
    XCTAssertEqual(deck.landKey(), [], "a press now must not write the second into the first")
    XCTAssertNil(deck.keyCard, "and no button says it would")
    _ = deck.landedByItself(card: first, undo: landed(), at: 5.1)
    // The key is the landed card's Undo first, and only that card says so.
    XCTAssertEqual(CardDeck.keyCard(of: deck.visible), first)
    XCTAssertEqual(deck.landKey(), [.undo(card: first, landed())])
    XCTAssertEqual(deck.landKey(), [], "one press, one Undo, and the second card does not land into it")
    XCTAssertNil(deck.keyCard)
    _ = deck.undone(card: first)
    XCTAssertEqual(deck.landKey(), [.land(card: second, text: tighter)])
  }

  func testASecondLandingEndsTheFirstOnesUndo() {
    var (deck, first) = landedDeck()
    let after = spot(location: 65, count: 85)
    let second = open(&deck, take: "b", on: after, at: 5)
    XCTAssertEqual(deck.finished(card: second, reply(tighter), at: 8).last, .landIfStill(card: second))
    XCTAssertEqual(deck.stayed(card: second, on: after, hands: quiet), [.land(card: second, text: tighter)])
    let before = deck.card(first)!
    let mine = landed(start: 65, count: 130)
    XCTAssertEqual(deck.landedByItself(card: second, undo: mine, at: 8.1).first, .closed(before, .landed))
    XCTAssertEqual(deck.cards.map(\.id), [second])
    XCTAssertEqual(deck.landKey(), [.undo(card: second, mine)])
  }

  func testACardLandedByItsButtonEndsAnOlderUndoToo() {
    var (deck, first) = landedDeck()
    let second = open(&deck, take: "b", on: nil, at: 5)
    _ = deck.finished(card: second, reply(tighter), at: 7)
    let old = deck.card(first)!, new = deck.card(second)!
    XCTAssertEqual(deck.landed(card: second), [.closed(old, .landed), .closed(new, .landed)])
  }

  func testACardInTheMenusListDoesNotLand() {
    var deck = CardDeck()
    for index in 0..<4 { _ = open(&deck, take: "t\(index)", on: spot(), at: Double(index)) }
    let last = deck.cards[3].id
    XCTAssertTrue(deck.card(last)!.listed)
    XCTAssertFalse(deck.finished(card: last, reply(tighter), at: 9).contains(.landIfStill(card: last)), "he cannot see it")
  }

  // MARK: Undo

  func testUndoIsOfferedForFifteenSecondsAndThenLetsTheKeyGo() {
    var (deck, first) = landedDeck()
    let second = open(&deck, take: "b", on: nil, at: 4)
    _ = deck.finished(card: second, reply(tighter), at: 6)
    XCTAssertEqual(CardDeck.undoFor, 15)
    XCTAssertEqual(deck.nextDeadline(), 19)
    XCTAssertEqual(deck.tick(at: 18.9), [])
    XCTAssertEqual(CardDeck.keyCard(of: deck.visible), first)
    let card = deck.card(first)!
    XCTAssertEqual(deck.tick(at: 19), [.closed(card, .landed)])
    XCTAssertEqual(deck.landKey(), [.land(card: second, text: tighter)])
  }

  func testUndoPutsBackAndTheCardLeaves() {
    var (deck, id) = landedDeck()
    XCTAssertEqual(deck.landKey(), [.undo(card: id, landed())])
    XCTAssertEqual(deck.tick(at: 60), [], "the card does not leave in the middle of it")
    XCTAssertEqual(deck.drop(card: id), [], "nor by its x")
    let card = deck.card(id)!
    XCTAssertEqual(deck.undone(card: id), [.closed(card, .undone), .notice("Undone · Your words are back"), .announce("Undone. Your words are back.")])
    XCTAssertTrue(deck.cards.isEmpty)
  }

  func testUndoReplacesOnlyWhatSottoLanded() {
    let rows: [(String, LandingSpot?, String?, UndoVerdict)] = [
      ("untouched", spot(location: 65, count: 85), tighter, .putBack),
      ("the cursor went somewhere else in the field", spot(location: 3, count: 85), tighter, .putBack),
      ("he typed after it", spot(location: 70, count: 90), tighter, .changed),
      ("he changed a word in it to one of the same length", spot(location: 65, count: 85), "Keep file list focus when the browser closes.", .changed),
      ("he sent the message and the field is empty", spot(location: 0, count: 0), nil, .changed),
      ("the length is not told", spot(count: nil), tighter, .changed),
      ("the text is not told", spot(location: 65, count: 85), nil, .changed),
      ("another field", spot(field: 71, count: 85), tighter, .elsewhere),
      ("no field", spot(field: nil, count: 85), tighter, .elsewhere),
      ("another app", spot(process: 8, count: 85), tighter, .elsewhere),
      ("nothing in front", nil, tighter, .elsewhere)
    ]
    for (name, now, standing, verdict) in rows { XCTAssertEqual(Landing.undo(landed(), now: now, standing: standing), verdict, name) }
  }

  func testARefusedUndoKeepsTheOfferOnlyWhereItCanStillWork() {
    var (deck, id) = landedDeck()
    let card = deck.card(id)!
    _ = deck.landKey()
    XCTAssertEqual(deck.undoRefused(card: id, .elsewhere).first, .notice("Go back to the text to undo"))
    XCTAssertEqual(deck.landKey(), [.undo(card: id, landed())], "he went back and pressed again")
    XCTAssertEqual(deck.undoRefused(card: id, .changed).prefix(2), [.closed(card, .landed), .notice("Not undone · The text changed")])
    XCTAssertTrue(deck.cards.isEmpty, "the key is free again")
  }

  /// A mail waits on an action card: the press would send it, so nothing here says the key is Undo.
  func testWhileAnActionCardHasTheKeyNoCardHereSaysItIsItsOwn() {
    var (deck, id) = ready(on: spot())
    deck.keyTaken = true
    XCTAssertEqual(deck.stayed(card: id, on: nil, hands: quiet), [.announce("Card ready.")])
    XCTAssertNil(deck.keyCard)
    _ = deck.stayed(card: id, on: spot(), hands: quiet)
    XCTAssertEqual(deck.landedByItself(card: id, undo: landed(), at: 4), [.announce("Landed.")])
    XCTAssertNil(deck.keyCard)
    XCTAssertEqual(CardFace(deck.card(id)!, at: 5).footer, .landed(from: "Claude", undo: true), "the button is there for a click")
    deck.keyTaken = false
    XCTAssertEqual(deck.keyCard, id, "the mail is gone, and the key is Undo")
    deck.keyTaken = true
    XCTAssertEqual(deck.pressUndo(card: id), [.undo(card: id, landed())])
  }

  func testClosingALandedCardIsNoDroppedTake() {
    var (deck, id) = landedDeck()
    let card = deck.card(id)!
    XCTAssertEqual(deck.drop(card: id), [.closed(card, .landed)], "the text is in the field: the row must not say dropped")
  }

  func testALandedCardWithoutUndoDoesNotHoldTheKey() {
    var (deck, id) = ready(on: spot())
    _ = deck.stayed(card: id, on: spot(), hands: quiet)
    _ = deck.landedByItself(card: id, undo: nil, at: 5)
    XCTAssertEqual(CardFace(deck.card(id)!, at: 5).footer, .landed(from: "Claude", undo: false))
    XCTAssertEqual(deck.landKey(), [])
    _ = deck.confirmInsertion(take: "plain", text: "Draft", target: InsertionTarget(process: 7, field: 70, location: 0, length: 5), at: 6)
    XCTAssertEqual(deck.landKey(), [.land(card: deck.cards[1].id, text: "Draft")])
  }

  func testAFieldThatTookNothingLeavesTheCardWaiting() {
    var (deck, id) = ready(on: spot())
    _ = deck.stayed(card: id, on: spot(), hands: quiet)
    XCTAssertEqual(CardFace(deck.card(id)!, at: 4).title, "Landing")
    XCTAssertEqual(deck.didNotLand(card: id), waits)
    XCTAssertEqual(deck.landKey(), [.land(card: id, text: tighter)])
  }

  // MARK: Reading the landing back

  func testTheLandingIsReadBackBeforeItCounts() {
    let field = NSString(string: "words before, words after, and more here")
    let start = spot(location: 14, count: field.length)
    func took(_ text: String, now: NSString, location: Int) -> Took {
      Landing.took(text, from: start, to: spot(location: location, count: now.length), original: "old", wasSelected: false) { at, length in
        at + length <= now.length ? now.substring(with: NSRange(location: at, length: length)) : nil
      }
    }
    func with(_ text: String) -> NSString { field.replacingCharacters(in: NSRange(location: 14, length: 0), with: text) as NSString }
    func stands(_ text: String) -> Took {
      .landed(LandedText(process: 7, field: 70, start: 14, text: text, count: field.length + text.utf16.count, original: "old", wasSelected: false))
    }
    XCTAssertEqual(took("new 🙂 ", now: with("new 🙂 "), location: 21), stands("new 🙂 "))
    XCTAssertEqual(took("new ", now: field, location: 14), .nothing)
    XCTAssertEqual(took("one\n\ntwo", now: with("one two"), location: 21), stands("one two"), "a one-line field")
    XCTAssertEqual(took("new ", now: with("other"), location: 19), .unknown, "something else is there")
    XCTAssertEqual(Landing.took("new ", from: start, to: nil, original: "", wasSelected: false) { _, _ in "new " }, .unknown)
  }

  func testARewriteAsLongAsTheSelectionStillCounts() {
    let before = spot(location: 0, length: 3, count: 3), after = spot(location: 3, count: 3)
    guard case .landed(let text) = Landing.took("new", from: before, to: after, original: "old", wasSelected: true, read: { _, _ in "new" }) else { return XCTFail("it landed") }
    XCTAssertEqual(text.original, "old")
    XCTAssertEqual(Landing.took("new", from: before, to: before, original: "old", wasSelected: true) { _, _ in "old" }, .nothing)
  }

  // MARK: Actions

  /// Nothing that leaves as an action goes without the press, however long it is left alone.
  func testNoActionCardLandsOrRunsByItself() {
    var actions = ActionDeck()
    _ = actions.open(take: "a", ask: AgentAsk(task: "fix the failing test in made-up", rest: ""), projects: [AgentProject(path: "/tmp/made-up")], windowTitle: nil, stamp: 1, at: 0)
    XCTAssertEqual(actions.cards.map(\.state), [.waiting])
    for second in stride(from: 0.0, through: 700, by: 0.5) {
      XCTAssertFalse(actions.tick(at: second).contains { if case .startAgent = $0 { return true } else { return false } })
    }

    for mail in [true, false] {
      var runs = ConnectorDeck()
      _ = runs.open(take: "b", ask: ConnectorAsk(said: "send a mail to pat@example.com that Friday works", rest: "", topic: .mail, needsScreen: false), context: nil, accounts: [.gmail: "me@example.net"], date: Date(timeIntervalSince1970: 1_798_000_000), zone: .gmt, at: 0)
      _ = runs.tick(at: 1.5)
      _ = runs.started(card: 1, at: 1.6)
      _ = runs.event(card: 1, .servers([ActionServerState(name: "claude.ai Gmail", status: "connected", source: "claudeai")]), at: 2)
      let tool = ["mcp", ActionServer.gmail.slug, "send_message"].joined(separator: "__")
      _ = runs.event(card: 1, .started(EngineStart(model: "m", tools: [tool], mcpServers: 1, apiKeySource: "none")), at: 2.1)
      var effects: [ConnectorEffect]
      if mail {
        let input = ActionStream.canonical(["to": ["pat@example.com"], "subject": "Friday", "body": "Friday works."]) ?? "{}"
        effects = runs.event(card: 1, .call(request: "r", toolUse: "t", tool: tool, server: ActionServer.gmail.reported, source: "claudeai", input: input), at: 3)
        guard case .held = runs.cards.first?.state else { return XCTFail("the call waits") }
      } else {
        effects = runs.event(card: 1, .finished(finish("You are free on Thursday.")), at: 3)
        guard case .answer = runs.cards.first?.state else { return XCTFail("the answer waits") }
      }
      for second in stride(from: 3.0, through: 700, by: 0.5) { effects += runs.tick(at: second) }
      XCTAssertFalse(effects.contains { effect in
        switch effect {
        case .land, .allow: return true
        default: return false
        }
      }, mail ? "a mail" : "an answer about his mail")
    }
  }
}
