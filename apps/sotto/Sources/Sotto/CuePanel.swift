import Cocoa
import SottoCore

/// What the cue shows.
enum CueContent: Equatable {
  case listening(TakeCue)
  /// The take is being written down. Shown only when that takes longer than 400 ms.
  case working
  /// Landed on this Mac: the Mac glyph and a check, nothing else.
  case inserted
  /// A card landed: the result names where it came from ("Claude").
  case insertedFrom(String)
  case cancelled
  /// Something needs Luka. One short line.
  case problem(String)
}

/// The approved Curious poses (design handoff, `art/`), drawn at 54 pt while listening and 30 pt settled.
enum Pose: String {
  case held, speech, locked, settled, settledLocked = "settled-locked", working, attention, cancel, addressed, ready

  private static var cache: [String: NSImage] = [:]

  var image: NSImage? {
    if let hit = Self.cache[rawValue] { return hit }
    let folders = [ProcessInfo.processInfo.environment["SOTTO_ART"].map { URL(fileURLWithPath: $0) }, Bundle.main.resourceURL?.appendingPathComponent("art")]
    for folder in folders.compactMap({ $0 }) {
      if let image = NSImage(contentsOf: folder.appendingPathComponent("\(rawValue).png")) {
        Self.cache[rawValue] = image
        return image
      }
    }
    return nil
  }
}

private enum Look {
  static let paperTop = NSColor(srgbRed: 1.0, green: 0.980, blue: 0.957, alpha: 1)  // #fffaf4
  static let paperBottom = NSColor(srgbRed: 0.937, green: 0.894, blue: 0.855, alpha: 1)  // #efe4da
  static let ink = NSColor(srgbRed: 0.173, green: 0.153, blue: 0.141, alpha: 1)  // #2c2724
  static let amber = NSColor(srgbRed: 0.722, green: 0.451, blue: 0.086, alpha: 1)
  static let radius: CGFloat = 12
  static let pointer: CGFloat = 7
  static var highContrast: Bool { NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast }
}

/// Draws one cue. The size comes from `fittingSize(for:)`, the pointer from `pointerX`.
final class CueView: NSView {
  var content: CueContent = .working { didSet { needsDisplay = true } }
  /// Where the small pointer aims, in this view's coordinates. Nil draws none.
  var pointerX: CGFloat? { didSet { needsDisplay = true } }
  /// The pointer is under the bubble (the cue sits above the cursor) or on top of it.
  var pointerBelow = true { didSet { needsDisplay = true } }

  override var isFlipped: Bool { false }

  private static let label = NSFont.systemFont(ofSize: 12, weight: .semibold)
  private static let hint = NSFont.systemFont(ofSize: 11.5, weight: .regular)

  private static func text(_ string: String, _ font: NSFont, _ color: NSColor) -> NSAttributedString {
    NSAttributedString(string: string, attributes: [.font: font, .foregroundColor: color])
  }

