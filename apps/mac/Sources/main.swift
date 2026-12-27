import Cocoa
import IOKit.pwr_mgt
import UserNotifications
import WebKit

/// 3001 unless `LUKA_HUB_PORT` says otherwise (the QA launch probe uses a throwaway hub).
private let hubPort = Int(ProcessInfo.processInfo.environment["LUKA_HUB_PORT"] ?? "") ?? 3001
/// When set, the app records what its web view shows from reveal on, writes it here as JSON
/// and quits (`ops/qa/launch-probe.mjs`, ADR 0048 A4).
private let launchProbePath = ProcessInfo.processInfo.environment["LUKA_HUB_LAUNCH_PROBE"]
private let launchStart = Date()
private let hubBaseURL = URL(string: "http://127.0.0.1:\(hubPort)/")!
private let hubHealthURL = URL(string: "http://127.0.0.1:\(hubPort)/api/health")!
private let hubActiveRunsURL = URL(string: "http://127.0.0.1:\(hubPort)/api/runs/active")!
private let hubAutoRunsURL = URL(string: "http://127.0.0.1:\(hubPort)/api/auto-runs")!
/// The server exits with this code after a one-tap update has built the new version (ADR 0028).
private let hubRestartExitCode: Int32 = 75
private let maxLogBytes: UInt64 = 5 * 1024 * 1024

/// Whose commits the hub makes comes from this Mac's own git settings, never from the code.
private enum GitSettings {
  static let globalEmail: String? = {
    let git = Process()
    git.executableURL = URL(fileURLWithPath: "/usr/bin/git")
    git.arguments = ["config", "--global", "user.email"]
    let out = Pipe()
    git.standardOutput = out
    git.standardError = FileHandle.nullDevice
    do { try git.run() } catch { return nil }
    let data = out.fileHandleForReading.readDataToEndOfFile()
    git.waitUntilExit()
    let email = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    return email.isEmpty ? nil : email
  }()
}

private func loadHubEnvFile(repoRoot: String) -> [String: String] {
  var env = ProcessInfo.processInfo.environment
  let home = FileManager.default.homeDirectoryForCurrentUser.path
  let defaultPaths = [
    "\(home)/.local/bin",
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin"
  ]
  let existing = (env["PATH"] ?? "").split(separator: ":").map(String.init)
  var seen = Set<String>()
  var merged: [String] = []
  for p in defaultPaths + existing where !p.isEmpty && !seen.contains(p) {
    seen.insert(p)
    merged.append(p)
  }
  env["PATH"] = merged.joined(separator: ":")
  env["CLAUDE_CONFIG_DIR"] = env["CLAUDE_CONFIG_DIR"] ?? "\(home)/.claude-personal"
  env["PERSONAL_GIT_NAME"] = env["PERSONAL_GIT_NAME"] ?? "Luka Kljajic"
  env["HUB_WORKSPACE_ROOTS"] = env["HUB_WORKSPACE_ROOTS"] ?? "\(home)/Desktop/MaliRitam"
  env["LUKA_HUB_SUPERVISOR"] = "mac-app"

  let envFile = URL(fileURLWithPath: repoRoot).appendingPathComponent(".hub/mac-app.env").path
  if let content = try? String(contentsOfFile: envFile, encoding: .utf8) {
    for rawLine in content.split(separator: "\n", omittingEmptySubsequences: true) {
      let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
      if line.isEmpty || line.hasPrefix("#") { continue }
      guard let eq = line.firstIndex(of: "=") else { continue }
      let key = String(line[..<eq]).trimmingCharacters(in: .whitespaces)
      var val = String(line[line.index(after: eq)...]).trimmingCharacters(in: .whitespaces)
      if (val.hasPrefix("\"") && val.hasSuffix("\"")) || (val.hasPrefix("'") && val.hasSuffix("'")) {
        val = String(val.dropFirst().dropLast())
      }
      if !key.isEmpty {
        env[key] = val.replacingOccurrences(of: "$HOME", with: home)
      }
    }
  }
  if env["PERSONAL_GIT_EMAIL"] == nil, let email = GitSettings.globalEmail {
    env["PERSONAL_GIT_EMAIL"] = email
  }
  return env
}

