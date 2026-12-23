import Foundation
import SottoCore

/// Runs the unmodified local `claude` CLI for a card (ADR 0084 decision 6).
///
/// It takes a ticket and nothing else. A ticket is made only by the deck, for a take that holds
/// a direction, after the undo window: there is no way to hand this class a plain take or
/// audio. The text goes in on standard input and the CLI's events come back as they happen.
/// Sotto reads no token and passes no key: the CLI signs in by itself from the settings folder
/// Luka chose, and its environment is the short allow-list of `EngineLaunch`.
final class EngineClient {
  /// A rewrite is short work, and research reads a few pages. A run that takes longer than
  /// this is stopped.
  static func limit(for tools: EngineTools) -> TimeInterval {
    tools == .none ? 90 : 300
  }

  var onEvent: ((Int, EngineEvent) -> Void)?
  var onDone: ((Int, EngineOutcome) -> Void)?
  var onStartFailed: ((Int, CardFailure) -> Void)?

  private final class Run {
    let process = Process()
    var parser = ClaudeStreamParser()
    var events: [EngineEvent] = []
    var timeout: DispatchWorkItem?
    /// Checks every event against the tools of the ticket. Only the reader thread touches it.
    var watch: RunWatch
    /// Why Sotto stopped the run. Only the reader thread touches it.
    var refusal: CardFailure?

    init(tools: EngineTools) {
      watch = RunWatch(tools: tools)
    }
    private let lock = NSLock()
    private var stopped = false
    private var over = false

    /// Sotto ended the run itself (a dropped card, the time limit).
    var wasStopped: Bool {
      lock.lock()
      defer { lock.unlock() }
      return stopped
    }

    /// Everything of the run has been ended. Until then its card may be done and its process alive.
    var isOver: Bool {
      lock.lock()
      defer { lock.unlock() }
      return over
    }

    /// Asks the run to go and, a moment later, ends whatever is left of it. `atOnce` leaves
    /// out the moment: for a run Sotto refused, which is owed none.
    func stop(atOnce: Bool = false) {
      lock.lock()
      stopped = true
      lock.unlock()
      if process.isRunning { process.terminate() }
      if atOnce {
        end()
      } else {
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + Self.grace) { [self] in end() }
      }
    }

    /// Ends the run for good. The CLI is started as the leader of a process group of its own,
    /// so the signal goes to the group: a helper it started, or one that does not go when
    /// asked, cannot search, read or hold the pipe after Sotto stopped the run.
    ///
    /// A helper that put itself in a group of its own is out of reach of this, as it is of
    /// any signal to the run. The CLI is started with two reading tools at most, and its
    /// output is no longer read, so such a helper can reach nothing of Sotto's.
    func end() {
      let pid = process.processIdentifier
      // Zero would name Sotto's own group. A run that never started has nothing to end.
      guard pid > 1 else { return }
      // A helper that was being started while the signal went out is not in the group yet,
      // so the signal is sent until nobody is left to answer it.
      for _ in 0..<5 where kill(-pid, SIGKILL) == 0 { usleep(20_000) }
      if process.isRunning { kill(pid, SIGKILL) }
      lock.lock()
      over = true
      lock.unlock()
    }

