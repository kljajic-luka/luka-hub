import Foundation
import SottoCore

/// Runs protocol v2 connector asks and Claude agent sessions inside `Sotto --remote`
/// (ADR 0086 decisions 7 and 10).
///
/// Decides nothing on its own: delegates every rule, digest comparison, reading-time check, and
/// once-per-take latch to `RemoteConnectorRun` and `RemoteAgentRun` in `SottoCore` (which wrap
/// `ConnectorDeck` and `ActionDeck`). Never logs take text, mail, addresses, prompts, or folders.
final class RemoteActionDriver {
  private let connectors: ActionClient
  private let agents: AgentClient
  private let bookFile: URL
  private var connectorRun: RemoteConnectorRun?
  private var agentRun: RemoteAgentRun?
  private var clock: DispatchSourceTimer?

  var say: ((RemoteLine, Int) -> Void)?

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  init(support: URL) {
    connectors = ActionClient(workFolder: support.appendingPathComponent("actions", isDirectory: true))
    agents = AgentClient(workFolder: support.appendingPathComponent("agents", isDirectory: true))
    bookFile = support.appendingPathComponent("agents.json")
  }

  var isActive: Bool { connectorRun != nil || agentRun != nil }

  func openConnector(_ ask: ConnectorAsk) {
    connectors.onStarted = { [weak self] _ in
      guard let self, var run = self.connectorRun else { return }
      let effects = run.started(at: self.now)
      self.connectorRun = run
      self.apply(effects)
    }
    connectors.onStartFailed = { [weak self] _, failure in
      guard let self, var run = self.connectorRun else { return }
      let effects = run.startFailed(failure, at: self.now)
      self.connectorRun = run
      self.apply(effects)
    }
    connectors.onEvent = { [weak self] _, event in
      guard let self, var run = self.connectorRun else { return }
      let effects = run.event(event, at: self.now)
      self.connectorRun = run
      self.apply(effects)
    }
    connectors.onEnded = { [weak self] _ in
      guard let self, var run = self.connectorRun else { return }
      let effects = run.ended(at: self.now)
      self.connectorRun = run
      self.apply(effects)
    }
    let (run, effects) = RemoteConnectorRun.open(
      ask: ask,
      accounts: ActionSettings.accounts,
      connectorsEnabled: ActionSettings.connectors,
      date: Date(),
      zone: .current,
      at: now
    )
    connectorRun = run
    if !run.isEnded { startClock() }
    apply(effects)
  }

  func openAgent(_ ask: AgentAsk) {
    let (run, effects) = RemoteAgentRun.open(
      ask: ask,
      projects: AgentSettings.projects,
      stamp: Int(Date().timeIntervalSince1970),
      at: now
    )
    agentRun = run
    if !run.isEnded { startClock() }
    apply(effects)
  }

  func answer(_ answer: RemoteAnswer) {
    if var run = connectorRun {
      let effects = run.answer(answer, at: now)
      connectorRun = run
      apply(effects)
    } else if var run = agentRun {
      let effects = run.answer(answer, at: now)
      agentRun = run
      apply(effects)
    }
  }

  func badAnswer(_ refusal: RemoteRefusal) {
    guard isActive else { return }
    if var run = connectorRun, !run.isEnded {
      // Never kill or falsely refuse an in-flight send/draft/event that was already held.
      if case .doing = run.card?.state { return }
      let effects = run.answer(.cancel(cardId: 1), at: now)
      connectorRun = run
      guard !effects.isEmpty else { return }
      for effect in effects {
        switch effect {
        case .write(let card, let line): connectors.write(card: card, line: line)
        case .stop(let card): connectors.stop(card: card)
        default: break
        }
      }
      say?(.refused(refusal), RemoteProtocol.actionsVersion)
    } else if var run = agentRun, !run.isEnded {
      // Never kill or falsely refuse an in-flight agent start that was already held.
      if case .starting = run.card?.state { return }
      let effects = run.answer(.cancel(cardId: 1), at: now)
      agentRun = run
      guard !effects.isEmpty else { return }
      say?(.refused(refusal), RemoteProtocol.actionsVersion)
    }
  }

  /// Standard input closed. If a card is still waiting for a hold/pickFolder decision, cancel it
  /// so no call hangs or runs after the phone disconnected. If a send/start is already in flight,
  /// let it finish so its real outcome is reported.
  func stdinClosed() {
    if var run = connectorRun, !run.isEnded {
      if case .doing = run.card?.state { return }
      let effects = run.answer(.cancel(cardId: 1), at: now)
      connectorRun = run
      apply(effects)
    } else if var run = agentRun, !run.isEnded {
      if case .starting = run.card?.state { return }
      let effects = run.answer(.cancel(cardId: 1), at: now)
      agentRun = run
      apply(effects)
    }
  }

  func stopAll() {
    clock?.cancel()
    clock = nil
    connectors.stopAll()
  }

  // MARK: - Executing core effects

