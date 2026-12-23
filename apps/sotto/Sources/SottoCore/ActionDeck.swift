import Foundation

/// The right to start one background session.
///
/// Only the action deck can make one, and it makes one only when Luka pressed Shift plus the
/// key, or the card's own button, on a card that shows this prompt, this folder and this
/// name. The client that starts the process takes nothing else: no press, no process
/// (ADR 0085 decision 4).
public struct AgentTicket: Equatable {
  public let card: Int
  /// The whole message for the session, as the card shows it.
  public let prompt: String
  public let folder: String
  public let name: String

  init(card: Int, prompt: String, folder: String, name: String) {
    self.card = card
    self.prompt = prompt
    self.folder = folder
    self.name = name
  }
}

/// How the card came by its folder.
public enum FolderSource: String, Equatable {
  case spoken, window, picked

  public var note: String {
    switch self {
    case .spoken: return "you said so"
    case .window: return "from the window in front"
    case .picked: return "you picked it"
    }
  }
}

/// How a card's session starts. Luka chooses it in Sotto's menu, and a card keeps the way it
/// was opened with.
public enum AgentStart: String, Equatable, Sendable {
  /// Shift plus the key, or the card's button. The way Sotto ships.
  case press
  /// By itself, once the card has been on screen for `ActionDeck.autoWindow` and he did not
  /// drop it. Only a card that knows its folder starts this way.
  case auto
}

public enum ActionState: Equatable {
  /// No folder is clear. The card offers the ones he picked in the menu.
  case asking
  /// Everything is on the card. It waits for the press.
  case waiting
  /// He pressed. The start is on its way.
  case starting
  case failed(ActionFailure)
}

/// Something Sotto will do when he presses, and not before.
public struct ActionCard: Equatable, Identifiable {
  public let id: Int
  /// The take's id in the store.
  public let take: String
  /// The work, as a sentence.
  public let task: String
  /// What else he said in the take.
  public let rest: String
  /// The whole message the session gets.
  public let prompt: String
  public let name: String
  /// Whether it waits for the press or starts by itself.
  public let starts: AgentStart
  public let choices: [AgentProject]
  public internal(set) var folder: AgentProject?
  public internal(set) var folderFrom: FolderSource?
  public internal(set) var state: ActionState
  public let openedAt: TimeInterval
  /// Since when the card says what it says now. The key waits a moment after this, so a
  /// press meant for something else cannot start what he has not read.
  public internal(set) var shownAt: TimeInterval

  /// It still waits for him: not started and not on its way.
  public var isPending: Bool { state != .starting }
}

/// How an action card left.
public enum ActionEnd: String, Equatable {
  case started, dropped, expired
}

public enum ActionEffect: Equatable {
  /// Start the session. The app answers with `started` or `startFailed`.
  case startAgent(AgentTicket)
  case closed(ActionCard, ActionEnd)
  /// Said once, for VoiceOver.
  case announce(String)
  /// A short line at the edge of the display.
  case notice(String)
}

/// The cards that wait for a press, and the rules of the press.
///
/// Pure: the app feeds it the clock and the keys and does what the returned effects say.
/// A card opened to wait for the press never starts by itself: one that is never pressed
/// ends as text in Recent takes. A card opened to start by itself does so when its window
/// has passed (ADR 0085, "Sessions that start by themselves").
public struct ActionDeck {
  /// The key does nothing for this long after a card showed or changed.
  public static let readFor: TimeInterval = 0.7
  /// Esc is the card's key for this long. After it, Esc belongs to the app in front again.
  public static let escapeFor: TimeInterval = 15
  /// A card nobody pressed leaves after this.
  public static let expireAfter: TimeInterval = 600
  /// How long a card that starts by itself stays on screen first. Esc in that time drops it.
  public static let autoWindow: TimeInterval = 3

  /// Oldest first.
  public private(set) var cards: [ActionCard] = []
  private var nextID = 1

  public init() {}

  public func card(_ id: Int) -> ActionCard? { cards.first { $0.id == id } }

  // MARK: A new take

