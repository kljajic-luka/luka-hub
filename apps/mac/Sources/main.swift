import Cocoa
import IOKit.pwr_mgt
import WebKit

private let hubPort = 3001
private let hubBaseURL = URL(string: "http://127.0.0.1:\(hubPort)/")!
private let hubHealthURL = URL(string: "http://127.0.0.1:\(hubPort)/api/health")!
private let hubActiveRunsURL = URL(string: "http://127.0.0.1:\(hubPort)/api/runs/active")!
/// The server exits with this code after a one-tap update has built the new version (ADR 0028).
private let hubRestartExitCode: Int32 = 75

final class WindowController: NSObject, NSWindowDelegate {
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    sender.orderOut(nil)
    return false
  }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
  private var window: NSWindow!
  private var webView: WKWebView!
  private let windowController = WindowController()
  private var titleObservation: NSKeyValueObservation?

  private var serverProcess: Process?
  private var logHandle: FileHandle?
  private var isTerminating = false
  private var healthPollTimer: Timer?
  private var startupDeadline: Date = .distantFuture
  private var serverLaunched = false
  private var pendingErrorShown = false
  private var sleepAssertionID: IOPMAssertionID = 0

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

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.regular)
    setupMainMenu()
    setupWindowAndWebView()
    NSApp.activate(ignoringOtherApps: true)
    preventIdleSleep()
    ensureServerAndLoad()
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag {
      window.makeKeyAndOrderFront(nil)
    }
    return true
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    let activeCount = countActiveRunsSync(timeout: 1.2)
    guard activeCount > 0 else {
      return .terminateNow
    }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    let alert = NSAlert()
    alert.alertStyle = .warning
    alert.messageText = activeCount == 1
      ? "An agent run is still active"
      : "\(activeCount) agent runs are still active"
    alert.informativeText = "Quitting Luka Hub will stop the local server and interrupt active runs. You can close the window with the red button instead to keep them running."
    alert.addButton(withTitle: "Keep Running")
    alert.addButton(withTitle: "Quit and Stop Server")
    let choice = alert.runModal()
    return choice == .alertSecondButtonReturn ? .terminateNow : .terminateCancel
  }

  func applicationWillTerminate(_ notification: Notification) {
    isTerminating = true
    healthPollTimer?.invalidate()
    healthPollTimer = nil
    stopServer()
    allowIdleSleep()
  }

  // MARK: - Keep Awake (ADR 0020)

  /// While the app is open the Mac does not idle-sleep, so the phone can reach the hub
  /// over Tailscale. The display may still sleep, and closing the lid still sleeps the Mac.
  /// The assertion is released on quit (and by macOS if the app crashes).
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

  // MARK: - Window & WebView Setup

  private func setupWindowAndWebView() {
    let config = WKWebViewConfiguration()
    config.preferences.isElementFullscreenEnabled = true
    config.userContentController.add(self, name: "lukaMac")
    config.userContentController.addUserScript(themeScript)

    let initialFrame = NSRect(x: 0, y: 0, width: 1360, height: 860)
    window = NSWindow(
      contentRect: initialFrame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "Luka AI Hub"
    window.minSize = NSSize(width: 420, height: 560)
    // A title bar that blends into the page: same colour, no separator line. It stays the
    // window's drag region and keeps the live run title readable.
    window.titlebarAppearsTransparent = true
    window.titlebarSeparatorStyle = .none
    applyTheme(UserDefaults.standard.string(forKey: "hubTheme") ?? "dark")
    window.center()
    window.setFrameAutosaveName("LukaHubMainWindow")
    window.delegate = windowController

    webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
    webView.autoresizingMask = [.width, .height]
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.setValue(false, forKey: "drawsBackground")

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
    } else if title.hasPrefix("!") {
      NSApp.dockTile.badgeLabel = "!"
    } else if title.hasPrefix("✓") {
      NSApp.dockTile.badgeLabel = "✓"
    } else {
      NSApp.dockTile.badgeLabel = nil
    }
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
      p { margin: 0 0 16px; font-size: 13px; line-height: 1.5; color: \(light ? "#6b6b73" : "#a8a8b2"); white-space: pre-wrap; }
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

  /// Reports the page's `<html data-theme>` once at load and on every change (ADR 0023).
  private let themeScript = WKUserScript(
    source: """
    (function () {
      var root = document.documentElement;
      if (!root || !window.webkit || !window.webkit.messageHandlers.lukaMac) return;
      var last = null;
      function send() {
        var attr = root.getAttribute("data-theme");
        if (attr !== "light" && attr !== "dark") return;
        var t = attr;
        if (t === last) return;
        last = t;
        window.webkit.messageHandlers.lukaMac.postMessage({ cmd: "theme", theme: t });
      }
      new MutationObserver(send).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
      send();
    })();
    """,
    injectionTime: .atDocumentEnd,
    forMainFrameOnly: true
  )

  /// Title bar, window background and controls follow the hub's light or dark theme, and the
  /// next launch starts in the same colours, so there is no flash of the other one.
  private func applyTheme(_ theme: String) {
    let light = theme == "light"
    window.appearance = NSAppearance(named: light ? .aqua : .darkAqua)
    window.backgroundColor = light
      ? NSColor(srgbRed: 251.0 / 255.0, green: 251.0 / 255.0, blue: 250.0 / 255.0, alpha: 1.0)
      : NSColor(srgbRed: 11.0 / 255.0, green: 11.0 / 255.0, blue: 13.0 / 255.0, alpha: 1.0)
    UserDefaults.standard.set(light ? "light" : "dark", forKey: "hubTheme")
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    if let body = message.body as? [String: Any], body["cmd"] as? String == "theme",
       let theme = body["theme"] as? String {
      applyTheme(theme)
      return
    }
    if let cmd = message.body as? String, cmd == "restart" {
      pendingErrorShown = false
      stopServer()
      showSplash(message: "Restarting Luka Hub...")
      ensureServerAndLoad()
    }
  }

  // MARK: - Server Lifecycle

  /// Starts the server unless one already answers. With `reload: false` (after an update)
  /// the open page stays and reloads itself once it sees the new build.
  private func ensureServerAndLoad(reload: Bool = true) {
    if isHealthySync(timeout: 0.35) {
      if reload { webView.load(URLRequest(url: hubBaseURL)) }
      return
    }
    do {
      try startServerProcess()
    } catch {
      showErrorPage(
        title: "Could not start the Luka Hub server",
        detail: "\(error.localizedDescription)\n\nRepo: \(repoRoot)\nNode: \(nodeBin)"
      )
      return
    }
    startupDeadline = Date().addingTimeInterval(15.0)
    healthPollTimer?.invalidate()
    healthPollTimer = Timer.scheduledTimer(withTimeInterval: 0.12, repeats: true) { [weak self] _ in
      Task { @MainActor in
        self?.pollUntilHealthy(reload: reload)
      }
    }
  }

  private func pollUntilHealthy(reload: Bool = true) {
    if isHealthySync(timeout: 0.25) {
      healthPollTimer?.invalidate()
      healthPollTimer = nil
      if reload { webView.load(URLRequest(url: hubBaseURL)) }
      return
    }
    if Date() > startupDeadline {
      healthPollTimer?.invalidate()
      healthPollTimer = nil
      let logPath = URL(fileURLWithPath: repoRoot).appendingPathComponent(".hub/server.log").path
      showErrorPage(
        title: "Luka Hub took too long to start",
        detail: "The local server did not answer on port \(hubPort).\nCheck the log file at:\n\(logPath)"
      )
    }
  }

  private func startServerProcess() throws {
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
    proc.environment = buildServerEnvironment()
    proc.standardOutput = handle
    proc.standardError = handle
    proc.terminationHandler = { [weak self] terminated in
      Task { @MainActor in
        guard let self, !self.isTerminating else { return }
        if self.serverProcess === terminated {
          self.serverProcess = nil
          if terminated.terminationStatus == hubRestartExitCode {
            // An update finished building: start the new server, keep the page.
            try? self.logHandle?.close()
            self.logHandle = nil
            self.ensureServerAndLoad(reload: false)
            return
          }
          if !self.pendingErrorShown {
            let logPath = URL(fileURLWithPath: self.repoRoot).appendingPathComponent(".hub/server.log").path
            self.showErrorPage(
              title: "Luka Hub server stopped",
              detail: "The background server exited with code \(terminated.terminationStatus).\nCheck logs at:\n\(logPath)"
            )
          }
        }
      }
    }

    try proc.run()
    serverProcess = proc
    serverLaunched = true
  }

  private func buildServerEnvironment() -> [String: String] {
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
    // Lets the server offer one-tap updates: this app starts it again after exit code 75.
    env["LUKA_HUB_SUPERVISOR"] = "mac-app"

    // Optional overrides in .hub/mac-app.env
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

  private func stopServer() {
    if let proc = serverProcess, proc.isRunning {
      proc.terminate()
      let deadline = Date().addingTimeInterval(2.5)
      while proc.isRunning && Date() < deadline {
        Thread.sleep(forTimeInterval: 0.05)
      }
      if proc.isRunning {
        kill(proc.processIdentifier, SIGKILL)
      }
    }
    serverProcess = nil
    try? logHandle?.close()
    logHandle = nil

    // Also stop any remaining listener on port 3001 (for example, an adopted server).
    if !serverLaunched || isHealthySync(timeout: 0.25) {
      killListenersOnHubPort()
    }
  }

  private func killListenersOnHubPort() {
    let pids = listPortPids()
    guard !pids.isEmpty else { return }
    for pid in pids where pid > 1 {
      kill(pid, SIGTERM)
    }
    let deadline = Date().addingTimeInterval(2.0)
    while Date() < deadline && !listPortPids().isEmpty {
      Thread.sleep(forTimeInterval: 0.05)
    }
    for pid in listPortPids() where pid > 1 {
      kill(pid, SIGKILL)
    }
  }

  private func listPortPids() -> [pid_t] {
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
    proc.arguments = ["-tiTCP:\(hubPort)", "-sTCP:LISTEN"]
    let pipe = Pipe()
    proc.standardOutput = pipe
    proc.standardError = Pipe()
    guard (try? proc.run()) != nil else { return [] }
    proc.waitUntilExit()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    guard let text = String(data: data, encoding: .utf8) else { return [] }
    return text.split(whereSeparator: { $0.isNewline }).compactMap { pid_t($0.trimmingCharacters(in: .whitespaces)) }
  }

  // MARK: - Synchronous HTTP Helpers

  private func isHealthySync(timeout: TimeInterval) -> Bool {
    guard let data = syncGet(url: hubHealthURL, timeout: timeout) else { return false }
    if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let ok = obj["ok"] as? Bool {
      return ok
    }
    return false
  }

  private func countActiveRunsSync(timeout: TimeInterval) -> Int {
    guard let data = syncGet(url: hubActiveRunsURL, timeout: timeout) else { return 0 }
    guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let runs = obj["runs"] as? [[String: Any]] else {
      return 0
    }
    return runs.filter { ($0["status"] as? String) == "running" }.count
  }

  private func syncGet(url: URL, timeout: TimeInterval) -> Data? {
    final class Box: @unchecked Sendable {
      var data: Data?
    }
    let sem = DispatchSemaphore(value: 0)
    let box = Box()
    let cfg = URLSessionConfiguration.ephemeral
    cfg.timeoutIntervalForRequest = timeout
    cfg.timeoutIntervalForResource = timeout
    let session = URLSession(configuration: cfg)
    var req = URLRequest(url: url)
    req.cachePolicy = .reloadIgnoringLocalCacheData
    session.dataTask(with: req) { data, resp, err in
      if err == nil, let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) {
        box.data = data
      }
      sem.signal()
    }.resume()
    _ = sem.wait(timeout: .now() + timeout)
    session.invalidateAndCancel()
    return box.data
  }

  // MARK: - WKNavigationDelegate & WKUIDelegate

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
    if scheme == "about" || scheme == "data" || scheme == "blob" {
      decisionHandler(.allow)
      return
    }
    let host = url.host?.lowercased() ?? ""
    if (host == "127.0.0.1" || host == "localhost") && (url.port ?? hubPort) == hubPort {
      decisionHandler(.allow)
      return
    }
    if scheme == "http" || scheme == "https" {
      NSWorkspace.shared.open(url)
    }
    decisionHandler(.cancel)
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url {
      NSWorkspace.shared.open(url)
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
    if webView.url?.host == "127.0.0.1" {
      webView.reloadFromOrigin()
    } else {
      ensureServerAndLoad()
    }
  }

  @objc private func reloadPage(_ sender: Any?) {
    if webView.url?.host == "127.0.0.1" {
      webView.reload()
    } else {
      ensureServerAndLoad()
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

    // App menu
    let appItem = NSMenuItem()
    mainMenu.addItem(appItem)
    let appMenu = NSMenu()
    appItem.submenu = appMenu
    appMenu.addItem(withTitle: "About Luka Hub", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Hide Luka Hub", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
    hideOthers.keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Quit Luka Hub", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

    // Edit menu (keeps copy/paste/undo working in WKWebView inputs)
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

    // View menu (intentionally omits Cmd+K and Cmd+B so they pass to the web app)
    let viewItem = NSMenuItem()
    mainMenu.addItem(viewItem)
    let viewMenu = NSMenu(title: "View")
    viewItem.submenu = viewMenu
    viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage(_:)), keyEquivalent: "r")
    let hardReload = viewMenu.addItem(withTitle: "Reload Ignoring Cache", action: #selector(reloadFromOrigin(_:)), keyEquivalent: "R")
    hardReload.keyEquivalentModifierMask = [.command, .shift]
    viewMenu.addItem(.separator())
    viewMenu.addItem(withTitle: "Zoom In", action: #selector(zoomIn(_:)), keyEquivalent: "+")
    viewMenu.addItem(withTitle: "Zoom Out", action: #selector(zoomOut(_:)), keyEquivalent: "-")
    viewMenu.addItem(withTitle: "Actual Size", action: #selector(resetZoom(_:)), keyEquivalent: "0")
    viewMenu.addItem(.separator())
    let fs = viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
    fs.keyEquivalentModifierMask = [.command, .control]

    // Window menu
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
