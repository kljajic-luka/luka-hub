import Cocoa
import SottoCore

enum ScreenReader {
  static func safe(_ element: AXUIElement) -> Bool {
    let role: String? = Inserter.attribute(element, kAXRoleAttribute)
    let subrole: String? = Inserter.attribute(element, kAXSubroleAttribute)
    let protected: Bool? = Inserter.attribute(element, "AXProtectedContent")
    return role != nil && subrole != "AXSecureTextField" && protected != true
  }

  @MainActor static func read() async -> ScreenContext {
    guard let front = NSWorkspace.shared.frontmostApplication else { return ScreenContext() }
    let app = AXUIElementCreateApplication(front.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 0.25)
    // Ask Chromium to expose the focused field before looking for its selection.
    for key in ["AXManualAccessibility", "AXEnhancedUserInterface"] {
      AXUIElementSetAttributeValue(app, key as CFString, kCFBooleanTrue)
    }
    let _: String? = Inserter.attribute(app, kAXRoleAttribute)
    let _: [AXUIElement]? = Inserter.attribute(app, kAXWindowsAttribute)
    let system = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(system, 0.25)
    // On first access Chromium exposes no focus until it has built its tree.
    var focused: AXUIElement? = Inserter.attribute(system, kAXFocusedUIElementAttribute)
    if focused == nil {
      try? await Task.sleep(for: .milliseconds(200))
      guard NSWorkspace.shared.frontmostApplication?.processIdentifier == front.processIdentifier else { return ScreenContext() }
      focused = Inserter.attribute(system, kAXFocusedUIElementAttribute)
    }
    var pid: pid_t = 0
    guard let field = focused, safe(field),
      AXUIElementGetPid(field, &pid) == .success, pid == front.processIdentifier,
      let window: AXUIElement = Inserter.attribute(field, kAXWindowAttribute) ?? Inserter.attribute(app, kAXFocusedWindowAttribute)
    else { return ScreenContext() }
    let title: String? = Inserter.attribute(window, kAXTitleAttribute)
    let range = Inserter.selectedRange(field)
    let blocked = ScreenContext(process: front.processIdentifier, elementID: CFHash(field))
    if let range, range.length > ScreenContext.limit { return blocked }
    let selection: String? = Inserter.attribute(field, kAXSelectedTextAttribute)
    if let selection, !selection.isEmpty {
      guard selection.utf16.count <= ScreenContext.limit, range == nil || range?.length == selection.utf16.count else {
        return blocked
      }
      return ScreenContext(appName: front.localizedName, windowTitle: title, selectedText: selection,
        process: front.processIdentifier, location: range?.location, elementID: CFHash(field))
    }
    guard (range?.length ?? 0) == 0 else { return blocked }
    return ScreenContext(appName: front.localizedName, windowTitle: title, visibleText: visible(field) ?? visible(window) ?? visibleChildren(window))
  }

  static func matches(_ context: ScreenContext, focus: FocusTarget) -> Bool {
    guard let selected = context.selectedText else { return context.elementID == nil }
    guard let field = focus.element, safe(field), context.process == NSWorkspace.shared.frontmostApplication?.processIdentifier,
      context.elementID == CFHash(field), context.location == Inserter.selectedRange(field)?.location,
      let current: String = Inserter.attribute(field, kAXSelectedTextAttribute) else { return false }
    return current.utf16.elementsEqual(selected.utf16)
  }

  /// A read-only window may expose a list instead of a text range. Follow only
  /// children explicitly marked visible, never the document value or all descendants.
  private static func visibleChildren(_ window: AXUIElement) -> String? {
    var queue = [window], lines = [String]()
    var remaining = ScreenContext.limit
    let deadline = ContinuousClock.now + .milliseconds(100)
    var index = 0
    while index < queue.count, ContinuousClock.now < deadline {
      let node = queue[index]
      index += 1
      guard safe(node) else { continue }
      if let role: String = Inserter.attribute(node, kAXRoleAttribute), role == kAXStaticTextRole {
        guard let line: String = Inserter.attribute(node, kAXValueAttribute), !line.isEmpty else { continue }
        guard line.utf16.count <= remaining else { break }
        lines.append(line)
        remaining -= line.utf16.count + 1
      } else if queue.count < 48, let children: [AXUIElement] = Inserter.attribute(node, kAXVisibleChildrenAttribute) {
        queue.append(contentsOf: children.prefix(48 - queue.count))
      }
    }
    return lines.isEmpty ? nil : lines.joined(separator: "\n")
  }

  private static func visible(_ element: AXUIElement) -> String? {
    guard safe(element), let range = Inserter.selectedRange(element, kAXVisibleCharacterRangeAttribute),
      range.location >= 0, range.length > 0, range.length <= ScreenContext.limit else { return nil }
    return Inserter.parameterized(element, kAXStringForRangeParameterizedAttribute, range) as? String
  }
}
