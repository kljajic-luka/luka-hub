import Cocoa

/// The menu bar and right-click menus, built from what the page sends (ADR 0048 F1).
///
/// The page owns the command list (`apps/web/src/commands/appCommands.ts`) and posts it with
/// `{cmd: "commands"}`; this file only turns it into `NSMenuItem`s, so the menus always match
/// the ⌘K palette. Choosing an item (or pressing its shortcut) calls `run` with the command id.
struct MenuShortcut {
  let key: String
  let mods: NSEvent.ModifierFlags

  init?(_ raw: [String: Any]) {
    guard let key = raw["key"] as? String, !key.isEmpty else { return nil }
    self.key = key
    var mods: NSEvent.ModifierFlags = []
    if raw["cmd"] as? Bool == true { mods.insert(.command) }
    if raw["alt"] as? Bool == true { mods.insert(.option) }
    if raw["shift"] as? Bool == true { mods.insert(.shift) }
    if raw["ctrl"] as? Bool == true { mods.insert(.control) }
    self.mods = mods
  }
}

struct MenuCommand {
  let id: String
  let title: String
  let menu: String
  let section: Int
  let submenu: String?
  let hideToolbarButton: Bool
  let checked: Bool
  let shortcuts: [MenuShortcut]

  init?(_ raw: [String: Any]) {
    guard let id = raw["id"] as? String, let title = raw["title"] as? String, let menu = raw["menu"] as? String else { return nil }
    self.id = id
    self.title = title
    self.menu = menu
    section = raw["section"] as? Int ?? 0
    submenu = raw["submenu"] as? String
    hideToolbarButton = raw["hideToolbarButton"] as? Bool ?? false
    checked = raw["checked"] as? Bool ?? false
    shortcuts = (raw["shortcuts"] as? [[String: Any]] ?? []).compactMap(MenuShortcut.init)
  }
}

@MainActor
final class CommandMenus: NSObject {
  /// Runs a command in the page.
  var run: (String) -> Void = { _ in }

  private struct Slot {
    let menu: NSMenu
    /// How many of the menu's first items came from the page; its own items follow.
    var dynamic: Int
  }
  private var slots: [String: Slot] = [:]
  private var tracking = false
  private var pending: [MenuCommand]?

  /// Adds a top-level menu that takes the page's commands above its own items. A menu with
  /// nothing in it yet (Go, Agent before the page loads) stays out of the menu bar.
  func addMenu(id: String, title: String, to main: NSMenu) -> NSMenu {
    let item = NSMenuItem()
    let menu = NSMenu(title: title)
    item.submenu = menu
    main.addItem(item)
    slots[id] = Slot(menu: menu, dynamic: 0)
    return menu
  }

  /// Call once the menus have their own items.
  func start(main: NSMenu) {
    hideEmptyMenus()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(trackingBegan(_:)), name: NSMenu.didBeginTrackingNotification, object: main)
    center.addObserver(self, selector: #selector(trackingEnded(_:)), name: NSMenu.didEndTrackingNotification, object: main)
  }

  /// Replaces every command item. While a menu is open the change waits, so a poll in the page
  /// can't move items under the pointer.
  func install(_ commands: [MenuCommand]) {
    if tracking {
      pending = commands
      return
    }
    for (id, slot) in slots {
      for _ in 0..<slot.dynamic { slot.menu.removeItem(at: 0) }
      let items = build(commands.filter { $0.menu == id })
      let divided = !items.isEmpty && slot.menu.numberOfItems > 0 ? items + [.separator()] : items
      for (i, item) in divided.enumerated() { slot.menu.insertItem(item, at: i) }
      slots[id]?.dynamic = divided.count
    }
    hideEmptyMenus()
  }

