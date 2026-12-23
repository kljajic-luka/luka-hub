import Foundation

/// The right to start one engine run.
///
/// Only the deck can make one, and it makes one only for a take that holds a direction, after
/// the undo window has passed without Esc. The engine client takes nothing else. So a plain
/// take, or a take Luka kept local, cannot reach the engine: there is no ticket to hand over
/// (the plan, "Privacy, enforced in code").
public struct RunTicket: Equatable {
  public let card: Int
  /// The message for the engine, with secrets already masked.
  public let prompt: String
  public let systemPrompt: String
  public let tools: EngineTools

  init(card: Int, prompt: String, systemPrompt: String, tools: EngineTools) {
    self.card = card
    self.prompt = prompt
    self.systemPrompt = systemPrompt
    self.tools = tools
  }
}

public enum CardState: String, Equatable {
  /// The undo window: the text is on this Mac and nothing has been sent.
  case heard
  case working
  /// An answer came back. Some directions may still have failed.
  case ready
  /// No usable answer. His own words can still land.
  case failed
  /// Landing was tried and no text field took it. The text is kept.
  case nowhere
  /// It landed by itself. The card stays a moment to offer Undo.
  case landed
}

/// Why a card has no answer.
public enum CardFailure: Equatable {
  case engine(EngineFailure)
  /// No settings folder was chosen for the CLI, so Sotto does not know which login to use.
  case noProfile
  case noCLI
  case badSetting
  /// The run reported tools it was not given, so it was stopped at its first line.
  case wrongTools
  /// The run reported an API key as its sign-in. Sotto runs on the Claude login only, so
  /// nothing is ever billed by the token.
  case paidKey

  public var title: String {
    switch self {
    case .noProfile: return "Choose a Claude profile"
    case .noCLI: return "Claude Code was not found"
    case .badSetting: return "Check Sotto's engine settings"
    case .wrongTools: return "The run had tools it should not have"
    case .paidKey: return "This Claude profile uses an API key"
    case .engine(.notSignedIn): return "Claude is not signed in"
    case .engine(.rateLimited): return "Claude is at its limit"
    case .engine(.api): return "Claude answered with an error"
    case .engine(.stoppedEarly): return "The run stopped early"
    case .engine(.emptyAnswer): return "Nothing came back"
    case .engine(.toolDenied): return "A step was not allowed"
    }
  }
}

/// The real step of a run, from the engine's own events.
public enum RunStep: Equatable {
  case sent
  case searching
  /// How many pages the run has opened so far, this one included.
  case reading(Int)
  case writing

  public var label: String {
    switch self {
    case .sent: return "Sent to Claude"
    case .searching: return "Searching"
    case .reading(let pages): return pages > 1 ? "Reading \(pages) pages" : "Reading a page"
    case .writing: return "Writing"
    }
  }

  /// A step only a look-up or research direction has.
  public var isWeb: Bool {
    switch self {
    case .searching, .reading: return true
    case .sent, .writing: return false
    }
  }

  /// One word, for a direction's row.
  public var word: String {
    switch self {
    case .sent: return "Sent"
    case .searching: return "Searching"
    case .reading: return "Reading"
    case .writing: return "Writing"
    }
  }
}

/// What a look-up or research direction found. It lands as a marked block under his words.
public struct CardExtra: Equatable {
  /// The direction it answers, counted from 1.
  public let direction: Int
  /// "Research" or "Look up".
  public let kind: String
  public let title: String
  /// The answer with its sources, after the source guard.
  public let text: String
  /// Different addresses in it, each one a page the run saw.
  public let sources: Int
  /// Folded by default: the card shows the title and the number of sources.
  public internal(set) var open = false

  /// The block as it lands.
  public var block: String { "[Sotto · \(kind)]\n\(text)" }
}

/// How a card left the deck, for the take's log line.
public enum CardEnd: String, Equatable {
  case landed
  /// It landed by itself, and Undo put back what was there.
  case undone
  /// Esc inside the undo window: landed as a plain take, nothing sent.
  case keptLocal
  case dropped
  /// Ready for ten minutes and not landed: it moved to the menu's list.
  case folded
}

/// Only range metadata, never selected words. A missing range needs confirmation too.
public struct InsertionTarget: Equatable, Sendable {
  public let process: Int32
  public let field: UInt?
  public let location: Int?
  public let length: Int?

  public init(process: Int32, field: UInt?, location: Int?, length: Int?) {
    self.process = process
    self.field = field
    self.location = location
    self.length = length
  }

  public var needsConfirmation: Bool { length != 0 }
}

public struct Card: Equatable, Identifiable {
  public internal(set) var confirmation: InsertionTarget? = nil
  public let id: Int
  /// The take's id in the store.
  public let take: String
  /// Everything Luka said, directions included: what lands when he keeps the take local.
  public let transcript: String
  public internal(set) var screen: ScreenContext? = nil
  /// His words with the directions taken out.
  public let text: String
  public let directions: [Direction]

