import XCTest

@testable import SottoCore

final class ActionDeckTests: XCTestCase {
  private let hub = AgentProject(path: "/Users/someone/projects/luka-ai-hub")
  private let app = AgentProject(path: "/Users/someone/projects/MaliRitam")
  private let ask = AgentAsk(task: "fix the failing test in the hub", rest: "")

  private func starts(_ effects: [ActionEffect]) -> [AgentTicket] {
    effects.compactMap { if case .startAgent(let ticket) = $0 { return ticket } else { return nil } }
  }

  private func opened(_ ask: AgentAsk? = nil, projects: [AgentProject]? = nil, window: String? = nil) -> (ActionDeck, [ActionEffect]) {
    var deck = ActionDeck()
    let effects = deck.open(take: "take-1", ask: ask ?? self.ask, projects: projects ?? [hub, app], windowTitle: window, stamp: 0, at: 100)
    return (deck, effects)
  }

  // MARK: No press, no process

  func testOpeningACardStartsNothing() {
    let (deck, effects) = opened()
    XCTAssertEqual(starts(effects), [])
    XCTAssertEqual(deck.cards.map(\.state), [.waiting])
    XCTAssertEqual(deck.cards[0].folder, hub)
    XCTAssertEqual(deck.cards[0].folderFrom, .spoken)
  }

  func testTimeAloneStartsNothing() {
    var (deck, _) = opened()
    var all: [ActionEffect] = []
    for second in stride(from: 100.0, through: 100 + 3600, by: 0.5) { all += deck.tick(at: second) }
    XCTAssertEqual(starts(all), [], "a card nobody pressed never starts a session")
    XCTAssertEqual(deck.cards, [])
    XCTAssertEqual(all.filter { if case .closed(_, .expired) = $0 { return true } else { return false } }.count, 1)
  }

  func testEscAndTheCrossStartNothing() {
    var (deck, _) = opened()
    XCTAssertEqual(starts(deck.escape(at: 101)), [])
    XCTAssertEqual(deck.cards, [])
    var (second, _) = opened()
    XCTAssertEqual(starts(second.drop(card: 1)), [])
    XCTAssertEqual(second.cards, [])
  }

  func testThePressStartsExactlyWhatTheCardShows() {
    var (deck, _) = opened(AgentAsk(task: "fix the failing test in the hub", rest: "It fails since the rename."))
    let card = deck.cards[0]
    let tickets = starts(deck.pressKey(at: 101))
    XCTAssertEqual(tickets.count, 1)
    XCTAssertEqual(tickets[0].prompt, card.prompt)
    XCTAssertEqual(tickets[0].prompt, "Fix the failing test in the hub.\n\nWhat I said with it:\nIt fails since the rename.\n\n" + AgentAsks.rules)
    XCTAssertEqual(tickets[0].folder, "/Users/someone/projects/luka-ai-hub")
    XCTAssertEqual(tickets[0].name, card.name)
    XCTAssertEqual(tickets[0].name, "sotto-fix-failing-test-hub-000")
    XCTAssertEqual(deck.cards.map(\.state), [.starting])
  }

  func testOnePressOneStart() {
    var (deck, _) = opened()
    XCTAssertEqual(starts(deck.pressKey(at: 101)).count, 1)
    XCTAssertEqual(starts(deck.pressKey(at: 102)), [], "the card is on its way: a second press starts nothing")
    XCTAssertEqual(starts(deck.press(card: 1, at: 103)), [])
    XCTAssertEqual(starts(deck.tick(at: 5000)), [])
  }

  func testAPressBeforeTheCardCouldBeReadStartsNothing() {
    var (deck, _) = opened()
    XCTAssertEqual(starts(deck.pressKey(at: 100.3)), [])
    XCTAssertEqual(deck.cards.map(\.state), [.waiting])
    XCTAssertEqual(starts(deck.pressKey(at: 100.7)).count, 1)
  }

  // MARK: The folder

