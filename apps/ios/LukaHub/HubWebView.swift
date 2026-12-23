import Network
import SwiftUI
import UIKit
import WebKit

/// Owns the one WKWebView showing the hub, Tailscale/network recovery, deep links, and JS bridges.
@MainActor
final class HubModel: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, UIGestureRecognizerDelegate {
  @Published var loadError: String?
  @Published var isLoading = true
  @Published var isSlowLoading = false
  /// False until a page has finished loading once: the web view stays hidden until then.
  @Published private(set) var hasLoaded = false
  /// False until the page posts `firstPaint` (ADR 0048 A4): the web view is revealed only
  /// once it has really painted, so a cold launch shows no white or unstyled frame.
  @Published private(set) var hasPainted = false
  /// Keep the mounted thread and its editor behind a neutral cover until the new destination paints.
  @Published private(set) var returning = false
  private var revealID = 0
  private var routeAware = false
  /// The page's theme ("light", "dark" or "system"); drives the status bar and the app background.
  @Published private(set) var theme: String? = HubSettings.lastTheme
  /// Pins the window's light or dark and changes it in one step (F70 A).
  let appearance = Appearance(saved: HubSettings.lastTheme)
  /// A hub update ready to apply, as the page said it when Settings opened (ADR 0075 F18).
  @Published private(set) var hubUpdate: String?

  let webView: WKWebView
  let bridge = VoiceBridge()
  let appBridge = AppBridge()
  /// The native message bar above the keyboard (ADR 0048 F4).
  let composer: ComposerModel
  /// Native sheets that show the page's inspector and file previews (ADR 0048 F5).
  let sheets = SheetModel()
  /// Menus that drop from a control in the page (ADR 0057).
  let pageMenu = PageMenu()
  /// Home, Thread and Projects in a bar, with slides between them (ADR 0073 NavA).
  let nav: NavController

  private let pathMonitor = NWPathMonitor()
  private var isPathSatisfied = true
  private var slowLoadTask: Task<Void, Never>?
  private var back = CalmBack()
  private let edge = UIScreenEdgePanGestureRecognizer()
  private var pendingDeepLink: String?
  private var linkDelivery: Task<Void, Never>?
  private var lastBackgroundAt: Date?

  override init() {
    let config = WKWebViewConfiguration()
    // Picked files reach the page through `luka-pick://` (iPhone audit F56, decision D1).
    let composer = ComposerModel()
    self.composer = composer
    config.setURLSchemeHandler(composer.pickStore, forURLScheme: AttachmentPickStore.scheme)
    config.websiteDataStore = .default() // keeps IndexedDB (saved recordings) and the hub's settings
    config.allowsInlineMediaPlayback = true
    config.mediaTypesRequiringUserActionForPlayback = []
    config.applicationNameForUserAgent = "LukaHubApp/1.0"
    // The page opens the sheets' window at launch, before any tap (ADR 0048 F5).
    config.preferences.javaScriptCanOpenWindowsAutomatically = true
    config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: VoiceBridge.name)
    config.userContentController.add(appBridge, contentWorld: .page, name: AppBridge.name)
    Self.installUserScripts(config.userContentController)
    webView = WKWebView(frame: .zero, configuration: config)
    nav = NavController(webView: webView)
    super.init()

    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = false
    webView.scrollView.contentInsetAdjustmentBehavior = .never // the page pads itself (viewport-fit=cover)
    webView.scrollView.bounces = false
    // Same colour as the page and the launch screen, so there is no white flash in dark.
    webView.isOpaque = false
    webView.backgroundColor = UIColor(named: "HubBackground")
    webView.scrollView.backgroundColor = UIColor(named: "HubBackground")
    #if DEBUG
    webView.isInspectable = true // Safari → Develop → Simulator/iPhone
    #endif