  public internal(set) var state: CardState = .heard
  public internal(set) var openedAt: TimeInterval
  public internal(set) var sentAt: TimeInterval?
  public internal(set) var settledAt: TimeInterval?
  public internal(set) var step: RunStep = .sent
  /// The engine's version of the text, as it came back.
  public internal(set) var rewrite: String?
  /// What the rewrite lost, by the guard's count. Shown as a chip with restore.
  public internal(set) var losses: [GuardLoss] = []
  /// Hidden values (masked secrets) of his text that the answer left out.
  public internal(set) var hiddenLost = 0
  public internal(set) var outcomes: [DirectionOutcome] = []
  public internal(set) var failure: CardFailure?
  public internal(set) var finish: EngineFinish?
  /// The tools of the run: none for a rewrite, the two reading tools for a look-up or research.
  public internal(set) var tools: EngineTools = .none
  /// Runs started for this card. Two when a run without tools said it needs the web.
  public internal(set) var runs = 0
  /// A run that ended by asking for the web. Its time and tokens still count.
  public internal(set) var earlier: EngineFinish?
  public internal(set) var searches = 0
  public internal(set) var pages = 0
  public internal(set) var extras: [CardExtra] = []
  /// Links the source guard took out of the blocks and the text because the run never saw
  /// those pages. One address counts once, wherever it stood.
  public var linksRemoved: Int { taken.count }
  var taken: Set<String> = []
  /// Directions a first run without tools said it needs the web for, counted from 0. On the
  /// second run these are questions, whatever the word list made of them.
  var askedForTheWeb: Set<Int> = []
  public internal(set) var useOriginal = false
  /// Open shows the text and the rows. Closed is the small card.
  public internal(set) var open = true
  /// Luka opened it by hand, so it does not get small by itself.
  public internal(set) var heldOpen = false
  /// Over the three that show: it waits in the menu's list and runs there.
  public internal(set) var listed = false
  /// Where the cursor was when the take ended, and when that was. Nil when the app in front
  /// could not tell: the card then waits for the key.
  public internal(set) var ended: LandingSpot?
  public internal(set) var releasedAt: TimeInterval?
  /// Sotto is writing for this card right now: a landing by itself, or its Undo. The key and
  /// the buttons do nothing until the app has answered.
  public internal(set) var moving = false
  public internal(set) var landedAt: TimeInterval?
  /// What Undo replaces. Nil when the landing could not be read back.
  public internal(set) var undo: LandedText?
  var secrets: [String] = []
  var textPlaceholders: [Int] = []
  /// The run's searches and page reads, for the source guard.
  var web: [EngineEvent] = []

  /// Milliseconds and tokens over every run of this card.
  /// Nil when no run ended with a result line. A first run that asked for the web still
  /// counts when the second one was cut off.
  public var runMs: Int? { results.isEmpty ? nil : results.reduce(0) { $0 + $1.durationMs } }
  public var inputTokens: Int? {
    results.isEmpty ? nil : results.reduce(0) { $0 + $1.usage.inputTokens + $1.usage.cacheReadTokens + $1.usage.cacheCreationTokens }
  }
  public var outputTokens: Int? { results.isEmpty ? nil : results.reduce(0) { $0 + $1.usage.outputTokens } }
  private var results: [EngineFinish] { [earlier, finish].compactMap { $0 } }

  public var failedDirections: Int { outcomes.filter { !$0.done }.count }

  /// Everything he said in the take: his words and what he asked for. An address in either
  /// is his own.
  var said: String { ([text] + directions.map(\.said)).joined(separator: "\n") }

  /// Whether a direction asks for something to be found. It may also shape the text ("make
  /// this tighter and look up the price"): then it is both.
  func asksToFind(_ at: Int) -> Bool {
    directions.indices.contains(at) && (Directions.needsWeb(directions[at].said) || askedForTheWeb.contains(at))
  }

  /// Whether a direction is a question and nothing else: it asks for something to be found
  /// and shapes nothing.
  func isQuestion(_ at: Int) -> Bool {
    asksToFind(at) && !Directions.shapes(directions[at].said)
  }

  /// A rewrite exists and differs from his words.
  public var hasRewrite: Bool {
    guard let rewrite else { return false }
    return !rewrite.isEmpty && rewrite != text
  }

  /// The card needs Luka: a failure, a failed direction or a loss the guard could not repair.
  public var needsAttention: Bool {
    state == .failed || state == .nowhere || (state == .ready && (failedDirections > 0 || lostCount > 0 && !useOriginal))
  }

  public var lostCount: Int { losses.count + hiddenLost }

  /// What Shift plus the key lands: the rewrite, or his own words when he chose them, when
  /// nothing came back, or before an answer exists.
  ///
  /// What a look-up or research found follows as marked blocks, a blank line apart. A failed
  /// direction adds nothing.
  public var landingText: String {
    let settled = state == .ready || state == .nowhere
    var base = text
    if settled, hasRewrite, !useOriginal, let rewrite { base = rewrite }
    guard settled, !extras.isEmpty else { return base }
    return ([base] + extras.map(\.block)).filter { !$0.isEmpty }.joined(separator: "\n\n")
  }

  /// What the menu's list keeps when the card goes without landing. It is what would land,
  /// with one exception: a rewrite the guard flagged is shown on the card with its warning,
  /// and the list has no warning to show. There his own words stand in, and what a look-up or
  /// research found still follows.
  public var keptText: String {
    if screen?.selectedText != nil && (!landsFromEngine || lostCount > 0) { return "" }
    guard state == .ready || state == .nowhere, hasRewrite, !useOriginal, lostCount > 0 else { return landingText }
    return ([text] + extras.map(\.block)).filter { !$0.isEmpty }.joined(separator: "\n\n")
  }

  /// Something of the engine's is in what lands.
  public var landsFromEngine: Bool {
    (state == .ready || state == .nowhere) && (hasRewrite && !useOriginal || !extras.isEmpty)
  }

  /// Ready, failed or kept after "nowhere to type": the key can land it.
  public var canLand: Bool {
    (state == .ready || state == .failed || state == .nowhere) && !moving && !landingText.isEmpty
  }

  /// Something came back, so the card shows it.
  public var isSettled: Bool { state == .ready || state == .nowhere || state == .landed }

  /// What came back is whole and answers a direction, so it may land with no press. A failed
  /// direction, a loss, a link that was taken out, a failed run and plain words over a selection
  /// never do: a landed card is one line, and what it has to say about them would go unread.
  public var isClean: Bool {
    state == .ready && confirmation == nil && !directions.isEmpty && failure == nil && !needsAttention && linksRemoved == 0 && !useOriginal && canLand
  }
}