  func testNoClearFolderAsksAndNeverGuesses() {
    var (deck, effects) = opened(AgentAsk(task: "fix the failing test", rest: ""))
    XCTAssertEqual(deck.cards.map(\.state), [.asking])
    XCTAssertNil(deck.cards[0].folder)
    XCTAssertEqual(starts(effects), [])
    XCTAssertEqual(starts(deck.pressKey(at: 105)), [], "the key starts nothing while the card asks")
    XCTAssertEqual(deck.cards.map(\.state), [.asking])

    deck.pick(card: 1, folder: app, at: 106)
    XCTAssertEqual(deck.cards[0].folder, app)
    XCTAssertEqual(deck.cards[0].folderFrom, .picked)
    XCTAssertEqual(deck.cards.map(\.state), [.waiting])
    XCTAssertEqual(starts(deck.pressKey(at: 106.2)), [], "the pick is not the press")
    XCTAssertEqual(starts(deck.pressKey(at: 107)).map(\.folder), ["/Users/someone/projects/MaliRitam"])
  }

  func testAFolderHeNeverPickedInTheMenuCannotBeChosen() {
    var (deck, _) = opened(AgentAsk(task: "fix the failing test", rest: ""))
    deck.pick(card: 1, folder: AgentProject(path: "/"), at: 106)
    XCTAssertEqual(deck.cards.map(\.state), [.asking])
    XCTAssertNil(deck.cards[0].folder)
  }

  func testTheWindowInFrontGivesTheFolderWhenHeNamedNone() {
    let (deck, _) = opened(AgentAsk(task: "fix the failing test", rest: ""), window: "App.swift — luka-ai-hub")
    XCTAssertEqual(deck.cards[0].folder, hub)
    XCTAssertEqual(deck.cards[0].folderFrom, .window)
    XCTAssertEqual(deck.cards.map(\.state), [.waiting])
  }

  func testWithNoProjectsTheCardSaysSoAndThePressDoesNothing() {
    var (deck, _) = opened(projects: [])
    XCTAssertEqual(deck.cards.map(\.state), [.failed(.noProjects)])
    XCTAssertEqual(starts(deck.pressKey(at: 105)), [])
    XCTAssertEqual(starts(deck.press(card: 1, at: 105)), [])
    XCTAssertFalse(deck.hasKey, "it cannot start anything, so the key stays with the text cards")
  }

  // MARK: The keys

  func testTheKeyBelongsToAPendingCard() {
    var (deck, _) = opened()
    XCTAssertTrue(deck.hasKey)
    _ = deck.pressKey(at: 101)
    XCTAssertFalse(deck.hasKey, "a card on its way no longer takes the key")
    XCTAssertFalse(ActionDeck().hasKey)
  }

  func testTheOldestCardGetsTheKey() {
    var (deck, _) = opened()
    _ = deck.open(take: "take-2", ask: AgentAsk(task: "bump the version in Mali Ritam", rest: ""), projects: [hub, app], windowTitle: nil, stamp: 1, at: 110)
    XCTAssertEqual(starts(deck.pressKey(at: 111)).map(\.card), [1])
    XCTAssertEqual(starts(deck.pressKey(at: 112)).map(\.card), [2])
  }

  func testAPressRightAfterAnotherCardShowedOrStartedDoesNothing() {
    var (deck, _) = opened()
    _ = deck.open(take: "take-2", ask: AgentAsk(task: "bump the version in Mali Ritam", rest: ""), projects: [hub, app], windowTitle: nil, stamp: 1, at: 110)
    XCTAssertEqual(deck.pressKey(at: 110.3), [], "the new card has not been read, so the key starts nothing, not even the old card")
    XCTAssertEqual(starts(deck.pressKey(at: 111)).map(\.card), [1])
    XCTAssertEqual(deck.pressKey(at: 111.2), [], "a second press right after the first does not start the next card")
    XCTAssertEqual(starts(deck.pressKey(at: 112)).map(\.card), [2])
  }

  func testOnlyOneCardSaysTheKeyIsItsOwn() {
    var (deck, _) = opened()
    _ = deck.open(take: "take-2", ask: AgentAsk(task: "bump the version in Mali Ritam", rest: ""), projects: [hub, app], windowTitle: nil, stamp: 1, at: 110)
    XCTAssertEqual(deck.keyCard, 1)
    XCTAssertEqual(deck.escapeCard(at: 111), 2)
    let faces = deck.cards.map { ActionFace($0, at: 111, key: "Left Control", home: "/Users/test", keyed: deck.keyCard == $0.id, escapes: deck.escapeCard(at: 111) == $0.id) }
    XCTAssertEqual(faces.map(\.keys), ["Shift + Left Control starts it", "Esc drops it"])
  }