  /// Opens a card for a task. Nothing starts here, whatever the task says. `starts` is the
  /// press unless the caller says otherwise, and the task cannot change it.
  public mutating func open(take: String, ask: AgentAsk, projects: [AgentProject], windowTitle: String?, stamp: Int, starts: AgentStart = .press, at now: TimeInterval) -> [ActionEffect] {
    var folder: AgentProject?
    var from: FolderSource?
    switch AgentProjects.match(task: ask.task, rest: ask.rest, windowTitle: windowTitle, projects: projects) {
    case .spoken(let project): (folder, from) = (project, .spoken)
    case .window(let project): (folder, from) = (project, .window)
    case .unclear: break
    }
    let state: ActionState = projects.isEmpty ? .failed(.noProjects) : folder == nil ? .asking : .waiting
    let card = ActionCard(
      id: nextID, take: take, task: AgentAsks.sentence(ask.task), rest: ask.rest, prompt: AgentAsks.prompt(for: ask),
      name: AgentAsks.sessionName(for: ask.task, stamp: stamp), starts: starts, choices: projects, folder: folder, folderFrom: from, state: state, openedAt: now, shownAt: now)
    nextID += 1
    cards.append(card)
    switch state {
    case .waiting where starts == .auto: return [.announce("Sotto starts a Claude session in \(folder?.name ?? "") in three seconds. Escape drops it.")]
    case .waiting: return [.announce("Sotto can start a Claude session in \(folder?.name ?? ""). Shift and the key starts it. Escape drops it.")]
    case .asking: return [.announce("Sotto can start a Claude session. Pick the project on the card.")]
    default: return [.announce("Sotto has no project to start a session in.")]
    }
  }

  // MARK: The press

  /// A card is on screen that the key belongs to. Shift plus the key then never lands text:
  /// with a card that starts something in view, a press is about that card or about nothing.
  public var hasKey: Bool { keyCard != nil }

  /// The card Shift plus the key is about: the oldest one a press can start. A card that
  /// asks for a folder, or has none to offer, leaves the key to the text cards.
  public var keyCard: Int? { cards.first(where: Self.canStart)?.id }

  static func canStart(_ card: ActionCard) -> Bool {
    switch card.state {
    case .waiting: return card.folder != nil
    case .failed(let failure): return failure != .noProjects && card.folder != nil
    case .asking, .starting: return false
    }
  }

  /// Shift plus the key. It does nothing for a moment after any card showed or changed: a
  /// second press right after the first, or a press as a new card arrives, starts nothing.
  public mutating func pressKey(at now: TimeInterval) -> [ActionEffect] {
    guard let card = keyCard, let newest = cards.map(\.shownAt).max(), now >= newest + Self.readFor else { return [] }
    return press(card: card, at: now)
  }

  /// The key, or the card's own button.
  public mutating func press(card id: Int, at now: TimeInterval) -> [ActionEffect] {
    guard let index = cards.firstIndex(where: { $0.id == id }) else { return [] }
    let card = cards[index]
    switch card.state {
    case .starting: return []
    case .asking: return [.announce("Pick the project first.")]
    case .failed(.noProjects): return []
    case .waiting, .failed: break
    }
    // Too soon to have been read.
    guard now >= card.shownAt + Self.readFor, card.folder != nil else { return [] }
    return start(index, at: now)
  }

  /// The one place a ticket is made. Two things reach it: the press, and the clock of a
  /// card that was opened to start by itself.
  private mutating func start(_ index: Int, at now: TimeInterval) -> [ActionEffect] {
    let card = cards[index]
    guard let folder = card.folder else { return [] }
    cards[index].state = .starting
    cards[index].shownAt = now
    return [.startAgent(AgentTicket(card: card.id, prompt: card.prompt, folder: folder.path, name: card.name)), .announce("Starting the session.")]
  }

  /// A card that starts when its window has passed: opened that way, with its folder known
  /// and nothing wrong. A card that asks for a folder, or whose start failed, never does.
  static func startsByItself(_ card: ActionCard) -> Bool {
    card.starts == .auto && card.state == .waiting && card.folder != nil
  }

  /// He picked the folder on the card. The card then waits like any other: for the press, or
  /// for its window when it starts by itself.
  public mutating func pick(card id: Int, folder: AgentProject, at now: TimeInterval) {
    guard let index = cards.firstIndex(where: { $0.id == id }), cards[index].isPending, cards[index].choices.contains(folder) else { return }
    cards[index].folder = folder
    cards[index].folderFrom = .picked
    cards[index].state = .waiting
    cards[index].shownAt = now
  }

  /// The card's × button.
  public mutating func drop(card id: Int) -> [ActionEffect] {
    guard let card = card(id), card.isPending else { return [] }
    cards.removeAll { $0.id == id }
    return [.closed(card, .dropped), .notice("Card dropped · In Recent"), .announce("Card dropped. In Recent takes.")]
  }