public enum DeckEffect: Equatable {
  case start(RunTicket)
  /// The card was dropped while its run was going: stop the process.
  case stop(card: Int)
  /// Land `text` at the cursor. The app answers with `landed` or `nowhereToType`.
  case land(card: Int, text: String)
  /// The result is clean. The app reads where the cursor is and answers with `stayed`.
  case landIfStill(card: Int)
  /// Put back what was there. The app answers with `undone` or `undoRefused`.
  case undo(card: Int, LandedText)
  /// Land the whole take as a plain take. Nothing was sent.
  case landPlain(Card)
  /// The run of this card ended, with or without an answer: write its numbers to the log.
  case settled(Card)
  /// The card left the deck.
  case closed(Card, CardEnd)
  /// Said once, for VoiceOver.
  case announce(String)
  /// A short line at the edge of the display.
  case notice(String)
}

/// Every card that is waiting, and the rules for what happens to them over time.
///
/// Pure: the app feeds it the clock, the key and the engine's events, and does what the
/// returned effects say.
public struct CardDeck {
  /// Esc inside this window keeps the take on the Mac.
  public static let undoWindow: TimeInterval = 1.5
  /// A run shows no step of its own before this.
  public static let quietStart: TimeInterval = 0.4
  /// A working card gets small after this.
  public static let compactAfter: TimeInterval = 2.3
  /// Elapsed time shows from here.
  public static let elapsedFrom: TimeInterval = 10
  /// A ready card moves to the menu's list after this.
  public static let foldAfter: TimeInterval = 600
  /// A card that landed by itself offers Undo for this long, and has the key for as long. Then
  /// it leaves, and the key lands ready cards again. The same time Esc belongs to an action card.
  public static let undoFor: TimeInterval = 15
  public static let shown = 3

  /// Oldest first.
  public private(set) var cards: [Card] = []
  private var nextID = 1

  public init() {}

  public func card(_ id: Int) -> Card? { cards.first { $0.id == id } }

  /// The cards on screen, top to bottom: a card in its undo window always shows, so Esc can
  /// never apply to something Luka cannot see.
  public var visible: [Card] {
    let undo = cards.filter { $0.state == .heard }
    let rest = cards.filter { $0.state != .heard && !$0.listed }
    return Array((undo + rest).prefix(Self.shown))
  }

  /// The cards that wait in the menu's list.
  public var waiting: [Card] {
    let showing = Set(visible.map(\.id))
    return cards.filter { !showing.contains($0.id) }
  }

  // MARK: A new take

  /// Opens a card for a take that holds a direction. A plain take gets no card, whoever asks.
  public mutating func open(take: String, transcript: String, split: TakeSplit, at now: TimeInterval) -> [DeckEffect] {
    guard !split.isPlain else { return [] }
    var card = Card(id: nextID, take: take, transcript: transcript, text: split.screen?.selectedText ?? split.text, directions: split.directions, openedAt: now)
    card.screen = split.screen
    nextID += 1
    cards.append(card)
    let count = split.directions.count
    return [.announce("Sotto heard \(count) direction\(count == 1 ? "" : "s"). Escape to keep on this Mac.")]
  }

  /// Plain dictation over a selection starts ready and can never enter the
  /// heard-to-working transition that issues a ticket.
  public mutating func confirmInsertion(take: String, text: String, target: InsertionTarget, at now: TimeInterval) -> [DeckEffect] {
    guard target.needsConfirmation, !text.isEmpty else { return [] }
    var card = Card(id: nextID, take: take, transcript: text, text: text, directions: [], openedAt: now)
    nextID += 1
    card.confirmation = target
    card.state = .ready
    card.settledAt = now
    card.listed = cards.filter { !$0.listed }.count >= Self.shown
    cards.append(card)
    return [.announce("Dictation kept on this Mac. Confirm before replacing text.")]
  }

  // MARK: Time

  public func nextDeadline() -> TimeInterval? {
    var deadlines: [TimeInterval] = []
    for card in cards {
      switch card.state {
      case .heard: deadlines.append(card.openedAt + Self.undoWindow)
      case .working:
        guard let sentAt = card.sentAt else { continue }
        if card.open, !card.heldOpen { deadlines.append(sentAt + Self.compactAfter) }
      case .ready:
        if let settledAt = card.settledAt { deadlines.append(settledAt + Self.foldAfter) }
      case .failed:
        if Self.folds(card), let settledAt = card.settledAt { deadlines.append(settledAt + Self.foldAfter) }
      case .landed:
        if let landedAt = card.landedAt, !card.moving { deadlines.append(landedAt + Self.undoFor) }
      case .nowhere: break
      }
    }
    return deadlines.min()
  }

  public mutating func tick(at now: TimeInterval) -> [DeckEffect] {
    var effects: [DeckEffect] = []
    for index in cards.indices {
      var card = cards[index]
      switch card.state {
      case .heard where now >= card.openedAt + Self.undoWindow:
        // The window passed without Esc. Only now is anything built to be sent.
        let built = Self.message(for: card)
        card.secrets = built.secrets
        card.textPlaceholders = built.inText
        card.state = .working
        card.sentAt = now
        // Code picks the tools from the directions' own words: reading the web for a look-up
        // or research, nothing at all for a rewrite.
        card.tools = card.directions.contains(where: \.needsWeb) ? .web : .none
        card.runs = 1
        card.listed = cards.filter({ $0.state != .heard && !$0.listed }).count >= Self.shown
        cards[index] = card
        effects.append(.start(RunTicket(card: card.id, prompt: built.prompt, systemPrompt: SottoPrompt.system, tools: card.tools)))
        effects.append(.announce("Text sent to Claude"))
        if card.listed { effects.append(.notice("Fourth card · In Recent")) }
      case .working where card.open && !card.heldOpen && now >= (card.sentAt ?? now) + Self.compactAfter:
        card.open = false
        cards[index] = card
      default: break
      }
    }
    effects += closeLanded { !$0.moving && now >= ($0.landedAt ?? now) + Self.undoFor }
    for card in cards where Self.folds(card) && now >= (card.settledAt ?? now) + Self.foldAfter {
      effects.append(.closed(card, .folded))
      effects.append(.announce("Card saved in Recent takes"))
    }
    cards.removeAll { Self.folds($0) && now >= ($0.settledAt ?? now) + Self.foldAfter }
    promote()
    return effects
  }