  func testACardThatCannotStartLeavesTheKeyToTheTextCards() {
    var asking = ActionDeck()
    _ = asking.open(take: "t", ask: AgentAsk(task: "fix the failing test", rest: ""), projects: [hub, app], windowTitle: nil, stamp: 1, at: 100)
    XCTAssertEqual(asking.cards.first?.state, .asking)
    XCTAssertFalse(asking.hasKey)
    var empty = ActionDeck()
    _ = empty.open(take: "t", ask: AgentAsk(task: "fix the failing test", rest: ""), projects: [], windowTitle: nil, stamp: 1, at: 100)
    XCTAssertFalse(empty.hasKey)
  }

  func testAFolderNamedInTheRestOfTheTakeCounts() {
    var deck = ActionDeck()
    _ = deck.open(take: "t", ask: AgentAsk(task: "fix the failing test", rest: "The one in Mali Ritam."), projects: [hub, app], windowTitle: "luka-ai-hub", stamp: 1, at: 100)
    XCTAssertEqual(deck.cards.first?.folder, app, "what he said wins over the window")
    var two = ActionDeck()
    _ = two.open(take: "t", ask: AgentAsk(task: "fix the failing test in the hub", rest: "The one in Mali Ritam."), projects: [hub, app], windowTitle: nil, stamp: 1, at: 100)
    XCTAssertEqual(two.cards.first?.state, .asking, "two folders in one take: the card asks")
  }

  func testEscIsTheCardsKeyForAWhileOnly() {
    var (deck, _) = opened()
    XCTAssertEqual(deck.escapeCard(at: 114.9), 1)
    XCTAssertNil(deck.escapeCard(at: 115))
    XCTAssertEqual(deck.escape(at: 115), [], "after that, Esc belongs to the app in front")
    XCTAssertEqual(deck.cards.count, 1)
    let card = deck.cards[0]
    XCTAssertEqual(deck.escape(at: 114).first, .closed(card, .dropped))
    XCTAssertEqual(deck.cards, [])
  }

  func testEscDropsTheNewestCardFirst() {
    var (deck, _) = opened()
    _ = deck.open(take: "take-2", ask: ask, projects: [hub, app], windowTitle: nil, stamp: 1, at: 105)
    _ = deck.escape(at: 106)
    XCTAssertEqual(deck.cards.map(\.id), [1])
  }

  func testEscDoesNotStopAStartThatIsOnItsWay() {
    var (deck, _) = opened()
    _ = deck.pressKey(at: 101)
    XCTAssertEqual(deck.escape(at: 102), [])
    XCTAssertEqual(deck.drop(card: 1), [])
    XCTAssertEqual(deck.cards.map(\.state), [.starting])
  }

  // MARK: What became of a start

  func testAStartedCardLeaves() {
    var (deck, _) = opened()
    _ = deck.pressKey(at: 101)
    let card = deck.cards[0]
    XCTAssertEqual(deck.started(card: 1).first, .closed(card, .started))
    XCTAssertEqual(deck.cards, [])
    XCTAssertEqual(deck.started(card: 1), [], "an answer for a card that is gone changes nothing")
  }

  func testAFailedStartStaysAndIsTriedAgainOnlyByAPress() {
    var (deck, _) = opened()
    _ = deck.pressKey(at: 101)
    XCTAssertEqual(starts(deck.startFailed(card: 1, .notTrusted, at: 102)), [])
    XCTAssertEqual(deck.cards.map(\.state), [.failed(.notTrusted)])
    var later: [ActionEffect] = []
    for second in stride(from: 102.0, through: 400, by: 1) { later += deck.tick(at: second) }
    XCTAssertEqual(starts(later), [], "nothing is tried again by itself")
    XCTAssertEqual(starts(deck.pressKey(at: 401)).count, 1)
  }