    static let grace: TimeInterval = 2
  }

  private var runs: [Int: Run] = [:]
  /// Every run that is not over yet. A run leaves `runs` as soon as its card has an answer or is
  /// dropped, and what is left of it goes a moment later. If Sotto ends inside that moment, this
  /// is how the run is still found.
  private var unfinished: [Run] = []
  private let workFolder: URL

  /// - Parameter workFolder: an empty folder of Sotto's own for the CLI to stand in, so it
  ///   finds no project, no instructions file and nothing of Luka's to read.
  init(workFolder: URL) {
    self.workFolder = workFolder
    // A run that ends before it has read its text closes the pipe under the write. That is an
    // error to the write and must not be a signal that ends Sotto.
    signal(SIGPIPE, SIG_IGN)
  }

  var isRunning: Bool { !runs.isEmpty }

  /// Called on the main thread. Answers on the main thread. True when a process was started
  /// and handed the text: false means nothing left this Mac.
  @discardableResult
  func start(_ ticket: RunTicket, settings: EngineSettings) -> Bool {
    let checked: EngineSettings
    switch settings.checked() {
    case .success(let ok): checked = ok
    case .failure(.noConfigFolder):
      failStart(ticket.card, .noProfile)
      return false
    case .failure:
      failStart(ticket.card, .badSetting)
      return false
    }
    var isFolder: ObjCBool = false
    guard FileManager.default.fileExists(atPath: checked.configFolder, isDirectory: &isFolder), isFolder.boolValue else {
      failStart(ticket.card, .noProfile)
      return false
    }
    let candidates = EngineLaunch.binaryCandidates(setting: checked.binary, home: NSHomeDirectory())
    guard let binary = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
      failStart(ticket.card, .noCLI)
      return false
    }
    try? FileManager.default.createDirectory(at: workFolder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])

    // A card has one run. One that is still there when the next starts is stopped first.
    if runs[ticket.card] != nil { stop(card: ticket.card) }
    let run = Run(tools: ticket.tools)
    let input = Pipe()
    let output = Pipe()
    run.process.executableURL = URL(fileURLWithPath: binary)
    run.process.arguments = EngineLaunch.arguments(settings: checked, systemPrompt: ticket.systemPrompt, tools: ticket.tools)
    run.process.environment = EngineLaunch.environment(from: ProcessInfo.processInfo.environment, configFolder: checked.configFolder)
    run.process.currentDirectoryURL = workFolder
    run.process.standardInput = input
    run.process.standardOutput = output
    run.process.standardError = FileHandle.nullDevice

    let card = ticket.card
    let exited = DispatchSemaphore(value: 0)
    run.process.terminationHandler = { _ in exited.signal() }
    do {
      try run.process.run()
    } catch {
      failStart(card, .noCLI)
      return false
    }
    runs[card] = run
    unfinished.removeAll { $0.isOver }
    unfinished.append(run)
    // One reader, in order: every piece of output is parsed before the exit is looked at, so
    // the last line (the result) can never arrive after the verdict.
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let handle = output.fileHandleForReading
      // The result line is the run's last word. A process that lingers after it, or a helper
      // that holds the pipe open, is not waited for.
      var ended = false
      while !ended {
        let data = handle.availableData
        if data.isEmpty { break }
        var events = run.parser.feed(data)
        // The first result line is the run's last word, however the bytes arrived: what a
        // run writes after it is not read.
        if let last = events.firstIndex(where: { if case .finished = $0 { return true } else { return false } }) {
          events = Array(events[...last])
          ended = true
        }
        run.events += events
        // The first line says which tools the run has and how it signed in. Wrong tools, a
        // key billed by the token, or work before that line was read end the run here. The
        // card is told at once: the stream of a run that is slow to go is not waited for.
        for event in events where run.refusal == nil {
          guard let refusal = run.watch.refusal(after: event) else { continue }
          run.refusal = refusal
          run.stop(atOnce: true)
          DispatchQueue.main.async {
            guard let self, self.runs[card] === run else { return }
            self.runs[card] = nil
            run.timeout?.cancel()
            self.onStartFailed?(card, refusal)
          }
        }
        if !events.isEmpty, run.refusal == nil {
          // Only while this run is still the card's run: nothing of a stopped run arrives.
          DispatchQueue.main.async {
            guard let self, self.runs[card] === run else { return }
            events.forEach { self.onEvent?(card, $0) }
          }
        }
      }
      // The stream has ended, so everything the run had to say is here. Its exit is waited for
      // a moment and never without end: `waitUntilExit` was seen to hang on a process that had
      // long gone, which left a card working for ever. The result line decides the outcome, so
      // an exit code that did not arrive in time costs nothing.
      let gone = exited.wait(timeout: .now() + (ended ? 1 : 3)) == .success
      run.events += run.parser.finish()
      let exit: Int32? = run.wasStopped || !gone || run.process.isRunning ? nil : run.process.terminationStatus
      let outcome = ClaudeStream.outcome(events: run.events, exitCode: exit)
      // Whatever is left of a run that has said its last word goes now: a helper at once, the
      // CLI itself asked first, so it can finish what it was writing to its own folder.
      if gone { run.end() } else { run.stop() }
      var refusal = run.refusal
      // An answer from a run whose first line never came was checked by nobody.
      if refusal == nil, case .answer = outcome, run.watch.unchecked { refusal = .wrongTools }
      DispatchQueue.main.async {
        run.timeout?.cancel()
        // The words of a run that is over are not kept.
        self?.unfinished.removeAll { $0.isOver }
        guard let self, self.runs[card] === run else { return }
        self.runs[card] = nil
        if let refusal { self.onStartFailed?(card, refusal) } else { self.onDone?(card, outcome) }
      }
    }
    // The text is written and the pipe closed: the CLI gets this message and nothing after it.
    let message = Data(ticket.prompt.utf8)
    DispatchQueue.global(qos: .userInitiated).async {
      try? input.fileHandleForWriting.write(contentsOf: message)
      try? input.fileHandleForWriting.close()
    }
    let timeout = DispatchWorkItem { [weak self, weak run] in
      guard let self, let run, self.runs[card] === run else { return }
      run.stop()
      // The reader ends the card when the stream closes. If something still holds the pipe
      // open, the card is not left working: it ends here.
      DispatchQueue.main.asyncAfter(deadline: .now() + Run.grace + 3) { [weak self] in
        guard let self, self.runs[card] === run else { return }
        self.runs[card] = nil
        self.onDone?(card, .failed(.stoppedEarly, nil))
      }
    }
    run.timeout = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.limit(for: ticket.tools), execute: timeout)
    return true
  }

  /// The card was dropped: the run ends and its answer is not waited for.
  func stop(card: Int) {
    guard let run = runs.removeValue(forKey: card) else { return }
    run.timeout?.cancel()
    run.stop()
  }

  /// Sotto is quitting. Nothing is there a moment later to end a run that does not go when
  /// asked, so each run gets a short moment and is then ended for good. That holds for a run
  /// that has already answered and is slow to go, too: its card is done, its process is not.
  func stopAll(patience: TimeInterval = 0.2) {
    for card in Array(runs.keys) { stop(card: card) }
    let ending = unfinished.filter { !$0.isOver }
    unfinished = []
    let until = Date().addingTimeInterval(patience)
    while ending.contains(where: { $0.process.isRunning }), Date() < until { usleep(20_000) }
    ending.forEach { $0.end() }
  }

  private func failStart(_ card: Int, _ failure: CardFailure) {
    DispatchQueue.main.async { [weak self] in self?.onStartFailed?(card, failure) }
  }
}