  /// A ready card folds into the menu's list. So does a failed one that holds nothing to land:
  /// it has no button and no key, and would keep one of the three places until the × is clicked.
  /// A failed card with his words on it stays until he lands or drops it.
  static func folds(_ card: Card) -> Bool {
    card.state == .ready || (card.state == .failed && !card.canLand)
  }

  // MARK: Esc and the buttons

  /// Esc. Every card inside its undo window lands as a plain take and nothing is sent.
  /// An empty answer means Esc was not Sotto's: the app in front gets it.
  public mutating func escape(at now: TimeInterval) -> [DeckEffect] {
    if !cards.contains(where: { $0.state == .heard }), let local = visible.last(where: { $0.confirmation != nil }) {
      return drop(card: local.id)
    }
    let kept = cards.filter { $0.state == .heard }
    cards.removeAll { $0.state == .heard }
    return kept.flatMap { [DeckEffect.landPlain($0), .closed($0, .keptLocal)] }
  }

  /// "Esc · Keep local" on one card.
  public mutating func keepLocal(card id: Int) -> [DeckEffect] {
    guard let card = card(id), card.state == .heard else { return [] }
    cards.removeAll { $0.id == id }
    return [.landPlain(card), .closed(card, .keptLocal)]
  }

  /// The × on a card. The take stays in the store.
  public mutating func drop(card id: Int) -> [DeckEffect] {
    guard let card = card(id), !card.moving else { return [] }
    // The text is in the field already: the × only takes the card away.
    if card.state == .landed { return closeLanded { $0.id == id } }
    cards.removeAll { $0.id == id }
    promote()
    var effects: [DeckEffect] = []
    if card.state == .working { effects.append(.stop(card: id)) }
    effects += [.closed(card, .dropped), .notice("Card dropped · In Recent"), .announce("Card dropped. In Recent takes.")]
    return effects
  }

  public mutating func toggleOriginal(card id: Int) {
    change(id) { if !$0.moving, $0.state != .landed { $0.useOriginal.toggle() } }
  }

  /// A click on a folded block's title shows it, and the card stays open for reading.
  public mutating func toggleExtra(card id: Int, direction: Int) {
    change(id) { card in
      guard let index = card.extras.firstIndex(where: { $0.direction == direction }) else { return }
      card.extras[index].open.toggle()
      if card.extras[index].open {
        card.open = true
        card.heldOpen = true
      }
    }
  }

  public mutating func toggleOpen(card id: Int) {
    change(id) {
      $0.open.toggle()
      $0.heldOpen = $0.open
    }
  }

  /// Luka moved to another app: working and ready cards get small and stay out of the way.
  public mutating func appChanged() {
    for index in cards.indices where cards[index].state != .heard && cards[index].state != .nowhere && !cards[index].heldOpen {
      cards[index].open = false
    }
  }

  /// A card from the menu's list comes back to the front, open.
  public mutating func show(card id: Int) {
    guard let index = cards.firstIndex(where: { $0.id == id }) else { return }
    if cards[index].listed, let last = cards.lastIndex(where: { !$0.listed && $0.state != .heard && $0.id != id }), cards.filter({ !$0.listed && $0.state != .heard }).count >= Self.shown {
      cards[last].listed = true
    }
    cards[index].listed = false
    cards[index].open = true
    cards[index].heldOpen = true
  }

  // MARK: The engine

  /// The step on the card is the engine's own event, never a guess (the plan, "The card").
  public mutating func engine(_ event: EngineEvent, card id: Int) {
    change(id) { card in
      guard card.state == .working else { return }
      switch event {
      case .textDelta:
        card.step = .writing
      case .toolStarted(_, let name):
        card.step = name == "WebSearch" ? .searching : name == "WebFetch" ? .reading(card.pages + 1) : card.step
      case .toolCalled(_, let name, _, _):
        if name == "WebSearch" {
          card.searches += 1
          card.step = .searching
        } else if name == "WebFetch" {
          card.pages += 1
          card.step = .reading(card.pages)
        }
        card.web.append(event)
      case .searchReturned, .pageRead:
        card.web.append(event)
      default:
        break
      }
    }
  }

  /// The run could not be let go on: it could not start, or its first line showed tools or a
  /// sign-in Sotto does not allow and the app stopped it.

  public mutating func startFailed(card id: Int, _ failure: CardFailure, at now: TimeInterval) -> [DeckEffect] {
    settle(id, at: now) { card in
      card.state = .failed
      card.failure = failure
    }
  }