  private func apply(_ effects: [RemoteConnectorEffect]) {
    for effect in effects {
      switch effect {
      case .start(let ticket):
        connectors.spawn(ticket, settings: Settings.engine)
      case .write(let card, let line):
        connectors.write(card: card, line: line)
      case .pass(let pass):
        connectors.pass(pass)
      case .allow(let ticket):
        if !connectors.allow(ticket), var run = connectorRun {
          let endedEffects = run.ended(at: now)
          connectorRun = run
          apply(endedEffects)
          return
        }
      case .askAgain(_, let delay):
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
          guard let self, var run = self.connectorRun, !run.isEnded else { return }
          let next = run.askAgain(at: self.now)
          self.connectorRun = run
          self.apply(next)
        }
      case .stop(let card):
        connectors.stop(card: card)
      case .say(let line):
        if line.isLast { stopClock() }
        say?(line, RemoteProtocol.actionsVersion)
      }
    }
  }

  private func apply(_ effects: [RemoteAgentEffect]) {
    for effect in effects {
      switch effect {
      case .startAgent(let ticket):
        agents.launch(ticket, settings: Settings.engine) { [weak self] result in
          guard let self, var run = self.agentRun else { return }
          switch result {
          case .success(let sessionId):
            self.recordSession(id: sessionId, name: ticket.name, folder: ticket.folder)
            let next = run.started(sessionId: sessionId, at: self.now)
            self.agentRun = run
            self.apply(next)
          case .failure(let failure):
            let next = run.startFailed(failure, at: self.now)
            self.agentRun = run
            self.apply(next)
          }
        }
      case .say(let line):
        if line.isLast { stopClock() }
        say?(line, RemoteProtocol.actionsVersion)
      }
    }
  }

  private func recordSession(id: String, name: String, folder: String) {
    var book = (try? Data(contentsOf: bookFile)).flatMap { try? JSONDecoder().decode(AgentBook.self, from: $0) } ?? AgentBook()
    book.add(id: id, name: name, project: (folder as NSString).lastPathComponent, at: Date())
    Self.save(book, to: bookFile)
  }

  static func save(_ book: AgentBook, to file: URL) {
    try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    guard let data = try? JSONEncoder().encode(book), (try? data.write(to: file, options: .atomic)) != nil else { return }
    try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
  }

  private func startClock() {
    guard clock == nil else { return }
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.schedule(deadline: .now() + 0.25, repeating: 0.25)
    timer.setEventHandler { [weak self] in
      guard let self else { return }
      if var run = self.connectorRun, !run.isEnded {
        let effects = run.tick(at: self.now)
        self.connectorRun = run
        if !effects.isEmpty { self.apply(effects) }
      } else if var run = self.agentRun, !run.isEnded {
        let effects = run.tick(at: self.now)
        self.agentRun = run
        if !effects.isEmpty { self.apply(effects) }
      } else {
        self.stopClock()
      }
    }
    timer.resume()
    clock = timer
  }

  private func stopClock() {
    clock?.cancel()
    clock = nil
  }
}

/// `Sotto --remote-sessions`: prints Sotto's Claude Code sessions as one protocol v2 JSON line
/// and exits (ADR 0086 decision 10).
enum RemoteSessionsMode {
  private static var watches: [DispatchSourceProtocol] = []
  private static let agents = AgentClient(workFolder: Settings.support.appendingPathComponent("agents", isDirectory: true))
  private static var finished = false

  static func run() -> Never {
    watchForTheEnd()
    let bookFile = Settings.support.appendingPathComponent("agents.json")
    let initial = loadBook(from: bookFile)
    if initial.entries.isEmpty {
      emitAndExit(initial)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 14) {
      emitAndExit(loadBook(from: bookFile))
    }
    agents.list(settings: Settings.engine) { sessions in
      // Reload from disk right before merging so any session recorded while the CLI ran is kept.
      var latest = loadBook(from: bookFile)
      if let sessions {
        _ = latest.merge(sessions, at: Date())
        RemoteActionDriver.save(latest, to: bookFile)
      }
      emitAndExit(latest)
    }
    dispatchMain()
  }

  private static func loadBook(from file: URL) -> AgentBook {
    (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(AgentBook.self, from: $0) } ?? AgentBook()
  }

  private static func emitAndExit(_ book: AgentBook) -> Never {
    guard !finished else { exit(0) }
    finished = true
    try? FileHandle.standardOutput.write(contentsOf: RemoteSessions.lineData(from: book))
    exit(0)
  }

  private static func watchForTheEnd() {
    let parent = getppid()
    if parent <= 1 { exit(1) }
    let gone = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: .main)
    watches = [gone] + [SIGTERM, SIGINT, SIGHUP].map { number in
      signal(number, SIG_IGN)
      return DispatchSource.makeSignalSource(signal: number, queue: .main)
    }
    for watch in watches {
      watch.setEventHandler { exit(1) }
      watch.resume()
    }
  }
}
