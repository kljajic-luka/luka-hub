import Cocoa
import WebKit

/// QA only (`ops/qa/native-probe.mjs`, ADR 0048 F1): with `LUKA_HUB_NATIVE_PROBE=<file>` the app
/// presses every menu shortcut as a real key event with the caret in the composer, opens a
/// right-click menu, writes what happened as JSON and quits. Never set in the installed app.
@MainActor
final class NativeProbe {
  static let path = ProcessInfo.processInfo.environment["LUKA_HUB_NATIVE_PROBE"]

  private unowned let app: AppDelegate
  private let path: String
  private var contextMenu: [[String: Any]]?

  init(app: AppDelegate, path: String) {
    self.app = app
    self.path = path
  }

  func start() {
    Task { @MainActor in
      await pause(2500)
      var out: [String: Any] = [:]
      _ = await js("document.querySelector('[data-craft=\"sidebar\"] [data-state] button')?.click()")
      await pause(1200)
      app.window.makeFirstResponder(app.webView)
      out["menus"] = NSApp.mainMenu.map(dump) ?? []
      out["helpMenuSet"] = NSApp.helpMenu != nil

      // The palette as the page draws it: the ids the menus must match.
      _ = await js("window.__lukaRunCommand('search')")
      await pause(700)
      out["palette"] = await js("JSON.stringify([...document.querySelectorAll('[role=option]')].map(o => o.dataset.command))") ?? "[]"
      _ = await js("window.__lukaRunCommand('search')")
      await pause(400)

      var presses: [[String: Any]] = []
      for item in shortcuts(in: NSApp.mainMenu) {
        guard let id = item.representedObject as? String else { continue }
        _ = await js("window.__lukaCommandLog.length = 0; document.querySelector('[data-craft=\"composer\"] textarea')?.focus()")
        press(item)
        await pause(500)
        let ran = await js("JSON.stringify(window.__lukaCommandLog)") ?? "[]"
        presses.append(["id": id, "key": label(item), "ran": ran])
        // Put the app back: the palette closes, a new thread is fine.
        if id == "search" { _ = await js("window.__lukaRunCommand('search')") }
        await pause(150)
      }
      out["presses"] = presses

      _ = await js("""
        (() => { const row = document.querySelector('[data-craft="sidebar"] [data-state]'); if (!row) return; const r = row.getBoundingClientRect();
          row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()
        """)
      await pause(1200)
      out["contextMenu"] = contextMenu ?? []
      out["renaming"] = await js("String(Boolean(document.querySelector('input[aria-label=\"Thread name\"]')))") ?? "false"

      if let data = try? JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys]) {
        try? data.write(to: URL(fileURLWithPath: path))
      }
      exit(0)
    }
  }

  /// Called just before a right-click menu opens: record it, choose Rename, let it close.
  func contextMenuWillOpen(_ menu: NSMenu) {
    contextMenu = dump(menu)
    nonisolated(unsafe) let menu = menu
    let timer = Timer(timeInterval: 0.5, repeats: false) { _ in
      MainActor.assumeIsolated {
        let at = menu.indexOfItem(withTitle: "Rename")
        if at >= 0 { menu.performActionForItem(at: at) }
        menu.cancelTracking()
      }
    }
    RunLoop.main.add(timer, forMode: .common)
  }

  private func pause(_ ms: UInt64) async { try? await Task.sleep(nanoseconds: ms * 1_000_000) }

  private func js(_ source: String) async -> String? {
    await withCheckedContinuation { done in
      app.webView.evaluateJavaScript(source) { value, _ in done.resume(returning: value as? String) }
    }
  }

  private func dump(_ menu: NSMenu) -> [[String: Any]] {
    menu.items.map { item in
      [
        "title": item.submenu?.title ?? item.title,
        "separator": item.isSeparatorItem,
        "hidden": item.isHidden,
        "enabled": item.isEnabled,
        "id": item.representedObject as? String ?? "",
        "key": label(item),
        "items": item.submenu.map(dump) ?? []
      ]
    }
  }

  private func shortcuts(in menu: NSMenu?) -> [NSMenuItem] {
    (menu?.items ?? []).flatMap { item -> [NSMenuItem] in
      if let sub = item.submenu { return shortcuts(in: sub) }
      return item.keyEquivalent.isEmpty ? [] : [item]
    }
  }

  private func label(_ item: NSMenuItem) -> String {
    guard !item.keyEquivalent.isEmpty else { return "" }
    let m = item.keyEquivalentModifierMask
    return (m.contains(.control) ? "⌃" : "") + (m.contains(.option) ? "⌥" : "") + (m.contains(.shift) ? "⇧" : "") + (m.contains(.command) ? "⌘" : "") + item.keyEquivalent.uppercased()
  }

  /// US key codes for the keys the commands use; WebKit reads `KeyboardEvent.code` from them.
  private static let keyCodes: [String: UInt16] = [
    "a": 0, "s": 1, "d": 2, "b": 11, "1": 18, "2": 19, "3": 20, "4": 21, "o": 31, "i": 34, "k": 40, "n": 45
  ]

  /// Through the app's event queue, so AppKit and WebKit route it like a typed key.
  private func press(_ item: NSMenuItem) {
    let key = item.keyEquivalent
    guard let code = Self.keyCodes[key] else { return }
    let mods = item.keyEquivalentModifierMask
    let typed = mods.contains(.control) ? String(UnicodeScalar(key.unicodeScalars.first!.value & 0x1f)!) : key
    for type in [NSEvent.EventType.keyDown, .keyUp] {
      if let event = NSEvent.keyEvent(
        with: type, location: .zero, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: app.window.windowNumber, context: nil, characters: typed, charactersIgnoringModifiers: key,
        isARepeat: false, keyCode: code
      ) { NSApp.postEvent(event, atStart: false) }
    }
  }
}