  public mutating func finished(card id: Int, _ outcome: EngineOutcome, at now: TimeInterval) -> [DeckEffect] {
    if let again = runAgainWithTheWeb(card: id, outcome) { return again }
    return settle(id, at: now) { card in
      switch outcome {
      case .failed(let failure, let finish):
        card.state = .failed
        card.failure = .engine(failure)
        card.finish = finish
      case .answer(let answer, let finish):
        card.finish = finish
        guard answer.contains(where: { !$0.isWhitespace }) else {
          card.state = .failed
          card.failure = .engine(.emptyAnswer)
          return
        }
        let reply = EngineReply.parse(answer, directions: card.directions.count, oneResult: card.tools == .web)
        card.outcomes = reply.outcomes
        // A question never changes his words: what it finds lands as a marked block under
        // them. Code says which directions are questions, from their own words, and for one
        // the word list missed, from the first run's own line. A question that came back done
        // with no block, while the text still holds his words whole, found nothing: an answer
        // written into the text is not what was asked for, and is not typed as if he had said
        // it. When his words themselves came back changed, the engine took the direction for
        // one that shapes them ("check if the grammar is right"), and that is a rewrite.
        func hasBlock(_ at: Int) -> Bool { reply.extras.contains { $0.direction == at + 1 } }
        let keepsHisWords = Self.squeezed(SecretsMask.unmask(reply.text, secrets: card.secrets)).contains(Self.squeezed(card.text)) || card.text.isEmpty
        for at in card.outcomes.indices where card.outcomes[at].done && card.isQuestion(at) && !hasBlock(at) && keepsHisWords {
          card.outcomes[at] = DirectionOutcome(done: false, reason: "nothing came back")
        }
        Self.addExtras(reply.extras, to: &card)
        // The text is used when a direction that was done shapes it, or came back without a
        // block. A block alone never takes the text away from a direction that shapes it.
        let done = card.outcomes.indices.filter { card.outcomes[$0].done }
        let usesTheText = done.contains { at in !hasBlock(at) || (!card.isQuestion(at) && Directions.shapes(card.directions[at].said)) }
        guard usesTheText, !reply.text.isEmpty else {
          // No second version of the text: his words, what was found, and the reasons.
          card.state = !card.extras.isEmpty || card.outcomes.contains(where: { !$0.done }) ? .ready : .failed
          if card.state == .failed { card.failure = .engine(.emptyAnswer) }
          return
        }
        // Hidden values are checked while they are still hidden, then put back on this Mac.
        // Any underscore form the engine wrote counts as kept, since `unmask` restores it.
        let missing = Set(SecretsMask.missingPlaceholders(in: reply.text, count: card.secrets.count))
        let rewrite = SecretsMask.unmask(reply.text, secrets: card.secrets)
        // A placeholder nobody handed out is the engine's own invention. It cannot be put
        // back, so it must not land as if it were text.
        let invented = rewrite.contains(SecretsMask.tag) && !card.text.contains(SecretsMask.tag) ? 1 : 0
        card.hiddenLost = card.textPlaceholders.filter(missing.contains).count + invented
        // A link in the text is checked like one in a block: it has to be his own, or a page
        // this run saw. A run without tools saw nothing, so any other link is from memory.
        let (checked, taken) = SourceGuard.checked(rewrite, seen: ClaudeStream.seenAddresses(in: card.web), own: card.said, prose: true)
        card.taken.formUnion(taken)
        // A text the guard emptied is no rewrite, and a web run that changed nothing and found
        // nothing has nothing to show.
        let nothingElse = card.extras.isEmpty && !card.outcomes.contains(where: { !$0.done })
        guard !checked.text.isEmpty, checked.text != card.text || card.tools == .none || !nothingElse else {
          card.state = nothingElse ? .failed : .ready
          if nothingElse { card.failure = .engine(.emptyAnswer) }
          return
        }
        card.rewrite = checked.text
        card.losses = Self.losses(original: card.text, rewrite: checked.text, directions: card.directions)
        card.state = .ready
      }
    }
  }

  /// A run without tools met a direction that needs the web (code's word list missed it). The
  /// take runs once more with the two reading tools, and only once.
  private mutating func runAgainWithTheWeb(card id: Int, _ outcome: EngineOutcome) -> [DeckEffect]? {
    guard let index = cards.firstIndex(where: { $0.id == id }), cards[index].state == .working, cards[index].tools == .none, cards[index].runs == 1,
      case .answer(let answer, let finish) = outcome
    else { return nil }
    let reply = EngineReply.parse(answer, directions: cards[index].directions.count)
    let asked = reply.outcomes.indices.filter { !reply.outcomes[$0].done && SottoPrompt.asksForTheWeb(reply.outcomes[$0].reason) }
    guard !asked.isEmpty else { return nil }
    cards[index].askedForTheWeb = Set(asked)
    cards[index].tools = .web
    cards[index].runs = 2
    cards[index].earlier = finish
    cards[index].step = .sent
    // The same masked message as the first run: the mask numbers its placeholders in order.
    return [.start(RunTicket(card: id, prompt: Self.message(for: cards[index]).prompt, systemPrompt: SottoPrompt.system, tools: .web))]
  }