  private func build(_ commands: [MenuCommand]) -> [NSMenuItem] {
    var out: [NSMenuItem] = []
    var section: Int?
    var submenus: [String: NSMenu] = [:]
    for command in commands.sorted(by: { $0.section < $1.section }) {
      if let section, section != command.section { out.append(.separator()) }
      section = command.section
      let items = self.items(for: command)
      if let name = command.submenu {
        if submenus[name] == nil {
          let parent = NSMenuItem(title: name, action: nil, keyEquivalent: "")
          let menu = NSMenu(title: name)
          parent.submenu = menu
          submenus[name] = menu
          out.append(parent)
        }
        items.forEach { submenus[name]?.addItem($0) }
      } else {
        out.append(contentsOf: items)
      }
    }
    return out
  }

  /// One visible item, plus a hidden one for each further shortcut.
  private func items(for command: MenuCommand) -> [NSMenuItem] {
    let count = max(1, command.shortcuts.count)
    return (0..<count).map { i in
      let shortcut = i < command.shortcuts.count ? command.shortcuts[i] : nil
      let item = NSMenuItem(title: command.title, action: #selector(choose(_:)), keyEquivalent: shortcut?.key ?? "")
      item.keyEquivalentModifierMask = shortcut?.mods ?? []
      item.target = self
      item.representedObject = command.id
      item.state = command.checked ? .on : .off
      if i > 0 {
        item.isHidden = true
        item.allowsKeyEquivalentWhenHidden = true
      }
      return item
    }
  }

  private func hideEmptyMenus() {
    for slot in slots.values {
      guard let main = slot.menu.supermenu else { continue }
      let at = main.indexOfItem(withSubmenu: slot.menu)
      if at >= 0 { main.item(at: at)?.isHidden = slot.menu.numberOfItems == 0 }
    }
  }

  @objc private func choose(_ sender: NSMenuItem) {
    if let id = sender.representedObject as? String { run(id) }
  }

  @objc private func trackingBegan(_ note: Notification) { tracking = true }

  @objc private func trackingEnded(_ note: Notification) {
    tracking = false
    guard let next = pending else { return }
    pending = nil
    // After AppKit has delivered the chosen item's action.
    DispatchQueue.main.async { [weak self] in self?.install(next) }
  }
}

/// A right-click menu the page asked for with `{cmd: "contextMenu", id, x, y, items}`.
@MainActor
final class ContextMenu: NSObject {
  let menu = NSMenu()
  private var chosen: String?

  init(items: [[String: Any]]) {
    super.init()
    fill(menu, with: items)
  }

  private func fill(_ menu: NSMenu, with items: [[String: Any]]) {
    menu.autoenablesItems = false
    for raw in items {
      if raw["separator"] as? Bool == true {
        // Never first, last or doubled, whatever the page left out.
        if let last = menu.items.last, !last.isSeparatorItem { menu.addItem(.separator()) }
        continue
      }
      let item = NSMenuItem(title: raw["title"] as? String ?? "", action: #selector(choose(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = raw["id"] as? String
      item.state = raw["checked"] as? Bool == true ? .on : .off
      item.isEnabled = raw["enabled"] as? Bool ?? true
      if let children = raw["items"] as? [[String: Any]] {
        let sub = NSMenu(title: item.title)
        fill(sub, with: children)
        item.submenu = sub
        item.action = nil
      }
      menu.addItem(item)
    }
    if let last = menu.items.last, last.isSeparatorItem { menu.removeItem(last) }
  }

  @objc private func choose(_ sender: NSMenuItem) { chosen = sender.representedObject as? String }

  /// Blocks until the menu closes, then answers with the chosen item's id, or nil.
  func popUp(at point: NSPoint, in view: NSView, answer: @escaping (String?) -> Void) {
    _ = menu.popUp(positioning: nil, at: point, in: view)
    DispatchQueue.main.async { answer(self.chosen) }
  }
}

/// A Swift string as a JavaScript literal.
func jsLiteral(_ text: String?) -> String {
  guard let text, let data = try? JSONEncoder().encode(text), let json = String(data: data, encoding: .utf8) else { return "null" }
  return json
}
