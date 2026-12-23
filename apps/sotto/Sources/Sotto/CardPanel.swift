import Cocoa
import SottoCore
import SwiftUI

/// The hub's dark palette, as the approved card uses it (design handoff, frames 09 to 15).
private enum Ink {
  static let fill = Color(red: 0x23 / 255, green: 0x24 / 255, blue: 0x28 / 255)
  static let edge = Color(red: 0x48 / 255, green: 0x49 / 255, blue: 0x4d / 255)
  static let lilac = Color(red: 0xb3 / 255, green: 0xb1 / 255, blue: 0xfc / 255)
  static let amber = Color(red: 0xfd / 255, green: 0xbe / 255, blue: 0x45 / 255)
  static let text = Color(red: 0xf1 / 255, green: 0xf0 / 255, blue: 0xf5 / 255)
  static let muted = Color(red: 0xab / 255, green: 0xa9 / 255, blue: 0xb5 / 255)
  static let row = Color(red: 0xc9 / 255, green: 0xc7 / 255, blue: 0xd1 / 255)
  static let tint = Color(red: 0x32 / 255, green: 0x31 / 255, blue: 0x4a / 255)
  static let onTint = Color(red: 0xe1 / 255, green: 0xdd / 255, blue: 0xff / 255)
  static let rewrite = Color(red: 0xd8 / 255, green: 0xd4 / 255, blue: 0xe5 / 255)
  static let line = Color.white.opacity(0.094)
  static let quiet = Color.white.opacity(0.035)
  static let tile = Color(red: 0xf1 / 255, green: 0xe4 / 255, blue: 0xd6 / 255)
}

/// What the cards on screen are, and what a click on them asks for.
final class CardStackModel: ObservableObject {
  @Published var cards: [Card] = []
  /// The app's clock, so a face is the same in a test, a preview and on screen.
  @Published var now: TimeInterval = 0
  /// A take is being recorded: the mascot is at the cursor, so the cards show an icon instead.
  @Published var recording = false
  /// The card that Shift plus the key is about. Nil also while an action card has the key.
  @Published var keyCard: Int?
  /// The card whose Copy was just pressed.
  @Published var copied: Int?

  var keepLocal: (Int) -> Void = { _ in }
  var drop: (Int) -> Void = { _ in }
  var toggleOpen: (Int) -> Void = { _ in }
  var toggleOriginal: (Int) -> Void = { _ in }
  var toggleExtra: (Int, Int) -> Void = { _, _ in }
  var insert: (Int) -> Void = { _ in }
  var undo: (Int) -> Void = { _ in }
  var copy: (Int) -> Void = { _ in }
}

private struct SmallButton: ButtonStyle {
  var strong = false

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: strong ? 11 : 12, weight: .medium))
      .foregroundStyle(strong ? Ink.onTint : Ink.lilac)
      .padding(.horizontal, 6)
      .padding(.vertical, 3)
      .background(RoundedRectangle(cornerRadius: 6).fill(strong ? Ink.tint : Ink.quiet))
      .overlay(RoundedRectangle(cornerRadius: 6).stroke(Ink.line, lineWidth: 1))
      .opacity(configuration.isPressed ? 0.7 : 1)
      .contentShape(Rectangle())
  }
}

