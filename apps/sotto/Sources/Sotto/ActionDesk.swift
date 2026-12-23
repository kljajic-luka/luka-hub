import ApplicationServices
import Cocoa
import SottoCore

/// Everything Sotto does beyond typing: a task handed to an agent, and an ask for his mail,
/// calendar or files (ADR 0085).
///
/// The app hands a take here right after code split it. When the take holds a task for an
/// agent, a card opens and the take is not typed anywhere. Only a ticket starts a session,
/// and only the deck makes one: for the press, reached from Shift plus the key or the
/// card's own button, or, when Luka switched it on in the menu, for a card whose three
/// seconds have passed. A connector ask goes the same way with three tickets: one to start
/// its run after the undo window, a pass for each reading call, and one for the call that
/// changes something, made only by the press.
final class ActionDesk: NSObject {
  private var deck = ActionDeck()
  private var runs: ConnectorDeck
  private let connectors: ActionClient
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
  private var releasedRun: [Int: TimeInterval] = [:]
  /// The connector cards that showed an amber line, for the take's row.
  private var amberRuns: Set<Int> = []
  /// Whether a take may reach the connectors at all. The golden set says yes for its stand-in.
  var connectorsOn: () -> Bool = { ActionSettings.connectors }

  // Set by the app at its start.
  var store: TakeStore?
  var notice: (String) -> Void = { _ in }
  var announce: (String) -> Void = { _ in }
  var hideCue: () -> Void = {}
  /// The frame of the rewrite cards when they show, so these cards go under them.
  var cardsFrame: () -> CGRect? = { nil }
  /// Told with every change here whether one of these cards has the key, so that no rewrite
  /// card says the key is its own: a press for its Undo would send the mail.
  var keyChanged: (Bool) -> Void = { _ in }

  /// The folders a session may start in: the ones Luka picked in the menu. The self-test
  /// passes its own, so it never reads or changes his list.
  private let projects: () -> [AgentProject]
  /// The text in front of him, for an ask about it ("answer this"). The app leaves this nil
  /// and the desk reads the screen itself. The golden run gives its made-up text here, so
  /// it never reads what is really on the screen.
  var screen: (() -> ScreenContext?)?
  /// How a new card's session starts: after the press, unless Luka switched it in the menu.
  private let starts: () -> AgentStart
  /// The address each mail connector sends from.
  private let accounts: () -> [ActionServer: String]
  /// What a connector card became, for the golden set: the card as it left, and how.
  var onRunClosed: ((ConnectorCard, ConnectorEnd) -> Void)?
  /// The connector cards as they stand, for the golden set and the self-test.
  var runCards: [ConnectorCard] { runs.cards }
  /// Off for the golden set: its cards are scored, not shown.
  var shows = true
  /// The day and the time zone a run is told. The golden set fixes them.
  var today: () -> (Date, TimeZone) = { (Date(), .current) }

