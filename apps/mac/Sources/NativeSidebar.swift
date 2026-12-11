import Cocoa
import WebKit

/// The native sidebar (ADR 0048 F3, report slice 28): an `NSSplitViewController` sidebar item, so
/// macOS draws the material, the collapse motion and the divider, around a transparent web view.
///
/// That web view is a child window of the page (`window.open`), so both run in one WebKit process
/// with one copy of the app: the page draws its sidebar into the child's document as part of the
/// same React tree. There is no second app to load and no state to keep in sync.
///
/// The page's own web view stays as wide as the window and lies under the sidebar, so its layout
/// rules keep reading the window's width. It leaves the sidebar's width free on the left.
@MainActor
final class NativeSidebar: NSObject {
  /// Off until the numbers are accepted: `defaults write <bundle id> nativeSidebar -bool true`.
  static var enabled: Bool {
    if let env = ProcessInfo.processInfo.environment["LUKA_HUB_NATIVE_SIDEBAR"] { return env == "1" }
    return UserDefaults.standard.bool(forKey: "nativeSidebar")
  }
  static let windowName = "luka-sidebar"
  static let widths: ClosedRange<CGFloat> = 220...360

  private unowned let page: WKWebView
  private let split = NSSplitViewController()
  private let item: NSSplitViewItem
  /// The standard sidebar material, tinted by what is behind the window. macOS itself makes it
  /// solid under Reduce Transparency; the page then paints `surface-sidebar` over it.
  private let host = NSVisualEffectView()
  private(set) var child: WKWebView?
  private var width: CGFloat = 264
  private var collapseObservation: NSKeyValueObservation?
  /// What the page asked for; a collapse it did not ask for came from the divider.
  private var wantsCollapsed = true

  init(window: NSWindow, page: WKWebView) {
    self.page = page
    host.material = .sidebar
    host.blendingMode = .behindWindow
    host.state = .followsWindowActiveState
    let side = NSViewController()
    side.view = host
    item = NSSplitViewItem(sidebarWithViewController: side)
    item.minimumThickness = Self.widths.lowerBound
    item.maximumThickness = Self.widths.upperBound
    item.canCollapse = true
    item.canCollapseFromWindowResize = false
    item.isCollapsed = true

    let content = NSViewController()
    content.view = NSView()
    let contentItem = NSSplitViewItem(viewController: content)
    if #available(macOS 26.0, *) { contentItem.automaticallyAdjustsSafeAreaInsets = true }
    super.init()

    split.addSplitViewItem(item)
    split.addSplitViewItem(contentItem)
    let frame = window.frame
    window.contentViewController = split
    window.setFrame(frame, display: false)

    // `automaticallyAdjustsSafeAreaInsets` lets the content run under the sidebar, window-wide.
    page.frame = content.view.bounds
    page.autoresizingMask = [.width, .height]
    content.view.addSubview(page)
    NotificationCenter.default.addObserver(self, selector: #selector(resized(_:)), name: NSSplitView.didResizeSubviewsNotification, object: split.splitView)
    collapseObservation = item.observe(\.isCollapsed, options: [.new]) { [weak self] _, _ in
      Task { @MainActor in self?.collapseChanged() }
    }
  }

  /// WebKit asks for the view of the page's `window.open`. Any earlier one belongs to a page that
  /// is gone.
  func open(_ configuration: WKWebViewConfiguration, delegate: WKUIDelegate & WKNavigationDelegate) -> WKWebView {
    child?.removeFromSuperview()
    let view = WKWebView(frame: host.bounds, configuration: configuration)
    view.autoresizingMask = [.width, .height]
    view.setValue(false, forKey: "drawsBackground")
    view.underPageBackgroundColor = .clear
    view.uiDelegate = delegate
    view.pageZoom = page.pageZoom
    host.addSubview(view)
    child = view
    return view
  }

  /// The page is leaving (reload, crash): nothing can draw the sidebar until the next one opens it.
  func close() {
    child?.removeFromSuperview()
    child = nil
    wantsCollapsed = true
    item.isCollapsed = true
  }

  /// The page's `{cmd: "sidebar"}`: its remembered width and whether it shows.
  func apply(collapsed: Bool, width: CGFloat, animated: Bool) {
    let zoom = page.pageZoom
    self.width = min(max(width * zoom, Self.widths.lowerBound), Self.widths.upperBound)
    wantsCollapsed = collapsed
    if !collapsed, item.isCollapsed || abs(current - self.width) > 1 {
      if item.isCollapsed { setCollapsed(false, animated: animated) }
      if !animated { split.splitView.setPosition(self.width, ofDividerAt: 0) }
    } else if collapsed, !item.isCollapsed {
      setCollapsed(true, animated: animated)
    }
  }

  private func setCollapsed(_ collapsed: Bool, animated: Bool) {
    if animated, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
      item.animator().isCollapsed = collapsed
    } else {
      item.isCollapsed = collapsed
    }
  }

  /// The sidebar's width in points as laid out now.
  var current: CGFloat { item.isCollapsed ? 0 : split.splitView.arrangedSubviews.first?.frame.width ?? 0 }

  /// Only a drag of the divider carries its index; the page drives every other change.
  @objc private func resized(_ note: Notification) {
    guard note.userInfo?["NSSplitViewDividerIndex"] != nil, NSApp.currentEvent?.type == .leftMouseDragged, !item.isCollapsed else { return }
    tell(collapsed: false)
  }

  private func collapseChanged() {
    guard item.isCollapsed != wantsCollapsed else { return }
    wantsCollapsed = item.isCollapsed
    tell(collapsed: item.isCollapsed)
  }

  private func tell(collapsed: Bool) {
    let px = (current / page.pageZoom).rounded()
    page.evaluateJavaScript("window.__lukaNativeSidebarChanged && window.__lukaNativeSidebarChanged(\(collapsed), \(px))")
  }
}
