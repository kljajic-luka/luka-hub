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
      out["launchFrame"] = [app.window.frame.width, app.window.frame.height]
      _ = await js("window.__side = () => (window.__lukaNativeSidebar ? window.open('', 'luka-sidebar') : window).document; 1")
      if ProcessInfo.processInfo.environment["LUKA_HUB_PROBE_PART"] == "calm" {
        app.window.setFrame(NSRect(x: 20, y: 40, width: 1440, height: 900), display: true)
        for surface in ["home", "thread"] {
          if surface == "thread" {
            _ = await js("""
              [...__side().querySelectorAll('[data-state] button')].find(b => b.textContent.includes("Practice streaks on the home screen"))?.click()
              """)
          }
          await pause(1500)
          out[surface] = [
            "calm": await js("document.querySelector('[data-calm-ui]')?.dataset.calmUi") ?? "",
            "native": app.chrome.exposedButtons(),
            "web": await js("JSON.stringify(window.qaVisibleControls(document))") ?? "",
            "sidebar": await js("JSON.stringify(__side() === document ? [] : window.qaVisibleControls(__side()))") ?? ""
          ]
          if surface == "home", await js("String(!!document.querySelector('[data-home-project]'))") == "true" {
            _ = await js("window.__lukaRunCommand('home')")
            await pause(600)
            out["inboxFilters"] = await js("JSON.stringify([...document.querySelectorAll('[data-inbox-filter]')].map(el => el.textContent))")
            _ = await js("document.querySelector('[data-mac-inbox] button')?.click()")
            await pause(400)
            out["inboxClosed"] = await js("String(!document.querySelector('[data-mac-inbox]'))")
          }
          if surface == "thread" { out["titleBar"] = await calmTitleBar() }
        }
        write(out)
        exit(0)
      }
      if ProcessInfo.processInfo.environment["LUKA_HUB_PROBE_PART"] == "sidebar" {
        write(await sidebarReport())
        exit(0)
      }
      _ = await js("__side().querySelector('[data-craft=\"sidebar\"] [data-state] button')?.click()")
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
        let start = ProcessInfo.processInfo.systemUptime
        press(item)
        // Until it ran (a panel may still be loading), then long enough to catch a second run.
        while await js("String(window.__lukaCommandLog.length)") == "0", ProcessInfo.processInfo.systemUptime - start < 3 { await pause(50) }
        let ms = Int((ProcessInfo.processInfo.systemUptime - start) * 1000)
        await pause(400)
        let ran = await js("JSON.stringify(window.__lukaCommandLog)") ?? "[]"
        presses.append(["id": id, "key": label(item), "ran": ran, "ms": ms])
        // Put the app back: the palette closes, a new thread is fine.
        if id == "search" { _ = await js("window.__lukaRunCommand('search')") }
        await pause(150)
      }
      out["presses"] = presses

      _ = await js("""
        (() => { const row = __side().querySelector('[data-craft="sidebar"] [data-state]'); if (!row) return; const r = row.getBoundingClientRect();
          row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()
        """)
      await pause(1200)
      out["contextMenu"] = contextMenu ?? []
      out["renaming"] = await js("String(Boolean(__side().querySelector('input[aria-label=\"Thread name\"]')))") ?? "false"

      out["chrome"] = await chromeReport()

      write(out)
      exit(0)
    }
  }

  private func write(_ out: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys]) else { return }
    try? data.write(to: URL(fileURLWithPath: path))
  }

  /// F3 (`ops/qa/sidebar-probe.mjs`): memory of every process the window needs, and how long a
  /// change takes to show in the page and in the sidebar, each timed in its own window's frames.
  private func sidebarReport() async -> [String: Any] {
    await pause(6000)
    var sync: [String] = []
    for i in 0..<12 {
      _ = await js("""
        (() => { const seen = new Set(), rows = [...__side().querySelectorAll('[data-craft="sidebar"] [data-state]')].map((r) => r.querySelector('button')).filter((b) => b && !seen.has(b.title) && seen.add(b.title)); const row = rows[\(i) % rows.length];
          const main = () => document.querySelector('.titlebar-row').textContent, side = () => [...__side().querySelectorAll('.bg-surface-selected')].map((e) => e.textContent).join('|');
          const m0 = main(), s0 = side(), t0 = performance.now(); window.__sync = { main: null, side: null };
          const watch = (win, read, was, key) => { const step = () => { if (read() !== was) window.__sync[key] = performance.now() - t0; else if (performance.now() - t0 < 1500) win.requestAnimationFrame(step); }; win.requestAnimationFrame(step); };
          watch(window, main, m0, 'main'); watch(__side().defaultView, side, s0, 'side'); row.click(); })()
        """)
      await pause(1700)
      sync.append(await js("JSON.stringify(window.__sync)") ?? "{}")
    }
    let look = app.sidebar == nil ? [:] : await sidebarLook()
    await pause(8000)
    var memory: [String: Int] = ["app": footprint(getpid())]
    for (name, key) in [("page", "_webProcessIdentifier"), ("gpu", "_gpuProcessIdentifier")] {
      if let pid = app.webView.value(forKey: key) as? Int, pid > 0 { memory[name] = footprint(pid_t(pid)) }
    }
    let child = app.sidebar?.child?.value(forKey: "_webProcessIdentifier") as? Int
    return [
      "sync": sync, "memoryMB": memory, "look": look,
      "sameProcess": child.map { $0 == app.webView.value(forKey: "_webProcessIdentifier") as? Int } ?? false
    ]
  }

  /// The native sidebar's own behaviour: its collapse runs through many widths, dialogs stay
  /// clear of it, and Reduce Transparency makes it solid.
  private func sidebarLook() async -> [String: Any] {
    guard let sidebar = app.sidebar, let window = app.window else { return [:] }
    var collapse: [[Int]] = []
    for _ in 0..<2 {
      var widths: [Int] = []
      app.chrome.click("sidebar")
      let end = ProcessInfo.processInfo.systemUptime + 1.2
      while ProcessInfo.processInfo.systemUptime < end {
        let w = Int(sidebar.visibleWidth)
        if widths.last != w { widths.append(w) }
        await pause(6)
      }
      collapse.append(widths)
    }
    var dialogs: [[String: Any]] = []
    for width in [900.0, 1024, 1440] {
      window.setFrame(NSRect(x: 60, y: 60, width: width, height: 800), display: true)
      await pause(900)
      _ = await js("window.__lukaRunCommand('search')")
      await pause(900)
      let left = await js("String(document.querySelector('.anim-palette')?.getBoundingClientRect().left ?? -1)") ?? "-1"
      let dimmed = await js("String(__side().documentElement.hasAttribute('data-page-modal'))") ?? ""
      dialogs.append(["width": width, "left": Double(left) ?? -1, "sidebar": sidebar.current, "dimmed": dimmed])
      _ = await js("window.__lukaRunCommand('search')")
      await pause(600)
    }
    let body = "__side().defaultView.getComputedStyle(__side().body).backgroundColor"
    let clear = await js(body) ?? ""
    _ = await js("window.__lukaSetNativeA11y({ reduceTransparency: true })")
    await pause(400)
    let solid = await js(body) ?? ""
    _ = await js("window.__lukaSetNativeA11y({ reduceTransparency: false })")
    // A click on a row acts on the page, so typing goes there next.
    var focus = "no row"
    if let child = sidebar.child, let at = await js("(() => { const r = __side().querySelector('[data-craft=\"sidebar\"] [data-state] button').getBoundingClientRect(); return JSON.stringify([r.left + 40, r.top + 8]) })()"),
      let xy = (try? JSONSerialization.jsonObject(with: Data(at.utf8))) as? [Double] {
      window.makeFirstResponder(child)
      let spot = child.convert(NSPoint(x: xy[0], y: xy[1]), to: nil)
      mouse(.leftMouseDown, spot, clicks: 1)
      mouse(.leftMouseUp, spot, clicks: 1)
      await pause(500)
      focus = window.firstResponder === app.webView ? "page" : String(describing: type(of: window.firstResponder))
    }
    return ["focusAfterClick": focus, "collapse": collapse, "dialogs": dialogs, "clear": clear, "solid": solid]
  }

  private func footprint(_ pid: pid_t) -> Int {
    var info = rusage_info_v4()
    let ok = withUnsafeMutablePointer(to: &info) {
      $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) }
    }
    return ok == 0 ? Int(info.ri_phys_footprint / 1_048_576) : 0
  }

  /// F2: at each width, with the sidebar and inspector open and closed, which page controls or
  /// words sit under a native control; then a click, a press and a double-click on the empty
  /// title bar.
  private func chromeReport() async -> [String: Any] {
    var layouts: [[String: Any]] = []
    let window = app.window!
    for width in [420.0, 700, 900, 1024, 1180, 1440] {
      window.setFrame(NSRect(x: 60, y: 60, width: width, height: 800), display: true)
      await pause(500)
      for step in ["", "toggle-sidebar", "toggle-inspector", "toggle-sidebar", "toggle-inspector"] {
        if !step.isEmpty {
          _ = await js("window.__lukaRunCommand('\(step)')")
          await pause(650)
        }
        let rects = app.chrome.controlRects().map { "[\($0.minX),\($0.minY),\($0.width),\($0.height)]" }.joined(separator: ",")
        let hits = await js("""
          (() => { const native = [\(rects)]; const out = [];
            for (const el of document.querySelectorAll('body *')) {
              const words = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
              if (!words && !el.matches('button, a, input, textarea, svg, img')) continue;
              let r = el.getBoundingClientRect();
              // What a scroller has scrolled away does not count.
              for (let p = el.parentElement; p; p = p.parentElement) {
                if (getComputedStyle(p).overflowY === 'visible') continue;
                const c = p.getBoundingClientRect(), t = Math.max(r.top, c.top), b = Math.min(r.bottom, c.bottom);
                r = { left: Math.max(r.left, c.left), right: Math.min(r.right, c.right), top: t, bottom: b, width: r.width, height: b - t };
              }
              if (r.width < 2 || r.height < 2 || r.top > 60 || r.bottom <= 0) continue;
              const cx = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), cy = Math.max(0, r.top + r.height / 2);
              const top = document.elementFromPoint(cx, cy);
              if (!top || !(el.contains(top) || top.contains(el))) continue;
              if (native.some(([x, y, w, h]) => r.left < x + w && r.right > x && r.top < y + h && r.bottom > y)) out.push((el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40));
            }
            return JSON.stringify(out); })()
          """) ?? "[]"
        layouts.append(["width": width, "after": step, "overlaps": hits])
      }
    }

    // Real clicks on the native toggles at 1180 px: in every frame while a panel moves, how
    // far the title row's content stays from the native controls on each side.
    window.setFrame(NSRect(x: 60, y: 60, width: 1180, height: 800), display: true)
    await pause(800)
    var moving: [[String: Any]] = []
    for name in ["sidebar", "sidebar", "inspector", "inspector"] {
      let (_, left, right) = app.chrome.insets()
      _ = await js("""
        (() => { const row = document.querySelector('.titlebar-row'); window.__gap = { frames: 0, left: 1e9, right: 1e9, rows: [] };
          const end = performance.now() + 900; const step = () => { const s = getComputedStyle(row), r = row.getBoundingClientRect(); const g = window.__gap;
            const l = r.left + parseFloat(s.paddingLeft), e = r.right - parseFloat(s.paddingRight);
            g.frames++; g.left = Math.min(g.left, l - \(left)); g.right = Math.min(g.right, innerWidth - \(right) - e);
            const at = Math.round(r.left) + '/' + Math.round(r.right); if (!g.rows.includes(at)) g.rows.push(at);
            if (performance.now() < end) requestAnimationFrame(step); }; requestAnimationFrame(step); })()
        """)
      app.chrome.click(name)
      await pause(1200)
      let gap = await js("JSON.stringify({ frames: __gap.frames, left: __gap.left, right: __gap.right, positions: __gap.rows.length })") ?? "{}"
      moving.append(["button": name, "gap": gap])
    }

    window.setFrame(NSRect(x: 60, y: 60, width: 1000, height: 700), display: true)
    await pause(500)
    let spot = NSPoint(x: 1000 * 0.55, y: 700 - 8)
    // The widths above can leave a sheet open; its scrim would take every press.
    app.webView.reload()
    await pause(3000)
    for id in ["toggle-inspector", "toggle-sidebar", "toggle-inspector"] where await js("String(Boolean(document.querySelector('.anim-overlay')))") == "true" {
      _ = await js("window.__lukaRunCommand('\(id)')")
      await pause(1200)
    }

    // Every page button in the title bar must get a real click: the native toolbar is on top.
    _ = await js("""
      window.__titlebarHits = []; addEventListener('mousedown', (e) => { const b = e.target.closest('button,a,input'); window.__titlebarHits.push(b ? (b.dataset.probe ?? '') : ''); if (b) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
      for (const t of ['mouseup', 'click', 'pointerdown', 'pointerup']) addEventListener(t, (e) => { if (t === 'click') e.preventDefault(); e.stopImmediatePropagation(); }, true);
      """)
    let targets = await js("""
      JSON.stringify([...document.querySelectorAll('button, a, input')].map((b) => [b, b.getBoundingClientRect()]).filter(([b, r]) => r.width > 4 && r.top >= 0 && r.bottom <= 52 && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)))
        .map(([b, r], i) => { b.dataset.probe = String(i); return { name: b.getAttribute('aria-label') || b.textContent.trim().slice(0, 30), x: r.left + r.width / 2, y: r.top + r.height / 2 }; }))
      """) ?? "[]"
    var clicks: [[String: Any]] = []
    let list = (try? JSONSerialization.jsonObject(with: Data(targets.utf8))) as? [[String: Any]] ?? []
    for (i, t) in list.enumerated() {
      guard let x = t["x"] as? Double, let y = t["y"] as? Double else { continue }
      _ = await js("window.__titlebarHits.length = 0")
      let at = NSPoint(x: x, y: 700 - y)
      mouse(.leftMouseDown, at, clicks: 1)
      mouse(.leftMouseUp, at, clicks: 1)
      await pause(150)
      let got = await js("window.__titlebarHits.join()") ?? ""
      let view = window.contentView?.superview?.hitTest(at)
      clicks.append(["name": t["name"] ?? "", "reached": got == String(i), "view": view.map { String(describing: type(of: $0)) } ?? "none"])
    }
    _ = await js("window.__titlebarHits.length = 0")
    mouse(.leftMouseDown, spot, clicks: 1)
    mouse(.leftMouseUp, spot, clicks: 1)
    await pause(300)
    let emptyPress = await js("String(window.__titlebarHits.length)") ?? "0"
    let before = window.frame
    mouse(.leftMouseDown, spot, clicks: 2)
    mouse(.leftMouseUp, spot, clicks: 2)
    await pause(900)
    let insets = app.chrome.insets()
    return [
      "layouts": layouts, "moving": moving, "clicks": clicks, "emptyPressReachedPage": emptyPress == "1",
      "emptyView": window.contentView?.superview?.hitTest(spot).map { String(describing: type(of: $0)) } ?? "none",
      "titlebarHeight": insets.height, "insetLeft": insets.left, "insetRight": insets.right,
      "doubleClickSetting": UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "default",
      "doubleClickMoved": window.frame != before || window.isMiniaturized
    ]
  }

  /// ADR 0066 slice 04: the calm title menu under a real click in the page's own web view, with
  /// the native toolbar on top of it, and the empty title bar beside it that moves the window.
  private func calmTitleBar() async -> [String: Any] {
    let spot = await js("""
      (() => { const b = document.querySelector('[data-craft="title-menu"]'); if (!b) return "";
        const r = b.getBoundingClientRect(), row = document.querySelector('.titlebar-row').getBoundingClientRect();
        const gx = (r.right + row.right) / 2, gy = row.top + row.height / 2, gap = document.elementFromPoint(gx, gy);
        return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2,
          free: Boolean(gap) && !gap.closest('button, a[href], input, [role="menu"], [role="dialog"], [tabindex]:not([tabindex="-1"])') }); })()
      """) ?? ""
    guard let at = (try? JSONSerialization.jsonObject(with: Data(spot.utf8))) as? [String: Any],
          let x = at["x"] as? Double, let y = at["y"] as? Double else { return ["titleMenu": "none"] }
    let web = app.webView!, zoom = Double(web.pageZoom)
    let inView = NSPoint(x: x * zoom, y: web.isFlipped ? y * zoom : Double(web.bounds.height) - y * zoom)
    let point = web.convert(inView, to: nil)
    mouse(.leftMouseDown, point, clicks: 1)
    mouse(.leftMouseUp, point, clicks: 1)
    await pause(600)
    let rows = await js("JSON.stringify([...document.querySelectorAll('[role=\"menu\"][aria-label=\"Thread menu\"] [role^=\"menuitem\"]')].map((e) => e.dataset.menuItem))") ?? "[]"
    _ = await js("document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))")
    await pause(300)
    return [
      "titleMenu": rows, "dragFree": at["free"] as? Bool ?? false,
      "view": app.window.contentView?.superview?.hitTest(point).map { String(describing: type(of: $0)) } ?? "none",
      "closed": await js("String(!document.querySelector('[role=\"menu\"][aria-label=\"Thread menu\"]'))") ?? ""
    ]
  }

  /// Straight to the view AppKit would pick: the probe's window is not active, and macOS spends
  /// the first click on an inactive window on activating it.
  private func mouse(_ type: NSEvent.EventType, _ at: NSPoint, clicks: Int) {
    guard let event = NSEvent.mouseEvent(
      with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: app.window.windowNumber, context: nil, eventNumber: 0, clickCount: clicks, pressure: 1
    ) else { return }
    let view = app.window.contentView?.superview?.hitTest(at)
    if type == .leftMouseDown { view?.mouseDown(with: event) } else { view?.mouseUp(with: event) }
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