  /// Drops every connector card that can be dropped: a call that waits is refused.
  func dropRuns() {
    for card in runs.cards { run(runs.drop(card: card.id, at: now)) }
  }

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  /// - Parameter standIn: for the golden set only: a file of stand-in servers, and the source
  ///   they report. The app passes none and runs with the account's connectors.
  init(
    support: URL, projects: @escaping () -> [AgentProject] = { AgentSettings.projects },
    starts: @escaping () -> AgentStart = { AgentSettings.startsByItself ? .auto : .press },
    accounts: @escaping () -> [ActionServer: String] = { ActionSettings.accounts }, standIn: (servers: String, source: String)? = nil
  ) {
    self.projects = projects
    self.starts = starts
    self.accounts = accounts
    runs = standIn.map { ConnectorDeck(trustedSource: $0.source) } ?? ConnectorDeck()
    connectors = ActionClient(workFolder: support.appendingPathComponent("actions", isDirectory: true), standIn: standIn?.servers)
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
    panel.model.pressRun = { [weak self] card in
      guard let self else { return }
      self.run(self.runs.press(card: card, at: self.now))
    }
    panel.model.dropRun = { [weak self] card in
      guard let self else { return }
      self.run(self.runs.drop(card: card, at: self.now))
    }
    connectors.onStarted = { [weak self] card in
      guard let self else { return }
      self.run(self.runs.started(card: card, at: self.now))
    }
    connectors.onStartFailed = { [weak self] card, failure in
      guard let self else { return }
      self.run(self.runs.startFailed(card: card, failure, at: self.now))
    }
    connectors.onEvent = { [weak self] card, event in
      guard let self else { return }
      self.run(self.runs.event(card: card, event, at: self.now))
    }
    connectors.onEnded = { [weak self] card in
      guard let self else { return }
      self.run(self.runs.ended(card: card, at: self.now))
    }
    NotificationCenter.default.addObserver(self, selector: #selector(quitting), name: NSApplication.willTerminateNotification, object: nil)
    // Sessions from before Sotto last quit may still be working.
    if book.hasWork { askSoon(after: 2) }
  }

  // MARK: A take

  /// Takes the take when it hands work to an agent, or asks for his mail, calendar or files.
  /// An answer means a card has it now and it must not be typed: "agent" or "connector", the
  /// word the take's row gets. Nothing leaves the Mac here: an agent card waits for the
  /// press, and a connector card is in its undo window.
  func open(take: String, heard: String, released: TimeInterval) -> String? {
    guard let ask = AgentAsks.find(in: heard, spellings: Settings.nameSpellings) else { return openRun(take: take, heard: heard, released: released) ? "connector" : nil }
    hideCue()
    let effects = deck.open(take: take, ask: ask, projects: projects(), windowTitle: Self.frontWindowTitle(), stamp: Int(Date().timeIntervalSince1970), starts: starts(), at: now)
    if let card = deck.cards.last, card.take == take { self.released[card.id] = released }
    run(effects)
    return "agent"
  }

  /// The same for an ask about his mail, calendar or files. The card opens in its undo
  /// window: nothing is read and nothing is sent until that has passed.
  private func openRun(take: String, heard: String, released: TimeInterval) -> Bool {
    guard connectorsOn(), let ask = ActionAsks.find(in: heard, spellings: Settings.nameSpellings) else { return false }
    hideCue()
    guard ask.needsScreen else {
      place(take: take, ask: ask, context: nil, released: released)
      return true
    }
    // "Answer this": what is in front is read once, as a rewrite reads it (slice 09), and
    // the card opens with it. The take is the card's from here on, so it is typed nowhere.
    if let screen {
      place(take: take, ask: ask, context: screen(), released: released)
    } else {
      Task { @MainActor [weak self] in
        let context = await ScreenReader.read()
        self?.place(take: take, ask: ask, context: context, released: released)
      }
    }
    return true
  }

  private func place(take: String, ask: ConnectorAsk, context: ScreenContext?, released: TimeInterval) {
    let (date, zone) = today()
    let effects = runs.open(take: take, ask: ask, context: context, accounts: accounts(), date: date, zone: zone, at: now)
    if let card = runs.cards.last, card.take == take { releasedRun[card.id] = released }
    run(effects)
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

  /// `pressKey` would be about one of these cards.
  var hasKey: Bool { runs.hasKey || deck.hasKey }

  /// Shift plus the key. True when an action card has the key: the press was about that card,
  /// and no text lands.
  func pressKey() -> Bool {
    // A call that waits, or an answer, comes before a session: it is what he just asked for.
    if runs.hasKey {
      run(runs.pressKey(at: now))
      return true
    }
    guard deck.hasKey else { return false }
    run(deck.pressKey(at: now))
    return true
  }

  /// Esc. True when it dropped a card, so the app in front does not get it.
  func escape() -> Bool {
    let dropped = runs.escape(at: now)
    if !dropped.isEmpty {
      run(dropped)
      return true
    }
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

  /// Does what the connector deck decided. Three lines let something leave or change, and
  /// each is reached only with what the deck made for it: `spawn` with a run ticket, `pass`
  /// with a pass, `allow` with a ticket.
  private func run(_ effects: [ConnectorEffect]) {
    for effect in effects {
      switch effect {
      case .start(let ticket):
        connectors.spawn(ticket, settings: Settings.engine)
      case .write(let card, let line):
        connectors.write(card: card, line: line)
      case .pass(let pass):
        connectors.pass(pass)
      case .allow(let ticket):
        // The run is gone: nothing ran, and the card says it is not known.
        if !connectors.allow(ticket) { run(runs.ended(card: ticket.card, at: now)) }
      case .askAgain(let card, let delay):
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
          guard let self else { return }
          self.run(self.runs.askAgain(card: card))
        }
      case .stop(let card):
        connectors.stop(card: card)
      case .land(_, let text):
        land(text)
      case .closed(let card, let end):
        let since = releasedRun[card.id].map { Int((now - $0) * 1000) }
        releasedRun[card.id] = nil
        var failure: String?
        if case .failed(let why) = card.state { failure = why.word }
        let amber = amberRuns.remove(card.id) != nil
        store?.change(card.take) {
          $0.actionOutcome = end.rawValue
          $0.actionMs = since
          $0.actionFailure = failure
          $0.actionReads = card.reads.count
          $0.actionRefused = card.refused.count
          $0.actionAmber = amber
          if end == .kept || end == .dropped || end == .expired { $0.outcome = .dropped }
        }
        onRunClosed?(card, end)
      case .announce(let text):
        announce(text)
      case .notice(let text):
        notice(text)
      }
    }
    sync()
  }

  /// Puts an answer at the cursor. With nowhere to type, it goes to the clipboard.
  private func land(_ text: String) {
    let focus = Inserter.focus()
    if Inserter.insert(text, into: focus) != nil {
      Chime.landed.play()
      return
    }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(text, forType: .string)
    notice("Nowhere to type · Copied")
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
    for card in runs.cards {
      if case .held(let sheet) = card.state, sheet.lines.contains(where: \.amber) { amberRuns.insert(card.id) }
    }
    // One card says the key is its own: a connector card first, as in `pressKey`.
    let runKey = runs.keyCard
    let runEscape = runs.escapeCard(at: now)
    panel.show(
      deck.cards, runs: shows ? runs.cards : [], now: now, key: Settings.key.label, keyCard: runKey == nil ? deck.keyCard : nil, escapeCard: runEscape == nil ? deck.escapeCard(at: now) : nil,
      runKey: runKey, runEscape: runEscape, above: cardsFrame())
    keyChanged(hasKey)
    if deck.cards.isEmpty, runs.cards.isEmpty {
      clock?.invalidate()
      clock = nil
    } else if clock == nil {
      let timer = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in
        guard let self else { return }
        let effects = self.deck.tick(at: self.now)
        let ran = self.runs.tick(at: self.now)
        if !ran.isEmpty { self.run(ran) }
        if effects.isEmpty { self.sync() } else { self.run(effects) }
      }
      // In the common modes, so the undo window also ends while a menu is open.
      RunLoop.main.add(timer, forMode: .common)
      clock = timer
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
    let asks = runs.cards.map { card -> String in
      switch card.state {
      case .heard: return "heard"
      case .connecting: return "connecting"
      case .working: return "working:\(card.reads.count)"
      case .held(let sheet): return "held:\(sheet.kind.rawValue)"
      case .doing: return "doing"
      case .answer: return "answer"
      case .failed(let failure): return "failed:\(failure.word)"
      }
    }
    return "cards=[\(cards.joined(separator: ","))] runs=[\(asks.joined(separator: ","))] visible=\(panel.isVisible) sessions=[\(book.entries.map { "\($0.id):\($0.state.rawValue)" }.joined(separator: ","))]"
  }

  func snapshot() -> Data? { panel.snapshot() }

  /// Sotto is quitting. A call that waits for a press is never answered, so it does not run.
  @objc private func quitting() { connectors.stopAll() }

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