  /// What a run is sent. His words and each direction are masked on their own and framed
  /// afterwards, so a value at the end of a direction cannot swallow the frame, and a tag he
  /// happened to say cannot close it. `inText` are the hidden values that stand in his words,
  /// as opposed to in a direction: the answer has to carry these.
  private static func message(for card: Card) -> (prompt: String, secrets: [String], inText: [Int]) {
    let parts = SecretsMask.mask([card.text] + card.directions.map(\.said), protecting: SottoPrompt.frame)
    // Window context is read-only. Never add its secrets to the reversible table.
    let visible = card.screen?.visibleText.map {
      SecretsMask.mask($0, protecting: SottoPrompt.frame).text
        .replacingOccurrences(of: #"__SOTTO_SECRET_\d+__"#, with: "[hidden]", options: .regularExpression)
    }
    let prompt = SottoPrompt.user(text: parts[0].text, directions: parts.dropFirst().map { Direction(said: $0.text) },
      selected: card.screen?.selectedText != nil, visible: visible)
    let secrets = parts[0].secrets
    return (prompt, secrets, secrets.indices.map { $0 + 1 }.filter { parts[0].text.contains(SecretsMask.placeholder($0)) })
  }

  /// Blocks are kept only for directions that were done and that may have one, with every
  /// link checked against what the run saw. A run with no tools saw nothing, so no link of its survives.
  private static func addExtras(_ found: [ReplyExtra], to card: inout Card) {
    let seen = ClaudeStream.seenAddresses(in: card.web)
    for extra in found {
      let at = extra.direction - 1
      guard card.directions.indices.contains(at), card.outcomes.indices.contains(at), card.outcomes[at].done else { continue }
      let direction = card.directions[at]
      // A direction that only shapes his text asked for no block. Whatever came as one (a
      // note from the engine, a quote from a page that opened a block of its own) is dropped.
      guard card.asksToFind(at) || !Directions.shapes(direction.said) else { continue }
      let (checked, taken) = SourceGuard.checked(SecretsMask.unmask(extra.text, secrets: card.secrets), seen: seen, own: card.said)
      card.taken.formUnion(taken)
      guard !checked.text.isEmpty else { continue }
      let title = extra.title.isEmpty ? direction.webKind : extra.title
      card.extras.append(CardExtra(direction: extra.direction, kind: direction.webKind, title: SecretsMask.unmask(title, secrets: card.secrets), text: checked.text, sources: checked.sources))
    }
  }

  /// A text with every run of spaces and line breaks as one space, to compare two versions.
  private static func squeezed(_ text: String) -> String {
    text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }

  private mutating func settle(_ id: Int, at now: TimeInterval, _ body: (inout Card) -> Void) -> [DeckEffect] {
    guard let index = cards.firstIndex(where: { $0.id == id }), cards[index].state == .working else { return [] }
    body(&cards[index])
    cards[index].settledAt = now
    cards[index].secrets = []
    cards[index].web = []
    // A card that needs him opens; a clean one stays the size it has.
    if cards[index].needsAttention { cards[index].open = true }
    let card = cards[index]
    let said: String
    switch card.state {
    case .failed: said = "\(card.failure?.title ?? "The run failed"). Your words are kept."
    default: said = card.failedDirections > 0 ? "Card ready. \(card.failedDirections) direction\(card.failedDirections == 1 ? "" : "s") failed." : readyLine
    }
    // Whether it lands or waits is said once that is known.
    if canLandByItself(card) { return [.settled(card), .landIfStill(card: id)] }
    return [.settled(card), .announce(said)]
  }

  /// Names the key only while it is this deck's.
  private var readyLine: String { keyTaken ? "Card ready." : "Card ready. Shift plus Control to insert." }

  /// What the rewrite lost. Sotto reports and never repairs: the engine's answer is shown as
  /// it came, with a chip for each loss, and Luka restores his own words with one click (the
  /// plan, "A loss shows as a chip with restore"). The hub's guard puts single sentences back
  /// by itself; in a short dictated text that would hand him a mix nobody wrote.
  static func losses(original: String, rewrite: String, directions: [Direction]) -> [GuardLoss] {
    let options = guardOptions(for: directions)
    let found = RewriteGuard.findings(original: original, rewrite: rewrite, options: options)
    guard mayMergeNegations(directions) else { return found.map(\.loss) }
    // Shorter was asked for. "Do not push and do not pull" may become "don't push or pull":
    // one "not" fewer and nothing lost. Each sentence of his that said "not" still has to be
    // answered by one in the rewrite: "Do not push. The tests do not need to run." as "Don't
    // push. The tests need to run." is a loss. Counted over the whole text, not sentence by
    // sentence, because a tighter version cuts and joins sentences as it likes.
    var carrying: [String: Int] = [:]
    for sentence in RewriteGuard.sentences(in: original) {
      for found in RewriteGuard.negations(in: sentence) where !found.words.isEmpty { carrying[found.family, default: 0] += 1 }
    }
    let kept = Dictionary(RewriteGuard.negations(in: rewrite).map { ($0.family, $0.words.count) }, uniquingKeysWith: +)
    return found.filter { finding in
      guard let family = finding.family else { return true }
      return (kept[family] ?? 0) < (carrying[family] ?? 0)
    }.map(\.loss)
  }

  static let shorteningWords: Set<String> = [
    "tighter", "tight", "tighten", "shorter", "short", "shorten", "brief", "briefer", "concise", "trim", "cut", "condense", "summarize",
    "summarise", "summary", "simplify", "simpler", "half", "skrati", "kraće", "krace"
  ]
  /// A list or a prompt may be shorter than his words, but nothing in those directions asks for
  /// two sentences to become one.
  static let reshapingWords: Set<String> = ["prompt", "list", "bullets", "bullet", "checklist", "sentence", "line"]
  static let translationWords: Set<String> = ["translate", "translation", "prevedi", "srpski", "srpskom", "engleski", "engleskom"]
  static let languages: Set<String> = [
    "serbian", "english", "german", "french", "spanish", "italian", "croatian", "bosnian", "slovenian", "dutch", "portuguese", "russian",
    "polish", "czech", "greek", "turkish", "swedish", "danish", "norwegian", "finnish", "hungarian", "romanian", "bulgarian", "macedonian",
    "ukrainian", "japanese", "chinese", "korean", "arabic", "hebrew", "hindi", "latin"
  ]

  static func words(of direction: Direction) -> [String] {
    direction.said.lowercased().split(whereSeparator: { !$0.isLetter }).map(String.init)
  }

  static func mayMergeNegations(_ directions: [Direction]) -> Bool {
    directions.contains { !shorteningWords.isDisjoint(with: words(of: $0)) }
  }

  /// "Put this in Serbian", "translate that", "to German". Not "fix my English" or "in plain
  /// English": those keep the language, and the "not" has to survive them.
  static func asksForTranslation(_ direction: Direction) -> Bool {
    let said = words(of: direction)
    if !translationWords.isDisjoint(with: said) { return true }
    for (index, word) in said.enumerated().dropFirst() where languages.contains(word) {
      if ["in", "into", "to"].contains(said[index - 1]) { return true }
    }
    return false
  }

  /// What the guard may let go, from the words of the directions. Shorter is the point of
  /// "tighter", and a translation changes every word, the "not" included. Numbers, links,
  /// paths and code have to survive every direction.
  static func guardOptions(for directions: [Direction]) -> GuardOptions {
    var options = GuardOptions.rewrite
    for direction in directions {
      let said = Set(words(of: direction))
      if asksForTranslation(direction) {
        options.checkShortened = false
        options.checkNegations = false
      }
      if !said.isDisjoint(with: shorteningWords) || !said.isDisjoint(with: reshapingWords) {
        options.checkShortened = false
      }
    }
    return options
  }

  // MARK: Landing by itself (ADR 0086 decision 6)

  /// The place the card's take ended on, read by the app. Nil means it could not be told.
  public mutating func mark(card id: Int, endedOn spot: LandingSpot?, releasedAt: TimeInterval) {
    change(id) {
      $0.ended = spot
      $0.releasedAt = releasedAt
    }
  }

  /// A clean result on a card he can see, with no other landing on its way. While one is, the
  /// field in front may still show the cursor where it was before that text.
  private func canLandByItself(_ card: Card) -> Bool {
    card.isClean && visible.contains { $0.id == card.id } && !cards.contains(where: \.moving)
  }

  /// The one rule for landing with no press: the result is clean, and the cursor is where the
  /// take ended. Everything else waits for Shift plus the key, and nothing is guessed.
  func mayLandByItself(_ card: Card, on spot: LandingSpot?, hands: HandTimes) -> Bool {
    // A selection the card does not hold was never read, and the result would replace it unseen.
    guard (spot?.target.length == 0) == (card.screen?.selectedText == nil) else { return false }
    // A picture or a file in the selection shows here as this one character. Undo has only the
    // text, so it could not bring it back.
    guard card.screen?.selectedText?.contains("\u{FFFC}") != true else { return false }
    return canLandByItself(card) && Landing.cursorStayed(from: card.ended, releasedAt: card.releasedAt, to: spot, hands: hands)
  }

  /// The app's answer to `landIfStill`: what has the cursor now.
  public mutating func stayed(card id: Int, on spot: LandingSpot?, hands: HandTimes) -> [DeckEffect] {
    guard let card = card(id), card.state == .ready, !card.moving else { return [] }
    guard mayLandByItself(card, on: spot, hands: hands) else { return [.announce(readyLine)] }
    change(id) { $0.moving = true }
    return [.land(card: id, text: card.landingText)]
  }

  /// The text is in the field. The card says so and offers Undo. An older card loses its Undo:
  /// one key can only mean the last landing.
  public mutating func landedByItself(card id: Int, undo: LandedText?, at now: TimeInterval) -> [DeckEffect] {
    guard let card = card(id), card.moving, card.state == .ready else { return [] }
    let earlier = closeLanded { $0.id != id }
    change(id) {
      $0.moving = false
      $0.state = .landed
      $0.landedAt = now
      $0.undo = undo
      if !$0.heldOpen { $0.open = false }
    }
    return earlier + [.announce(undo == nil || keyTaken ? "Landed." : "Landed. Shift plus Control to undo.")]
  }

  /// The field did not take the text. The card waits for the key, like any ready card.
  public mutating func didNotLand(card id: Int) -> [DeckEffect] {
    guard let card = card(id), card.moving, card.state == .ready else { return [] }
    change(id) { $0.moving = false }
    return [.announce(readyLine)]
  }

  /// The key or the button on a card that landed by itself.
  public mutating func pressUndo(card id: Int) -> [DeckEffect] {
    guard let card = card(id), card.state == .landed, !card.moving, let undo = card.undo else { return [] }
    change(id) { $0.moving = true }
    return [.undo(card: id, undo)]
  }

  public mutating func undone(card id: Int) -> [DeckEffect] {
    guard let card = card(id), card.state == .landed else { return [] }
    cards.removeAll { $0.id == id }
    promote()
    let said = card.undo?.wasSelected == true ? "The old text is back" : "Your words are back"
    return [.closed(card, .undone), .notice("Undone · \(said)"), .announce("Undone. \(said).")]
  }

  /// Undo replaced nothing. In another field the card keeps its offer until its time is over.
  /// A field that changed cannot be put back, so the card lets go of the key.
  public mutating func undoRefused(card id: Int, _ verdict: UndoVerdict) -> [DeckEffect] {
    guard let card = card(id), card.state == .landed else { return [] }
    change(id) { $0.moving = false }
    if verdict == .elsewhere { return [.notice("Go back to the text to undo"), .announce("Not undone. Go back to the text first.")] }
    return closeLanded { $0.id == id } + [.notice("Not undone · The text changed"), .announce("Not undone. The text changed since.")]
  }

  /// Takes away the landed cards that match. Their text stays where it is.
  private mutating func closeLanded(_ matching: (Card) -> Bool) -> [DeckEffect] {
    let gone = cards.filter { $0.state == .landed && matching($0) }
    guard !gone.isEmpty else { return [] }
    cards.removeAll { card in gone.contains { $0.id == card.id } }
    promote()
    return gone.map { .closed($0, .landed) }
  }

  // MARK: Landing

  /// The card Shift plus the key is about, of the cards on screen. A card that just landed by
  /// itself comes first: the key is its Undo. Then the oldest ready card. A failed card, which
  /// holds only his own words, comes when no ready one waits. A card in the menu's list never
  /// has the key, since he cannot see what it would type.
  public static func keyCard(of visible: [Card]) -> Int? {
    // While Sotto writes, a press is about nothing.
    guard !visible.contains(where: \.moving) else { return nil }
    if let landed = visible.last(where: { $0.state == .landed && $0.undo != nil }) { return landed.id }
    let directed = visible.contains { $0.confirmation == nil && $0.state != .landed }
    let waiting = visible.filter { $0.canLand && (!directed || $0.confirmation == nil) }
    func oldest(_ cards: [Card]) -> Card? { cards.min(by: { ($0.settledAt ?? 0) < ($1.settledAt ?? 0) }) }
    return (oldest(waiting.filter { $0.state == .ready }) ?? oldest(waiting))?.id
  }

  /// An action card on screen has the key (`ActionDesk.hasKey`), so a press sends that mail or
  /// starts that session. The app tells the deck, and no card here then says the key is its own.
  public var keyTaken = false

  /// The card that shows the key on its button. Its button works also while it does not.
  public var keyCard: Int? { keyTaken ? nil : Self.keyCard(of: visible) }

  /// Shift plus the key, when no action card has it. Nothing waits: nothing happens.
  public mutating func landKey() -> [DeckEffect] {
    guard let id = Self.keyCard(of: visible), let card = card(id) else { return [] }
    return card.state == .landed ? pressUndo(card: id) : [.land(card: id, text: card.landingText)]
  }

  public mutating func landed(card id: Int) -> [DeckEffect] {
    guard let card = card(id) else { return [] }
    // The newest landing is the one that counts, so an older card's Undo is over.
    let earlier = closeLanded { $0.id != id }
    cards.removeAll { $0.id == id }
    promote()
    return earlier + [.closed(card, .landed)]
  }

  /// No text field took it. The card stays with the text and offers Copy.
  public mutating func nowhereToType(card id: Int) -> [DeckEffect] {
    guard card(id) != nil else { return [] }
    // Through `show`, so a fourth card takes a place on screen instead of counting as shown
    // while it is cut off.
    show(card: id)
    change(id) {
      $0.state = .nowhere
      $0.moving = false
    }
    return [.announce("Nowhere to type. Text kept.")]
  }

  // MARK: Helpers

  private mutating func change(_ id: Int, _ body: (inout Card) -> Void) {
    guard let index = cards.firstIndex(where: { $0.id == id }) else { return }
    body(&cards[index])
  }

  /// A freed place on screen goes to the oldest card in the list.
  private mutating func promote() {
    while cards.filter({ $0.state != .heard && !$0.listed }).count < Self.shown, let index = cards.firstIndex(where: { $0.listed }) {
      cards[index].listed = false
    }
  }
}

// MARK: What a card shows

/// The words on a card at a moment in time. Pure, so the time rules are table-tested.
public struct CardFace: Equatable {
  public enum Footer: Equatable {
    /// "On this Mac", the keep-local button and the timer. `left` runs from 1 to 0.
    case undo(left: Double)
    case sent
    case insert(from: String)
    case kept
    case copy
    /// It is in the field already. `undo` when one key puts back what was there.
    case landed(from: String, undo: Bool)
  }

