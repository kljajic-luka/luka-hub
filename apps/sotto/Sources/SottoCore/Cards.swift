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
}

/// Why a card has no answer.
public enum CardFailure: Equatable {
  case engine(EngineFailure)
  /// No settings folder was chosen for the CLI, so Sotto does not know which login to use.
  case noProfile
  case noCLI
  case badSetting

  public var title: String {
    switch self {
    case .noProfile: return "Choose a Claude profile"
    case .noCLI: return "Claude Code was not found"
    case .badSetting: return "Check Sotto's engine settings"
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
  case writing

  public var label: String {
    switch self {
    case .sent: return "Sent to Claude"
    case .writing: return "Writing"
    }
  }
}

/// How a card left the deck, for the take's log line.
public enum CardEnd: String, Equatable {
  case landed
  /// Esc inside the undo window: landed as a plain take, nothing sent.
  case keptLocal
  case dropped
  /// Ready for ten minutes and not landed: it moved to the menu's list.
  case folded
}

public struct Card: Equatable, Identifiable {
  public let id: Int
  /// The take's id in the store.
  public let take: String
  /// Everything Luka said, directions included: what lands when he keeps the take local.
  public let transcript: String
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
  public internal(set) var useOriginal = false
  /// Open shows the text and the rows. Closed is the small card.
  public internal(set) var open = true
  /// Luka opened it by hand, so it does not get small by itself.
  public internal(set) var heldOpen = false
  /// Over the three that show: it waits in the menu's list and runs there.
  public internal(set) var listed = false
  var secrets: [String] = []
  var textPlaceholders: [Int] = []

  public var failedDirections: Int { outcomes.filter { !$0.done }.count }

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
  public var landingText: String {
    if (state == .ready || state == .nowhere), hasRewrite, !useOriginal, let rewrite { return rewrite }
    return text
  }

  /// Ready, failed or kept after "nowhere to type": the key can land it.
  public var canLand: Bool {
    (state == .ready || state == .failed || state == .nowhere) && !landingText.isEmpty
  }
}

public enum DeckEffect: Equatable {
  case start(RunTicket)
  /// The card was dropped while its run was going: stop the process.
  case stop(card: Int)
  /// Land `text` at the cursor. The app answers with `landed` or `nowhereToType`.
  case land(card: Int, text: String)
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
    let card = Card(id: nextID, take: take, transcript: transcript, text: split.text, directions: split.directions, openedAt: now)
    nextID += 1
    cards.append(card)
    let count = split.directions.count
    return [.announce("Sotto heard \(count) direction\(count == 1 ? "" : "s"). Escape to keep on this Mac.")]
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
        // His words and each direction are masked on their own and framed afterwards, so a
        // value at the end of a direction cannot swallow the frame, and a tag he happened to
        // say cannot close it.
        let parts = SecretsMask.mask([card.text] + card.directions.map(\.said), protecting: SottoPrompt.frame)
        let message = SottoPrompt.user(text: parts[0].text, directions: parts.dropFirst().map { Direction(said: $0.text) })
        card.secrets = parts[0].secrets
        card.textPlaceholders = card.secrets.indices.map { $0 + 1 }.filter { parts[0].text.contains(SecretsMask.placeholder($0)) }
        card.state = .working
        card.sentAt = now
        card.listed = cards.filter({ $0.state != .heard && !$0.listed }).count >= Self.shown
        cards[index] = card
        effects.append(.start(RunTicket(card: card.id, prompt: message, systemPrompt: SottoPrompt.system, tools: .none)))
        effects.append(.announce("Text sent to Claude"))
        if card.listed { effects.append(.notice("Fourth card · In Recent")) }
      case .working where card.open && !card.heldOpen && now >= (card.sentAt ?? now) + Self.compactAfter:
        card.open = false
        cards[index] = card
      default: break
      }
    }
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
    guard let card = card(id) else { return [] }
    cards.removeAll { $0.id == id }
    promote()
    var effects: [DeckEffect] = []
    if card.state == .working { effects.append(.stop(card: id)) }
    effects += [.closed(card, .dropped), .notice("Card dropped · In Recent"), .announce("Card dropped. In Recent takes.")]
    return effects
  }

  public mutating func toggleOriginal(card id: Int) {
    change(id) { $0.useOriginal.toggle() }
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

  public mutating func engine(_ event: EngineEvent, card id: Int) {
    change(id) { card in
      guard card.state == .working else { return }
      if case .textDelta = event { card.step = .writing }
    }
  }

  /// The run could not start at all.
  public mutating func startFailed(card id: Int, _ failure: CardFailure, at now: TimeInterval) -> [DeckEffect] {
    settle(id, at: now) { card in
      card.state = .failed
      card.failure = failure
    }
  }

  public mutating func finished(card id: Int, _ outcome: EngineOutcome, at now: TimeInterval) -> [DeckEffect] {
    settle(id, at: now) { card in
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
        let reply = EngineReply.parse(answer, directions: card.directions.count)
        card.outcomes = reply.outcomes
        guard !reply.text.isEmpty, reply.outcomes.contains(where: \.done) else {
          // Nothing was done: there is no second version, only his words and the reasons.
          card.state = reply.outcomes.contains(where: { !$0.done }) ? .ready : .failed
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
        card.rewrite = rewrite
        card.losses = Self.losses(original: card.text, rewrite: rewrite, directions: card.directions)
        card.state = .ready
      }
    }
  }

  private mutating func settle(_ id: Int, at now: TimeInterval, _ body: (inout Card) -> Void) -> [DeckEffect] {
    guard let index = cards.firstIndex(where: { $0.id == id }), cards[index].state == .working else { return [] }
    body(&cards[index])
    cards[index].settledAt = now
    cards[index].secrets = []
    // A card that needs him opens; a clean one stays the size it has.
    if cards[index].needsAttention { cards[index].open = true }
    let card = cards[index]
    let said: String
    switch card.state {
    case .failed: said = "\(card.failure?.title ?? "The run failed"). Your words are kept."
    default: said = card.failedDirections > 0 ? "Card ready. \(card.failedDirections) direction\(card.failedDirections == 1 ? "" : "s") failed." : "Card ready. Shift plus Control to insert."
    }
    return [.settled(card), .announce(said)]
  }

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

  // MARK: Landing

  /// Shift plus the key: the oldest ready card on screen. A card in the menu's list never lands
  /// by the key, since he cannot see what it would type. A failed card, which holds only his own
  /// words, lands when no ready one waits. Nothing waits: nothing happens.
  public mutating func landKey() -> [DeckEffect] {
    let showing = Set(visible.map(\.id))
    let waiting = cards.filter { $0.canLand && showing.contains($0.id) }
    func oldest(_ cards: [Card]) -> Card? { cards.min(by: { ($0.settledAt ?? 0) < ($1.settledAt ?? 0) }) }
    guard let card = oldest(waiting.filter { $0.state == .ready }) ?? oldest(waiting) else { return [] }
    return [.land(card: card.id, text: card.landingText)]
  }

  public mutating func landed(card id: Int) -> [DeckEffect] {
    guard let card = card(id) else { return [] }
    cards.removeAll { $0.id == id }
    promote()
    return [.closed(card, .landed)]
  }

  /// No text field took it. The card stays with the text and offers Copy.
  public mutating func nowhereToType(card id: Int) -> [DeckEffect] {
    guard card(id) != nil else { return [] }
    // Through `show`, so a fourth card takes a place on screen instead of counting as shown
    // while it is cut off.
    show(card: id)
    change(id) { $0.state = .nowhere }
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
  }

  public struct Row: Equatable {
    public let said: String
    public let status: String
    public let warn: Bool
  }

  public let title: String
  public let attention: Bool
  public let rows: [Row]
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
    case .ready:
      let failed = card.failedDirections
      title = failed > 0 ? "\(failed) direction\(failed == 1 ? "" : "s") failed" : card.lostCount > 0 && !card.useOriginal ? "Check the rewrite" : "Ready"
      pose = card.needsAttention ? "attention" : "ready"
      footer = card.canLand ? .insert(from: card.hasRewrite && !card.useOriginal ? "Claude" : "Your words") : .kept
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
      case .working: return Row(said: said, status: card.step == .writing ? "Writing" : "Sent", warn: false)
      case .failed: return Row(said: said, status: "Not done", warn: true)
      case .ready, .nowhere:
        // A failed run that then found nowhere to type is still a failed run.
        if card.failure != nil { return Row(said: said, status: "Not done", warn: true) }
        guard index < card.outcomes.count else { return Row(said: said, status: "Done", warn: false) }
        let outcome = card.outcomes[index]
        return outcome.done ? Row(said: said, status: "Done", warn: false) : Row(said: said, status: outcome.reason.map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? "Failed", warn: true)
      }
    }
  }

  /// "0:12", "1:05".
  static func clock(_ seconds: TimeInterval) -> String {
    let whole = Int(seconds)
    return "\(whole / 60):" + String(format: "%02d", whole % 60)
  }
}