actor ServerSupervisor {
  private let repoRoot: String
  private let nodeBin: String
  private var process: Process?
  private var logHandle: FileHandle?
  private var launchedByUs = false
  private var terminating = false
  private var unexpectedCrashes = 0
  private let session: URLSession

  var onUpdateReloadFree: (@MainActor @Sendable () -> Void)?
  var onServerFailed: (@MainActor @Sendable (String, String) -> Void)?

  init(repoRoot: String, nodeBin: String) {
    self.repoRoot = repoRoot
    self.nodeBin = nodeBin
    let cfg = URLSessionConfiguration.ephemeral
    cfg.waitsForConnectivity = false
    self.session = URLSession(configuration: cfg)
  }

  func setCallbacks(
    onUpdateReloadFree: @escaping @MainActor @Sendable () -> Void,
    onServerFailed: @escaping @MainActor @Sendable (String, String) -> Void
  ) {
    self.onUpdateReloadFree = onUpdateReloadFree
    self.onServerFailed = onServerFailed
  }

  func authToken() -> String? {
    let env = loadHubEnvFile(repoRoot: repoRoot)
    let tok = env["HUB_TOKEN"]?.trimmingCharacters(in: .whitespacesAndNewlines)
    return (tok?.isEmpty == false) ? tok : nil
  }

  func fetchData(url: URL, timeout: TimeInterval) async -> Data? {
    var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
    if let token = authToken() {
      req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    }
    do {
      let (data, resp) = try await session.data(for: req)
      guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
        return nil
      }
      return data
    } catch {
      return nil
    }
  }

  /// POST a JSON body with the hub token; returns the status (0 when unreachable) and body.
  func postJSON(url: URL, body: [String: Any], timeout: TimeInterval) async -> (status: Int, data: Data?) {
    var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if let token = authToken() {
      req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    }
    req.httpBody = try? JSONSerialization.data(withJSONObject: body)
    do {
      let (data, resp) = try await session.data(for: req)
      return ((resp as? HTTPURLResponse)?.statusCode ?? 0, data)
    } catch {
      return (0, nil)
    }
  }

  func isHealthy(timeout: TimeInterval = 0.6) async -> Bool {
    guard let data = await fetchData(url: hubHealthURL, timeout: timeout) else { return false }
    if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let ok = obj["ok"] as? Bool {
      return ok
    }
    return false
  }

  func countActiveWork(timeout: TimeInterval = 1.2) async -> Int {
    async let activeData = fetchData(url: hubActiveRunsURL, timeout: timeout)
    async let autoData = fetchData(url: hubAutoRunsURL, timeout: timeout)

    var total = 0
    if let data = await activeData,
       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let runs = obj["runs"] as? [[String: Any]] {
      total += runs.filter { ($0["status"] as? String) == "running" }.count
    }
    if let data = await autoData,
       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let runs = obj["runs"] as? [[String: Any]] {
      total += runs.filter { ($0["live"] as? Bool) == true || ($0["status"] as? String) == "running" }.count
    }
    return total
  }

  func ensureRunning() async throws -> Bool {
    if await isHealthy(timeout: 0.45) {
      return true
    }
    try spawnProcess()
    let deadline = Date().addingTimeInterval(15.0)
    while Date() < deadline {
      if await isHealthy(timeout: 0.35) {
        unexpectedCrashes = 0
        return true
      }
      try? await Task.sleep(nanoseconds: 120_000_000)
    }
    let logPath = URL(fileURLWithPath: repoRoot).appendingPathComponent(".hub/server.log").path
    throw NSError(
      domain: "LukaHubMac",
      code: 3,
      userInfo: [NSLocalizedDescriptionKey: "The local server did not answer on port \(hubPort) within 15s.\nLog: \(logPath)"]
    )
  }

  func restartOwnedServer() async throws -> Bool {
    await stopOwnedServer()
    unexpectedCrashes = 0
    return try await ensureRunning()
  }

  func stopOwnedServer() async {
    terminating = true
    guard launchedByUs, let proc = process else {
      try? logHandle?.close()
      logHandle = nil
      return
    }
    if proc.isRunning {
      proc.terminate()
      let deadline = Date().addingTimeInterval(10.0)
      while proc.isRunning && Date() < deadline {
        try? await Task.sleep(nanoseconds: 80_000_000)
      }
      if proc.isRunning {
        kill(proc.processIdentifier, SIGKILL)
      }
    }
    process = nil
    launchedByUs = false
    try? logHandle?.close()
    logHandle = nil
  }

  func beginRestartCycle() {
    terminating = false
  }

  private func rotateLogIfNeeded(at logFile: URL) {
    let fm = FileManager.default
    guard let attrs = try? fm.attributesOfItem(atPath: logFile.path),
          let size = attrs[.size] as? UInt64,
          size >= maxLogBytes else { return }
    let rotated = logFile.appendingPathExtension("1")
    try? fm.removeItem(at: rotated)
    try? fm.moveItem(at: logFile, to: rotated)
  }

  private func spawnProcess() throws {
    if let existing = process, existing.isRunning { return }
    let fm = FileManager.default
    let serverEntry = URL(fileURLWithPath: repoRoot).appendingPathComponent("apps/server/dist/index.js").path
    guard fm.fileExists(atPath: serverEntry) else {
      throw NSError(
        domain: "LukaHubMac",
        code: 1,
        userInfo: [NSLocalizedDescriptionKey: "Missing server build at \(serverEntry). Run `npm run build` in \(repoRoot)."]
      )
    }
    guard fm.isExecutableFile(atPath: nodeBin) else {
      throw NSError(
        domain: "LukaHubMac",
        code: 2,
        userInfo: [NSLocalizedDescriptionKey: "Node binary not executable at \(nodeBin)."]
      )
    }

    let hubDir = URL(fileURLWithPath: repoRoot).appendingPathComponent(".hub")
    try fm.createDirectory(at: hubDir, withIntermediateDirectories: true)
    let logFile = hubDir.appendingPathComponent("server.log")
    rotateLogIfNeeded(at: logFile)
    if !fm.fileExists(atPath: logFile.path) {
      fm.createFile(atPath: logFile.path, contents: nil)
    }
    let handle = try FileHandle(forWritingTo: logFile)
    try handle.seekToEnd()
    logHandle = handle

    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: nodeBin)
    proc.arguments = [serverEntry]
    proc.currentDirectoryURL = URL(fileURLWithPath: repoRoot)
    proc.environment = loadHubEnvFile(repoRoot: repoRoot)
    proc.standardOutput = handle
    proc.standardError = handle
    proc.terminationHandler = { [weak self] terminated in
      Task { await self?.handleTermination(terminated) }
    }

    terminating = false
    try proc.run()
    process = proc
    launchedByUs = true
  }

  private func handleTermination(_ terminated: Process) async {
    guard process === terminated else { return }
    process = nil
    try? logHandle?.close()
    logHandle = nil
    guard !terminating else { return }

    if terminated.terminationStatus == hubRestartExitCode {
      do {
        if try await ensureRunning(), let cb = onUpdateReloadFree {
          await cb()
        }
      } catch {
        if let onFail = onServerFailed {
          let logPath = URL(fileURLWithPath: repoRoot).appendingPathComponent(".hub/server.log").path
          await onFail("Restart after update failed", "\(error.localizedDescription)\nLog: \(logPath)")
        }
      }
      return
    }

    unexpectedCrashes += 1
    if unexpectedCrashes <= 3 {
      let backoffNs = UInt64(pow(2.5, Double(unexpectedCrashes - 1)) * 1_000_000_000)
      try? await Task.sleep(nanoseconds: backoffNs)
      guard !terminating else { return }
      if (try? await ensureRunning()) == true {
        if let cb = onUpdateReloadFree { await cb() }
        return
      }
    }

    if let onFail = onServerFailed {
      let logPath = URL(fileURLWithPath: repoRoot).appendingPathComponent(".hub/server.log").path
      await onFail(
        "Luka Hub server stopped",
        "The background server exited with code \(terminated.terminationStatus).\nCheck logs at:\n\(logPath)"
      )
    }
  }
}

/// The system's accessibility display settings, sent to the page as `data-*` flags on `<html>`
/// (ADR 0048 E2, report 4.7). Reduce Transparency matters most: Safari has no CSS query for it.
/// The page reads `window.__lukaNativeA11y` at load and `window.__lukaSetNativeA11y(flags)` on change.
enum NativeA11y {
  @MainActor static func current() -> [String: Bool] {
    let ws = NSWorkspace.shared
    return [
      "reduceMotion": ws.accessibilityDisplayShouldReduceMotion,
      "reduceTransparency": ws.accessibilityDisplayShouldReduceTransparency,
      "increaseContrast": ws.accessibilityDisplayShouldIncreaseContrast
    ]
  }

  static func script(_ flags: [String: Bool]) -> String {
    let json = flags.keys.sorted().map { "\"\($0)\":\(flags[$0] == true)" }.joined(separator: ",")
    return "window.__lukaNativeA11y={\(json)};window.__lukaSetNativeA11y&&window.__lukaSetNativeA11y(window.__lukaNativeA11y);"
  }
}

/// Low Power Mode and heat (ADR 0066 slice 03): the page stops everything that moves by itself.
/// It reads `window.__lukaNativePower` at load and `window.__lukaSetNativePower(power)` on change.
enum NativePower {
  static func script() -> String {
    let info = ProcessInfo.processInfo
    let thermal: String
    switch info.thermalState {
    case .fair: thermal = "fair"
    case .serious: thermal = "serious"
    case .critical: thermal = "critical"
    default: thermal = "nominal"
    }
    let json = "{\"lowPower\":\(info.isLowPowerModeEnabled),\"thermal\":\"\(thermal)\"}"
    return "window.__lukaNativePower=\(json);window.__lukaSetNativePower&&window.__lukaSetNativePower(window.__lukaNativePower);"
  }

  static let notifications: [Notification.Name] = [.NSProcessInfoPowerStateDidChange, ProcessInfo.thermalStateDidChangeNotification]
}

