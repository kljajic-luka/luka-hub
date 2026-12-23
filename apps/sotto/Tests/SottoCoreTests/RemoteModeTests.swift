import Foundation
import XCTest

@testable import SottoCore

/// `Sotto --remote` and `Sotto --remote-sessions` as processes: the CLI started must never
/// outlive Sotto, and v2 interactive cards / agent sessions work end-to-end (ADR 0086).
///
/// The app target has no tests of its own, so the real `RemoteMode`, `RemoteActionDriver`,
/// `RemoteSessionsMode`, `EngineClient`, `ActionClient`, and `AgentClient` are compiled here
/// with settings that name a made-up CLI in a temporary folder. Luka's settings, his login
/// and the real CLI are not touched. The planted cases take one line out and have to leave the
/// CLI running, so a later edit that drops the line does not stay green.
final class RemoteModeTests: XCTestCase {
  private static let sources = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Sources/Sotto")
  private static let folder = FileManager.default.temporaryDirectory.appendingPathComponent("sotto-remote-\(UUID().uuidString)")
  private static var built: [String: URL] = [:]
  private var cleanups: [() -> Void] = []

  override func tearDown() {
    cleanups.reversed().forEach { $0() }
    cleanups = []
  }

  override class func tearDown() {
    try? FileManager.default.removeItem(at: folder)
    built = [:]
  }

  /// Writes the recorded answer and then does not go when it is asked to.
  private let answersAndStays = "trap '' TERM; cat \"$FIXTURE\"; while :; do sleep 1; done"
  /// Works without end and does not go when it is asked to.
  private let worksForEver = "trap '' TERM; while :; do sleep 1; done"

