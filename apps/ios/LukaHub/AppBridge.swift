import UIKit
import UserNotifications
import WebKit

/// `window.webkit.messageHandlers.lukaApp` (ADR 0023): small fire-and-forget calls from the page.
///
/// | cmd    | args                                                         | effect                         |
/// |--------|--------------------------------------------------------------|--------------------------------|
/// | haptic | `kind`: light, medium, rigid, soft, selection, success, warning, error; `intensity` 0–1 for impacts | plays it if Haptics is on (ADR 0048 E3) |
/// | hapticPrepare | `kind`                                                | wakes the Taptic Engine for that kind (call at touch-down) |
/// | calmUi | `enabled`                                                | remember Calm UI in Settings (ADR 0066) |
/// | sounds | `enabled`                                                 | the page's Sounds switch changed: remember it (ADR 0048 E4) |
/// | theme  | `theme`: light, dark or system (no saved choice)             | status bar and app background  |
/// | firstPaint | —                                                        | reveals the web view (ADR 0048 A4) |
/// | needsYou | `count`                                                  | app icon badge (ADR 0048 B2)   |
/// | craftSnapshot | `id`, `x`, `y`, `w`, `h` in CSS px                    | PNG of that area back to `window.__lukaCraftSnapshot` (ADR 0048 A7) |
/// | runActivity | `activity` (thread, step, phase, since) or null       | run Live Activity (ADR 0048 F6) |
/// | askRunAlerts | `ticket` | single-use tap on a live run, root page only (ADR 0075 F46) |
/// | notify | `title`, `body`, `tag` (`thread:<id>` opens that thread)    | local notification (ADR 0048 C4) |
/// | composer, composerText, composerTidy, composerFocus, composerHold, composerAttach | see `ComposerModel` | the native composer (ADR 0048 F4) |
/// | nav, navWill, navPainted | see `NavController` | the bar with Home, Thread and Projects (ADR 0073 NavA) |
/// | contextMenu | `id`, `items`, `rect` (the pressed control's box, CSS px)  | a menu that drops from that control; the choice returns through `window.__lukaContextMenu` (`PageMenu`, ADR 0057) |
///
/// Native → page: `window.__lukaSetNativeA11y(flags)` whenever an accessibility setting
/// changes (`accessibilityFlags()`, ADR 0048 E2).
/// `window.__lukaNativePower` at load and `window.__lukaSetNativePower(power)` when Low Power Mode
/// or the phone's heat changes (`powerSource`, ADR 0066).
/// `window.__lukaNativeSounds` at load and `window.__lukaSetNativeSounds(on)` when the Sounds
/// switch in Settings changes (`soundsSource`, ADR 0048 E4). The page plays the sounds.
/// `window.__lukaNativeReach` ("online" or "offline") at load and `window.__lukaSetNativeReach(state)`
/// when the phone's network path changes, or with "lost" when the wake check found no hub
/// (`reachSource`, `reachLostSource`, ADR 0073 F64). The page says it in one line at its bar.
///
/// The page sends `theme` from an injected script that watches `<html data-theme>`, so the
/// web app needs no code for it. Unknown commands are ignored.
@MainActor
final class AppBridge: NSObject, WKScriptMessageHandler {
  static let name = "lukaApp"

  /// Called with "light" or "dark" when the page's theme changes.
  var onTheme: ((String) -> Void)?
  var onThemePainted: (() -> Void)?
  /// Called once the page has painted (two animation frames after it mounted).
  var onFirstPaint: ((Int?) -> Void)?
  /// The native composer's commands (ADR 0048 F4), handled by `ComposerModel`.
  var onComposer: ((String, [String: Any]) -> Void)?
  /// Only the root document owns the sheet stack and Back revision (CU18).
  weak var rootPage: WKWebView?
  var onCalmCommand: ((CalmCommand) -> Void)?
  /// A menu for a control in the page (ADR 0057), opened by `PageMenu`.
  var onDiscovery: (([String: Any]) -> Void)?
  var onPageMenu: (([String: Any]) -> Void)?

  private let runActivity = RunActivityController()
  private let impactLight = UIImpactFeedbackGenerator(style: .light)
  private let impactMedium = UIImpactFeedbackGenerator(style: .medium)
  private let impactRigid = UIImpactFeedbackGenerator(style: .rigid)
  private let impactSoft = UIImpactFeedbackGenerator(style: .soft)
  private let selection = UISelectionFeedbackGenerator()
  private let notification = UINotificationFeedbackGenerator()