private struct CardView: View {
  let card: Card
  let face: CardFace
  let front: Bool
  /// Shift plus the key is about this card. Of all cards on screen, the action cards included,
  /// only one says so.
  let keyed: Bool
  @ObservedObject var model: CardStackModel
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.colorSchemeContrast) private var contrast

  private var accent: Color { face.attention ? Ink.amber : Ink.lilac }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      header
      if let screen = card.screen {
        Text(screen.selectedText != nil ? "With the selected text" : screen.visibleText != nil ? "With visible text" : "No screen text available")
          .font(.system(size: 11)).foregroundStyle(Ink.row).padding(.vertical, 3)
      }
      if card.open {
        if !card.text.isEmpty {
          Text(card.text)
            .font(.system(size: 12))
            .foregroundStyle(Ink.text)
            .lineSpacing(2.5)
            .lineLimit(6)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, 8)
            .accessibilityLabel("Your words: \(card.text)")
        }
        ForEach(Array(face.rows.enumerated()), id: \.offset) { _, row in
          VStack(spacing: 0) {
            Ink.line.frame(height: 1)
            HStack(alignment: .firstTextBaseline, spacing: 5) {
              Text(row.said).foregroundStyle(Ink.row).lineLimit(2)
              Spacer(minLength: 8)
              Text(row.status).foregroundStyle(row.warn ? Ink.amber : Ink.lilac).lineLimit(1)
            }
            .font(.system(size: 11))
            .padding(.vertical, 5)
          }
        }
        if card.isSettled {
          found
          result
        }
      }
      footer.padding(.top, card.open ? 6 : 2)
    }
    .padding(.horizontal, card.open ? 10 : 9)
    .padding(.vertical, card.open ? 8 : 6)
    .frame(width: CardPanel.cardWidth, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: 12).fill(Ink.fill))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(contrast == .increased ? Color.white : face.attention ? Ink.amber : Ink.edge, lineWidth: contrast == .increased ? 1.5 : 1))
    .accessibilityElement(children: .contain)
  }

  private var header: some View {
    HStack(spacing: 5) {
      Button {
        model.toggleOpen(card.id)
      } label: {
        HStack(spacing: 6) {
          mark
          Text(face.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(accent).lineLimit(1)
          Image(systemName: card.open ? "chevron.down" : "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(accent)
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("\(face.title). \(card.open ? "Collapse" : "Expand") card")
      Spacer(minLength: 4)
      Button {
        model.drop(card.id)
      } label: {
        Image(systemName: "xmark").font(.system(size: 10, weight: .medium)).foregroundStyle(Ink.muted).frame(width: 21, height: 21).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Drop card")
    }
    .frame(minHeight: 21)
  }

  /// The mascot on the front card while no take is recording, else a plain icon.
  @ViewBuilder private var mark: some View {
    if front, !model.recording, let image = Pose(rawValue: face.pose)?.image {
      Image(nsImage: image)
        .resizable()
        .interpolation(.high)
        .frame(width: 29, height: 29)
        .background(RoundedRectangle(cornerRadius: 6).fill(Ink.tile))
        .accessibilityHidden(true)
    } else {
      Image(systemName: icon).font(.system(size: 12, weight: .medium)).foregroundStyle(accent).frame(width: 16, height: 16).accessibilityHidden(true)
    }
  }

  private var icon: String {
    switch card.state {
    case .heard: return "waveform"
    case .working: return "arrow.up.right"
    case .landed: return "checkmark"
    case .ready: return face.attention ? "exclamationmark.triangle" : "checkmark"
    case .failed, .nowhere: return "exclamationmark.triangle"
    }
  }

  /// What a look-up or research found: folded to a title and the number of sources, open as
  /// the block that will land. Under them, how many links the source guard took out.
  @ViewBuilder private var found: some View {
    ForEach(face.blocks, id: \.direction) { block in
      VStack(alignment: .leading, spacing: 0) {
        Button {
          model.toggleExtra(card.id, block.direction)
        } label: {
          HStack(spacing: 4) {
            Image(systemName: block.open ? "chevron.down" : "chevron.right").font(.system(size: 8, weight: .semibold))
            Text(block.line).font(.system(size: 11, weight: .semibold)).lineLimit(1)
            Spacer(minLength: 0)
          }
          .foregroundStyle(Ink.lilac)
          .padding(.vertical, 3)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(block.line). \(block.open ? "Hide" : "Show")")
        if block.open {
          Text(block.text)
            .font(.system(size: 12))
            .foregroundStyle(Ink.rewrite)
            .lineSpacing(2.5)
            .lineLimit(14)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, 5)
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .leading) { Ink.lilac.frame(width: 2) }
            .padding(.bottom, 2)
        }
      }
    }
    if let removed = face.removed {
      HStack(spacing: 6) {
        Image(systemName: "link").font(.system(size: 10))
        Text(removed).lineLimit(2)
        Spacer(minLength: 4)
      }
      .font(.system(size: 11))
      .foregroundStyle(Ink.muted)
      .padding(.horizontal, 7)
      .padding(.vertical, 4)
      .overlay(RoundedRectangle(cornerRadius: 6).stroke(Ink.line, lineWidth: 1))
      .padding(.top, 3)
      .accessibilityLabel(removed)
    }
  }

  /// The second version, the chip for what it lost, and the way back to his own words.
  @ViewBuilder private var result: some View {
    if card.hasRewrite, let rewrite = card.rewrite {
      Text(rewrite)
        .font(.system(size: 12))
        .foregroundStyle(Ink.rewrite)
        .lineSpacing(2.5)
        .lineLimit(9)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, 5)
        .padding(.horizontal, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .leading) { Ink.lilac.frame(width: 2) }
        .opacity(card.useOriginal ? 0.45 : 1)
        .padding(.top, 3)
        .accessibilityLabel("Rewrite: \(rewrite)")
      if card.lostCount > 0 {
        HStack(spacing: 6) {
          Image(systemName: "exclamationmark.triangle").font(.system(size: 10))
          Text(lossLine).lineLimit(2)
          Spacer(minLength: 4)
        }
        .font(.system(size: 11))
        .foregroundStyle(card.useOriginal ? Ink.muted : Ink.amber)
        .padding(.horizontal, 7)
        .padding(.vertical, 4)
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(card.useOriginal ? Ink.line : Ink.amber.opacity(0.7), lineWidth: 1))
        .padding(.top, 6)
      }
      if card.state != .landed, !card.moving {
        originalButton
      }
    }
  }

  private var originalButton: some View {
    Button(card.useOriginal ? "Use rewrite" : card.lostCount > 0 ? "Restore original" : "Use original") {
      model.toggleOriginal(card.id)
    }
    .buttonStyle(SmallButton())
    .padding(.top, 6)
  }

  /// "Rewrite lost 2: 1500, not". The words are his own, read from this Mac.
  private var lossLine: String {
    var named = card.losses.map { $0.kind == .shortened ? "much shorter" : $0.what }.filter { !$0.isEmpty }
    if card.hiddenLost > 0 { named.append(card.hiddenLost == 1 ? "a hidden value" : "\(card.hiddenLost) hidden values") }
    let shown = named.prefix(3).joined(separator: ", ") + (named.count > 3 ? ", …" : "")
    return card.useOriginal ? "Original restored" : "Rewrite lost \(card.lostCount): \(shown)"
  }

  @ViewBuilder private var footer: some View {
    switch face.footer {
    case .undo(let left):
      VStack(spacing: 7) {
        HStack(spacing: 5) {
          Image(systemName: "display").font(.system(size: 10))
          Text("On this Mac")
          Spacer()
          Button("Esc · Keep local") { model.keepLocal(card.id) }.buttonStyle(SmallButton(strong: true))
        }
        if !reduceMotion {
          GeometryReader { box in
            ZStack(alignment: .leading) {
              Ink.line
              Ink.lilac.frame(width: box.size.width * left)
            }
          }
          .frame(height: 2)
          .accessibilityHidden(true)
        }
      }
      .font(.system(size: 11))
      .foregroundStyle(Ink.row)
    case .sent:
      line("arrow.up.right", "Text sent to Claude")
    case .insert(let from):
      HStack(spacing: 5) {
        Image(systemName: from == "Claude" ? "arrow.up.right" : "display").font(.system(size: 10))
        Text(from)
        Spacer()
        press("Insert") { model.insert(card.id) }
      }
      .font(.system(size: 11))
      .foregroundStyle(Ink.row)
    case .landed(let from, let undo):
      HStack(spacing: 5) {
        Image(systemName: from == "Claude" ? "arrow.up.right" : "display").font(.system(size: 10))
        Text(from)
        Spacer()
        if undo { press("Undo") { model.undo(card.id) } }
      }
      .font(.system(size: 11))
      .foregroundStyle(Ink.row)
    case .kept:
      line("display", "Text kept")
    case .copy:
      HStack(spacing: 5) {
        Text("Text kept")
        Spacer()
        Button(model.copied == card.id ? "Copied" : "Copy") { model.copy(card.id) }.buttonStyle(SmallButton(strong: true))
      }
      .font(.system(size: 11))
      .foregroundStyle(Ink.row)
    }
  }

  /// A button that the key also presses, when the key is about this card.
  private func press(_ title: String, _ action: @escaping () -> Void) -> some View {
    Button(keyed ? "⇧ \(Settings.key.symbol) \(title)" : title, action: action)
      .buttonStyle(SmallButton(strong: true))
      .accessibilityLabel(keyed ? "\(title). Shift plus \(Settings.key.label)." : title)
  }

  private func line(_ symbol: String, _ text: String) -> some View {
    HStack(spacing: 5) {
      Image(systemName: symbol).font(.system(size: 10))
      Text(text)
      Spacer()
    }
    .font(.system(size: 11))
    .foregroundStyle(Ink.row)
  }
}

struct CardStackView: View {
  @ObservedObject var model: CardStackModel

  var body: some View {
    VStack(spacing: 5) {
      ForEach(Array(model.cards.enumerated()), id: \.element.id) { index, card in
        CardView(card: card, face: CardFace(card, at: model.now), front: index == 0, keyed: card.id == model.keyCard, model: model)
      }
    }
    .padding(2)
    .frame(width: CardPanel.cardWidth + 4)
  }
}

/// A view that takes the first click, so a button works although the panel is never the key window.
private final class ClickThroughHost<Content: View>: NSHostingView<Content> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

private final class QuietPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

/// The cards, at the edge of the display that has the focus. The panel takes clicks and never
/// the keyboard, and it moves to the other side when the cursor is under it.
final class CardPanel {
  static let cardWidth: CGFloat = 306

  let model = CardStackModel()
  private let panel: QuietPanel
  private let host: NSView
  private var onLeft = false

  init() {
    panel = QuietPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.level = .statusBar
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.becomesKeyOnlyIfNeeded = true
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    host = ClickThroughHost(rootView: CardStackView(model: model))
    panel.contentView = host
  }

  /// Shows these cards. `caret` is where the text is being written, so the cards stay off it.
  func show(_ cards: [Card], keyCard: Int?, now: TimeInterval, recording: Bool, caret: CGRect?, screen: NSScreen?) {
    model.now = now
    model.recording = recording
    model.cards = cards
    model.keyCard = keyCard
    guard !cards.isEmpty else {
      if panel.isVisible { panel.orderOut(nil) }
      return
    }
    host.layoutSubtreeIfNeeded()
    let size = host.fittingSize
    let visible = (screen ?? NSScreen.main)?.visibleFrame ?? .zero
    func frame(left: Bool) -> CGRect {
      CGRect(x: left ? visible.minX + 9 : visible.maxX - size.width - 9, y: visible.maxY - 8 - size.height, width: size.width, height: size.height)
    }
    // Never over the text being written: when the cursor is under the cards, they change sides.
    if let caret {
      let guarded = caret.insetBy(dx: -60, dy: -30)
      if frame(left: onLeft).intersects(guarded), !frame(left: !onLeft).intersects(guarded) { onLeft.toggle() }
    }
    panel.setFrame(frame(left: onLeft), display: true)
    if !panel.isVisible {
      panel.alphaValue = 0
      panel.orderFrontRegardless()
      NSAnimationContext.runAnimationGroup { context in
        context.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0.1 : 0.3
        context.timingFunction = CAMediaTimingFunction(controlPoints: 0.23, 1, 0.32, 1)
        panel.animator().alphaValue = 1
      }
    }
  }

  var isVisible: Bool { panel.isVisible }
  var frame: CGRect { panel.frame }

  /// The cards as they are drawn right now, as a PNG. For the self-test.
  func snapshot() -> Data? {
    guard panel.isVisible, host.bounds.width > 0, let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return nil }
    host.cacheDisplay(in: host.bounds, to: rep)
    return rep.representation(using: .png, properties: [:])
  }

  /// Only the clock moved: the faces change, the frame may too (a card got small).
  func refresh(now: TimeInterval) {
    model.now = now
  }
}

