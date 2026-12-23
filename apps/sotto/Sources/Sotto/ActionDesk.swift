import ApplicationServices
import Cocoa
import SottoCore

/// Everything Sotto does beyond typing: a task handed to an agent today (ADR 0085).
///
/// The app hands a take here right after code split it. When the take holds a task for an
/// agent, a card opens and the take is not typed anywhere. Only a ticket starts a session,
/// and only the deck makes one: for the press, reached from Shift plus the key or the
/// card's own button, or, when Luka switched it on in the menu, for a card whose three
/// seconds have passed.
final class ActionDesk: NSObject {
  private var deck = ActionDeck()
  private var book = AgentBook()
  private let panel = ActionPanel()
  private let agents: AgentClient
  private let bookFile: URL
  /// Moves the card's clock and ends a card nobody pressed.
  private var clock: Timer?
  /// Asks the CLI how the sessions stand. It runs only while one works or the menu is open.
  private var poll: Timer?
  private var asking = false
  /// How many times in a row the CLI gave no list.
  private var unanswered = 0
  private var menuOpen = false
  private var rows: [String: NSMenuItem] = [:]
  /// When each card's take ended, to log how long the press took.
  private var released: [Int: TimeInterval] = [:]

  // Set by the app at its start.
  var store: TakeStore?
  var notice: (String) -> Void = { _ in }
  var announce: (String) -> Void = { _ in }
  var hideCue: () -> Void = {}
  /// The frame of the rewrite cards when they show, so these cards go under them.
  var cardsFrame: () -> CGRect? = { nil }

  /// The folders a session may start in: the ones Luka picked in the menu. The self-test
  /// passes its own, so it never reads or changes his list.
  private let projects: () -> [AgentProject]
  /// How a new card's session starts: after the press, unless Luka switched it in the menu.
  private let starts: () -> AgentStart

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  init(support: URL, projects: @escaping () -> [AgentProject] = { AgentSettings.projects }, starts: @escaping () -> AgentStart = { AgentSettings.startsByItself ? .auto : .press }) {
    self.projects = projects
    self.starts = starts
    agents = AgentClient(workFolder: support.appendingPathComponent("agents", isDirectory: true))
    bookFile = support.appendingPathComponent("agents.json")
    super.init()
    if let data = try? Data(contentsOf: bookFile), let saved = try? JSONDecoder().decode(AgentBook.self, from: data) { book = saved }
    panel.model.press = { [weak self] card in self?.press(card: card) }
    panel.model.drop = { [weak self] card in
      guard let self else { return }
      self.run(self.deck.drop(card: card))
    }
    panel.model.pick = { [weak self] card, folder in
      guard let self else { return }
      self.deck.pick(card: card, folder: folder, at: self.now)
      self.sync()
    }
    // Sessions from before Sotto last quit may still be working.
    if book.hasWork { askSoon(after: 2) }
  }

  // MARK: A take

  /// Takes the take when it hands work to an agent. True means a card has it now and it must
  /// not be typed. Nothing leaves the Mac here: the card waits for the press.
  func open(take: String, heard: String, released: TimeInterval) -> Bool {
    guard let ask = AgentAsks.find(in: heard, spellings: Settings.nameSpellings) else { return false }
    hideCue()
    let effects = deck.open(take: take, ask: ask, projects: projects(), windowTitle: Self.frontWindowTitle(), stamp: Int(Date().timeIntervalSince1970), starts: starts(), at: now)
    if let card = deck.cards.last, card.take == take { self.released[card.id] = released }
    run(effects)
    return true
  }

