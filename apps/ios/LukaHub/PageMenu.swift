import UIKit
import WebKit

/// One row of a menu the page asked for.
struct PageMenuItem: Equatable {
  let id: String
  let title: String
  let enabled: Bool
  let checked: Bool
}

/// The rules of a page menu (ADR 0057), apart from UIKit so they can be tested.
enum PageMenuLogic {
  /// The page sends the rows the Mac app reads: `{id, title, enabled, checked, separator, items}`.
  /// A first row that cannot be chosen is the menu's title. Separators and rows with a submenu
  /// are left out: a menu the page opens on iPhone is one flat list.
  static func parse(_ raw: [[String: Any]]) -> (title: String, items: [PageMenuItem]) {
    var title = ""
    var items: [PageMenuItem] = []
    for (index, row) in raw.enumerated() {
      if row["separator"] as? Bool == true || row["items"] is [[String: Any]] { continue }
      guard let id = row["id"] as? String, let text = row["title"] as? String, !text.isEmpty else { continue }
      let enabled = row["enabled"] as? Bool ?? true
      if index == 0 && !enabled {
        title = text
        continue
      }
      items.append(PageMenuItem(id: id, title: text, enabled: enabled, checked: row["checked"] as? Bool ?? false))
    }
    return (title, items)
  }

  /// The pressed control's box. The page measures in CSS px from its top left corner, which
  /// are the web view's points. Nil for a box that is empty or not on screen.
  static func anchor(_ rect: [String: Any]?, in bounds: CGRect) -> CGRect? {
    guard let rect,
          let x = (rect["x"] as? NSNumber)?.doubleValue, let y = (rect["y"] as? NSNumber)?.doubleValue,
          let w = (rect["w"] as? NSNumber)?.doubleValue, let h = (rect["h"] as? NSNumber)?.doubleValue,
          w > 0, h > 0 else { return nil }
    let box = CGRect(x: x, y: y, width: w, height: h)
    return bounds.intersects(box) ? box : nil
  }

  /// The script that tells the page what was chosen; `nil` means the menu closed with no choice.
  static func answer(id: Int, choice: String?) -> String {
    var literal = "null"
    if let choice, let data = try? JSONSerialization.data(withJSONObject: [choice]), let json = String(data: data, encoding: .utf8) {
      literal = String(json.dropFirst().dropLast())
    }
    return "window.__lukaContextMenu && window.__lukaContextMenu(\(id), \(literal))"
  }
}

/// A real menu for a control in the page (ADR 0057): `{cmd: "contextMenu", id, items, rect}`
/// opens a `UIMenu` that drops from the control's box, and the choice goes back through
/// `window.__lukaContextMenu(id, choice)`, the same call the Mac app answers with.
@MainActor
final class PageMenu {
  /// Set before the page's own code runs. `defaults write … webMenus -bool YES` is the way back.
  static let capabilityScript = WKUserScript(
    source: "window.__lukaPageMenus = true;",
    injectionTime: .atDocumentStart,
    forMainFrameOnly: true
  )

  weak var webView: WKWebView?
  private var anchor: AnchorButton?

  func open(_ body: [String: Any]) {
    guard let webView, let id = body["id"] as? Int, let raw = body["items"] as? [[String: Any]] else { return }
    let menu = PageMenuLogic.parse(raw)
    guard !menu.items.isEmpty, let frame = PageMenuLogic.anchor(body["rect"] as? [String: Any], in: webView.bounds) else {
      webView.evaluateJavaScript(PageMenuLogic.answer(id: id, choice: nil))
      return
    }
    anchor?.removeFromSuperview()

    var answered = false
    let reply: (String?) -> Void = { [weak webView] choice in
      guard !answered else { return }
      answered = true
      webView?.evaluateJavaScript(PageMenuLogic.answer(id: id, choice: choice))
    }
    // The menu needs a view to drop from: a clear button over the page's control, there only
    // while the menu is open.
    let button = AnchorButton(frame: frame)
    button.isAccessibilityElement = false
    button.menu = UIMenu(title: menu.title, children: menu.items.map { item in
      UIAction(title: item.title, attributes: item.enabled ? [] : [.disabled], state: item.checked ? .on : .off) { _ in
        reply(item.id)
      }
    })
    button.showsMenuAsPrimaryAction = true
    // The page's order, also when the menu opens upward (iOS would turn it round).
    button.preferredMenuElementOrder = .fixed
    button.onClosed = { [weak self, weak button] in
      button?.removeFromSuperview()
      if self?.anchor === button { self?.anchor = nil }
      // A choice is delivered around the same time as the menu closes: let it go first.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { reply(nil) }
    }
    webView.addSubview(button)
    anchor = button
    button.performPrimaryAction()
  }
}

/// Reports when its menu has closed, chosen from or not.
private final class AnchorButton: UIButton {
  var onClosed: (() -> Void)?

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: UIContextMenuInteractionAnimating?
  ) {
    super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
    if let animator {
      animator.addCompletion { [weak self] in self?.onClosed?() }
    } else {
      onClosed?()
    }
  }
}
