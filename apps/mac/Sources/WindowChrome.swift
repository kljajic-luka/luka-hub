import Cocoa
import WebKit

/// The Mac window frame (ADR 0048 F2, report slice 27): a real unified title bar over a
/// full-size web view. A toolbar with nothing to show gives the 52 pt height and centred traffic lights, two
/// accessories hold the native toggles (sidebar, inspector); the page draws everything between.
///
/// The page learns where the native parts are from CSS variables on `<html>`, in CSS px:
/// `--mac-titlebar-h`, `--mac-inset-left` (traffic lights and sidebar toggle) and
/// `--mac-inset-right` (inspector toggle), plus the attribute `data-mac-chrome`.
/// WebKit has no `app-region: drag`, so the page reports a press on an empty spot of the title
/// bar (`{cmd: "titlebarPress"}`) and this class moves or zooms the window.
@MainActor
final class WindowChrome: NSObject, NSToolbarDelegate {
  private static let spacer = NSToolbarItem.Identifier("luka.spacer")

  private unowned let window: NSWindow
  private unowned let webView: WKWebView
  private let run: (String) -> Void
  private let sidebarButton: NSButton
  private let inspectorButton: NSButton
  private var lastPress: NSEvent?
  private var sentScript = ""
  /// Called with the script for the next page load whenever the insets change.
  var insetsChanged: () -> Void = {}

  init(window: NSWindow, webView: WKWebView, run: @escaping (String) -> Void) {
    self.window = window
    self.webView = webView
    self.run = run
    func button(_ symbol: String, _ label: String) -> NSButton {
      let image = NSImage(systemSymbolName: symbol, accessibilityDescription: label) ?? NSImage()
      let b = NSButton(image: image, target: nil, action: nil)
      if #available(macOS 26.0, *) {
        b.bezelStyle = .glass
        b.borderShape = .circle
        b.controlSize = .large
      } else {
        b.bezelStyle = .toolbar
      }
      b.setAccessibilityLabel(label)
      b.toolTip = label
      return b
    }
    sidebarButton = button("sidebar.left", "Toggle Sidebar")
    inspectorButton = button("sidebar.right", "Toggle Inspector")
    super.init()
    for (b, action) in [(sidebarButton, #selector(pressSidebar(_:))), (inspectorButton, #selector(pressInspector(_:)))] {
      b.target = self
      b.action = action
    }

    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.titlebarSeparatorStyle = .none
    let toolbar = NSToolbar(identifier: "LukaHubMain")
    toolbar.delegate = self
    toolbar.displayMode = .iconOnly
    toolbar.allowsUserCustomization = false
    window.toolbar = toolbar
    window.toolbarStyle = .unified
    addAccessory(sidebarButton, at: .leading)
    addAccessory(inspectorButton, at: .trailing)

    // The page's message arrives after WebKit has handled the press, so keep the event itself:
    // `performDrag` needs the real mouse-down.
    NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
      MainActor.assumeIsolated { self?.mouseDown(event) }
      return event
    }
    let center = NotificationCenter.default
    for name in [NSWindow.didResizeNotification, NSWindow.didEnterFullScreenNotification, NSWindow.didExitFullScreenNotification] {
      center.addObserver(self, selector: #selector(layoutChanged(_:)), name: name, object: window)
    }
  }

  // MARK: Toggles

  /// A toolbar item, its flexible space included, catches every press across the title bar and
  /// the page's buttons under it go dead. So the toolbar holds one 1 pt spacer (with no item at
  /// all macOS makes the bar 66 pt instead of 52) and each toggle is its own small accessory at
  /// its end of the bar. `ops/qa/native-probe.mjs` clicks every page button up there.
  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { [Self.spacer] }
  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { [Self.spacer] }