  /// The page's run notifications (`new Notification(...)`) become local iOS notifications:
  /// WKWebView has no Web Notifications of its own.
  static let notifyScript = WKUserScript(
    source: """
    (function () {
      if (!window.webkit || !window.webkit.messageHandlers.lukaApp) return;
      function LukaNotification(title, opts) {
        window.webkit.messageHandlers.lukaApp.postMessage({
          cmd: "notify",
          title: String(title || "Luka Hub"),
          body: opts && opts.body ? String(opts.body) : "",
          tag: opts && opts.tag ? String(opts.tag) : ""
        });
      }
      LukaNotification.prototype.close = function () {};
      window.__lukaRunAlerts = true;
      LukaNotification.permission = "default";
      // Inspector and old pages may read permission, but cannot trigger a system prompt.
      LukaNotification.requestPermission = function () { return Promise.resolve(LukaNotification.permission); };
      window.__lukaSetRunPermission = function (value) {
        LukaNotification.permission = value;
        window.dispatchEvent(new Event("luka:runPermission"));
      };
      window.Notification = LukaNotification;
    })();
    """,
    injectionTime: .atDocumentStart,
    forMainFrameOnly: true
  )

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
      // Two frames after the flip the new theme is on screen: the app takes away its picture of
      // the old one (Appearance, F70 A).
      new MutationObserver(function () {
        setTimeout(send, 0);
        requestAnimationFrame(function () {
          requestAnimationFrame(function () { window.webkit.messageHandlers.lukaApp.postMessage({ cmd: "themePainted" }); });
        });
      }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
      send();
    })();
    """,
    injectionTime: .atDocumentEnd,
    forMainFrameOnly: true
  )

  /// The system's accessibility settings as page flags (ADR 0048 E2, report 4.7): Reduce Motion,
  /// Reduce Transparency (Safari has no CSS query for it), Increase Contrast and Prefer
  /// Cross-Fade Transitions. The page reads `window.__lukaNativeA11y` at load and
  /// `window.__lukaSetNativeA11y(flags)` on every change.
  static func accessibilityFlags() -> [String: Bool] {
    [
      "reduceMotion": UIAccessibility.isReduceMotionEnabled,
      "reduceTransparency": UIAccessibility.isReduceTransparencyEnabled,
      "increaseContrast": UIAccessibility.isDarkerSystemColorsEnabled,
      "crossFade": UIAccessibility.prefersCrossFadeTransitions
    ]
  }

  static func accessibilitySource(_ flags: [String: Bool]) -> String {
    let json = flags.keys.sorted().map { "\"\($0)\":\(flags[$0] == true)" }.joined(separator: ",")
    return "window.__lukaNativeA11y={\(json)};window.__lukaSetNativeA11y&&window.__lukaSetNativeA11y(window.__lukaNativeA11y);"
  }

  /// The iPhone's text size for the page (ADR 0075 F68): its content size category, read at load
  /// and pushed on every change. The page maps it to Apple's own ratios (`utils/typeSize.ts`); a
  /// page from before has no setter and keeps its sizes.
  /// Whether the page gets the text size at all: only on an iPhone, and not with
  /// `defaults write … webType -bool YES` (an app from before F68). An iPad keeps the page's own
  /// sizes for now, as the Mac does (iPad Dynamic Type is a follow-up in the build order).
  nonisolated static func sendsTextSize(idiom: UIUserInterfaceIdiom, optedOut: Bool) -> Bool {
    idiom == .phone && !optedOut
  }

  @MainActor static var sendsTextSize: Bool {
    sendsTextSize(idiom: UIDevice.current.userInterfaceIdiom, optedOut: UserDefaults.standard.bool(forKey: "webType"))
  }

  nonisolated static func typeSource(_ category: UIContentSizeCategory) -> String {
    let json = "{\"category\":\"\(category.rawValue)\"}"
    return "window.__lukaNativeType=\(json);window.__lukaSetNativeType&&window.__lukaSetNativeType(window.__lukaNativeType);"
  }

  /// Tells the page whether Sounds is on (ADR 0048 E4): read at load, pushed on every change.
  static func soundsSource(_ on: Bool) -> String {
    "window.__lukaNativeSounds=\(on);window.__lukaSetNativeSounds&&window.__lukaSetNativeSounds(\(on));"
  }

  /// The phone's own network path (F64): the page shows "Offline" at once and checks the hub when it returns.
  static func reachSource(online: Bool) -> String {
    let state = online ? "online" : "offline"
    return "window.__lukaNativeReach=\"\(state)\";window.__lukaSetNativeReach&&window.__lukaSetNativeReach(\"\(state)\");"
  }

  /// A wake check that found no hub: a current page checks and keeps its draft and place; true
  /// when it took the news. An older page has no setter, so the app shows its own screen.
  static let reachLostSource = """
    (() => {
      if (typeof window.__lukaSetNativeReach !== "function") return false;
      window.__lukaSetNativeReach("lost");
      return true;
    })()
    """

  static func calmUiSource(_ on: Bool) -> String {
    "window.__lukaNativeCalmUi=\(on);window.dispatchEvent(new Event('luka:calmUi'));"
  }

  /// Low Power Mode and heat (ADR 0066 slice 03): the page stops everything that moves by itself.
  /// Read at load, pushed on every change.
  static func powerSource() -> String {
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

  static let powerNotifications: [Notification.Name] = [.NSProcessInfoPowerStateDidChange, ProcessInfo.thermalStateDidChangeNotification]

  /// The notifications that mean one of `accessibilityFlags()` changed.
  static let accessibilityNotifications: [Notification.Name] = [
    UIAccessibility.reduceMotionStatusDidChangeNotification,
    UIAccessibility.reduceTransparencyStatusDidChangeNotification,
    UIAccessibility.darkerSystemColorsStatusDidChangeNotification,
    UIAccessibility.prefersCrossFadeTransitionsStatusDidChange
  ]

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame,
          let hubHost = HubSettings.hubURL.host?.lowercased(),
          !hubHost.isEmpty,
          message.frameInfo.securityOrigin.host.lowercased() == hubHost else { return }
    guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
    switch cmd {
    case "haptic":
      play(body["kind"] as? String ?? "light", intensity: (body["intensity"] as? NSNumber)?.doubleValue)
    case "hapticPrepare":
      prepare(body["kind"] as? String ?? "light")
    case "calmUi":
      if let enabled = body["enabled"] as? Bool, enabled != HubSettings.calmUi { HubSettings.calmUi = enabled }
    case "sounds":
      if let enabled = body["enabled"] as? Bool, enabled != HubSettings.soundsEnabled { HubSettings.soundsEnabled = enabled }
    case "firstPaint":
      guard let rootPage, message.webView === rootPage else { return }
      onFirstPaint?(body["reveal"] as? Int)
    case "craftSnapshot":
      if let webView = message.webView { snapshot(body, in: webView) }
    case "needsYou":
      if let count = body["count"] as? Int { setBadge(count) }
    case "runActivity":
      runActivity.askPage = { [weak webView = message.webView] in
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('luka-poll-runs'))")
      }
      runActivity.receive(body["activity"] as? [String: Any])
    case "theme":
      if let theme = body["theme"] as? String, ["light", "dark", "system"].contains(theme) { onTheme?(theme) }
    case "themePainted":
      onThemePainted?()
    case "askRunAlerts":
      guard let rootPage, message.webView === rootPage,
            let ticket = body["ticket"] as? String, !ticket.isEmpty, ticket.count <= 64 else { return }
      askRunAlerts(ticket, in: rootPage)
    case "notify":
      notify(title: body["title"] as? String ?? "Luka Hub", body: body["body"] as? String ?? "", tag: body["tag"] as? String ?? "")
    case "composer", "composerText", "composerTidy", "composerFocus", "composerHold", "composerAccepted", "composerSettled", "composerAttach":
      guard let rootPage, message.webView === rootPage else { return }
      onComposer?(cmd, body)
    case "sheet", "sheetPainted", "calmBack", "nav", "navWill", "navPainted":
      guard let rootPage, message.webView === rootPage, let command = CalmCommand(cmd, body) else { return }
      onCalmCommand?(command)
    case "discovery":
      guard let rootPage, message.webView === rootPage else { return }
      onDiscovery?(body)
    case "contextMenu":
      onPageMenu?(body)
    default:
      break
    }
  }

  var canAskForAlerts: () -> Bool = { false }
  private var askingForAlerts = false
  private var permissionRevision = 0

  /// Refreshing settings (including after a trip to iOS Settings) never requests access.
  func refreshRunPermission() {
    permissionRevision += 1
    let revision = permissionRevision
    Task { @MainActor [weak self] in
      let settings = await UNUserNotificationCenter.current().notificationSettings()
      guard let self, revision == self.permissionRevision else { return }
      let value: String
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral: value = "granted"
      case .notDetermined: value = "default"
      default: value = "denied"
      }
      self.rootPage?.evaluateJavaScript("window.__lukaSetRunPermission?.('\(value)')", completionHandler: nil)
    }
  }

  /// The only iOS permission request. A pending tap cannot survive interruption, navigation,
  /// a run ending, or a second request. Never replay a failure that arrived before consent.
  private func askRunAlerts(_ ticket: String, in page: WKWebView) {
    guard !askingForAlerts, canAskForAlerts(), page.window?.windowScene?.activationState == .foregroundActive,
          !page.isLoading, let encoded = try? JSONEncoder().encode(ticket),
          let literal = String(data: encoded, encoding: .utf8) else { return }
    askingForAlerts = true
    Task { @MainActor [weak self, weak page] in
      guard let self else { return }
      defer {
        self.askingForAlerts = false
        self.refreshRunPermission()
      }
      let center = UNUserNotificationCenter.current()
      let settings = await center.notificationSettings()
      guard settings.authorizationStatus == .notDetermined,
            let page, page === self.rootPage, !page.isLoading,
            let current = try? await page.evaluateJavaScript("window.__lukaConfirmAlerts?.(\(literal))") as? Bool,
            current, self.canAskForAlerts(), !page.isLoading,
            page.window?.windowScene?.activationState == .foregroundActive else { return }
      if (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) == true {
        SigningInfo.scheduleExpiryReminderIfNeeded()
      }
    }
  }

  /// Delivery only. Failing or finishing a run must never ask for access (ADR 0075 F46).
  private func notify(title: String, body: String, tag: String) {
    let center = UNUserNotificationCenter.current()
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = .default
    content.userInfo = ["tag": tag]
    let request = UNNotificationRequest(identifier: "luka-\(tag.isEmpty ? UUID().uuidString : tag)", content: content, trigger: nil)
    center.getNotificationSettings { settings in
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral:
        center.add(request, withCompletionHandler: nil)
      default:
        break
      }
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

  /// The generator for an impact kind, nil for selection and the notification kinds.
  private func impact(_ kind: String) -> UIImpactFeedbackGenerator? {
    switch kind {
    case "light": return impactLight
    case "medium": return impactMedium
    case "rigid": return impactRigid
    case "soft": return impactSoft
    default: return nil
    }
  }

  /// Haptic map v2 (ADR 0048 E3, report 4.8): system patterns in their documented meanings.
  /// The page rate-limits (one non-selection haptic per 100 ms) and decides when one is earned.
  private func play(_ kind: String, intensity: Double?) {
    guard HubSettings.hapticsEnabled else { return }
    switch kind {
    case "selection": selection.selectionChanged()
    case "success": notification.notificationOccurred(.success)
    case "warning": notification.notificationOccurred(.warning)
    case "error": notification.notificationOccurred(.error)
    default:
      let generator = impact(kind) ?? impactLight
      if let intensity { generator.impactOccurred(intensity: CGFloat(min(1, max(0, intensity)))) }
      else { generator.impactOccurred() }
    }
  }

  /// `prepare()` at touch-down keeps the Taptic Engine awake for a second or two, so the
  /// haptic that follows lands with the visual instead of after the bridge's delay.
  private func prepare(_ kind: String) {
    guard HubSettings.hapticsEnabled else { return }
    switch kind {
    case "selection": selection.prepare()
    case "success", "warning", "error": notification.prepare()
    default: (impact(kind) ?? impactLight).prepare()
    }
  }
}

/// Shows run notifications while the app is open too (Luka may be on another thread) and
/// opens the thread a tapped one belongs to. Set as the center's delegate at launch, so a tap
/// that starts the app still lands; the thread opens once the page can take the link.
final class NotificationRouter: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
  static let shared = NotificationRouter()

  /// Opens `lukahub://thread/<id>`; set by the app once its model exists.
  @MainActor var openThread: ((String) -> Void)? {
    didSet {
      if let tid = pendingThread, let openThread {
        pendingThread = nil
        openThread(tid)
      }
    }
  }
  @MainActor private var pendingThread: String?

  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
    [.banner, .list, .sound]
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    let tag = response.notification.request.content.userInfo["tag"] as? String ?? ""
    guard tag.hasPrefix("thread:") else { return }
    let tid = String(tag.dropFirst("thread:".count))
    await MainActor.run {
      if let openThread { openThread(tid) } else { pendingThread = tid }
    }
  }
}
