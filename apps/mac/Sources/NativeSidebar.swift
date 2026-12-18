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
  /// On unless Luka turned it off (View → Use Native Sidebar). Read once: the window is built for it.
  static let enabled: Bool = {
    if let env = ProcessInfo.processInfo.environment["LUKA_HUB_NATIVE_SIDEBAR"] { return env == "1" }
    return setting
  }()
  /// What the next launch uses.
  static var setting: Bool {
    get { UserDefaults.standard.object(forKey: "nativeSidebar") as? Bool ?? true }
    set { UserDefaults.standard.set(newValue, forKey: "nativeSidebar") }
  }
  static let windowName = "luka-sidebar"
  /// The dock's range and starting width (ADR 0079 decision 8), the same as the page's.
  static let widths: ClosedRange<CGFloat> = 270...460

  private unowned let page: WKWebView
  private let split = NSSplitViewController()
  private let item: NSSplitViewItem
  /// The standard sidebar material, tinted by what is behind the window. macOS itself makes it
  /// solid under Reduce Transparency; the page then paints `surface-sidebar` over it.
  private let host = NSVisualEffectView()
  private(set) var child: WKWebView?
  /// In the page's CSS px, so it keeps its share of the page when the page is zoomed.
  private var width: CGFloat = 350
  private var collapseObservation: NSKeyValueObservation?
  /// What the page asked for; a collapse it did not ask for came from the divider.
  private var wantsCollapsed = true
  private var draggedAt: TimeInterval = 0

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
    self.width = min(max(width, Self.widths.lowerBound), Self.widths.upperBound)
    wantsCollapsed = collapsed
    if collapsed != item.isCollapsed { setCollapsed(collapsed, animated: animated) }
    // While the divider is dragged the page only repeats widths it was told, a moment late.
    if !collapsed, !animated, ProcessInfo.processInfo.systemUptime - draggedAt > 0.5 { place() }
  }

  /// The page's zoom changed: the sidebar's text and width follow it.
  func rezoom() {
    child?.pageZoom = page.pageZoom
    item.minimumThickness = Self.widths.lowerBound * page.pageZoom
    item.maximumThickness = Self.widths.upperBound * page.pageZoom
    if !item.isCollapsed { place() }
  }

  private func place() {
    let points = width * page.pageZoom
    if abs(current - points) > 1 { split.splitView.setPosition(points, ofDividerAt: 0) }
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

  /// QA only: what shows of it in the middle of a collapse.
  var visibleWidth: CGFloat {
    guard let wrapper = split.splitView.arrangedSubviews.first, !wrapper.isHidden else { return 0 }
    let frame = (wrapper.layer?.presentation() ?? wrapper.layer)?.frame ?? wrapper.frame
    return max(0, frame.maxX)
  }

  /// Only a drag of the divider carries its index; the page drives every other change.
  @objc private func resized(_ note: Notification) {
    guard note.userInfo?["NSSplitViewDividerIndex"] != nil, NSApp.currentEvent?.type == .leftMouseDragged, !item.isCollapsed else { return }
    draggedAt = ProcessInfo.processInfo.systemUptime
    width = current / page.pageZoom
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