  /// Esc drops the newest card that still has the key. Empty when Esc is not Sotto's.
  public mutating func escape(at now: TimeInterval) -> [ActionEffect] {
    guard let card = cards.last(where: { $0.isPending && now < $0.shownAt + Self.escapeFor }) else { return [] }
    return drop(card: card.id)
  }

  /// The card Esc would drop now.
  public func escapeCard(at now: TimeInterval) -> Int? {
    cards.last(where: { $0.isPending && now < $0.shownAt + Self.escapeFor })?.id
  }

  // MARK: What became of a start

  public mutating func started(card id: Int) -> [ActionEffect] {
    guard let card = card(id), card.state == .starting else { return [] }
    cards.removeAll { $0.id == id }
    return [.closed(card, .started), .notice("Claude started · In Sotto's menu"), .announce("The session started. It is in Sotto's menu.")]
  }

  /// The start failed. The card stays and says why. Nothing is tried again without a press,
  /// also on a card that started by itself.
  public mutating func startFailed(card id: Int, _ failure: ActionFailure, at now: TimeInterval) -> [ActionEffect] {
    guard let index = cards.firstIndex(where: { $0.id == id }), cards[index].state == .starting else { return [] }
    cards[index].state = .failed(failure)
    cards[index].shownAt = now
    return [.announce(failure == .unclear ? "\(failure.title)." : "\(failure.title). Nothing was started.")]
  }

  // MARK: Time

  public func nextDeadline() -> TimeInterval? {
    cards.filter(\.isPending).map { $0.shownAt + (Self.startsByItself($0) ? Self.autoWindow : Self.expireAfter) }.min()
  }

  public mutating func tick(at now: TimeInterval) -> [ActionEffect] {
    var effects: [ActionEffect] = []
    for index in cards.indices where Self.startsByItself(cards[index]) && now >= cards[index].shownAt + Self.autoWindow {
      effects += start(index, at: now)
    }
    for card in cards where card.isPending && now >= card.shownAt + Self.expireAfter {
      cards.removeAll { $0.id == card.id }
      effects += [.closed(card, .expired), .notice("Card dropped · In Recent")]
    }
    return effects
  }
}

// MARK: What a card shows

/// The words on an action card at a moment in time. Pure, so its rules are table-tested.
public struct ActionFace: Equatable {
  public let title: String
  /// Amber: something is wrong, or the card needs an answer before it can do anything.
  public let attention: Bool
  /// The folder, short, with how the card came by it. Nil while it asks.
  public let folder: String?
  public let folderNote: String?
  /// The line under the title when a start failed.
  public let hint: String?
  /// What the keys do right now, for the card's last line.
  public let keys: String?
  public let canPress: Bool
  public let busy: Bool
  /// 1 down to 0 over the window of a card that starts by itself. Nil on any other card.
  public let undoLeft: Double?

  /// - Parameters:
  ///   - keyed: the key is about this card. With two cards, only one of them says so.
  ///   - escapes: Esc would drop this card.
  public init(_ card: ActionCard, at now: TimeInterval, key: String, home: String, keyed: Bool = true, escapes: Bool = true) {
    folder = card.folder.map { AgentProjects.short($0.path, home: home) }
    folderNote = card.folderFrom?.note
    let esc = escapes && now < card.shownAt + ActionDeck.escapeFor ? " · Esc drops it" : ""
    undoLeft = ActionDeck.startsByItself(card) ? max(0, min(1, 1 - (now - card.shownAt) / ActionDeck.autoWindow)) : nil
    switch card.state {
    case .asking:
      title = "Which project?"
      attention = true
      hint = nil
      keys = esc.isEmpty ? nil : "Esc drops it"
      canPress = false
      busy = false
    case .waiting where card.starts == .auto:
      // It says what will happen, not what he could do: the start is on its way.
      title = "Starting a Claude session"
      attention = false
      hint = nil
      keys = "Starts by itself\(esc)"
      canPress = true
      busy = false
    case .waiting:
      title = "Start a Claude session?"
      attention = false
      hint = nil
      keys = keyed ? "Shift + \(key) starts it\(esc)" : esc.isEmpty ? nil : "Esc drops it"
      canPress = true
      busy = false
    case .starting:
      title = "Starting the session"
      attention = false
      hint = nil
      keys = nil
      canPress = false
      busy = true
    case .failed(let failure):
      title = failure.title
      attention = true
      hint = failure.hint
      canPress = failure != .noProjects && card.folder != nil
      keys = canPress && keyed ? "Shift + \(key) tries again\(esc)" : esc.isEmpty ? nil : "Esc drops it"
      busy = false
    }
  }
}