    bridge.webView = webView
    bridge.openSettings = { [weak self] update in
      self?.hubUpdate = update
      self?.sheets.showSettings()
    }
    appBridge.onFirstPaint = { [weak self] id in
      guard let self, self.loadError == nil else { return }
      if let id {
        guard id == self.revealID else { return }
        self.routeAware = true
      } else if self.routeAware { return }
      self.reveal()
    }
    composer.webView = webView
    composer.presenter = { [weak webView] in
      guard var top = webView?.window?.rootViewController else { return nil }
      while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
      return top
    }
    appBridge.onComposer = { [weak self] cmd, body in self?.composer.handle(cmd, body) }
    sheets.page = webView
    sheets.onPresent = { [weak self] in
      self?.back.cancel()
      self?.nav.swipeCancelled()
      self?.composer.blur()
    }
    appBridge.rootPage = webView
    appBridge.canAskForAlerts = { [weak self] in
      guard let self else { return false }
      return self.hasPainted && !self.returning && self.loadError == nil && !self.isLoading && !self.sheets.isPresented
    }
    appBridge.onCalmCommand = { [weak self] command in
      guard let self else { return }
      switch command {
      case .back(let enabled, let revision): back.update(enabled: enabled, revision: revision)
      case .open(let id, let large, let retarget, let fixed): sheets.open(id, large: large, retarget: retarget, fixed: fixed)
      case .close: sheets.close()
      case .painted(let id, let ms): sheets.painted(id, ms: ms)
      case .nav(let report): nav.handle(report)
      case .navWill(let id): nav.will(id: id)
      case .navPainted(let fromApp, let id): nav.painted(fromApp: fromApp, id: id)
      }
    }
    edge.edges = .left
    edge.maximumNumberOfTouches = 1
    edge.delegate = self
    edge.addTarget(self, action: #selector(onEdge(_:)))
    webView.addGestureRecognizer(edge)
    NotificationCenter.default.addObserver(self, selector: #selector(interruptBack),
                                           name: UIApplication.willResignActiveNotification, object: nil)
    sheets.discovery.page = webView
    sheets.discovery.sheets = sheets
    appBridge.onDiscovery = { [weak self] body in self?.sheets.discovery.receive(body) }
    pageMenu.webView = webView
    appBridge.onPageMenu = { [weak self] body in self?.pageMenu.open(body) }
    appBridge.onTheme = { [weak self] theme in
      HubSettings.lastTheme = theme
      if self?.theme != theme { self?.theme = theme }
      self?.attachAppearance()
      self?.appearance.saved = theme
    }
    appBridge.onThemePainted = { [weak self] in self?.appearance.pagePainted() }

    let settingsGesture = UILongPressGestureRecognizer(target: self, action: #selector(onSettingsGesture(_:)))
    settingsGesture.numberOfTouchesRequired = 2
    settingsGesture.minimumPressDuration = 0.8
    settingsGesture.cancelsTouchesInView = false
    webView.addGestureRecognizer(settingsGesture)

    // Sees every touch on the page without taking it (see `gestureRecognizer(_:shouldReceive:)`).
    let touchWatcher = UIPanGestureRecognizer(target: self, action: #selector(onWatchedPan(_:)))
    touchWatcher.cancelsTouchesInView = false
    touchWatcher.delaysTouchesBegan = false
    touchWatcher.delaysTouchesEnded = false
    touchWatcher.delegate = self
    webView.addGestureRecognizer(touchWatcher)

    for name in AppBridge.accessibilityNotifications {
      NotificationCenter.default.addObserver(self, selector: #selector(accessibilityChanged(_:)), name: name, object: nil)
    }
    NotificationCenter.default.addObserver(self, selector: #selector(textSizeChanged(_:)),
                                           name: UIContentSizeCategory.didChangeNotification, object: nil)
    for name in AppBridge.powerNotifications {
      NotificationCenter.default.addObserver(self, selector: #selector(powerChanged(_:)), name: name, object: nil)
    }
    NotificationCenter.default.addObserver(self, selector: #selector(defaultsChanged(_:)), name: UserDefaults.didChangeNotification, object: nil)
    for name in [UIResponder.keyboardWillShowNotification, UIResponder.keyboardDidShowNotification,
                 UIResponder.keyboardDidHideNotification, UIResponder.keyboardDidChangeFrameNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(keyboardMoved(_:)), name: name, object: nil)
    }

    startPathMonitor()
    SigningInfo.scheduleExpiryReminderIfNeeded()
    load()
  }

  deinit {
    pathMonitor.cancel()
  }

  /// The bridge scripts, plus the accessibility flags as they are now, before the page's own code.
  private static func installUserScripts(_ controller: WKUserContentController) {
    controller.removeAllUserScripts()
    controller.addUserScript(AppBridge.themeScript)
    controller.addUserScript(AppBridge.notifyScript)
    controller.addUserScript(WKUserScript(source: "window.__lukaNativeReveal=1;",
      injectionTime: .atDocumentStart, forMainFrameOnly: true))
    // The way back: `defaults write com.kljajicluka.lukahub webComposer -bool YES` keeps the page's own composer.
    if !UserDefaults.standard.bool(forKey: "webComposer") { controller.addUserScript(ComposerModel.capabilityScript) }
    // UI tests shorten the ten minutes after which the app reopens on Home (ADR 0048 F5).
    let reopenAfter = UserDefaults.standard.double(forKey: "reopenAfterSeconds")
    if reopenAfter > 0 {
      controller.addUserScript(WKUserScript(
        source: "window.__lukaReopenAfterMs = \(Int(reopenAfter * 1000));", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    // Likewise `webSheets` keeps the page's own bottom sheets.
    if !UserDefaults.standard.bool(forKey: "webSheets") { controller.addUserScript(SheetModel.capabilityScript) }
    // And `webNav` keeps the page's own Projects button and Back, without the bar.
    if NavController.enabled { controller.addUserScript(NavController.capabilityScript) }
    // And `webMenus` keeps the page's own menus.
    if !UserDefaults.standard.bool(forKey: "webDiscovery") {
      controller.addUserScript(WKUserScript(source: "window.__lukaNativeDiscovery=true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    if !UserDefaults.standard.bool(forKey: "webMenus") { controller.addUserScript(PageMenu.capabilityScript) }
    // The text size (F68), on an iPhone only (`AppBridge.sendsTextSize`).
    if AppBridge.sendsTextSize {
      controller.addUserScript(WKUserScript(
        source: AppBridge.typeSource(UIApplication.shared.preferredContentSizeCategory),
        injectionTime: .atDocumentStart,
        forMainFrameOnly: true
      ))
    }
    controller.addUserScript(WKUserScript(
      source: AppBridge.accessibilitySource(AppBridge.accessibilityFlags()),
      injectionTime: .atDocumentStart,
      forMainFrameOnly: true
    ))
    controller.addUserScript(WKUserScript(
      source: AppBridge.soundsSource(HubSettings.soundsEnabled) + AppBridge.calmUiSource(HubSettings.calmUi) + AppBridge.powerSource(),
      injectionTime: .atDocumentStart,
      forMainFrameOnly: true
    ))
  }

  /// Push changed Settings switches to the open page (ADR 0048 E4, ADR 0066). UserDefaults
  /// may post from any thread, so hop to the main actor before touching the web view.
  @objc nonisolated private func defaultsChanged(_ note: Notification) {
    Task { @MainActor [weak self] in self?.pushPreferences() }
  }

  private func pushPreferences() {
    let on = HubSettings.soundsEnabled
    let calm = HubSettings.calmUi
    var script = ""
    if on != sentSounds { script += AppBridge.soundsSource(on) }
    if calm != sentCalm {
      back.cancel()
      script += AppBridge.calmUiSource(calm)
    }
    guard !script.isEmpty else { return }
    sentCalm = calm
    sentSounds = on
    Self.installUserScripts(webView.configuration.userContentController)
    webView.evaluateJavaScript(script, completionHandler: nil)
  }
  private var sentCalm = HubSettings.calmUi
  private var sentSounds = HubSettings.soundsEnabled

  /// The keyboard resizes the web view: the room the page leaves for the composer changes
  /// with it. Dragging the thread down also puts the keyboard away, following the finger.
  @objc private func keyboardMoved(_ note: Notification) {
    if note.name == UIResponder.keyboardWillShowNotification { Self.makeScrollersDismissKeyboard(in: webView, isRoot: true) }
    composer.remeasure()
  }

  /// A thread too short to scroll has no scroller to carry the keyboard away: there, a
  /// plain downward drag on the page dismisses it.
  @objc private func onWatchedPan(_ gesture: UIPanGestureRecognizer) {
    // Over a file it is the file that goes down, and the keyboard stays.
    guard gesture.state == .ended, composer.isFocused, !pageHasScroller, !nav.state.fileOpen else { return }
    let move = gesture.translation(in: webView)
    if move.y > 60, abs(move.x) < move.y { composer.blur() }
  }

  private var pageHasScroller = false

  @objc private func interruptBack() {
    back.cancel()
    nav.swipeCancelled()
  }

  private var canGoBack: Bool {
    HubSettings.calmUi && !sheets.isPresented && !isLoading && !webView.isLoading && loadError == nil
      && webView.window?.windowScene?.activationState == .foregroundActive
  }

  @objc private func onEdge(_ gesture: UIScreenEdgePanGestureRecognizer) {
    if nav.isActive {
      // The thread follows the finger, both ways, until it lets go (F09).
      let x = gesture.translation(in: webView.superview).x
      switch gesture.state {
      case .began, .changed:
        guard canGoBack else { return nav.swipeCancelled() }
        nav.swipeMoved(x: x)
      case .ended:
        nav.swipeEnded(x: x, velocity: gesture.velocity(in: webView.superview).x)
      case .failed, .cancelled:
        nav.swipeCancelled()
      default:
        break
      }
      return
    }
    switch gesture.state {
    case .ended:
      let move = gesture.translation(in: webView)
      guard canGoBack else { return back.cancel() }
      guard let revision = back.finish(x: move.x, y: move.y, width: webView.bounds.width) else { return }
      webView.evaluateJavaScript("window.__lukaCalmBack?.({revision:\(revision)})", completionHandler: nil)
    case .failed, .cancelled:
      back.cancel()
    default:
      break
    }
  }

  nonisolated func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    if gestureRecognizer is UIScreenEdgePanGestureRecognizer {
      // Snapshot at touch-down, before UIKit decides this is a pan.
      return MainActor.assumeIsolated { canGoBack && (nav.isActive ? nav.canBeginSwipe() : back.begin()) }
    }
    MainActor.assumeIsolated {
      // At touch-down, so the scroller under the finger has the mode before it starts to pan.
      if composer.isFocused { pageHasScroller = Self.makeScrollersDismissKeyboard(in: webView, isRoot: true) }
    }
    return true
  }

  nonisolated func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                                     shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    true
  }

  /// The page scrolls inside its own scrollers, which WebKit backs with scroll views below
  /// the web view. Each gets the system's interactive keyboard dismissal, so dragging the
  /// thread down into the keyboard carries it away with the finger. Returns whether the page
  /// has a scroller that can move (the web view's own scroll view never does here).
  @discardableResult
  private static func makeScrollersDismissKeyboard(in view: UIView, isRoot: Bool = false) -> Bool {
    var found = false
    if let scroll = view as? UIScrollView {
      scroll.keyboardDismissMode = .interactive
      if !isRoot, scroll.isScrollEnabled, scroll.contentSize.height > scroll.bounds.height + 1 { found = true }
    }
    for sub in view.subviews where makeScrollersDismissKeyboard(in: sub) { found = true }
    return found
  }

  /// A Settings → Accessibility change reaches the open page at once, without a reload (ADR 0048 E2).
  @objc private func accessibilityChanged(_ note: Notification) {
    Self.installUserScripts(webView.configuration.userContentController)
    webView.evaluateJavaScript(AppBridge.accessibilitySource(AppBridge.accessibilityFlags()), completionHandler: nil)
  }

  /// Settings or Control Center changed the text size: the open page follows without a reload (F68).
  @objc private func textSizeChanged(_ note: Notification) {
    Self.installUserScripts(webView.configuration.userContentController)
    guard AppBridge.sendsTextSize else { return }
    webView.evaluateJavaScript(AppBridge.typeSource(UIApplication.shared.preferredContentSizeCategory), completionHandler: nil)
  }

  /// The window is known once the web view is in it; from then on the app pins its style (F70 A).
  func attachAppearance() {
    if let window = webView.window { appearance.attach(window) }
  }

  /// Low Power Mode or the phone's heat changed (ADR 0066). iOS may post these from any thread.
  @objc nonisolated private func powerChanged(_ note: Notification) {
    Task { @MainActor [weak self] in self?.pushPower() }
  }

  /// The page's own one line at its bar (F64) hears about the phone's network here.
  private func pushReach() {
    webView.evaluateJavaScript(AppBridge.reachSource(online: isPathSatisfied), completionHandler: nil)
  }

  private func pushPower() {
    Self.installUserScripts(webView.configuration.userContentController)
    webView.evaluateJavaScript(AppBridge.powerSource(), completionHandler: nil)
  }

  private func startPathMonitor() {
    pathMonitor.pathUpdateHandler = { [weak self] path in
      Task { @MainActor [weak self] in
        guard let self else { return }
        let satisfied = path.status == .satisfied
        let recovered = satisfied && (!self.isPathSatisfied || self.loadError != nil)
        let changed = satisfied != self.isPathSatisfied
        self.isPathSatisfied = satisfied
        if changed && self.hasLoaded { self.pushReach() }
        if recovered && self.loadError != nil {
          self.load()
        }
      }
    }
    pathMonitor.start(queue: DispatchQueue(label: "com.kljajicluka.lukahub.net"))
  }

  func load() {
    loadError = nil
    isLoading = true
    scheduleSlowLoadHint()
    webView.load(URLRequest(url: HubSettings.hubURL, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 15))
  }

  /// Settings' Review update: the page opens its update page in the one sheet once Settings has
  /// gone. Applying it still needs the page's own explicit confirmation.
  func reviewHubUpdate() {
    hubUpdate = nil
    webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('lukahubupdate'))", completionHandler: nil)
  }

  func reload() {
    if webView.url == nil {
      load()
    } else {
      loadError = nil
      isLoading = true
      scheduleSlowLoadHint()
      webView.reload()
    }
  }

  func onSceneBackground() {
    lastBackgroundAt = Date()
    guard routeAware, hasPainted, HubSettings.calmUi else { return }
    revealID += 1
    returning = true
    composer.blur()
    webView.endEditing(true)
  }

  private func reveal() {
    attachAppearance()
    slowLoadTask?.cancel()
    isSlowLoading = false
    hasPainted = true
    returning = false
  }

  /// An old page has no route handshake. Only that page gets the timed fallback. A
  /// current page that is still booting keeps the quiet cover, with Retry and Settings.
  private func requestReveal(awayMs: Int? = nil) {
    revealID += 1
    let id = revealID
    let duration = awayMs.map { String($0) } ?? "null"
    scheduleSlowLoadHint()
    let script = """
      (() => {
        if (typeof window.__lukaReveal !== "function") return false;
        window.__lukaReveal(\(id), \(duration));
        return true;
      })()
      """
    Task { @MainActor [weak self] in
      guard let self, id == self.revealID else { return }
      let accepted = try? await self.webView.evaluateJavaScript(script) as? Bool
      guard id == self.revealID, accepted == false, !self.routeAware else { return }
      try? await Task.sleep(nanoseconds: 800_000_000)
      if id == self.revealID, self.loadError == nil { self.reveal() }
    }
  }

  func onSceneActive() {
    SigningInfo.scheduleExpiryReminderIfNeeded()
    appearance.sceneBecameActive()
    // A setting changed while the app was suspended: resend it (the page ignores no-op updates).
    if hasLoaded {
      appBridge.refreshRunPermission()
      accessibilityChanged(Notification(name: UIAccessibility.reduceMotionStatusDidChangeNotification))
      textSizeChanged(Notification(name: UIContentSizeCategory.didChangeNotification))
      pushPower()
    }
    if loadError != nil {
      load()
      return
    }
    guard hasLoaded, let bgAt = lastBackgroundAt else { return }
    lastBackgroundAt = nil
    let away = max(0, Date().timeIntervalSince(bgAt))
    if returning { requestReveal(awayMs: Int(away * 1000)) }
    guard away > 5 else { return }
    Task { [weak self] in
      await self?.probeHealthAfterWake()
    }
  }

  private func probeHealthAfterWake() async {
    let healthURL = HubSettings.hubURL.appendingPathComponent("api/health")
    var req = URLRequest(url: healthURL, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 4)
    req.httpMethod = "GET"
    do {
      let (_, response) = try await URLSession.shared.data(for: req)
      if let http = response as? HTTPURLResponse, [502, 503, 504].contains(http.statusCode) {
        await reportLostAfterWake(HubLoadFailure(httpStatus: http.statusCode))
      }
    } catch {
      let ns = error as NSError
      if ns.code != NSURLErrorCancelled {
        await reportLostAfterWake(HubLoadFailure(error: error))
      }
    }
  }

  /// ADR 0073 F64 A: a page that is already here keeps the draft, scroll and run on screen and
  /// says the Mac is unreachable in one line at its bar. Only an older page (no setter) or a page
  /// that is gone gets the full unreachable screen, as before.
  private func reportLostAfterWake(_ failure: HubLoadFailure) async {
    let taken = hasLoaded && !webView.isLoading
      ? (try? await webView.evaluateJavaScript(AppBridge.reachLostSource)) as? Bool
      : nil
    if taken != true { loadError = failure.display }
  }

  func handleDeepLink(_ url: URL) {
    guard url.scheme?.lowercased() == "lukahub" else { return }
    back.cancel()
    linkDelivery?.cancel()
    let raw = url.absoluteString
    if hasLoaded && !isLoading && !webView.isLoading && loadError == nil {
      dispatchDeepLink(raw)
    } else {
      pendingDeepLink = raw
    }
  }

  private func dispatchDeepLink(_ raw: String) {
    guard let data = try? JSONEncoder().encode(raw),
          let literal = String(data: data, encoding: .utf8) else { return }
    // didFinish can precede React's first effect. Retry only an explicit
    // "not installed yet", never an exception or an ambiguous delivery.
    let script = """
      (() => {
        if (typeof window.__lukaDeepLink !== "function") return false;
        window.__lukaDeepLink(\(literal));
        return true;
      })()
      """
    linkDelivery = Task { @MainActor [weak webView] in
      for _ in 0..<60 {
        guard !Task.isCancelled, let webView,
              let delivered = try? await webView.evaluateJavaScript(script) as? Bool,
              !delivered else { return }
        try? await Task.sleep(nanoseconds: 50_000_000)
      }
    }
  }

  private func scheduleSlowLoadHint() {
    slowLoadTask?.cancel()
    isSlowLoading = false
    slowLoadTask = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 2_000_000_000)
      guard !Task.isCancelled, let self, self.isLoading || !self.hasPainted || self.returning else { return }
      self.isSlowLoading = true
    }
  }

  @objc private func onSettingsGesture(_ gesture: UILongPressGestureRecognizer) {
    if gesture.state == .began { back.cancel(); hubUpdate = nil; sheets.showSettings() }
  }

  private func isHub(_ url: URL?) -> Bool {
    guard let host = url?.host?.lowercased() else { return false }
    return host == HubSettings.hubURL.host?.lowercased()
  }

  // MARK: WKNavigationDelegate

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
               decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
    guard let url = navigationAction.request.url else { return decisionHandler(.allow) }
    let scheme = url.scheme?.lowercased() ?? ""
    if scheme == "about" || scheme == "blob" || scheme == "data" || isHub(url) || navigationAction.targetFrame?.isMainFrame == false {
      return decisionHandler(.allow)
    }
    // Links to other sites (GitHub, docs) open in Safari, so the hub stays put.
    UIApplication.shared.open(url)
    decisionHandler(.cancel)
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
               decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
    if navigationResponse.isForMainFrame, let http = navigationResponse.response as? HTTPURLResponse {
      if [502, 503, 504].contains(http.statusCode) {
        slowLoadTask?.cancel()
        isLoading = false
        isSlowLoading = false
        loadError = HubLoadFailure(httpStatus: http.statusCode).display
        return decisionHandler(.cancel)
      }
      if [401, 403].contains(http.statusCode) {
        slowLoadTask?.cancel()
        isLoading = false
        isSlowLoading = false
        loadError = HubLoadFailure(httpStatus: http.statusCode).display
        return decisionHandler(.cancel)
      }
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    sheets.discovery.reset()
    back.cancel()
    linkDelivery?.cancel()
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    slowLoadTask?.cancel()
    isLoading = false
    isSlowLoading = false
    hasLoaded = true
    appBridge.refreshRunPermission()
    loadError = nil
    pushReach()
    if let pending = pendingDeepLink {
      pendingDeepLink = nil
      dispatchDeepLink(pending)
    }
    requestReveal()
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    // A new document: the old page's composer state is gone with it.
    guard webView === self.webView else { return }
    revealID += 1
    hasPainted = false
    returning = false
    routeAware = false
    back = CalmBack()
    nav.pageDidStartLoading()
    composer.pageDidStartLoading()
    sheets.pageDidStartLoading()
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    fail(error)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    fail(error)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    // iOS may drop the page's process while the phone is locked; the recorder lives in the app,
    // so reloading is safe and the page picks the recording back up.
    reload()
  }

  private func fail(_ error: Error) {
    let ns = error as NSError
    if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
    slowLoadTask?.cancel()
    isLoading = false
    isSlowLoading = false
    loadError = HubLoadFailure(error: error).display
  }

  // MARK: WKUIDelegate

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
               for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if webView === self.webView, navigationAction.targetFrame == nil,
       navigationAction.request.url?.absoluteString == SheetModel.windowURL {
      return sheets.adopt(configuration, uiDelegate: self)
    }
    if let url = navigationAction.request.url {
      if isHub(url) { webView.load(navigationAction.request) } else { UIApplication.shared.open(url) }
    }
    return nil
  }

  func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
               initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
               decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
    decisionHandler(origin.host.lowercased() == HubSettings.hubURL.host?.lowercased() ? .grant : .prompt)
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
    present(UIAlertController(title: nil, message: message, preferredStyle: .alert), actions: [
      UIAlertAction(title: "OK", style: .default) { _ in completionHandler() }
    ], onFail: completionHandler)
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
    present(UIAlertController(title: nil, message: message, preferredStyle: .alert), actions: [
      UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) },
      UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) }
    ], onFail: { completionHandler(false) })
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (String?) -> Void) {
    let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
    alert.addTextField { field in
      field.text = defaultText
      if prompt == "Rename thread" {
        field.accessibilityLabel = "Thread name"
        field.clearButtonMode = .whileEditing
        field.inputAssistantItem.leadingBarButtonGroups = []
        field.inputAssistantItem.trailingBarButtonGroups = []
        field.selectAll(nil)
      }
    }
    present(alert, actions: [
      UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) },
      UIAlertAction(title: "OK", style: .default) { _ in completionHandler(alert.textFields?.first?.text) }
    ], onFail: { completionHandler(nil) })
  }

  private func present(_ alert: UIAlertController, actions: [UIAlertAction], onFail: () -> Void) {
    actions.forEach(alert.addAction)
    let keyRoot = webView.window?.rootViewController ??
      UIApplication.shared.connectedScenes
        .compactMap { $0 as? UIWindowScene }
        .flatMap(\.windows)
        .first(where: \.isKeyWindow)?
        .rootViewController
    guard var top = keyRoot else { return onFail() }
    while let next = top.presentedViewController { top = next }
    top.present(alert, animated: true)
  }
}

struct HubWebView: UIViewRepresentable {
  let model: HubModel

  func makeUIView(context: Context) -> NavStage { model.nav.stage }
  func updateUIView(_ uiView: NavStage, context: Context) {}
}
