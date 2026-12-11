import UIKit
import UserNotifications
import WebKit

/// `window.webkit.messageHandlers.lukaApp` (ADR 0023): small fire-and-forget calls from the page.
///
/// | cmd    | args                                                         | effect                         |
/// |--------|--------------------------------------------------------------|--------------------------------|
/// | haptic | `kind`: light, medium, selection, success, warning, error    | plays it if Haptics is on      |
/// | theme  | `theme`: light, dark or system (no saved choice)             | status bar and app background  |
/// | firstPaint | —                                                        | reveals the web view (ADR 0048 A4) |
/// | needsYou | `count`                                                  | app icon badge (ADR 0048 B2)   |
/// | craftSnapshot | `id`, `x`, `y`, `w`, `h` in CSS px                    | PNG of that area back to `window.__lukaCraftSnapshot` (ADR 0048 A7) |
///
/// The page sends `theme` from an injected script that watches `<html data-theme>`, so the
/// web app needs no code for it. Unknown commands are ignored.
@MainActor
final class AppBridge: NSObject, WKScriptMessageHandler {
  static let name = "lukaApp"

  /// Called with "light" or "dark" when the page's theme changes.
  var onTheme: ((String) -> Void)?
  /// Called once the page has painted (two animation frames after it mounted).
  var onFirstPaint: (() -> Void)?

  private let impactLight = UIImpactFeedbackGenerator(style: .light)
  private let impactMedium = UIImpactFeedbackGenerator(style: .medium)
  private let selection = UISelectionFeedbackGenerator()
  private let notification = UINotificationFeedbackGenerator()

  /// Watches the page's theme attribute and reports it once at load and on every change.
  static let themeScript = WKUserScript(
    source: """
    (function () {
      var root = document.documentElement;
      if (!root || !window.webkit || !window.webkit.messageHandlers.lukaApp) return;
      var last = null;
      // Only a theme Luka picked pins the app's colour scheme. A page that follows the system
      // sends "system": pinning that one would freeze the app in whatever iOS showed last.
      function send() {
        var attr = root.getAttribute("data-theme");
        if (attr !== "light" && attr !== "dark") return;
        var saved = null;
        try { saved = localStorage.getItem("luka_hub_theme"); } catch (e) {}
        var t = saved === "light" || saved === "dark" ? attr : "system";
        if (t === last) return;
        last = t;
        window.webkit.messageHandlers.lukaApp.postMessage({ cmd: "theme", theme: t });
      }
      // The toggle may write localStorage just after it flips the attribute: read it a tick later.
      new MutationObserver(function () { setTimeout(send, 0); }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
      send();
    })();
    """,
    injectionTime: .atDocumentEnd,
    forMainFrameOnly: true
  )

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame,
          let hubHost = HubSettings.hubURL.host?.lowercased(),
          !hubHost.isEmpty,
          message.frameInfo.securityOrigin.host.lowercased() == hubHost else { return }
    guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
    switch cmd {
    case "haptic":
      play(body["kind"] as? String ?? "light")
    case "firstPaint":
      onFirstPaint?()
    case "craftSnapshot":
      if let webView = message.webView { snapshot(body, in: webView) }
    case "needsYou":
      if let count = body["count"] as? Int { setBadge(count) }
    case "theme":
      if let theme = body["theme"] as? String, ["light", "dark", "system"].contains(theme) { onTheme?(theme) }
    default:
      break
    }
  }

  /// The app icon badge is the Needs-you count (ADR 0048 B2), only when Luka allowed badges.
  private func setBadge(_ count: Int) {
    let center = UNUserNotificationCenter.current()
    center.getNotificationSettings { settings in
      guard settings.badgeSetting == .enabled else { return }
      center.setBadgeCount(max(0, count)) { _ in }
    }
  }

  /// Point-and-note (ADR 0048 A7): a PNG of one element's area, handed back to the page.
  private func snapshot(_ body: [String: Any], in webView: WKWebView) {
    guard let id = body["id"] as? Int,
          let x = body["x"] as? Double, let y = body["y"] as? Double,
          let w = body["w"] as? Double, let h = body["h"] as? Double, w > 0, h > 0 else { return }
    let config = WKSnapshotConfiguration()
    config.rect = CGRect(x: x, y: y, width: w, height: h)
    webView.takeSnapshot(with: config) { image, _ in
      let dataUrl = image?.pngData().map { "data:image/png;base64," + $0.base64EncodedString() } ?? ""
      webView.evaluateJavaScript("window.__lukaCraftSnapshot && window.__lukaCraftSnapshot(\(id), '\(dataUrl)')")
    }
  }

  private func play(_ kind: String) {
    guard HubSettings.hapticsEnabled else { return }
    switch kind {
    case "medium": impactMedium.impactOccurred()
    case "selection": selection.selectionChanged()
    case "success": notification.notificationOccurred(.success)
    case "warning": notification.notificationOccurred(.warning)
    case "error": notification.notificationOccurred(.error)
    default: impactLight.impactOccurred()
    }
  }
}
