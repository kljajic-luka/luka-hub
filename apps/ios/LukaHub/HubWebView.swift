import SwiftUI
import UIKit
import WebKit

/// Owns the one WKWebView showing the hub, plus the `lukaVoice` bridge.
@MainActor
final class HubModel: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
  @Published var loadError: String?
  @Published var isLoading = true
  /// False until a page has finished loading once: the web view stays blank until then.
  @Published private(set) var hasLoaded = false
  @Published var showSettings = false
  /// The page's theme ("light" or "dark"); drives the status bar and the app background.
  @Published private(set) var theme: String? = HubSettings.lastTheme

  let webView: WKWebView
  let bridge = VoiceBridge()
  let appBridge = AppBridge()

  override init() {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default() // keeps IndexedDB (saved recordings) and the hub's settings
    config.allowsInlineMediaPlayback = true
    config.mediaTypesRequiringUserActionForPlayback = []
    config.applicationNameForUserAgent = "LukaHubApp/1.0"
    config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: VoiceBridge.name)
    config.userContentController.add(appBridge, contentWorld: .page, name: AppBridge.name)
    config.userContentController.addUserScript(AppBridge.themeScript)
    webView = WKWebView(frame: .zero, configuration: config)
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
    bridge.openSettings = { [weak self] in self?.showSettings = true }
    appBridge.onTheme = { [weak self] theme in
      HubSettings.lastTheme = theme
      if self?.theme != theme { self?.theme = theme }
    }

    let settingsGesture = UILongPressGestureRecognizer(target: self, action: #selector(onSettingsGesture(_:)))
    settingsGesture.numberOfTouchesRequired = 2
    settingsGesture.minimumPressDuration = 0.8
    settingsGesture.cancelsTouchesInView = false
    webView.addGestureRecognizer(settingsGesture)

    load()
  }

  func load() {
    loadError = nil
    isLoading = true
    webView.load(URLRequest(url: HubSettings.hubURL, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 20))
  }

  func reload() {
    if webView.url == nil { load() } else { loadError = nil; webView.reload() }
  }

  @objc private func onSettingsGesture(_ gesture: UILongPressGestureRecognizer) {
    if gesture.state == .began { showSettings = true }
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

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    isLoading = false
    hasLoaded = true
    loadError = nil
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
    webView.reload()
  }

  private func fail(_ error: Error) {
    let ns = error as NSError
    if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
    isLoading = false
    loadError = ns.localizedDescription
  }

  // MARK: WKUIDelegate

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
               for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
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
    alert.addTextField { $0.text = defaultText }
    present(alert, actions: [
      UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) },
      UIAlertAction(title: "OK", style: .default) { _ in completionHandler(alert.textFields?.first?.text) }
    ], onFail: { completionHandler(nil) })
  }

  private func present(_ alert: UIAlertController, actions: [UIAlertAction], onFail: () -> Void) {
    actions.forEach(alert.addAction)
    guard var top = webView.window?.rootViewController else { return onFail() }
    while let next = top.presentedViewController { top = next }
    top.present(alert, animated: true)
  }
}

struct HubWebView: UIViewRepresentable {
  let model: HubModel

  func makeUIView(context: Context) -> WKWebView { model.webView }
  func updateUIView(_ uiView: WKWebView, context: Context) {}
}
