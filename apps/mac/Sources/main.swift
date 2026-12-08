import Cocoa
import IOKit.pwr_mgt
import UserNotifications
import WebKit

private let hubPort = 3001
private let hubBaseURL = URL(string: "http://127.0.0.1:\(hubPort)/")!
private let hubHealthURL = URL(string: "http://127.0.0.1:\(hubPort)/api/health")!
private let hubActiveRunsURL = URL(string: "http://127.0.0.1:\(hubPort)/api/runs/active")!
private let hubAutoRunsURL = URL(string: "http://127.0.0.1:\(hubPort)/api/auto-runs")!
/// The server exits with this code after a one-tap update has built the new version (ADR 0028).
private let hubRestartExitCode: Int32 = 75
private let maxLogBytes: UInt64 = 5 * 1024 * 1024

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
  env["PERSONAL_GIT_EMAIL"] = env["PERSONAL_GIT_EMAIL"] ?? "luka.kljajic@outlook.com"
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

final class WindowController: NSObject, NSWindowDelegate {
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    sender.orderOut(nil)
    return false
  }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, UNUserNotificationCenterDelegate {
  private var window: NSWindow!
  private var webView: WKWebView!
  private let windowController = WindowController()
  private var titleObservation: NSKeyValueObservation?
  private var statusItem: NSStatusItem?

  private var supervisor: ServerSupervisor!
  private var pendingErrorShown = false
  private var pendingDeepLink: String?
  private var sleepAssertionID: IOPMAssertionID = 0
  private var findQuery: String = ""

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
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    if let button = item.button {
      if let symbol = NSImage(systemSymbolName: "circle.inset.filled", accessibilityDescription: "Luka Hub") {
        symbol.isTemplate = true
        button.image = symbol
      } else {
        button.title = "LH"
      }
    }
    let menu = NSMenu()
    menu.addItem(withTitle: "Show Luka Hub", action: #selector(showMainWindow(_:)), keyEquivalent: "")
    menu.addItem(withTitle: "Home Inbox", action: #selector(openHome(_:)), keyEquivalent: "")
    menu.addItem(withTitle: "Auto-runs", action: #selector(openAutoRuns(_:)), keyEquivalent: "")
    menu.addItem(.separator())
    menu.addItem(withTitle: "Open Server Log…", action: #selector(openLogsFolder(_:)), keyEquivalent: "")
    menu.addItem(.separator())
    menu.addItem(withTitle: "Quit Luka Hub", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    item.menu = menu
    statusItem = item
  }

  @objc private func showMainWindow(_ sender: Any?) {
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
    config.userContentController.addUserScript(bridgeScript)

    let initialFrame = NSRect(x: 0, y: 0, width: 1360, height: 860)
    window = NSWindow(
      contentRect: initialFrame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "Luka AI Hub"
    window.minSize = NSSize(width: 420, height: 560)
    window.titlebarAppearsTransparent = true
    window.titlebarSeparatorStyle = .none
    window.center()
    window.setFrameAutosaveName("LukaHubMainWindow")
    window.delegate = windowController

    webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
    webView.autoresizingMask = [.width, .height]
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.setValue(false, forKey: "drawsBackground")

    applyTheme(UserDefaults.standard.string(forKey: "hubTheme") ?? "dark")

    titleObservation = webView.observe(\.title, options: [.new]) { [weak self] _, change in
      let nextTitle = change.newValue ?? nil
      Task { @MainActor in
        guard let self else { return }
        if let t = nextTitle, !t.isEmpty {
          self.window.title = t
          self.updateDockBadge(forTitle: t)
        }
      }
    }

    window.contentView?.addSubview(webView)
    showSplash(message: "Starting Luka Hub...")
    window.makeKeyAndOrderFront(nil)
  }

  private func updateDockBadge(forTitle title: String) {
    if title.hasPrefix("?") {
      NSApp.dockTile.badgeLabel = "?"
      statusItem?.button?.title = "?"
    } else if title.hasPrefix("!") {
      NSApp.dockTile.badgeLabel = "!"
      statusItem?.button?.title = "!"
    } else if title.hasPrefix("✓") {
      NSApp.dockTile.badgeLabel = "✓"
      statusItem?.button?.title = ""
    } else {
      NSApp.dockTile.badgeLabel = nil
      statusItem?.button?.title = ""
    }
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
        background: \(light ? "#fbfbfa" : "#0b0b0d"); color: \(light ? "#1a1a1e" : "#ededef");
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
      }
      .card { text-align: center; max-width: 380px; padding: 24px; }
      .dot {
        width: 14px; height: 14px; border-radius: 50%; background: #8b8cff;
        margin: 0 auto 14px; opacity: 0.9;
      }
      p { margin: 0; font-size: 13px; color: #9a9aa3; }
    </style>
    </head>
    <body>
      <div class="card">
        <div class="dot"></div>
        <p>\(escaped)</p>
      </div>
    </body>
    </html>
    """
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
        background: \(light ? "#fbfbfa" : "#0b0b0d"); color: \(light ? "#18181b" : "#ededef");
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
      }
      .box {
        max-width: 440px;
        background: \(light ? "#ffffff" : "#141418");
        border: 1px solid \(light ? "rgba(20,20,24,0.1)" : "rgba(255,255,255,0.1)");
        border-radius: 16px; padding: 24px;
      }
      h1 { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
      p { margin: 0 0 16px; font-size: 13px; line-height: 1.5; color: \(light ? "#565660" : "#a8a8b2"); white-space: pre-wrap; }
      button {
        border: 0; border-radius: 10px; padding: 9px 14px; font-size: 13px; font-weight: 600;
        background: \(light ? "#5450e0" : "#8b8cff"); color: \(light ? "#ffffff" : "#0b0b0d"); cursor: pointer;
      }
    </style>
    </head>
    <body>
      <div class="box">
        <h1>\(escapeHTML(title))</h1>
        <p>\(escapeHTML(detail))</p>
        <button onclick="window.webkit.messageHandlers.lukaMac.postMessage('restart')">Restart Server</button>
      </div>
    </body>
    </html>
    """
    webView.loadHTMLString(html, baseURL: nil)
  }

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

  private func applyTheme(_ theme: String) {
    let light = theme == "light"
    let bgColor = light
      ? NSColor(srgbRed: 251.0 / 255.0, green: 251.0 / 255.0, blue: 250.0 / 255.0, alpha: 1.0)
      : NSColor(srgbRed: 11.0 / 255.0, green: 11.0 / 255.0, blue: 13.0 / 255.0, alpha: 1.0)
    window.appearance = NSAppearance(named: light ? .aqua : .darkAqua)
    window.backgroundColor = bgColor
    webView?.underPageBackgroundColor = bgColor
    UserDefaults.standard.set(light ? "light" : "dark", forKey: "hubTheme")
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    let originHost = message.frameInfo.securityOrigin.host.lowercased()
    let fromLocalHost = originHost == "127.0.0.1" || originHost == "localhost"
    let fromErrorPage = message.frameInfo.securityOrigin.protocol == "about" || originHost.isEmpty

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
  }

  @objc private func zoomOut(_ sender: Any?) {
    webView.pageZoom = max(0.6, webView.pageZoom - 0.1)
  }

  @objc private func resetZoom(_ sender: Any?) {
    webView.pageZoom = 1.0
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

    let viewItem = NSMenuItem()
    mainMenu.addItem(viewItem)
    let viewMenu = NSMenu(title: "View")
    viewItem.submenu = viewMenu
    viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage(_:)), keyEquivalent: "r")
    let hardReload = viewMenu.addItem(withTitle: "Reload Ignoring Cache", action: #selector(reloadFromOrigin(_:)), keyEquivalent: "R")
    hardReload.keyEquivalentModifierMask = [.command, .shift]
    viewMenu.addItem(.separator())
    viewMenu.addItem(withTitle: "Zoom In", action: #selector(zoomIn(_:)), keyEquivalent: "=")
    let zoomPlus = viewMenu.addItem(withTitle: "Zoom In (+)", action: #selector(zoomIn(_:)), keyEquivalent: "+")
    zoomPlus.isHidden = true
    viewMenu.addItem(withTitle: "Zoom Out", action: #selector(zoomOut(_:)), keyEquivalent: "-")
    viewMenu.addItem(withTitle: "Actual Size", action: #selector(resetZoom(_:)), keyEquivalent: "0")
    viewMenu.addItem(.separator())
    let fs = viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
    fs.keyEquivalentModifierMask = [.command, .control]

    let winItem = NSMenuItem()
    mainMenu.addItem(winItem)
    let winMenu = NSMenu(title: "Window")
    winItem.submenu = winMenu
    winMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    winMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    winMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    NSApp.windowsMenu = winMenu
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