  private static func symbol(_ name: String, size: CGFloat, weight: NSFont.Weight = .regular) -> NSImage? {
    NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: size, weight: weight))
  }

  private static var stopHint: String { "Tap \(Settings.key.symbol) to stop" }

  /// The size of the bubble for a content, without the pointer.
  static func bubbleSize(for content: CueContent) -> CGSize {
    switch content {
    case .listening(let cue) where cue.size == .settled:
      let hintWidth = cue.locked ? 17 + text(stopHint, hint, Look.ink).size().width + 6 : 0
      return CGSize(width: 34 + 8 + 14 + 8 + hintWidth + 6, height: 26)
    case .listening(let cue):
      let hintWidth = cue.locked ? 17 + text(stopHint, hint, Look.ink).size().width : 0
      let width = 62 + max(18 + text("Listening", label, Look.ink).size().width, hintWidth) + 14
      return CGSize(width: ceil(width), height: 62)
    case .working:
      return CGSize(width: 62, height: 62)
    case .inserted:
      return CGSize(width: 62, height: 30)
    case .insertedFrom(let engine):
      return CGSize(width: ceil(30 + text("Inserted · \(engine)", label, Look.ink).size().width + 30), height: 30)
    case .cancelled:
      return CGSize(width: 62, height: 62)
    case .problem(let message):
      return CGSize(width: ceil(62 + text(message, hint, Look.ink).size().width + 14), height: 62)
    }
  }

  /// Room above the bubble for the settled mascot, which stands taller than its line.
  static func headroom(for content: CueContent) -> CGFloat {
    if case .listening(let cue) = content, cue.size == .settled { return 10 }
    return 0
  }

  override func draw(_ dirtyRect: NSRect) {
    let bubbleSize = Self.bubbleSize(for: content)
    let pointer = pointerX == nil ? 0 : Look.pointer
    let bubble = CGRect(x: 0, y: pointerBelow ? pointer : 0, width: bubbleSize.width, height: bubbleSize.height)

    let path = NSBezierPath(roundedRect: bubble, xRadius: Look.radius, yRadius: Look.radius)
    if let pointerX {
      let x = max(Look.radius + pointer, min(bubble.width - Look.radius - pointer, pointerX))
      let tip = NSBezierPath()
      if pointerBelow {
        tip.move(to: CGPoint(x: x - pointer, y: bubble.minY))
        tip.line(to: CGPoint(x: x, y: bubble.minY - pointer))
        tip.line(to: CGPoint(x: x + pointer, y: bubble.minY))
      } else {
        tip.move(to: CGPoint(x: x - pointer, y: bubble.maxY))
        tip.line(to: CGPoint(x: x, y: bubble.maxY + pointer))
        tip.line(to: CGPoint(x: x + pointer, y: bubble.maxY))
      }
      tip.close()
      path.append(tip)
    }
    // Solid paper: the cue reads the same with Reduce Transparency on.
    NSGradient(starting: Look.paperTop, ending: Look.paperBottom)?.draw(in: path, angle: -90)
    Look.ink.withAlphaComponent(Look.highContrast ? 0.9 : 0.14).setStroke()
    path.lineWidth = Look.highContrast ? 1.5 : 1
    path.stroke()

    switch content {
    case .listening(let cue) where cue.size == .settled:
      drawSettled(cue, in: bubble)
    case .listening(let cue):
      drawListening(cue, in: bubble)
    case .working:
      draw(pose: .working, size: 54, at: CGPoint(x: bubble.minX + 4, y: bubble.minY + 4))
    case .cancelled:
      draw(pose: .cancel, size: 54, at: CGPoint(x: bubble.minX + 4, y: bubble.minY + 4))
    case .inserted:
      drawInserted(in: bubble)
    case .insertedFrom(let engine):
      drawInserted(from: engine, in: bubble)
    case .problem(let message):
      draw(pose: .attention, size: 54, at: CGPoint(x: bubble.minX + 4, y: bubble.minY + 4))
      let line = Self.text(message, Self.hint, Look.ink)
      line.draw(at: CGPoint(x: bubble.minX + 62, y: bubble.midY - line.size().height / 2))
      Look.amber.setFill()
      NSBezierPath(ovalIn: CGRect(x: bubble.minX + 54, y: bubble.midY - 2.5, width: 5, height: 5)).fill()
    }
  }

  private func draw(pose: Pose, size: CGFloat, at origin: CGPoint) {
    pose.image?.draw(in: CGRect(origin: origin, size: CGSize(width: size, height: size)), from: .zero, operation: .sourceOver, fraction: 1)
  }

  /// A ring with a dot. The dot is solid while sound comes in and faint while the microphone is only open.
  private func drawInputGlyph(center: CGPoint, hearing: Bool, quiet: Bool) {
    let color = quiet ? Look.amber : Look.ink
    color.setStroke()
    let ring = NSBezierPath(ovalIn: CGRect(x: center.x - 6, y: center.y - 6, width: 12, height: 12))
    ring.lineWidth = 1.5
    ring.stroke()
    color.withAlphaComponent(hearing ? 1 : 0.22).setFill()
    NSBezierPath(ovalIn: CGRect(x: center.x - 3.2, y: center.y - 3.2, width: 6.4, height: 6.4)).fill()
  }

  private func drawLockHint(at origin: CGPoint) {
    if let lock = Self.symbol("lock", size: 11) {
      let tinted = lock.copy() as! NSImage
      tinted.lockFocus()
      Look.ink.set()
      CGRect(origin: .zero, size: tinted.size).fill(using: .sourceAtop)
      tinted.unlockFocus()
      tinted.draw(at: CGPoint(x: origin.x, y: origin.y + 0.5), from: .zero, operation: .sourceOver, fraction: 1)
    }
    Self.text(Self.stopHint, Self.hint, Look.ink).draw(at: CGPoint(x: origin.x + 17, y: origin.y))
  }

  private func drawListening(_ cue: TakeCue, in bubble: CGRect) {
    let pose: Pose = cue.quiet ? .attention : cue.locked ? .locked : cue.hearing ? .speech : .held
    draw(pose: pose, size: 54, at: CGPoint(x: bubble.minX + 4, y: bubble.minY + 4))
    let title = Self.text("Listening", Self.label, Look.ink)
    let hintHeight = Self.text(Self.stopHint, Self.hint, Look.ink).size().height
    let block = title.size().height + (cue.locked ? 4 + hintHeight : 0)
    let top = bubble.midY + block / 2
    let titleY = top - title.size().height
    drawInputGlyph(center: CGPoint(x: bubble.minX + 68, y: titleY + title.size().height / 2), hearing: cue.hearing, quiet: cue.quiet)
    title.draw(at: CGPoint(x: bubble.minX + 80, y: titleY))
    if cue.locked { drawLockHint(at: CGPoint(x: bubble.minX + 62, y: titleY - 4 - hintHeight)) }
  }

  private func drawSettled(_ cue: TakeCue, in bubble: CGRect) {
    draw(pose: cue.locked ? .settledLocked : .settled, size: 30, at: CGPoint(x: bubble.minX + 4, y: bubble.minY + 3))
    drawInputGlyph(center: CGPoint(x: bubble.minX + 49, y: bubble.midY), hearing: cue.hearing, quiet: cue.quiet)
    if cue.locked {
      let height = Self.text(Self.stopHint, Self.hint, Look.ink).size().height
      drawLockHint(at: CGPoint(x: bubble.minX + 64, y: bubble.midY - height / 2))
    }
  }

  private func drawInserted(in bubble: CGRect) {
    drawSymbol("display", at: bubble.minX + 11, in: bubble)
    drawSymbol("checkmark", at: bubble.minX + 38, in: bubble)
  }

  /// "Inserted · Claude" between an arrow and a check: a result that came from an engine says so.
  private func drawInserted(from engine: String, in bubble: CGRect) {
    drawSymbol("arrow.up.right", at: bubble.minX + 10, in: bubble)
    let line = Self.text("Inserted · \(engine)", Self.label, Look.ink)
    line.draw(at: CGPoint(x: bubble.minX + 30, y: bubble.midY - line.size().height / 2))
    drawSymbol("checkmark", at: bubble.maxX - 24, in: bubble)
  }

  private func drawSymbol(_ name: String, at x: CGFloat, in bubble: CGRect) {
    guard let image = Self.symbol(name, size: 13, weight: .medium) else { return }
    let tinted = image.copy() as! NSImage
    tinted.lockFocus()
    Look.ink.set()
    CGRect(origin: .zero, size: tinted.size).fill(using: .sourceAtop)
    tinted.unlockFocus()
    tinted.draw(at: CGPoint(x: x, y: bubble.midY - tinted.size.height / 2), from: .zero, operation: .sourceOver, fraction: 1)
  }
}