  func testAnAnswerNobodyAskedForChangesNothing() {
    var (deck, _) = opened()
    XCTAssertEqual(deck.started(card: 1), [], "the card was never pressed")
    XCTAssertEqual(deck.startFailed(card: 1, .unclear, at: 101), [])
    XCTAssertEqual(deck.cards.map(\.state), [.waiting])
  }

  // MARK: The face

  func testTheFaceSaysWhatTheKeysDo() {
    var (deck, _) = opened()
    var face = ActionFace(deck.cards[0], at: 101, key: "Left Control", home: "/Users/someone")
    XCTAssertEqual(face.title, "Start a Claude session?")
    XCTAssertEqual(face.folder, "~/projects/luka-ai-hub")
    XCTAssertEqual(face.folderNote, "you said so")
    XCTAssertEqual(face.keys, "Shift + Left Control starts it · Esc drops it")
    XCTAssertTrue(face.canPress)
    XCTAssertFalse(face.attention)

    face = ActionFace(deck.cards[0], at: 120, key: "Left Control", home: "/Users/someone")
    XCTAssertEqual(face.keys, "Shift + Left Control starts it", "Esc is no longer the card's key")

    _ = deck.pressKey(at: 121)
    face = ActionFace(deck.cards[0], at: 121, key: "Left Control", home: "/Users/someone")
    XCTAssertEqual(face.title, "Starting the session")
    XCTAssertTrue(face.busy)
    XCTAssertFalse(face.canPress)
    XCTAssertNil(face.keys)

    _ = deck.startFailed(card: 1, .notTrusted, at: 122)
    face = ActionFace(deck.cards[0], at: 123, key: "Left Control", home: "/Users/someone")
    XCTAssertEqual(face.title, "Open this folder in Claude once")
    XCTAssertTrue(face.attention)
    XCTAssertEqual(face.keys, "Shift + Left Control tries again · Esc drops it")
  }

  func testAnAskingFaceOffersNoStart() {
    let (deck, _) = opened(AgentAsk(task: "fix the failing test", rest: ""))
    let face = ActionFace(deck.cards[0], at: 101, key: "Left Control", home: "/Users/someone")
    XCTAssertEqual(face.title, "Which project?")
    XCTAssertFalse(face.canPress)
    XCTAssertNil(face.folder)
    XCTAssertEqual(face.keys, "Esc drops it")
  }

  func testEveryFailureHasAFixedWordForTheLog() {
    let all: [ActionFailure] = [.noProjects, .noProfile, .noCLI, .paidKey, .notSignedIn, .notTrusted, .noFolder, .unclear]
    XCTAssertEqual(Set(all.map(\.word)).count, all.count)
    for failure in all { XCTAssertFalse(failure.title.isEmpty) }
  }

  // MARK: Sessions that start by themselves (the switch in the menu)

  private func auto(_ ask: AgentAsk? = nil, projects: [AgentProject]? = nil, window: String? = nil) -> (ActionDeck, [ActionEffect]) {
    var deck = ActionDeck()
    let effects = deck.open(take: "take-1", ask: ask ?? self.ask, projects: projects ?? [hub, app], windowTitle: window, stamp: 0, starts: .auto, at: 100)
    return (deck, effects)
  }

  func testTheDefaultIsThePress() {
    var deck = ActionDeck()
    _ = deck.open(take: "take-1", ask: ask, projects: [hub, app], windowTitle: nil, stamp: 0, at: 100)
    XCTAssertEqual(deck.cards[0].starts, .press)
    XCTAssertNil(ActionFace(deck.cards[0], at: 101, key: "Left Control", home: "/Users/someone").undoLeft)
  }

  func testACardOpenedToStartByItselfStartsWhenItsWindowHasPassed() {
    var (deck, effects) = auto()
    XCTAssertEqual(starts(effects), [], "opening starts nothing, in either way")
    XCTAssertEqual(starts(deck.tick(at: 100 + ActionDeck.autoWindow - 0.01)), [], "not before the window has passed")
    let fired = deck.tick(at: 100 + ActionDeck.autoWindow)
    XCTAssertEqual(starts(fired).map(\.folder), [hub.path])
    XCTAssertEqual(starts(fired).map(\.prompt), [deck.cards[0].prompt])
    XCTAssertEqual(deck.cards.map(\.state), [.starting])
    XCTAssertEqual(starts(deck.tick(at: 200)), [], "once, never twice")
    XCTAssertEqual(starts(deck.pressKey(at: 200)), [])
  }