  func testTheCLIEndsWhenTheHubAsksSottoToGo() throws {
    let run = try start(cli: worksForEver)
    XCTAssertTrue(run.waitForOutput(#""step":"sent""#))
    let cli = try XCTUnwrap(run.cli())
    run.process.terminate()
    XCTAssertTrue(run.waitForExit())
    XCTAssertTrue(isGone(cli))
  }

  func testTheCLIEndsWhenTheHubIsGone() throws {
    let run = try start(cli: worksForEver, underAParent: true)
    XCTAssertTrue(run.waitForOutput(#""step":"sent""#))
    let cli = try XCTUnwrap(run.cli())
    kill(run.process.processIdentifier, SIGKILL)
    XCTAssertTrue(isGone(cli))
  }

  func testACLIThatStaysAfterItsAnswerIsEndedToo() throws {
    let run = try start(cli: answersAndStays)
    XCTAssertTrue(run.waitForOutput(#""type":"result""#))
    let cli = try XCTUnwrap(run.cli())
    XCTAssertTrue(run.waitForExit())
    XCTAssertEqual(run.process.terminationStatus, 0)
    XCTAssertTrue(isGone(cli))
  }

  func testPlantedNobodyWatchesForTheEnd() throws {
    let run = try start(cli: worksForEver, without: "    watchForTheEnd()\n", in: "CommandLine.swift")
    XCTAssertTrue(run.waitForOutput(#""step":"sent""#))
    let cli = try XCTUnwrap(run.cli())
    run.process.terminate()
    XCTAssertTrue(run.waitForExit())
    XCTAssertFalse(isGone(cli))
  }

  func testPlantedARunThatAnsweredIsForgotten() throws {
    let run = try start(cli: answersAndStays, without: "    unfinished.append(run)\n", in: "EngineClient.swift")
    XCTAssertTrue(run.waitForOutput(#""type":"result""#))
    let cli = try XCTUnwrap(run.cli())
    XCTAssertTrue(run.waitForExit())
    XCTAssertFalse(isGone(cli))
  }

  func testV2NeedsScreenRefusedWithoutStartingCLI() throws {
    let run = try start(
      cli: worksForEver,
      takeLine: #"{"v":2,"text":"","directions":["answer this, I can do Friday"]}"#
    )
    XCTAssertTrue(run.waitForOutput(#""code":"needsScreen""#))
    XCTAssertTrue(run.waitForExit())
    XCTAssertEqual(run.process.terminationStatus, 0)
    XCTAssertFalse(FileManager.default.fileExists(atPath: run.folder.appendingPathComponent("pid").path))
  }

  func testV2AgentHoldStartsSessionEvenWhenMacAutoStartIsOnAndRemoteSessionsListsIt() throws {
    let projectDir = Self.folder.appendingPathComponent("proj-\(UUID().uuidString)/luka-ai-hub")
    try FileManager.default.createDirectory(at: projectDir, withIntermediateDirectories: true)

    let fakeAgentCLI = """
      case "$1" in
        auth)
          echo '{"loggedIn":true,"authMethod":"claude.ai"}'
          ;;
        --bg)
          cat > /dev/null
          echo 'backgrounded · da889c3b · sotto-session'
          ;;
        agents)
          echo '[{"kind":"background","id":"da889c3b","name":"sotto-fix-failing-test-hub-000","state":"working"}]'
          ;;
      esac
      """
    let run = try start(
      cli: fakeAgentCLI,
      takeLine: #"{"v":2,"text":"","directions":["have Claude fix the failing test in the hub"]}"#,
      extraEnv: ["SOTTO_TEST_PROJECT": projectDir.path, "SOTTO_TEST_MAC_AUTO": "1"]
    )
    XCTAssertTrue(run.waitForOutput(#""type":"card""#))
    guard let cardLine = run.lines().first(where: { $0.contains(#""type":"card""#) }),
      let cardData = cardLine.data(using: .utf8),
      let payload = try? JSONDecoder().decode(RemoteCardPayload.self, from: cardData)
    else { return XCTFail("missing agent card line: \(run.lines())") }
    XCTAssertEqual(payload.kind, .agent)
    XCTAssertEqual(payload.readingMs, 700)

    // Wait past reading time; Mac auto-start is on, yet nothing started without hold.
    usleep(850_000)
    XCTAssertTrue(run.process.isRunning)

    let digest = ActionCardDigest.compute(for: payload)
    try run.send(#"{"v":2,"type":"hold","cardId":\#(payload.cardId),"digest":"\#(digest)"}"#)
    XCTAssertTrue(run.waitForOutput(#""kind":"agentStarted""#))
    XCTAssertTrue(run.waitForExit())
    XCTAssertEqual(run.process.terminationStatus, 0)

    // Now run `--remote-sessions` against the same support folder and confirm it lists the session.
    let sessionsRun = try startSessions(supportFolder: run.folder)
    XCTAssertTrue(sessionsRun.waitForExit())
    XCTAssertEqual(sessionsRun.process.terminationStatus, 0)
    let out = sessionsRun.lines().joined(separator: "\n")
    XCTAssertTrue(out.contains(#""type":"sessions""#), out)
    XCTAssertTrue(out.contains(#""id":"da889c3b""#), out)
    XCTAssertTrue(out.contains(#""state":"working""#), out)
  }

  func testMalformedStdinAfterValidHoldDoesNotKillInFlightStart() throws {
    let projectDir = Self.folder.appendingPathComponent("proj-\(UUID().uuidString)/luka-ai-hub")
    try FileManager.default.createDirectory(at: projectDir, withIntermediateDirectories: true)

    let slowAgentCLI = """
      case "$1" in
        auth)
          echo '{"loggedIn":true,"authMethod":"claude.ai"}'
          ;;
        --bg)
          cat > /dev/null
          sleep 0.6
          echo 'backgrounded · abcd1234 · sotto-session'
          ;;
      esac
      """
    let run = try start(
      cli: slowAgentCLI,
      takeLine: #"{"v":2,"text":"","directions":["have Claude fix the failing test in the hub"]}"#,
      extraEnv: ["SOTTO_TEST_PROJECT": projectDir.path]
    )
    XCTAssertTrue(run.waitForOutput(#""type":"card""#))
    guard let cardLine = run.lines().first(where: { $0.contains(#""type":"card""#) }),
      let cardData = cardLine.data(using: .utf8),
      let payload = try? JSONDecoder().decode(RemoteCardPayload.self, from: cardData)
    else { return XCTFail("missing agent card line") }

    usleep(800_000)
    let digest = ActionCardDigest.compute(for: payload)
    try run.send(#"{"v":2,"type":"hold","cardId":\#(payload.cardId),"digest":"\#(digest)"}"#)
    XCTAssertTrue(run.waitForOutput(#""step":"sending""#))

    // Malformed stdin line arrives while the start is already in flight: must be ignored,
    // never killing the in-flight CLI or falsely emitting a refusal!
    try run.send("not valid json")
    XCTAssertTrue(run.waitForOutput(#""kind":"agentStarted""#))
    XCTAssertTrue(run.waitForExit())
    XCTAssertEqual(run.process.terminationStatus, 0)
    let allOut = run.lines().joined(separator: "\n")
    XCTAssertFalse(allOut.contains(#""type":"refused""#), "in-flight start must not emit refusal: \(allOut)")
    XCTAssertTrue(allOut.contains(#""sessionId":"abcd1234""#), allOut)
  }

  // MARK: - A run of the mode

  private final class Mode {
    let process = Process()
    let folder: URL
    let input = Pipe()
    private let output = Pipe()
    private let lock = NSLock()
    private var text = ""

    init(folder: URL) {
      self.folder = folder
      process.standardInput = input
      process.standardOutput = output
      process.standardError = FileHandle.nullDevice
      output.fileHandleForReading.readabilityHandler = { [weak self] handle in
        let data = handle.availableData
        if data.isEmpty { handle.readabilityHandler = nil }
        guard let self else { return }
        self.lock.lock()
        self.text += String(decoding: data, as: UTF8.self)
        self.lock.unlock()
      }
    }

    private var written: String {
      lock.lock()
      defer { lock.unlock() }
      return text
    }

    func lines() -> [String] {
      written.split(separator: "\n").map(String.init)
    }

    func send(_ line: String) throws {
      try input.fileHandleForWriting.write(contentsOf: Data((line + "\n").utf8))
    }

    func waitForOutput(_ part: String) -> Bool { until { self.written.contains(part) } }
    func waitForExit() -> Bool { until { !self.process.isRunning } }

    /// The made-up CLI wrote its own process number down.
    func cli() -> pid_t? {
      let file = folder.appendingPathComponent("pid")
      var pid: pid_t?
      _ = until {
        pid = (try? String(contentsOf: file, encoding: .utf8)).flatMap { pid_t($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        return pid != nil
      }
      return pid
    }
  }

  private func start(
    cli script: String,
    takeLine: String = #"{"v":1,"text":"The marmalade meeting could maybe move to Friday.","directions":["make this shorter"]}"#,
    without line: String? = nil,
    in file: String = "",
    underAParent: Bool = false,
    extraEnv: [String: String] = [:]
  ) throws -> Mode {
    let binary = try Self.build(without: line, in: file)
    let folder = Self.folder.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let fixture = try XCTUnwrap(Bundle.module.url(forResource: "claude-rewrite", withExtension: "ndjson", subdirectory: "Fixtures"))
    let cli = folder.appendingPathComponent("claude")
    let body = "#!/bin/sh\necho $$ > '\(folder.path)/pid'\nFIXTURE='\(fixture.path)'\n\(script)\n"
    try body.write(to: cli, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: cli.path)

    let mode = Mode(folder: folder)
    mode.process.executableURL = underAParent ? URL(fileURLWithPath: "/bin/sh") : binary
    if underAParent { mode.process.arguments = ["-c", "exec 3<&0; \"$0\" <&3 & wait", binary.path] }
    var env = ["SOTTO_TEST_FOLDER": folder.path, "PATH": "/usr/bin:/bin"]
    for (k, v) in extraEnv { env[k] = v }
    mode.process.environment = env
    try mode.process.run()
    cleanups.append {
      if mode.process.isRunning { kill(mode.process.processIdentifier, SIGKILL) }
      if let pid = mode.cli(), pid > 1 { kill(-pid, SIGKILL) }
    }
    try mode.send(takeLine)
    return mode
  }

  private func startSessions(supportFolder: URL) throws -> Mode {
    let binary = try Self.build(without: nil, in: "")
    let mode = Mode(folder: supportFolder)
    mode.process.executableURL = binary
    mode.process.arguments = ["--remote-sessions"]
    mode.process.environment = ["SOTTO_TEST_FOLDER": supportFolder.path, "PATH": "/usr/bin:/bin"]
    try mode.process.run()
    cleanups.append {
      if mode.process.isRunning { kill(mode.process.processIdentifier, SIGKILL) }
    }
    return mode
  }

  /// The mode itself, or the mode with one line taken out of one file.
  private static func build(without line: String?, in file: String) throws -> URL {
    let name = line == nil ? "whole" : file
    if let ready = built[name] { return ready }
    let folder = folder.appendingPathComponent("build-\(name)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var files: [String: String] = [:]
    for source in ["CommandLine.swift", "EngineClient.swift", "ActionClient.swift", "AgentClient.swift", "RemoteActionMode.swift"] {
      var text = try String(contentsOf: sources.appendingPathComponent(source), encoding: .utf8)
      if let line, source == file {
        XCTAssertEqual(text.components(separatedBy: line).count, 2, "the planted line is not there once")
        text = text.replacingOccurrences(of: line, with: "")
      }
      // The rest of CommandLine.swift needs the speech model.
      if source == "CommandLine.swift" { text = "import Foundation\nimport SottoCore\n" + text[try XCTUnwrap(text.range(of: "enum RemoteMode {")).lowerBound...] }
      files[source] = text
    }
    files["main.swift"] = """
      import Foundation
      import SottoCore
      enum Settings {
        static let support = URL(fileURLWithPath: ProcessInfo.processInfo.environment["SOTTO_TEST_FOLDER"]!)
        static let engine = EngineSettings(binary: support.appendingPathComponent("claude").path, configFolder: support.path)
      }
      enum ActionSettings {
        static var connectors = true
        static var accounts: [ActionServer: String] = [.gmail: "me@example.net"]
      }
      enum AgentSettings {
        static var projects: [AgentProject] {
          if let path = ProcessInfo.processInfo.environment["SOTTO_TEST_PROJECT"], !path.isEmpty {
            return [AgentProject(path: path)]
          }
          return []
        }
        static var startsByItself: Bool {
          ProcessInfo.processInfo.environment["SOTTO_TEST_MAC_AUTO"] == "1"
        }
      }
      if CommandLine.arguments.contains("--remote-sessions") {
        RemoteSessionsMode.run()
      }
      RemoteMode.run()
      """
    for (name, text) in files { try text.write(to: folder.appendingPathComponent(name), atomically: true, encoding: .utf8) }
    let products = Bundle(for: RemoteModeTests.self).bundleURL.deletingLastPathComponent()
    let binary = folder.appendingPathComponent("Sotto")
    let compiler = Process()
    compiler.executableURL = URL(fileURLWithPath: "/usr/bin/xcrun")
    compiler.arguments = ["swiftc", "-swift-version", "5", "-Onone", "-suppress-warnings", "-I", products.path, "-L", products.path, "-lSottoCore", "-o", binary.path] + files.keys.sorted().map { folder.appendingPathComponent($0).path }
    try compiler.run()
    compiler.waitUntilExit()
    guard compiler.terminationStatus == 0 else { throw NSError(domain: "RemoteModeTests", code: 1, userInfo: [NSLocalizedDescriptionKey: "the remote mode did not compile"]) }
    built[name] = binary
    return binary
  }

  /// Gone within two seconds. Nobody is left to end it later, so one that is there then stays.
  private func isGone(_ pid: pid_t) -> Bool { until(2) { kill(pid, 0) != 0 } }
}

private func until(_ seconds: TimeInterval = 20, _ check: () -> Bool) -> Bool {
  let end = Date().addingTimeInterval(seconds)
  while Date() < end {
    if check() { return true }
    usleep(20_000)
  }
  return check()
}