/// The floating cue. It never takes the keyboard, never takes a click and sits outside the
/// editor: above the cursor when Accessibility says where that is, else at the bottom of the display.
final class CuePanel {
  private let panel: NSPanel
  private let view = CueView()
  private var hideWork: DispatchWorkItem?
  private var anchor: CGRect?
  private var screen: NSScreen?

  init() {
    panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.level = .statusBar
    panel.ignoresMouseEvents = true
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    panel.contentView = view
    panel.setAccessibilityElement(false)
  }

  /// Sets where the cue points for this take. Asked once, when the cue first shows.
  func aim(at caret: CGRect?, on screen: NSScreen?) {
    anchor = caret
    self.screen = screen ?? NSScreen.main
  }

  func show(_ content: CueContent, for duration: TimeInterval? = nil) {
    hideWork?.cancel()
    view.content = content
    layout(for: content)
    if !panel.isVisible {
      panel.alphaValue = 0
      panel.orderFrontRegardless()
      NSAnimationContext.runAnimationGroup { context in
        context.duration = 0.12
        panel.animator().alphaValue = 1
      }
    }
    if let duration {
      let work = DispatchWorkItem { [weak self] in self?.hide() }
      hideWork = work
      DispatchQueue.main.asyncAfter(deadline: .now() + duration, execute: work)
    }
  }

  func hide() {
    hideWork?.cancel()
    guard panel.isVisible else { return }
    NSAnimationContext.runAnimationGroup({ context in
      context.duration = 0.12
      panel.animator().alphaValue = 0
    }, completionHandler: { [weak self] in self?.panel.orderOut(nil) })
  }

  private func layout(for content: CueContent) {
    let bubble = CueView.bubbleSize(for: content)
    let headroom = CueView.headroom(for: content)
    let visible = (screen ?? NSScreen.main)?.visibleFrame ?? .zero
    var frame: CGRect
    if let anchor {
      let size = CGSize(width: bubble.width, height: bubble.height + Look.pointer + headroom)
      // The pointer aims at the cursor's column. A third of the bubble sits left of it, so the
      // text being written stays clear.
      var x = anchor.midX - min(bubble.width / 3, 40)
      x = max(visible.minX + 6, min(visible.maxX - size.width - 6, x))
      var y = anchor.maxY + 4
      var below = true
      if y + size.height > visible.maxY - 4 {
        // No room above the line: sit under it and point up.
        y = anchor.minY - 4 - size.height
        below = false
      }
      frame = CGRect(origin: CGPoint(x: x, y: y), size: size)
      view.pointerBelow = below
      view.pointerX = anchor.midX - x
    } else {
      // No cursor position: the bottom edge of the display, no pointer.
      let size = CGSize(width: bubble.width, height: bubble.height + headroom)
      frame = CGRect(origin: CGPoint(x: visible.midX - size.width / 2, y: visible.minY + 28), size: size)
      view.pointerX = nil
    }
    view.frame = CGRect(origin: .zero, size: frame.size)
    panel.setFrame(frame, display: true)
  }
}