final class WindowController: NSObject, NSWindowDelegate {
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    sender.orderOut(nil)
    return false
  }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, UNUserNotificationCenterDelegate {
  var window: NSWindow!
  var webView: WKWebView!
  /// Menu bar items for the page's commands (ADR 0048 F1).
  private let commandMenus = CommandMenus()
  /// Toolbar, traffic-light insets and dragging (ADR 0048 F2).
  private(set) var chrome: WindowChrome!
  private(set) var sidebar: NativeSidebar?
  /// QA only (`ops/qa/native-probe.mjs`): drives the real menus and writes what happened.
  private var nativeProbe: NativeProbe?
  private let windowController = WindowController()
  private var titleObservation: NSKeyValueObservation?
  private var statusItem: NSStatusItem?

  private var supervisor: ServerSupervisor!
  private var pendingErrorShown = false
  private var pendingDeepLink: String?
  private var sleepAssertionID: IOPMAssertionID = 0
  private var findQuery: String = ""
  /// The window stays hidden until a page posts `firstPaint` (ADR 0048 A4), so a cold
  /// launch never shows a white or unstyled frame.
  private var revealed = false

  private var repoRoot: String {
    if let envRoot = ProcessInfo.processInfo.environment["LUKA_HUB_ROOT"], !envRoot.isEmpty {
      return envRoot
    }
    if let plistRoot = Bundle.main.object(forInfoDictionaryKey: "LukaHubRepoRoot") as? String, !plistRoot.isEmpty {
      return plistRoot
    }
    return FileManager.default.homeDirectoryForCurrentUser
      .appendingPathComponent("Desktop/luka-ai-hub").path
  }

  private var nodeBin: String {
    if let plistNode = Bundle.main.object(forInfoDictionaryKey: "LukaHubNodeBin") as? String,
       !plistNode.isEmpty,
       FileManager.default.isExecutableFile(atPath: plistNode) {
      return plistNode
    }
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    for candidate in ["\(home)/.local/bin/node", "/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"] {
      if FileManager.default.isExecutableFile(atPath: candidate) {
        return candidate
      }
    }
    return "/opt/homebrew/bin/node"
  }

  private var isBundledApp: Bool {
    Bundle.main.bundleURL.pathExtension == "app" && Bundle.main.bundleIdentifier != nil
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.regular)
    supervisor = ServerSupervisor(repoRoot: repoRoot, nodeBin: nodeBin)
    if isBundledApp {
      let center = UNUserNotificationCenter.current()
      center.delegate = self
      center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }
    setupMainMenu()
    setupStatusBar()
    setupWindowAndWebView()
    NSApp.activate(ignoringOtherApps: true)
    preventIdleSleep()
    startNeedsYouPolling()

    let sup = supervisor!
    Task { [weak self] in
      await sup.setCallbacks(
        onUpdateReloadFree: { [weak self] in
          self?.pendingErrorShown = false
        },
        onServerFailed: { [weak self] title, detail in
          self?.showErrorPage(title: title, detail: detail)
        }
      )
    }
    bootAndLoad()
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    showMainWindow(nil)
    return true
  }

  func application(_ application: NSApplication, open urls: [URL]) {
    for url in urls where url.scheme?.lowercased() == "lukahub" {
      showMainWindow(nil)
      dispatchDeepLink(url.absoluteString)
    }
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    let sup = supervisor!
    Task { @MainActor in
      let activeCount = await sup.countActiveWork(timeout: 1.2)
      guard activeCount > 0 else {
        await sup.stopOwnedServer()
        NSApp.reply(toApplicationShouldTerminate: true)
        return
      }
      self.window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
      let alert = NSAlert()
      alert.alertStyle = .warning
      alert.messageText = activeCount == 1
        ? "An agent run is still active"
        : "\(activeCount) agent runs are still active"
      alert.informativeText = "Quitting Luka Hub will stop your session. Close the window with the red button instead to keep it running."
      alert.addButton(withTitle: "Keep Running")
      alert.addButton(withTitle: "Quit and Stop")
      let choice = alert.runModal()
      if choice == .alertSecondButtonReturn {
        await sup.stopOwnedServer()
        NSApp.reply(toApplicationShouldTerminate: true)
      } else {
        NSApp.reply(toApplicationShouldTerminate: false)
      }
    }
    return .terminateLater
  }

  func applicationWillTerminate(_ notification: Notification) {
    allowIdleSleep()
  }

  // MARK: - Keep Awake (ADR 0020)

  private func preventIdleSleep() {
    guard sleepAssertionID == 0 else { return }
    let result = IOPMAssertionCreateWithName(
      kIOPMAssertionTypePreventUserIdleSystemSleep as CFString,
      IOPMAssertionLevel(kIOPMAssertionLevelOn),
      "Luka Hub is open so your phone can reach it" as CFString,
      &sleepAssertionID
    )
    if result != kIOReturnSuccess {
      sleepAssertionID = 0
      NSLog("Luka Hub: could not prevent idle sleep (IOReturn \(result))")
    }
  }

  private func allowIdleSleep() {
    guard sleepAssertionID != 0 else { return }
    IOPMAssertionRelease(sleepAssertionID)
    sleepAssertionID = 0
  }

  // MARK: - Menu Bar Status Item

  private func setupStatusBar() {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let button = item.button {
      if let symbol = NSImage(systemSymbolName: "circle.inset.filled", accessibilityDescription: "Luka Hub") {
        symbol.isTemplate = true
        button.image = symbol
        button.imagePosition = .imageLeading
      } else {
        button.title = "LH"
      }
    }
    let menu = NSMenu()
    menu.delegate = self
    item.menu = menu
    statusItem = item
    rebuildStatusMenu(menu)
  }

  // MARK: - Menu bar Needs you (ADR 0048 B3)

  /// One waiting thread from `GET /api/needs-you`, oldest first.
  private struct NeedsYouEntry {
    let threadId: String
    let title: String
    let project: String
    let line: String
    let messageId: String?
    let choices: [(id: String, label: String, recommended: Bool)]
  }

  private var needsYouItems: [NeedsYouEntry] = []
  /// Hub-wide alarms from `GET /api/needs-you` (`alerts`, e.g. the Claude `--bare` alarm, ADR 0051).
  private var needsYouAlerts: [(title: String, line: String)] = []
  private var answeringThreads = Set<String>()

  nonisolated func menuNeedsUpdate(_ menu: NSMenu) {
    MainActor.assumeIsolated {
      rebuildStatusMenu(menu)
      refreshNeedsYou()
    }
  }

  /// Needs you first: each waiting thread opens with one click, and short questions and plans
  /// get their answers right under it (Luka's rule: plan approval, or one single-choice
  /// question with two or three options). The app's own items follow.
  private func rebuildStatusMenu(_ menu: NSMenu) {
    menu.removeAllItems()
    let header = NSMenuItem(title: needsYouItems.isEmpty && needsYouAlerts.isEmpty ? "Nothing needs you" : "Needs you", action: nil, keyEquivalent: "")
    header.isEnabled = false
    menu.addItem(header)
    for alert in needsYouAlerts {
      let row = NSMenuItem(title: alert.title, action: #selector(openHome(_:)), keyEquivalent: "")
      row.target = self
      row.toolTip = alert.line
      if #available(macOS 14.4, *) {
        row.subtitle = alert.line
      }
      if let icon = NSImage(systemSymbolName: "exclamationmark.triangle.fill", accessibilityDescription: "Alarm") {
        row.image = icon.withSymbolConfiguration(.init(pointSize: 11, weight: .regular).applying(.init(paletteColors: [.systemRed])))
      }
      menu.addItem(row)
    }
    for entry in needsYouItems {
      let row = NSMenuItem(title: entry.title, action: #selector(openNeedsYouThread(_:)), keyEquivalent: "")
      row.target = self
      row.representedObject = entry.threadId
      let detail = entry.project.isEmpty ? entry.line : "\(entry.project) · \(entry.line)"
      row.toolTip = detail
      if #available(macOS 14.4, *) {
        row.subtitle = detail
      }
      if let dot = NSImage(systemSymbolName: "circle.fill", accessibilityDescription: "Needs you") {
        let tinted = dot.withSymbolConfiguration(.init(pointSize: 7, weight: .regular).applying(.init(paletteColors: [.systemOrange])))
        row.image = tinted
      }
      menu.addItem(row)
      if answeringThreads.contains(entry.threadId) {
        let sending = NSMenuItem(title: "Sending…", action: nil, keyEquivalent: "")
        sending.isEnabled = false
        sending.indentationLevel = 1
        menu.addItem(sending)
        continue
      }
      for choice in entry.choices {
        let answer = NSMenuItem(title: choice.recommended ? "\(choice.label) (recommended)" : choice.label, action: #selector(answerNeedsYou(_:)), keyEquivalent: "")
        answer.target = self
        answer.indentationLevel = 1
        answer.representedObject = ["threadId": entry.threadId, "messageId": entry.messageId ?? "", "choice": choice.id, "title": entry.title]
        menu.addItem(answer)
      }
    }
    menu.addItem(.separator())
    menu.addItem(withTitle: "Show Luka Hub", action: #selector(showMainWindow(_:)), keyEquivalent: "")
    menu.addItem(withTitle: "Home Inbox", action: #selector(openHome(_:)), keyEquivalent: "")
    menu.addItem(withTitle: "Auto-runs", action: #selector(openAutoRuns(_:)), keyEquivalent: "")
    menu.addItem(.separator())
    menu.addItem(withTitle: "Open Server Log…", action: #selector(openLogsFolder(_:)), keyEquivalent: "")
    menu.addItem(.separator())
    menu.addItem(withTitle: "Quit Luka Hub", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
  }

  @objc private func openNeedsYouThread(_ sender: NSMenuItem) {
    guard let tid = sender.representedObject as? String else { return }
    showMainWindow(nil)
    dispatchDeepLink("lukahub://thread/\(tid)")
  }

  /// Sends the answer through the hub without opening the app; the hub starts the agent's turn.
  @objc private func answerNeedsYou(_ sender: NSMenuItem) {
    guard let info = sender.representedObject as? [String: String],
          let tid = info["threadId"], let choice = info["choice"], let sup = supervisor else { return }
    let url = hubBaseURL.appendingPathComponent("api/needs-you/\(tid)/answer")
    answeringThreads.insert(tid)
    Task { @MainActor [weak self] in
      let (status, data) = await sup.postJSON(url: url, body: ["messageId": info["messageId"] ?? "", "choice": choice], timeout: 20)
      guard let self else { return }
      self.answeringThreads.remove(tid)
      if (200..<300).contains(status) {
        self.needsYouItems.removeAll { $0.threadId == tid }
        self.setNeedsYouCount(self.needsYouItems.count)
      } else {
        let obj = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        let reason = (obj?["error"] as? String) ?? "The hub did not answer."
        self.postLocalNotification(title: "Couldn't answer “\(info["title"] ?? "the thread")”", body: "\(reason) Opened it in Luka Hub.", tag: "answer-\(tid)")
        self.showMainWindow(nil)
        self.dispatchDeepLink("lukahub://thread/\(tid)")
      }
      self.refreshNeedsYou()
    }
  }

  private func postLocalNotification(title: String, body: String, tag: String) {
    guard isBundledApp else { return }
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.userInfo = ["tag": tag]
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "luka-\(tag)", content: content, trigger: nil))
  }

  private func parseNeedsYou(_ raw: [[String: Any]]) -> [NeedsYouEntry] {
    raw.compactMap { obj in
      guard let tid = obj["threadId"] as? String else { return nil }
      let choices = (obj["choices"] as? [[String: Any]] ?? []).compactMap { c -> (id: String, label: String, recommended: Bool)? in
        guard let id = c["id"] as? String, let label = c["label"] as? String else { return nil }
        return (id, label, (c["recommended"] as? Bool) ?? false)
      }
      return NeedsYouEntry(
        threadId: tid,
        title: (obj["title"] as? String) ?? "Thread",
        project: (obj["workspaceName"] as? String) ?? "",
        line: (obj["line"] as? String) ?? "",
        messageId: obj["messageId"] as? String,
        choices: choices
      )
    }
  }

  @objc private func showMainWindow(_ sender: Any?) {
    revealed = true
    window.alphaValue = 1
    webView?.setValue(true, forKey: "windowOcclusionDetectionEnabled")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  @objc private func openHome(_ sender: Any?) {
    showMainWindow(nil)
    dispatchDeepLink("lukahub://home")
  }

  @objc private func openAutoRuns(_ sender: Any?) {
    showMainWindow(nil)
    dispatchDeepLink("lukahub://auto-runs")
  }

  @objc private func openSettingsPanel(_ sender: Any?) {
    showMainWindow(nil)
    dispatchDeepLink("lukahub://home")
  }

  @objc private func openLogsFolder(_ sender: Any?) {
    let logFile = URL(fileURLWithPath: repoRoot).appendingPathComponent(".hub/server.log")
    NSWorkspace.shared.activateFileViewerSelecting([logFile])
  }

  // MARK: - Window & WebView Setup

  private func setupWindowAndWebView() {
    let config = WKWebViewConfiguration()
    config.preferences.isElementFullscreenEnabled = true
    config.userContentController.add(self, name: "lukaMac")
    installUserScripts(config.userContentController)
    NSWorkspace.shared.notificationCenter.addObserver(
      self,
      selector: #selector(accessibilityDisplayOptionsChanged(_:)),
      name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,
      object: nil
    )
    for name in NativePower.notifications {
      NotificationCenter.default.addObserver(self, selector: #selector(powerChanged(_:)), name: name, object: nil)
    }

    let initialFrame = NSRect(x: 0, y: 0, width: 1360, height: 860)
    window = NSWindow(
      contentRect: initialFrame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered,
      defer: false
    )
    window.title = "Luka AI Hub"
    window.minSize = NSSize(width: 420, height: 560)
    window.center()
    window.setFrameAutosaveName("LukaHubMainWindow")
    window.delegate = windowController

    webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
    webView.autoresizingMask = [.width, .height]
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.setValue(false, forKey: "drawsBackground")
    // WebKit pauses rendering in a window it thinks nobody can see, which includes the invisible
    // window below; switched back on at reveal so a covered window still saves power.
    webView.setValue(false, forKey: "windowOcclusionDetectionEnabled")

    // The toolbar below changes the frame macOS just restored; put it back, or the window would
    // come out 32 pt shorter on every launch.
    let restoredFrame = window.frame
    chrome = WindowChrome(window: window, webView: webView) { [weak self] id in self?.runCommand(id, via: "pointer") }
    chrome.insetsChanged = { [weak self] in self.map { $0.installUserScripts($0.webView.configuration.userContentController) } }

    applyTheme(UserDefaults.standard.string(forKey: "hubTheme") ?? "dark")

    titleObservation = webView.observe(\.title, options: [.new]) { [weak self] _, change in
      let nextTitle = change.newValue ?? nil
      Task { @MainActor in
        guard let self else { return }
        if let t = nextTitle, !t.isEmpty {
          self.window.title = t
        }
      }
    }

    if NativeSidebar.enabled {
      sidebar = NativeSidebar(window: window, page: webView)
    } else {
      window.contentView?.addSubview(webView)
    }
    window.setFrame(restoredFrame, display: false)
    window.layoutIfNeeded()
    chrome.publishInsets()
    // On screen but invisible: WebKit only runs requestAnimationFrame for a visible window, so the
    // page can paint (and send `firstPaint`) before anyone sees it.
    window.alphaValue = 0
    window.orderFront(nil)
    showSplash(message: "Starting Luka Hub...")
    // Revealed by the first page's `firstPaint` message; this only guards a page that never sends it.
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.revealWindow(by: "timeout") }
  }

  private var revealedBy = ""

  private func revealWindow(by reason: String) {
    guard !revealed else { return }
    revealedBy = reason
    revealed = true
    window.alphaValue = 1
    webView.setValue(true, forKey: "windowOcclusionDetectionEnabled")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    if let path = launchProbePath { startLaunchProbe(path: path) }
  }

  // MARK: - Launch probe (QA only)

  /// Snapshots the web view every frame for 2.5 s after reveal. Each frame samples nine points
  /// (transparent pixels count as the window background, which is what the screen shows) and
  /// counts the ones lighter than the dark canvas could ever be. Then it writes JSON and quits.
  private func startLaunchProbe(path: String) {
    let revealMs = Int(Date().timeIntervalSince(launchStart) * 1000)
    let theme = UserDefaults.standard.string(forKey: "hubTheme") ?? "dark"
    let end = Date().addingTimeInterval(2.5)
    var frames: [[String: Any]] = []
    func tick() {
      let cfg = WKSnapshotConfiguration()
      cfg.afterScreenUpdates = false
      webView.takeSnapshot(with: cfg) { [weak self] image, _ in
        guard let self else { return }
        frames.append([
          "ms": Int(Date().timeIntervalSince(launchStart) * 1000),
          "page": self.webView.url?.scheme == "http" ? "hub" : "splash",
          "light": self.lightSamples(image)
        ])
        if Date() < end {
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.016) { tick() }
        } else {
          let out: [String: Any] = ["revealMs": revealMs, "revealedBy": self.revealedBy, "theme": theme, "frames": frames]
          if let data = try? JSONSerialization.data(withJSONObject: out) {
            try? data.write(to: URL(fileURLWithPath: path))
          }
          exit(0)
        }
      }
    }
    tick()
  }

  private func lightSamples(_ image: NSImage?) -> Int {
    guard let image, let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return -1 }
    let rep = NSBitmapImageRep(cgImage: cg)
    let bg = window.backgroundColor.usingColorSpace(.sRGB) ?? .black
    var light = 0
    for fx in [0.1, 0.5, 0.9] {
      for fy in [0.1, 0.5, 0.9] {
        let x = Int(Double(rep.pixelsWide - 1) * fx)
        let y = Int(Double(rep.pixelsHigh - 1) * fy)
        guard let c = rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { continue }
        let a = c.alphaComponent
        let rr = c.redComponent * a + bg.redComponent * (1 - a)
        let gg = c.greenComponent * a + bg.greenComponent * (1 - a)
        let bb = c.blueComponent * a + bg.blueComponent * (1 - a)
        if 0.2126 * rr + 0.7152 * gg + 0.0722 * bb > 0.5 { light += 1 }
      }
    }
    return light
  }


  // MARK: - Needs you (ADR 0048 B2): the Dock badge is the count of threads waiting on Luka.

  private var needsYouTimer: Timer?
  private(set) var needsYouCount = 0

  /// The page posts the count as soon as it changes; this poll keeps the badge right while the
  /// window is closed or WebKit throttles the hidden page. Both read the hub's status store.
  private func startNeedsYouPolling() {
    needsYouTimer?.invalidate()
    let timer = Timer(timeInterval: 15, repeats: true) { [weak self] _ in
      Task { @MainActor in self?.refreshNeedsYou() }
    }
    timer.tolerance = 3
    RunLoop.main.add(timer, forMode: .common)
    needsYouTimer = timer
  }

  func refreshNeedsYou() {
    guard let sup = supervisor else { return }
    let url = hubBaseURL.appendingPathComponent("api/needs-you")
    Task { @MainActor [weak self] in
      guard let data = await sup.fetchData(url: url, timeout: 4),
            let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let count = obj["count"] as? Int, let self else { return }
      self.needsYouItems = self.parseNeedsYou(obj["items"] as? [[String: Any]] ?? [])
      self.needsYouAlerts = (obj["alerts"] as? [[String: Any]] ?? []).compactMap { a in
        guard let title = a["title"] as? String else { return nil }
        return (title, (a["line"] as? String) ?? "")
      }
      // The hub's count includes the alarms; the badge adds them back itself.
      self.setNeedsYouCount(max(0, count - self.needsYouAlerts.count))
      if let menu = self.statusItem?.menu { self.rebuildStatusMenu(menu) }
    }
  }

  /// `count` is the waiting threads (the page sends only those); hub alarms are added on top.
  private func setNeedsYouCount(_ count: Int) {
    let threads = max(0, count)
    let n = threads + needsYouAlerts.count
    needsYouCount = n
    let label = n == 0 ? nil : (n > 99 ? "99+" : String(n))
    NSApp.dockTile.badgeLabel = label
    // The same count sits next to the menu bar icon (ADR 0048 B3).
    statusItem?.button?.title = label.map { " \($0)" } ?? ""
    statusItem?.button?.setAccessibilityLabel(n == 0 ? "Luka Hub" : "Luka Hub, \(n) need you")
    // The page's count can move before the poll does; fetch the list so the menu matches.
    if threads != needsYouItems.count { refreshNeedsYou() }
  }

  private func dispatchDeepLink(_ urlString: String) {
    guard let data = try? JSONSerialization.data(withJSONObject: [urlString]),
          let jsonArray = String(data: data, encoding: .utf8) else { return }
    let arg = String(jsonArray.dropFirst().dropLast())
    guard webView.url?.host == "127.0.0.1" || webView.url?.host == "localhost" else {
      pendingDeepLink = urlString
      return
    }
    webView.evaluateJavaScript("window.__lukaDeepLink && window.__lukaDeepLink(\(arg));")
  }

  private func showSplash(message: String) {
    let escaped = escapeHTML(message)
    let light = UserDefaults.standard.string(forKey: "hubTheme") == "light"
    let html = """
    <!doctype html>
    <html>
    <head>
    <meta charset="utf-8" />
    <style>
      body {
        margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
        background: \(light ? "#fbfcfd" : "#131316"); color: \(light ? "#1a1a1e" : "#ebebee");
        font-family: system-ui, -apple-system, sans-serif; cursor: default; user-select: none;
      }
      .card { text-align: center; max-width: 380px; padding: 24px; }
      p { margin: 0; font-size: 13px; color: \(light ? "#62626a" : "#97979e"); }
    </style>
    </head>
    <body>
      <div class="card">
        <p>\(escaped)</p>
      </div>
      <script>\(firstPaintScript)</script>
    </body>
    </html>
    """
    // The page that drew the sidebar is gone; the next one opens it again.
    sidebar?.close()
    webView.loadHTMLString(html, baseURL: nil)
  }

  private func showErrorPage(title: String, detail: String) {
    pendingErrorShown = true
    let light = UserDefaults.standard.string(forKey: "hubTheme") == "light"
    let html = """
    <!doctype html>
    <html>
    <head>
    <meta charset="utf-8" />
    <style>
      body {
        margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
        background: \(light ? "#fbfcfd" : "#131316"); color: \(light ? "#1a1a1e" : "#ebebee");
        font-family: system-ui, -apple-system, sans-serif; cursor: default; user-select: none;
      }
      .box {
        max-width: 440px;
        background: \(light ? "#ffffff" : "#1b1b1f");
        border: 1px solid \(light ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.07)");
        border-radius: 12px; padding: 24px;
      }
      h1 { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
      p { margin: 0 0 16px; font-size: 13px; line-height: 1.5; color: \(light ? "#525259" : "#b5b5bb"); white-space: pre-wrap; user-select: text; }
      button {
        border: 0; border-radius: 8px; padding: 9px 14px; font-size: 13px; font-weight: 600;
        background: \(light ? "#5d55c6" : "#6764c7"); color: #ffffff; cursor: default;
      }
    </style>
    </head>
    <body>
      <div class="box">
        <h1>\(escapeHTML(title))</h1>
        <p>\(escapeHTML(detail))</p>
        <button onclick="window.webkit.messageHandlers.lukaMac.postMessage('restart')">Restart Server</button>
      </div>
      <script>\(firstPaintScript)</script>
    </body>
    </html>
    """
    // The page that drew the sidebar is gone; the next one opens it again.
    sidebar?.close()
    webView.loadHTMLString(html, baseURL: nil)
  }

  /// Posts `firstPaint` after two animation frames, when the page has really painted (report 6 item 7).
  private let firstPaintScript = "requestAnimationFrame(function(){requestAnimationFrame(function(){window.webkit.messageHandlers.lukaMac.postMessage({cmd:'firstPaint'});});});"

  private let bridgeScript = WKUserScript(
    source: """
    (function () {
      var root = document.documentElement;
      if (!root || !window.webkit || !window.webkit.messageHandlers.lukaMac) return;
      var last = null;
      function sendTheme() {
        var attr = root.getAttribute("data-theme");
        if (attr !== "light" && attr !== "dark") return;
        if (attr === last) return;
        last = attr;
        window.webkit.messageHandlers.lukaMac.postMessage({ cmd: "theme", theme: attr });
      }
      new MutationObserver(sendTheme).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
      sendTheme();

      // Bridge Web Notifications into native UNUserNotificationCenter in macOS WKWebView.
      if (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") {
        window.Notification = function (title, opts) {
          var payload = {
            cmd: "notify",
            title: String(title || "Luka Hub"),
            body: opts && opts.body ? String(opts.body) : "",
            tag: opts && opts.tag ? String(opts.tag) : ""
          };
          window.webkit.messageHandlers.lukaMac.postMessage(payload);
        };
        window.Notification.permission = "granted";
        window.Notification.requestPermission = function () { return Promise.resolve("granted"); };
      }
    })();
    """,
    injectionTime: .atDocumentEnd,
    forMainFrameOnly: true
  )

  /// The bridge script, plus the accessibility flags as they are now, before the page's own code.
  private func installUserScripts(_ controller: WKUserContentController) {
    controller.removeAllUserScripts()
    controller.addUserScript(bridgeScript)
    // Tells the page that the menu bar owns the shortcuts (ADR 0048 F1), so it leaves them alone.
    let probe = NativeProbe.path == nil ? "" : "window.__lukaCommandLog=[];"
    controller.addUserScript(WKUserScript(source: "window.__lukaMacMenus=true;window.__lukaNativeSidebar=\(NativeSidebar.enabled);\(probe)", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    if let chrome {
      controller.addUserScript(WKUserScript(source: chrome.script(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    controller.addUserScript(WKUserScript(source: NativeA11y.script(NativeA11y.current()), injectionTime: .atDocumentStart, forMainFrameOnly: true))
    controller.addUserScript(WKUserScript(source: NativePower.script(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
  }

  /// A change in System Settings → Accessibility → Display reaches the open page at once, with no
  /// reload; the next page load gets it from the refreshed user script.
  @objc private func accessibilityDisplayOptionsChanged(_ note: Notification) {
    guard let webView else { return }
    let flags = NativeA11y.current()
    installUserScripts(webView.configuration.userContentController)
    webView.evaluateJavaScript(NativeA11y.script(flags))
    NSLog("LukaHub a11y flags: %@", NativeA11y.script(flags))
  }

  /// Low Power Mode or the Mac's heat changed: the open page hears it at once, the next load from
  /// the refreshed user script. macOS may post these from any thread.
  @objc nonisolated private func powerChanged(_ note: Notification) {
    Task { @MainActor [weak self] in
      guard let self, let webView = self.webView else { return }
      self.installUserScripts(webView.configuration.userContentController)
      _ = try? await webView.evaluateJavaScript(NativePower.script())
      NSLog("LukaHub power: %@", NativePower.script())
    }
  }

  private func applyTheme(_ theme: String) {
    let light = theme == "light"
    // The canvas token (`--color-surface-canvas`, ADR 0048 A1): #fbfcfd light, #131316 dark.
    let bgColor = light
      ? NSColor(srgbRed: 251.0 / 255.0, green: 252.0 / 255.0, blue: 253.0 / 255.0, alpha: 1.0)
      : NSColor(srgbRed: 19.0 / 255.0, green: 19.0 / 255.0, blue: 22.0 / 255.0, alpha: 1.0)
    window.appearance = NSAppearance(named: light ? .aqua : .darkAqua)
    window.backgroundColor = bgColor
    webView?.underPageBackgroundColor = bgColor
    UserDefaults.standard.set(light ? "light" : "dark", forKey: "hubTheme")
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    let originHost = message.frameInfo.securityOrigin.host.lowercased()
    let fromLocalHost = originHost == "127.0.0.1" || originHost == "localhost"
    let fromErrorPage = message.frameInfo.securityOrigin.protocol == "about" || originHost.isEmpty

    if let body = message.body as? [String: Any], body["cmd"] as? String == "firstPaint",
       message.frameInfo.isMainFrame, fromErrorPage || fromLocalHost {
      revealWindow(by: fromLocalHost ? "hub firstPaint" : "splash firstPaint")
      return
    }

    // Point-and-note (ADR 0048 A7): a PNG of one element's area, handed back to the page.
    if let body = message.body as? [String: Any], body["cmd"] as? String == "craftSnapshot",
       message.frameInfo.isMainFrame, fromLocalHost,
       let id = body["id"] as? Int,
       let x = body["x"] as? Double, let y = body["y"] as? Double,
       let w = body["w"] as? Double, let h = body["h"] as? Double, w > 0, h > 0 {
      let config = WKSnapshotConfiguration()
      config.rect = CGRect(x: x, y: y, width: w, height: h)
      webView.takeSnapshot(with: config) { [weak self] image, _ in
        var dataUrl = ""
        if let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
           let png = rep.representation(using: .png, properties: [:]) {
          dataUrl = "data:image/png;base64," + png.base64EncodedString()
        }
        self?.webView.evaluateJavaScript("window.__lukaCraftSnapshot && window.__lukaCraftSnapshot(\(id), '\(dataUrl)')")
      }
      return
    }

    if let cmd = message.body as? String, cmd == "restart", fromErrorPage || fromLocalHost {
      pendingErrorShown = false
      showSplash(message: "Restarting Luka Hub...")
      let sup = supervisor!
      Task { @MainActor in
        do {
          await sup.beginRestartCycle()
          _ = try await sup.restartOwnedServer()
          self.pendingErrorShown = false
          self.webView.load(URLRequest(url: hubBaseURL))
        } catch {
          self.showErrorPage(
            title: "Could not restart the Luka Hub server",
            detail: "\(error.localizedDescription)\n\nRepo: \(self.repoRoot)\nNode: \(self.nodeBin)"
          )
        }
      }
      return
    }

    guard message.frameInfo.isMainFrame, fromLocalHost,
          let body = message.body as? [String: Any],
          let cmd = body["cmd"] as? String else { return }

    if cmd == "theme", let theme = body["theme"] as? String {
      applyTheme(theme)
    } else if cmd == "needsYou", let count = body["count"] as? Int {
      setNeedsYouCount(count)
    } else if cmd == "commands", let raw = body["commands"] as? [[String: Any]] {
      let commands = raw.compactMap(MenuCommand.init)
      commandMenus.install(commands)
      chrome.update(commands)
      if nativeProbe == nil, let path = NativeProbe.path {
        nativeProbe = NativeProbe(app: self, path: path)
        nativeProbe?.start()
      }
    } else if cmd == "titlebarPress" {
      chrome.titlebarPress(clicks: body["clicks"] as? Int ?? 1)
    } else if cmd == "contextMenu", let id = body["id"] as? Int,
              let x = body["x"] as? Double, let y = body["y"] as? Double,
              let items = body["items"] as? [[String: Any]] {
      openContextMenu(id: id, x: x, y: y, items: items, in: body["surface"] as? String == "sidebar" ? sidebar?.child ?? webView : webView)
    } else if cmd == "sidebar", let collapsed = body["collapsed"] as? Bool, let width = body["width"] as? Double {
      sidebar?.apply(collapsed: collapsed, width: width, animated: body["animated"] as? Bool ?? false)
    } else if cmd == "focusPage" {
      window.makeFirstResponder(webView)
    } else if cmd == "notify", isBundledApp {
      let title = (body["title"] as? String) ?? "Luka Hub"
      let text = (body["body"] as? String) ?? ""
      let tag = (body["tag"] as? String) ?? UUID().uuidString
      let content = UNMutableNotificationContent()
      content.title = title
      content.body = text
      content.sound = .default
      content.userInfo = ["tag": tag]
      let req = UNNotificationRequest(identifier: "luka-\(tag)", content: content, trigger: nil)
      UNUserNotificationCenter.current().add(req)
    }
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification
  ) async -> UNNotificationPresentationOptions {
    [.banner, .sound]
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse
  ) async {
    let tag = response.notification.request.content.userInfo["tag"] as? String ?? ""
    await MainActor.run {
      self.showMainWindow(nil)
      if tag.hasPrefix("thread:") {
        let tid = String(tag.dropFirst("thread:".count))
        self.dispatchDeepLink("lukahub://thread/\(tid)")
      }
    }
  }

  // MARK: - Server Boot

  private func bootAndLoad(reload: Bool = true) {
    let sup = supervisor!
    Task { @MainActor in
      do {
        _ = try await sup.ensureRunning()
        self.pendingErrorShown = false
        if reload {
          self.webView.load(URLRequest(url: hubBaseURL))
        }
      } catch {
        self.showErrorPage(
          title: "Could not start the Luka Hub server",
          detail: "\(error.localizedDescription)\n\nRepo: \(self.repoRoot)\nNode: \(self.nodeBin)"
        )
      }
    }
  }

  // MARK: - WKNavigationDelegate, WKUIDelegate & WKDownloadDelegate

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if webView.url?.host == "127.0.0.1" || webView.url?.host == "localhost" {
      pendingErrorShown = false
      if let queued = pendingDeepLink {
        pendingDeepLink = nil
        dispatchDeepLink(queued)
      }
    }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    handleLoadError(error)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    handleLoadError(error)
  }

  private func handleLoadError(_ error: Error) {
    let nsErr = error as NSError
    if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled { return }
    if !pendingErrorShown {
      showErrorPage(title: "Lost connection to Luka Hub", detail: nsErr.localizedDescription)
    }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    bootAndLoad(reload: true)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    let scheme = (url.scheme ?? "").lowercased()
    if scheme == "lukahub" {
      dispatchDeepLink(url.absoluteString)
      decisionHandler(.cancel)
      return
    }
    if scheme == "about" || scheme == "data" || scheme == "blob" {
      decisionHandler(.allow)
      return
    }
    let host = url.host?.lowercased() ?? ""
    let effectivePort = url.port ?? (scheme == "https" ? 443 : 80)
    if (host == "127.0.0.1" || host == "localhost") && effectivePort == hubPort {
      if navigationAction.shouldPerformDownload {
        decisionHandler(.download)
      } else {
        decisionHandler(.allow)
      }
      return
    }
    if scheme == "http" || scheme == "https" {
      NSWorkspace.shared.open(url)
    }
    decisionHandler(.cancel)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationResponse: WKNavigationResponse,
    decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
  ) {
    if !navigationResponse.canShowMIMEType {
      decisionHandler(.download)
    } else {
      decisionHandler(.allow)
    }
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    download.delegate = self
  }

  nonisolated func download(
    _ download: WKDownload,
    decideDestinationUsing response: URLResponse,
    suggestedFilename: String,
    completionHandler: @escaping @Sendable (URL?) -> Void
  ) {
    Task { @MainActor in
      let downloadsDir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first!
      let cleanName = (suggestedFilename as NSString).lastPathComponent
      let baseName = cleanName.isEmpty ? "download" : cleanName
      var dest = downloadsDir.appendingPathComponent(baseName)
      let ext = dest.pathExtension
      let stem = dest.deletingPathExtension().lastPathComponent
      var idx = 1
      while FileManager.default.fileExists(atPath: dest.path) {
        let candidate = ext.isEmpty ? "\(stem)-\(idx)" : "\(stem)-\(idx).\(ext)"
        dest = downloadsDir.appendingPathComponent(candidate)
        idx += 1
      }
      completionHandler(dest)
    }
  }

  nonisolated func downloadDidFinish(_ download: WKDownload) {
    // Keep completion silent/clean in Downloads.
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let sidebar, navigationAction.targetFrame == nil, navigationAction.request.url?.absoluteString == "about:blank#\(NativeSidebar.windowName)" {
      return sidebar.open(configuration, delegate: self)
    }
    if let url = navigationAction.request.url {
      if url.scheme?.lowercased() == "lukahub" {
        dispatchDeepLink(url.absoluteString)
      } else {
        NSWorkspace.shared.open(url)
      }
    }
    return nil
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor () -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { resp in
      completionHandler(resp == .alertFirstButtonReturn)
    }
  }

  func webView(
    _ webView: WKWebView,
    runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.canChooseFiles = true
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.beginSheetModal(for: window) { resp in
      completionHandler(resp == .OK ? panel.urls : nil)
    }
  }

  func webView(
    _ webView: WKWebView,
    requestMediaCapturePermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo,
    type: WKMediaCaptureType,
    decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void
  ) {
    if origin.host == "127.0.0.1" || origin.host == "localhost" {
      decisionHandler(.grant)
    } else {
      decisionHandler(.prompt)
    }
  }

  // MARK: - Menu Actions

  @objc private func reloadFromOrigin(_ sender: Any?) {
    if webView.url?.host == "127.0.0.1" || webView.url?.host == "localhost" {
      webView.reloadFromOrigin()
    } else {
      bootAndLoad(reload: true)
    }
  }

  /// The way back to the sidebar the page draws itself (ADR 0048 F3).
  @objc private func toggleNativeSidebar(_ sender: NSMenuItem) {
    NativeSidebar.setting.toggle()
    sender.state = NativeSidebar.setting ? .on : .off
    let alert = NSAlert()
    alert.messageText = NativeSidebar.setting ? "The native sidebar is on." : "The native sidebar is off."
    alert.informativeText = "This takes effect the next time you open Luka Hub."
    alert.addButton(withTitle: "OK")
    alert.beginSheetModal(for: window) { _ in }
  }

  /// Runs one of the page's commands; the window comes back first if it was closed.
  private func runCommand(_ id: String, via: String = "keyboard") {
    if !window.isVisible { showMainWindow(nil) }
    webView.evaluateJavaScript("window.__lukaRunCommand && window.__lukaRunCommand(\(jsLiteral(id)), \(jsLiteral(via)))")
  }

  /// The page gives CSS px from its top left; the web view is flipped, so only the zoom differs.
  private func openContextMenu(id: Int, x: Double, y: Double, items: [[String: Any]], in view: WKWebView) {
    let menu = ContextMenu(items: items)
    let zoom = webView.pageZoom
    // Out of WebKit's message callback first: the menu runs its own event loop until it closes.
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.nativeProbe?.contextMenuWillOpen(menu.menu)
      menu.popUp(at: NSPoint(x: x * zoom, y: y * zoom), in: view) { choice in
        self.webView.evaluateJavaScript("window.__lukaContextMenu && window.__lukaContextMenu(\(id), \(jsLiteral(choice)))")
      }
    }
  }

  @objc private func reloadPage(_ sender: Any?) {
    if webView.url?.host == "127.0.0.1" || webView.url?.host == "localhost" {
      webView.reload()
    } else {
      bootAndLoad(reload: true)
    }
  }

  @objc private func findInPage(_ sender: Any?) {
    let alert = NSAlert()
    alert.messageText = "Find in Conversation"
    alert.addButton(withTitle: "Find Next")
    alert.addButton(withTitle: "Cancel")
    let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
    input.stringValue = findQuery
    alert.accessoryView = input
    alert.beginSheetModal(for: window) { [weak self] resp in
      guard let self, resp == .alertFirstButtonReturn else { return }
      let query = input.stringValue
      guard !query.isEmpty else { return }
      self.findQuery = query
      let cfg = WKFindConfiguration()
      cfg.wraps = true
      self.webView.find(query, configuration: cfg) { _ in }
    }
  }

  @objc private func zoomIn(_ sender: Any?) {
    webView.pageZoom = min(2.0, webView.pageZoom + 0.1)
    sidebar?.rezoom()
    chrome.publishInsets()
  }

  @objc private func zoomOut(_ sender: Any?) {
    webView.pageZoom = max(0.6, webView.pageZoom - 0.1)
    sidebar?.rezoom()
    chrome.publishInsets()
  }

  @objc private func resetZoom(_ sender: Any?) {
    webView.pageZoom = 1.0
    sidebar?.rezoom()
    chrome.publishInsets()
  }

  private func setupMainMenu() {
    let mainMenu = NSMenu()
    NSApp.mainMenu = mainMenu

    let appItem = NSMenuItem()
    mainMenu.addItem(appItem)
    let appMenu = NSMenu()
    appItem.submenu = appMenu
    appMenu.addItem(withTitle: "About Luka Hub", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(withTitle: "Home Inbox…", action: #selector(openSettingsPanel(_:)), keyEquivalent: ",")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Hide Luka Hub", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
    hideOthers.keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Quit Luka Hub", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

    // File, View, Go and Agent also hold the page's commands, above the items added here.
    commandMenus.run = { [weak self] id in self?.runCommand(id) }
    let fileMenu = commandMenus.addMenu(id: "file", title: "File", to: mainMenu)
    fileMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")

    let editItem = NSMenuItem()
    mainMenu.addItem(editItem)
    let editMenu = NSMenu(title: "Edit")
    editItem.submenu = editMenu
    editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    let redo = editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
    redo.keyEquivalentModifierMask = [.command, .shift]
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "Find…", action: #selector(findInPage(_:)), keyEquivalent: "f")

    let viewMenu = commandMenus.addMenu(id: "view", title: "View", to: mainMenu)
    viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage(_:)), keyEquivalent: "r")
    let hardReload = viewMenu.addItem(withTitle: "Reload Ignoring Cache", action: #selector(reloadFromOrigin(_:)), keyEquivalent: "R")
    hardReload.keyEquivalentModifierMask = [.command, .shift]
    viewMenu.addItem(.separator())
    viewMenu.addItem(withTitle: "Zoom In", action: #selector(zoomIn(_:)), keyEquivalent: "=")
    let zoomPlus = viewMenu.addItem(withTitle: "Zoom In (+)", action: #selector(zoomIn(_:)), keyEquivalent: "+")
    zoomPlus.isHidden = true
    zoomPlus.allowsKeyEquivalentWhenHidden = true
    viewMenu.addItem(withTitle: "Zoom Out", action: #selector(zoomOut(_:)), keyEquivalent: "-")
    viewMenu.addItem(withTitle: "Actual Size", action: #selector(resetZoom(_:)), keyEquivalent: "0")
    viewMenu.addItem(.separator())
    let nativeSidebar = viewMenu.addItem(withTitle: "Use Native Sidebar", action: #selector(toggleNativeSidebar(_:)), keyEquivalent: "")
    nativeSidebar.state = NativeSidebar.setting ? .on : .off
    let fs = viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
    fs.keyEquivalentModifierMask = [.command, .control]

    _ = commandMenus.addMenu(id: "go", title: "Go", to: mainMenu)
    _ = commandMenus.addMenu(id: "agent", title: "Agent", to: mainMenu)

    let winItem = NSMenuItem()
    mainMenu.addItem(winItem)
    let winMenu = NSMenu(title: "Window")
    winItem.submenu = winMenu
    winMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    winMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    NSApp.windowsMenu = winMenu

    // macOS puts its search field at the top of this menu; it finds every command above.
    let helpItem = NSMenuItem()
    mainMenu.addItem(helpItem)
    let helpMenu = NSMenu(title: "Help")
    helpItem.submenu = helpMenu
    helpMenu.addItem(withTitle: "Open Logs Folder", action: #selector(openLogsFolder(_:)), keyEquivalent: "")
    NSApp.helpMenu = helpMenu

    commandMenus.start(main: mainMenu)
  }

  private func escapeHTML(_ text: String) -> String {
    text
      .replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
      .replacingOccurrences(of: "\"", with: "&quot;")
  }
}

MainActor.assumeIsolated {
  let app = NSApplication.shared
  let delegate = AppDelegate()
  app.delegate = delegate
  app.run()
}
