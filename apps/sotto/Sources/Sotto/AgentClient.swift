import Foundation
import SottoCore

/// Starts and follows background sessions with the unmodified local `claude` CLI
/// (ADR 0085 decision 5).
///
/// A session starts from a ticket and nothing else, and only the action deck makes tickets,
/// when Luka pressed. Every argument comes from `AgentLaunch`: this class names no flag of its
/// own. The task goes in on standard input. Sotto reads no token and passes no key: the CLI
/// signs in by itself from the settings folder Luka chose, and a profile that is not on the
/// Claude login starts nothing.
final class AgentClient {
  /// One CLI call at a time, off the main thread.
  private let queue = DispatchQueue(label: "sotto.agents", qos: .userInitiated)
  /// Where the scripts that open a session in Terminal are written.
  private let workFolder: URL
  /// His login shell's search path, asked once.
  private var searchPath: String?
  /// The names a start was tried for. A second try asks the CLI first whether the first one
  /// is there after all: the same work never starts twice.
  private var tried: Set<String> = []
  /// The search path used when the shell did not answer.
  private var fallback: String?

  init(workFolder: URL) {
    self.workFolder = workFolder
  }

  private struct Output {
    /// Nil when the call was stopped at its time limit.
    let status: Int32?
    let out: String
    let errors: String
  }

  private struct Ready {
    let binary: String
    let environment: [String: String]
    let configFolder: String
  }

  /// The one place a session can start. Answers on the main thread with the session's id.
  func launch(_ ticket: AgentTicket, settings: EngineSettings, done: @escaping (Result<String, ActionFailure>) -> Void) {
    queue.async { [self] in
      let result = start(ticket, settings: settings)
      DispatchQueue.main.async { done(result) }
    }
  }

  private func start(_ ticket: AgentTicket, settings: EngineSettings) -> Result<String, ActionFailure> {
    let ready: Ready
    switch prepare(settings, forStart: true) {
    case .success(let found): ready = found
    case .failure(let failure): return .failure(failure)
    }
    var isFolder: ObjCBool = false
    guard FileManager.default.fileExists(atPath: ticket.folder, isDirectory: &isFolder), isFolder.boolValue else { return .failure(.noFolder) }
    guard let arguments = AgentLaunch.startArguments(name: ticket.name) else { return .failure(.unclear) }

    let project = URL(fileURLWithPath: ticket.folder, isDirectory: true)
    // The profile has to be on the Claude login before anything is handed to it. Asked in
    // the project's folder, where the session will run, so the project's own settings count.
    let signIn = run(ready.binary, AgentLaunch.signInArguments, ready, folder: project, input: nil, limit: 15)
    if let problem = AgentLaunch.signInProblem(status: signIn.out) { return .failure(problem) }

    // A second press for the same card: the first start may have worked after all.
    if tried.contains(ticket.name) {
      guard let found = listed(ready) else { return .failure(.unclear) }
      if let session = found.first(where: { $0.name == ticket.name }) { return .success(session.id) }
    }
    tried.insert(ticket.name)
    let started = run(ready.binary, arguments, ready, folder: project, input: ticket.prompt, limit: 30)
    if let id = AgentLaunch.startedID(in: started.out) { return .success(id) }
    let failure = AgentLaunch.startFailure(errors: started.errors)
    guard failure == .unclear else { return .failure(failure) }
    // The CLI said something Sotto does not know. Whether a session is there is asked, not
    // assumed: a second press must never start the same work twice.
    if let session = listed(ready)?.first(where: { $0.name == ticket.name }) { return .success(session.id) }
    return .failure(.unclear)
  }

  private func listed(_ ready: Ready) -> [AgentSession]? {
    AgentLaunch.sessions(in: run(ready.binary, AgentLaunch.listArguments, ready, folder: nil, input: nil, limit: 15).out)
  }

  /// The CLI's list of background sessions, or nil when it could not be read. Answers on the main thread.
  func list(settings: EngineSettings, done: @escaping ([AgentSession]?) -> Void) {
    queue.async { [self] in
      var sessions: [AgentSession]?
      if case .success(let ready) = prepare(settings) { sessions = listed(ready) }
      DispatchQueue.main.async { done(sessions) }
    }
  }