  func testEscInTheWindowDropsItAndNothingStarts() {
    var (deck, _) = auto()
    let dropped = deck.escape(at: 101)
    XCTAssertTrue(dropped.contains { if case .closed(_, .dropped) = $0 { return true } else { return false } })
    var all: [ActionEffect] = []
    for second in stride(from: 101.0, through: 200, by: 0.5) { all += deck.tick(at: second) }
    XCTAssertEqual(starts(all), [])
    var (crossed, _) = auto()
    _ = crossed.drop(card: 1)
    XCTAssertEqual(starts(crossed.tick(at: 200)), [])
  }

  func testThePressStartsItSoonerButNotTwice() {
    var (deck, _) = auto()
    XCTAssertEqual(starts(deck.pressKey(at: 100.3)), [], "too soon to have been read")
    XCTAssertEqual(starts(deck.pressKey(at: 101)).count, 1)
    XCTAssertEqual(starts(deck.tick(at: 100 + ActionDeck.autoWindow)), [], "the window finds it already on its way")
  }

  func testACardThatAsksForAFolderNeverStartsByItself() {
    var (deck, _) = auto(AgentAsk(task: "fix the failing test", rest: ""))
    XCTAssertEqual(deck.cards.map(\.state), [.asking])
    var all: [ActionEffect] = []
    for second in stride(from: 100.0, through: 400, by: 0.5) { all += deck.tick(at: second) }
    XCTAssertEqual(starts(all), [], "never guess a folder: it waits for his pick")
    // His pick gives it a folder and a fresh window.
    deck.pick(card: 1, folder: app, at: 400)
    XCTAssertEqual(starts(deck.tick(at: 400 + ActionDeck.autoWindow - 0.01)), [])
    XCTAssertEqual(starts(deck.tick(at: 400 + ActionDeck.autoWindow)).map(\.folder), [app.path])
  }

  func testWithNoProjectNothingStarts() {
    var (deck, _) = auto(projects: [])
    XCTAssertEqual(starts(deck.tick(at: 500)), [])
  }

  func testAFailedStartIsNotTriedAgainByItself() {
    var (deck, _) = auto()
    _ = deck.tick(at: 100 + ActionDeck.autoWindow)
    _ = deck.startFailed(card: 1, .notTrusted, at: 104)
    var all: [ActionEffect] = []
    for second in stride(from: 104.0, through: 400, by: 0.5) { all += deck.tick(at: second) }
    XCTAssertEqual(starts(all), [], "after a failure only the press tries again")
    XCTAssertEqual(starts(deck.press(card: 1, at: 401)).count, 1)
  }

  func testACardOpenedForThePressIsNotChangedByALaterOne() {
    var deck = ActionDeck()
    _ = deck.open(take: "take-1", ask: ask, projects: [hub, app], windowTitle: nil, stamp: 0, at: 100)
    _ = deck.open(take: "take-2", ask: AgentAsk(task: "bump the version in Mali Ritam", rest: ""), projects: [hub, app], windowTitle: nil, stamp: 1, starts: .auto, at: 100)
    let fired = deck.tick(at: 100 + ActionDeck.autoWindow)
    XCTAssertEqual(starts(fired).map(\.folder), [app.path], "only the card that was opened to start by itself")
    XCTAssertEqual(deck.cards.map(\.state), [.waiting, .starting])
  }

  func testTheFaceOfACardThatStartsByItself() {
    let (deck, effects) = auto()
    XCTAssertEqual(effects, [.announce("Sotto starts a Claude session in luka-ai-hub in three seconds. Escape drops it.")])
    let face = ActionFace(deck.cards[0], at: 101.5, key: "Left Control", home: "/Users/someone")
    XCTAssertEqual(face.title, "Starting a Claude session")
    XCTAssertEqual(face.keys, "Starts by itself · Esc drops it")
    XCTAssertEqual(face.undoLeft ?? 0, 0.5, accuracy: 0.001)
    XCTAssertTrue(face.canPress)
    XCTAssertEqual(deck.nextDeadline(), 100 + ActionDeck.autoWindow)
  }
}
