import Foundation
import SottoCore

/// Runs the unmodified local `claude` CLI for one connector ask and passes lines both ways
/// (ADR 0085 decision 7).
///
/// It decides nothing. It starts a run from a ticket, hands every line of the run to the
/// deck, and writes back what the deck says. The two lines that let a call run are written
/// only from a pass or a ticket, and only the deck makes those: a pass for a reading call on
/// the allow-list, a ticket for a changing call after Luka's press. Every argument comes from
/// `ActionLaunch`. Sotto reads no token and passes no key.
final class ActionClient {
  var onStarted: ((Int) -> Void)?
  var onStartFailed: ((Int, ConnectorFailure) -> Void)?
  var onEvent: ((Int, ActionEvent) -> Void)?
  /// The run's output ended by itself.
  var onEnded: ((Int) -> Void)?

  private final class Run {
    let process = Process()
    let entry = Pipe()
    /// Lines go in one after another, off the main thread.
    let writer = DispatchQueue(label: "sotto.action.write")
    private let lock = NSLock()
    private var stopped = false

    var wasStopped: Bool {
      lock.lock()
      defer { lock.unlock() }
      return stopped
    }

    func write(_ line: String) {
      guard !wasStopped else { return }
      writer.async { [entry] in try? entry.fileHandleForWriting.write(contentsOf: Data(line.utf8)) }
    }

    /// Ends the run: no more lines, then asked to go, then ended for good.
    func stop() {
      lock.lock()
      let first = !stopped
      stopped = true
      lock.unlock()
      guard first else { return }
      writer.async { [entry] in try? entry.fileHandleForWriting.close() }
      DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.3) { [process] in
        if process.isRunning { process.terminate() }
      }
      DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 2.3) { [self] in end() }
    }

    func end() {
      let pid = process.processIdentifier
      guard pid > 1, process.isRunning else { return }
      kill(pid, SIGKILL)
    }
  }

  private var runs: [Int: Run] = [:]
  private let workFolder: URL
  /// For the golden set only: the one file of stand-in servers the run gets in place of the
  /// account's connectors.
  private let standIn: String?

  /// - Parameter workFolder: an empty folder of Sotto's own for the CLI to stand in.
  init(workFolder: URL, standIn: String? = nil) {
    self.workFolder = workFolder
    self.standIn = standIn
    // A run that has gone closes the pipe under a write. That must not end Sotto.
    signal(SIGPIPE, SIG_IGN)
  }

  /// Starts the run of a card. Called on the main thread, answers on the main thread. The
  /// take is not handed over here: the deck sends it as a line, once it has seen the servers.
  func spawn(_ ticket: ActionStartTicket, settings: EngineSettings) {
    let card = ticket.card
    func refuse(_ failure: ConnectorFailure) {
      DispatchQueue.main.async { [weak self] in self?.onStartFailed?(card, failure) }
    }
    let checked: EngineSettings
    switch settings.checked() {
    case .success(let good): checked = good
    case .failure(.noConfigFolder): return refuse(.noProfile)
    case .failure: return refuse(.badSetting)
    }
    var isFolder: ObjCBool = false
    guard FileManager.default.fileExists(atPath: checked.configFolder, isDirectory: &isFolder), isFolder.boolValue else { return refuse(.noProfile) }
    let candidates = EngineLaunch.binaryCandidates(setting: checked.binary, home: NSHomeDirectory())
    guard let binary = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else { return refuse(.noCLI) }
    try? FileManager.default.createDirectory(at: workFolder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])

    if runs[card] != nil { stop(card: card) }
    let run = Run()
    let output = Pipe()
    run.process.executableURL = URL(fileURLWithPath: binary)
    if let standIn {
      run.process.arguments = ActionLaunch.goldenArguments(settings: checked, systemPrompt: ActionLaunch.systemPrompt, servers: standIn)
    } else {
      run.process.arguments = ActionLaunch.arguments(settings: checked, systemPrompt: ActionLaunch.systemPrompt)
    }
    run.process.environment = EngineLaunch.environment(from: ProcessInfo.processInfo.environment, configFolder: checked.configFolder)
    run.process.currentDirectoryURL = workFolder
    run.process.standardInput = run.entry
    run.process.standardOutput = output
    run.process.standardError = FileHandle.nullDevice
    do {
      try run.process.run()
    } catch {
      return refuse(.noCLI)
    }
    runs[card] = run
    // One reader, in order. Each line goes to the deck on the main thread, and only while
    // this run is still the card's run.
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      var lines = ActionLines()
      let handle = output.fileHandleForReading
      while true {
        let data = handle.availableData
        if data.isEmpty { break }
        let events = lines.feed(data).flatMap(ActionStream.events(in:))
        guard !events.isEmpty else { continue }
        DispatchQueue.main.async {
          guard let self, self.runs[card] === run else { return }
          events.forEach { self.onEvent?(card, $0) }
        }
      }
      DispatchQueue.main.async {
        guard let self, self.runs[card] === run else { return }
        self.runs[card] = nil
        run.stop()
        self.onEnded?(card)
      }
    }
    DispatchQueue.main.async { [weak self] in
      guard let self, self.runs[card] === run else { return }
      self.onStarted?(card)
    }
  }

  /// A line the deck wrote: a question about the servers, the take, or a refusal.
  func write(card: Int, line: String) {
    runs[card]?.write(line)
  }

  /// Lets one reading call run, with the input it came with.
  func pass(_ pass: ActionPass) {
    guard let line = ActionStream.allowLine(request: pass.request, input: pass.input) else { return }
    runs[pass.card]?.write(line)
  }

  /// Lets the one call he pressed for run, with the input his card was read from. True when
  /// the line went to a run: false means nothing ran.
  @discardableResult
  func allow(_ ticket: ActionTicket) -> Bool {
    guard let run = runs[ticket.card], !run.wasStopped, let line = ActionStream.allowLine(request: ticket.request, input: ticket.input) else { return false }
    run.write(line)
    return true
  }

  func stop(card: Int) {
    guard let run = runs.removeValue(forKey: card) else { return }
    run.stop()
  }

  /// Sotto is quitting. A call that waits for a press is never answered, so it does not run.
  func stopAll() {
    let ending = Array(runs.values)
    for card in Array(runs.keys) { stop(card: card) }
    guard !ending.isEmpty else { return }
    usleep(200_000)
    ending.forEach { $0.end() }
  }
}
