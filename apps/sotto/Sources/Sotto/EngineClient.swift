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

    /// Sotto ended the run itself (a dropped card, the time limit).
    var wasStopped: Bool {
      lock.lock()
      defer { lock.unlock() }
      return stopped
    }

    func stop() {
      lock.lock()
      stopped = true
      lock.unlock()
      guard process.isRunning else { return }
      process.terminate()
      // A process that does not go when asked is ended for good a moment later, so a run
      // Sotto stopped can never go on searching and reading.
      let process = process
      DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + Self.grace) {
        if process.isRunning { kill(process.processIdentifier, SIGKILL) }
      }
    }

    static let grace: TimeInterval = 2
  }

  private var runs: [Int: Run] = [:]
  private let workFolder: URL

  /// - Parameter workFolder: an empty folder of Sotto's own for the CLI to stand in, so it
  ///   finds no project, no instructions file and nothing of Luka's to read.
  init(workFolder: URL) {
    self.workFolder = workFolder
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
    // One reader, in order: every piece of output is parsed before the exit is looked at, so
    // the last line (the result) can never arrive after the verdict.
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let handle = output.fileHandleForReading
      while true {
        let data = handle.availableData
        if data.isEmpty { break }
        let events = run.parser.feed(data)
        run.events += events
        // The first line says which tools the run has and how it signed in. Wrong tools, a
        // key billed by the token, or work before that line was read end the run here. The
        // card is told at once: the stream of a run that is slow to go is not waited for.
        for event in events where run.refusal == nil {
          guard let refusal = run.watch.refusal(after: event) else { continue }
          run.refusal = refusal
          run.stop()
          DispatchQueue.main.async {
            guard let self, self.runs[card] === run else { return }
            self.runs[card] = nil
            run.timeout?.cancel()
            self.onStartFailed?(card, refusal)
          }
        }
        if !events.isEmpty, run.refusal == nil {
          DispatchQueue.main.async { events.forEach { self?.onEvent?(card, $0) } }
        }
      }
      // The stream has ended, so everything the run had to say is here. Its exit is waited for
      // a moment and never without end: `waitUntilExit` was seen to hang on a process that had
      // long gone, which left a card working for ever. The result line decides the outcome, so
      // an exit code that did not arrive in time costs nothing.
      let gone = exited.wait(timeout: .now() + 3) == .success
      run.events += run.parser.finish()
      let exit: Int32? = run.wasStopped || !gone || run.process.isRunning ? nil : run.process.terminationStatus
      let outcome = ClaudeStream.outcome(events: run.events, exitCode: exit)
      var refusal = run.refusal
      // An answer from a run whose first line never came was checked by nobody.
      if refusal == nil, case .answer = outcome, run.watch.unchecked { refusal = .wrongTools }
      DispatchQueue.main.async {
        run.timeout?.cancel()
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
  /// asked, so each run gets a short moment and is then ended for good.
  func stopAll() {
    let ending = Array(runs.values)
    for card in Array(runs.keys) { stop(card: card) }
    guard ending.contains(where: { $0.process.isRunning }) else { return }
    usleep(200_000)
    for run in ending where run.process.isRunning { kill(run.process.processIdentifier, SIGKILL) }
  }

  private func failStart(_ card: Int, _ failure: CardFailure) {
    DispatchQueue.main.async { [weak self] in self?.onStartFailed?(card, failure) }
  }
}