/// A short dark line at the top left of the display: "Card dropped · In Recent".
final class NoticePanel {
  private let panel: NSPanel
  private var hideWork: DispatchWorkItem?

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
  }

  func show(_ text: String, on screen: NSScreen?) {
    hideWork?.cancel()
    let view = NSHostingView(
      rootView: HStack(spacing: 8) {
        Image(systemName: "tray.and.arrow.down").font(.system(size: 11)).foregroundStyle(Ink.lilac)
        Text(text).font(.system(size: 12, weight: .medium)).foregroundStyle(Ink.text)
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 7)
      .background(RoundedRectangle(cornerRadius: 8).fill(Ink.fill))
      .overlay(RoundedRectangle(cornerRadius: 8).stroke(Ink.edge, lineWidth: 1))
      .padding(2))
    panel.contentView = view
    let size = view.fittingSize
    let visible = (screen ?? NSScreen.main)?.visibleFrame ?? .zero
    panel.setFrame(CGRect(x: visible.minX + 12, y: visible.maxY - 11 - size.height, width: size.width, height: size.height), display: true)
    panel.alphaValue = 1
    panel.orderFrontRegardless()
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      NSAnimationContext.runAnimationGroup({ context in
        context.duration = 0.18
        self.panel.animator().alphaValue = 0
      }, completionHandler: { self.panel.orderOut(nil) })
    }
    hideWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.6, execute: work)
  }
}