  func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
    let item = NSToolbarItem(itemIdentifier: id)
    item.view = NSView(frame: NSRect(x: 0, y: 0, width: 1, height: 1))
    item.isBordered = false
    return item
  }

  private func addAccessory(_ button: NSButton, at edge: NSLayoutConstraint.Attribute) {
    let box = NSView(frame: NSRect(x: 0, y: 0, width: 48, height: 52))
    button.translatesAutoresizingMaskIntoConstraints = false
    box.addSubview(button)
    NSLayoutConstraint.activate([
      button.centerXAnchor.constraint(equalTo: box.centerXAnchor),
      button.centerYAnchor.constraint(equalTo: box.centerYAnchor),
      button.widthAnchor.constraint(equalToConstant: 36),
      button.heightAnchor.constraint(equalToConstant: 36)
    ])
    let accessory = NSTitlebarAccessoryViewController()
    accessory.view = box
    accessory.layoutAttribute = edge
    window.addTitlebarAccessoryViewController(accessory)
  }

  // A click animates, as the page's own buttons did; the shortcuts stay instant (ADR 0048 P3).
  @objc private func pressSidebar(_ sender: Any?) { run("toggle-sidebar") }
  @objc private func pressInspector(_ sender: Any?) { run("toggle-inspector") }

  /// The tooltips follow the menu titles: "Hide Sidebar", "Show Inspector".
  func update(_ commands: [MenuCommand]) {
    for (b, id) in [(sidebarButton, "toggle-sidebar"), (inspectorButton, "toggle-inspector")] {
      guard let command = commands.first(where: { $0.id == id }) else { continue }
      let title = command.title
      if b.isHidden != command.hideToolbarButton {
        b.isHidden = command.hideToolbarButton
        publishInsets()
      }
      b.toolTip = title
      b.setAccessibilityLabel(title)
    }
  }

  // MARK: Insets

  @objc private func layoutChanged(_ note: Notification) { publishInsets() }

  /// Distances from the window's edges to the native controls, in points.
  func insets() -> (height: CGFloat, left: CGFloat, right: CGFloat) {
    let height = window.frame.height - window.contentLayoutRect.height
    func frame(_ view: NSView?) -> NSRect? {
      guard let view, view.window != nil, !view.isHiddenOrHasHiddenAncestor else { return nil }
      return view.convert(view.bounds, to: nil)
    }
    let fullScreen = window.styleMask.contains(.fullScreen)
    let lights = fullScreen ? nil : frame(window.standardWindowButton(.zoomButton))
    let left = [lights, frame(sidebarButton)].compactMap { $0?.maxX }.max() ?? 0
    let right = frame(inspectorButton).map { window.frame.width - $0.minX } ?? 0
    return (height, left, right)
  }

  /// QA only: the native controls' frames in CSS px from the page's top left.
  func controlRects() -> [NSRect] {
    let lights: [NSView?] = [.closeButton, .miniaturizeButton, .zoomButton].map { window.standardWindowButton($0) }
    return (lights + [sidebarButton, inspectorButton]).compactMap { view in
      guard let view, view.window != nil else { return nil }
      return webView.convert(view.convert(view.bounds, to: nil), from: nil)
    }
  }

  /// Count the app's title bar buttons only if AppKit actually routes the centre hit to them.
  func exposedButtons() -> [String] {
    [sidebarButton, inspectorButton].compactMap { button in
      guard let frame = window.contentView?.superview, !button.isHiddenOrHasHiddenAncestor,
            button.alphaValue >= 0.05, button.window === window else { return nil }
      let point = button.convert(NSPoint(x: button.bounds.midX, y: button.bounds.midY), to: nil)
      guard let hit = frame.hitTest(point), hit === button || hit.isDescendant(of: button) else { return nil }
      return button.accessibilityLabel()
    }
  }

  /// QA only: a click on a native toggle.
  func click(_ name: String) { (name == "sidebar" ? sidebarButton : inspectorButton).performClick(nil) }

  /// CSS px: the page may be zoomed.
  func script() -> String {
    let (h, l, r) = insets()
    let zoom = webView.pageZoom
    let px = { (v: CGFloat) in "\((v / zoom * 100).rounded() / 100)px" }
    return "(()=>{const e=document.documentElement;e.dataset.macChrome='true';const s=e.style;"
      + "s.setProperty('--mac-titlebar-h','\(px(h))');s.setProperty('--mac-inset-left','\(px(l + 10))');s.setProperty('--mac-inset-right','\(px(r + 6))');})();"
  }

  func publishInsets() {
    let next = script()
    guard next != sentScript else { return }
    sentScript = next
    insetsChanged()
    webView.evaluateJavaScript(next)
  }

  // MARK: Dragging

  /// The first press on an inactive window only activates it and never reaches the page, but a
  /// title bar still moves its window, so that case is handled here.
  private func mouseDown(_ event: NSEvent) {
    guard event.window === window else { return }
    lastPress = event
    let fromTop = window.frame.height - event.locationInWindow.y
    guard !window.isKeyWindow, event.clickCount == 1, fromTop < insets().height, fromTop > 4,
      window.contentView?.superview?.hitTest(event.locationInWindow)?.isDescendant(of: webView) == true
    else { return }
    window.performDrag(with: event)
  }

  /// A press on an empty spot of the title bar. Double-click follows System Settings →
  /// Desktop & Dock → "Double-click a window's title bar to".
  func titlebarPress(clicks: Int) {
    if clicks >= 2 {
      switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
      case "Minimize": window.performMiniaturize(nil)
      case "None": break
      default: window.performZoom(nil)
      }
      return
    }
    guard let event = lastPress, NSEvent.pressedMouseButtons & 1 == 1 else { return }
    window.performDrag(with: event)
  }
}