  /// The title of the window in front. It says which project he is in when he named none.
  /// It is read once, compared with the folder names he picked, and kept nowhere.
  private static func frontWindowTitle() -> String? {
    guard let front = NSWorkspace.shared.frontmostApplication else { return nil }
    let app = AXUIElementCreateApplication(front.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 0.25)
    var window: CFTypeRef?
    guard AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &window) == .success, let window, CFGetTypeID(window) == AXUIElementGetTypeID() else { return nil }
    var title: CFTypeRef?
    // swiftlint:disable:next force_cast
    guard AXUIElementCopyAttributeValue(window as! AXUIElement, kAXTitleAttribute as CFString, &title) == .success else { return nil }
    return title as? String
  }

  // MARK: The keys

  /// Shift plus the key. True when an action card has the key: the press was about that card,
  /// and no text lands.
  func pressKey() -> Bool {
    guard deck.hasKey else { return false }
    run(deck.pressKey(at: now))
    return true
  }

  /// Esc. True when it dropped a card, so the app in front does not get it.
  func escape() -> Bool {
    let effects = deck.escape(at: now)
    guard !effects.isEmpty else { return false }
    run(effects)
    return true
  }

  /// The card's own button: the same as the key, for this card.
  private func press(card: Int) {
    run(deck.press(card: card, at: now))
  }

  // MARK: Doing what the deck decided

  private func run(_ effects: [ActionEffect]) {
    for effect in effects {
      switch effect {
      case .startAgent(let ticket):
        begin(ticket)
      case .closed(let card, let end):
        let since = released[card.id].map { Int((now - $0) * 1000) }
        released[card.id] = nil
        store?.change(card.take) {
          $0.actionOutcome = end.rawValue
          $0.actionMs = since
          if end != .started { $0.outcome = .dropped }
        }
      case .announce(let text):
        announce(text)
      case .notice(let text):
        notice(text)
      }
    }
    sync()
  }

  /// The one place a session can begin. It needs a ticket, and only the deck makes tickets.
  private func begin(_ ticket: AgentTicket) {
    agents.launch(ticket, settings: Settings.engine) { [weak self] result in
      guard let self else { return }
      switch result {
      case .success(let id):
        self.book.add(id: id, name: ticket.name, project: (ticket.folder as NSString).lastPathComponent, at: Date())
        self.save()
        self.run(self.deck.started(card: ticket.card))
        self.askSoon(after: 5)
      case .failure(let failure):
        if let take = self.deck.card(ticket.card)?.take { self.store?.change(take) { $0.actionFailure = failure.word } }
        self.run(self.deck.startFailed(card: ticket.card, failure, at: self.now))
        Chime.problem.play()
      }
    }
  }

  private func sync() {
    panel.show(deck.cards, now: now, key: Settings.key.label, keyCard: deck.keyCard, escapeCard: deck.escapeCard(at: now), above: cardsFrame())
    if deck.cards.isEmpty {
      clock?.invalidate()
      clock = nil
    } else if clock == nil {
      clock = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
        guard let self else { return }
        let effects = self.deck.tick(at: self.now)
        if effects.isEmpty { self.sync() } else { self.run(effects) }
      }
    }
  }

  // MARK: The sessions

  private func save() {
    try? FileManager.default.createDirectory(at: bookFile.deletingLastPathComponent(), withIntermediateDirectories: true)
    guard let data = try? JSONEncoder().encode(book), (try? data.write(to: bookFile, options: .atomic)) != nil else { return }
    // Session names are made of his words. The file is his alone.
    try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: bookFile.path)
  }

  private func askSoon(after delay: TimeInterval) {
    poll?.invalidate()
    let timer = Timer(timeInterval: delay, repeats: false) { [weak self] _ in self?.ask() }
    // In the common modes, so it also fires while the menu is open.
    RunLoop.main.add(timer, forMode: .common)
    poll = timer
  }

  /// Asks the CLI how Sotto's sessions stand, and again later only while one of them works
  /// or the menu is open. With neither, Sotto starts no process.
  private func ask() {
    guard !asking, !book.entries.isEmpty else { return }
    asking = true
    agents.list(settings: Settings.engine) { [weak self] sessions in
      guard let self else { return }
      self.asking = false
      self.unanswered = sessions == nil ? self.unanswered + 1 : 0
      if let sessions {
        let news = self.book.merge(sessions, at: Date())
        self.save()
        for item in news {
          self.notice(item.line)
          self.announce(item.line)
          if case .needsYou = item { Chime.problem.play() } else { Chime.landed.play() }
        }
        for entry in self.book.entries { self.rows[entry.id]?.title = AgentBook.title(of: entry) }
      }
      // A CLI that does not answer is asked less and less often, never every few seconds for ever.
      let wait = min(300, 10 * pow(2, Double(min(self.unanswered, 5))))
      if self.menuOpen { self.askSoon(after: max(3, self.unanswered == 0 ? 3 : wait)) } else if self.book.hasWork { self.askSoon(after: wait) }
    }
  }

  // MARK: For the self-test

  /// Counts and states, no words: what the self-test writes down.
  var stateLine: String {
    let cards = deck.cards.map { card -> String in
      switch card.state {
      case .asking: return "asking"
      case .waiting: return "waiting"
      case .starting: return "starting"
      case .failed(let failure): return "failed:\(failure.word)"
      }
    }
    return "cards=[\(cards.joined(separator: ","))] visible=\(panel.isVisible) sessions=[\(book.entries.map { "\($0.id):\($0.state.rawValue)" }.joined(separator: ","))]"
  }

  func snapshot() -> Data? { panel.snapshot() }

  // MARK: The menu

  /// The sessions Sotto started, in the menu. A click opens one in Terminal.
  func addMenu(to menu: NSMenu) {
    menuOpen = true
    rows = [:]
    guard !book.entries.isEmpty else { return }
    menu.addItem(.separator())
    let head = NSMenuItem(title: "Claude sessions (click to open in Terminal)", action: nil, keyEquivalent: "")
    head.isEnabled = false
    menu.addItem(head)
    for entry in book.rows {
      let item = NSMenuItem(title: AgentBook.title(of: entry), action: #selector(openSession(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = entry.id
      menu.addItem(item)
      rows[entry.id] = item
    }
    ask()
  }

  func menuClosed() {
    menuOpen = false
    rows = [:]
    // With the menu closed and nothing working, Sotto asks nothing.
    if !book.hasWork {
      poll?.invalidate()
      poll = nil
    }
  }

  @objc private func openSession(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    agents.open(id: id, settings: Settings.engine)
  }
}