  public struct Row: Equatable {
    public let said: String
    public let status: String
    public let warn: Bool
  }

  /// A block on the card: folded to "title · 2 sources", or open with its text.
  public struct Block: Equatable {
    public let direction: Int
    public let line: String
    public let text: String
    public let open: Bool
  }

  public let title: String
  public let attention: Bool
  public let rows: [Row]
  public let blocks: [Block]
  /// "2 links removed: the run never opened them". Nil when the source guard removed none.
  public let removed: String?
  public let footer: Footer
  /// The pose of the mascot on the card.
  public let pose: String

  public init(_ card: Card, at now: TimeInterval) {
    attention = card.needsAttention
    switch card.state {
    case .heard:
      title = "Sotto heard"
      pose = "addressed"
      footer = .undo(left: max(0, min(1, 1 - (now - card.openedAt) / CardDeck.undoWindow)))
    case .working:
      let running = now - (card.sentAt ?? now)
      // Nothing new under 400 ms: a fast run never flashes a step.
      var line = running < CardDeck.quietStart ? RunStep.sent.label : card.step.label
      if running >= CardDeck.elapsedFrom { line += " · \(Self.clock(running))" }
      title = line
      pose = "working"
      footer = .sent
    case .ready where card.moving:
      title = "Landing"
      pose = "ready"
      footer = .landed(from: card.landsFromEngine ? "Claude" : "Your words", undo: false)
    case .landed:
      title = "Landed"
      pose = "ready"
      footer = .landed(from: card.hasRewrite || !card.extras.isEmpty ? "Claude" : "Your words", undo: card.undo != nil && !card.moving)
    case .ready:
      let failed = card.failedDirections
      if let target = card.confirmation {
        title = target.length == nil ? "Confirm insertion" : "Replace selection?"
      } else {
        title = failed > 0 ? "\(failed) direction\(failed == 1 ? "" : "s") failed" : card.lostCount > 0 && !card.useOriginal ? "Check the rewrite" : "Ready"
      }
      pose = card.needsAttention ? "attention" : "ready"
      footer = card.canLand ? .insert(from: card.confirmation != nil ? "On this Mac" : card.landsFromEngine ? "Claude" : "Your words") : .kept
    case .failed:
      title = card.failure?.title ?? "The run failed"
      pose = "attention"
      footer = card.canLand ? .insert(from: "Your words") : .kept
    case .nowhere:
      title = "Nowhere to type"
      pose = "attention"
      footer = .copy
    }
    rows = card.directions.enumerated().map { index, direction in
      let said = direction.said.prefix(1).uppercased() + direction.said.dropFirst()
      switch card.state {
      case .heard: return Row(said: said, status: "Heard", warn: false)
      case .working:
        // Searching and reading belong to the directions that need the web. A rewrite in the
        // same take waits, and says so.
        return Row(said: said, status: card.step.isWeb && !direction.needsWeb ? "Sent" : card.step.word, warn: false)
      case .failed: return Row(said: said, status: "Not done", warn: true)
      case .ready, .nowhere, .landed:
        // A failed run that then found nowhere to type is still a failed run.
        if card.failure != nil { return Row(said: said, status: "Not done", warn: true) }
        guard index < card.outcomes.count else { return Row(said: said, status: "Done", warn: false) }
        let outcome = card.outcomes[index]
        return outcome.done ? Row(said: said, status: "Done", warn: false) : Row(said: said, status: outcome.reason.map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? "Failed", warn: true)
      }
    }
    blocks = Self.blocks(of: card)
    removed = card.isSettled && card.linksRemoved > 0 ? "\(card.linksRemoved) link\(card.linksRemoved == 1 ? "" : "s") removed: not from this run" : nil
  }

  private static func blocks(of card: Card) -> [Block] {
    guard card.isSettled else { return [] }
    return card.extras.map { extra in
      let sources = extra.sources == 0 ? "no source" : extra.sources == 1 ? "1 source" : "\(extra.sources) sources"
      return Block(direction: extra.direction, line: "\(extra.title) · \(sources)", text: extra.text, open: extra.open)
    }
  }

  /// "0:12", "1:05".
  static func clock(_ seconds: TimeInterval) -> String {
    let whole = Int(seconds)
    return "\(whole / 60):" + String(format: "%02d", whole % 60)
  }
}