  /// Opens one session in a new Terminal window. Nothing is typed into any window: Terminal
  /// runs a script that Sotto wrote, with the session's id in it.
  func open(id: String, settings: EngineSettings) {
    queue.async { [self] in
      guard case .success(let ready) = prepare(settings), let script = AgentLaunch.attachScript(binary: ready.binary, configFolder: ready.configFolder, id: id) else { return }
      try? FileManager.default.createDirectory(at: workFolder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      // One script at a time: the ones from earlier clicks go first.
      for old in (try? FileManager.default.contentsOfDirectory(at: workFolder, includingPropertiesForKeys: nil)) ?? [] where old.pathExtension == "command" {
        try? FileManager.default.removeItem(at: old)
      }
      let file = workFolder.appendingPathComponent("open-\(id).command")
      // Made for him alone from its first moment.
      guard FileManager.default.createFile(atPath: file.path, contents: Data(script.utf8), attributes: [.posixPermissions: 0o700]) else { return }
      _ = run(AgentLaunch.opener, AgentLaunch.terminalArguments(script: file.path), ready, folder: nil, input: nil, limit: 10)
    }
  }

  // MARK: Getting ready

  /// The CLI, the profile and the environment of a call, or why there is none.
  private func prepare(_ settings: EngineSettings, forStart: Bool = false) -> Result<Ready, ActionFailure> {
    let configFolder = settings.configFolder.trimmingCharacters(in: .whitespacesAndNewlines)
    var isFolder: ObjCBool = false
    guard configFolder.hasPrefix("/"), FileManager.default.fileExists(atPath: configFolder, isDirectory: &isFolder), isFolder.boolValue else { return .failure(.noProfile) }
    let candidates = EngineLaunch.binaryCandidates(setting: settings.binary, home: NSHomeDirectory())
    guard let binary = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else { return .failure(.noCLI) }
    let environment = AgentLaunch.environment(from: ProcessInfo.processInfo.environment, configFolder: configFolder, path: loginPath(forStart: forStart))
    return .success(Ready(binary: binary, environment: environment, configFolder: configFolder))
  }

  /// His login shell's search path. A session runs the project's own checks and hooks, and
  /// those need the tools he installed. Asked once, and only when a session is first needed.
  private func loginPath(forStart: Bool) -> String {
    if let searchPath { return searchPath }
    if !forStart, let fallback { return fallback }
    let shell = getpwuid(getuid()).flatMap { $0.pointee.pw_shell }.map { String(cString: $0) } ?? "/bin/zsh"
    let base = Ready(binary: shell, environment: AgentLaunch.environment(from: ProcessInfo.processInfo.environment, configFolder: "", path: EngineLaunch.path), configFolder: "")
    let asked = run(shell, AgentLaunch.shellArguments, base, folder: nil, input: nil, limit: 8)
    let path = AgentLaunch.searchPath(in: asked.out) ?? AgentLaunch.fallbackPath(home: NSHomeDirectory())
    // A fallback is kept for a list, which needs no tools of his, and asked again for a start.
    if AgentLaunch.searchPath(in: asked.out) != nil { searchPath = path } else { fallback = path }
    return path
  }

  // MARK: One call

  /// Runs one program to its end and returns what it printed. It is given a time limit: a
  /// call that hangs is ended, and reads as a call that said nothing.
  private func run(_ program: String, _ arguments: [String], _ ready: Ready, folder: URL?, input: String?, limit: TimeInterval) -> Output {
    let process = Process()
    let output = Pipe()
    let errors = Pipe()
    let entry = Pipe()
    process.executableURL = URL(fileURLWithPath: program)
    process.arguments = arguments
    process.environment = ready.environment.filter { !$0.value.isEmpty }
    if let folder { process.currentDirectoryURL = folder }
    process.standardOutput = output
    process.standardError = errors
    if input != nil { process.standardInput = entry } else { process.standardInput = FileHandle.nullDevice }
    let exited = DispatchSemaphore(value: 0)
    process.terminationHandler = { _ in exited.signal() }
    do {
      try process.run()
    } catch {
      return Output(status: nil, out: "", errors: "")
    }
    // Both pipes are read while the program runs, so a long answer cannot fill one and stall it.
    let lock = NSLock()
    var printed = Data()
    var complained = Data()
    let readers = DispatchGroup()
    for (pipe, isOutput) in [(output, true), (errors, false)] {
      readers.enter()
      DispatchQueue.global(qos: .utility).async {
        while true {
          let data = pipe.fileHandleForReading.availableData
          if data.isEmpty { break }
          lock.lock()
          if isOutput { printed.append(data) } else { complained.append(data) }
          lock.unlock()
        }
        readers.leave()
      }
    }
    if let input {
      DispatchQueue.global(qos: .userInitiated).async {
        try? entry.fileHandleForWriting.write(contentsOf: Data(input.utf8))
        try? entry.fileHandleForWriting.close()
      }
    }
    let finished = exited.wait(timeout: .now() + limit) == .success
    if !finished {
      process.terminate()
      if exited.wait(timeout: .now() + 2) != .success { kill(process.processIdentifier, SIGKILL) }
    }
    // The background service a start leaves behind may keep the pipes open. It is not waited for.
    _ = readers.wait(timeout: .now() + 0.5)
    lock.lock()
    defer { lock.unlock() }
    return Output(status: finished ? process.terminationStatus : nil, out: String(decoding: printed, as: UTF8.self), errors: String(decoding: complained, as: UTF8.self))
  }
}
