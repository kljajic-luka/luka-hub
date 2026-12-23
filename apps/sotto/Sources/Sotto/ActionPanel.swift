import Cocoa
import SottoCore
import SwiftUI

/// The card's colours, the same as the rewrite cards use (design handoff, frames 09 to 15).
private enum Tone {
  static let fill = Color(red: 0x23 / 255, green: 0x24 / 255, blue: 0x28 / 255)
  static let edge = Color(red: 0x48 / 255, green: 0x49 / 255, blue: 0x4d / 255)
  static let lilac = Color(red: 0xb3 / 255, green: 0xb1 / 255, blue: 0xfc / 255)
  static let amber = Color(red: 0xfd / 255, green: 0xbe / 255, blue: 0x45 / 255)
  static let text = Color(red: 0xf1 / 255, green: 0xf0 / 255, blue: 0xf5 / 255)
  static let muted = Color(red: 0xab / 255, green: 0xa9 / 255, blue: 0xb5 / 255)
  static let row = Color(red: 0xc9 / 255, green: 0xc7 / 255, blue: 0xd1 / 255)
  static let tint = Color(red: 0x32 / 255, green: 0x31 / 255, blue: 0x4a / 255)
  static let onTint = Color(red: 0xe1 / 255, green: 0xdd / 255, blue: 0xff / 255)
  static let line = Color.white.opacity(0.094)
  static let quiet = Color.white.opacity(0.035)
}

/// The action cards on screen, and what a click on them asks for.
final class ActionStackModel: ObservableObject {
  @Published var cards: [ActionCard] = []
  @Published var now: TimeInterval = 0
  /// The key's name, for the card's last line.
  @Published var key = ""
  /// The card Shift plus the key is about, and the one Esc would drop.
  @Published var keyCard: Int?
  @Published var escapeCard: Int?

  /// The connector cards, and which of them the key and Esc are about.
  @Published var runs: [ConnectorCard] = []
  @Published var runKey: Int?
  @Published var runEscape: Int?
  /// How tall the call on one card may be before it scrolls inside the card, so the title
  /// above it and the key's line below it never leave the display.
  @Published var room: CGFloat = 520

  var press: (Int) -> Void = { _ in }
  var drop: (Int) -> Void = { _ in }
  var pick: (Int, AgentProject) -> Void = { _, _ in }
  var pressRun: (Int) -> Void = { _ in }
  var dropRun: (Int) -> Void = { _ in }
}

private struct ActionButton: ButtonStyle {
  var strong = false

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: strong ? 11 : 12, weight: .medium))
      .foregroundStyle(strong ? Tone.onTint : Tone.lilac)
      .padding(.horizontal, 6)
      .padding(.vertical, 3)
      .background(RoundedRectangle(cornerRadius: 6).fill(strong ? Tone.tint : Tone.quiet))
      .overlay(RoundedRectangle(cornerRadius: 6).stroke(Tone.line, lineWidth: 1))
      .opacity(configuration.isPressed ? 0.7 : 1)
      .contentShape(Rectangle())
  }
}

/// One card: what will start, where, under which name. Everything the session is told is on
/// it, so the press is a yes to exactly this.
private struct ActionCardView: View {
  let card: ActionCard
  let face: ActionFace
  @ObservedObject var model: ActionStackModel
  @Environment(\.colorSchemeContrast) private var contrast

  private var accent: Color { face.attention ? Tone.amber : Tone.lilac }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      header
      if let hint = face.hint {
        Text(hint).font(.system(size: 11)).foregroundStyle(Tone.amber).fixedSize(horizontal: false, vertical: true).padding(.top, 3)
      }
      Text(card.task)
        .font(.system(size: 12))
        .foregroundStyle(Tone.text)
        .lineSpacing(2.5)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, 8)
        .accessibilityLabel("The task: \(card.task)")
      if !card.rest.isEmpty {
        Text(card.rest)
          .font(.system(size: 11))
          .foregroundStyle(Tone.row)
          .lineSpacing(2)
          .fixedSize(horizontal: false, vertical: true)
          .padding(.bottom, 8)
          .accessibilityLabel("Sent with it: \(card.rest)")
      }
      Text("Sotto adds: \(AgentAsks.rules)")
        .font(.system(size: 10.5))
        .foregroundStyle(Tone.muted)
        .lineSpacing(1.5)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.bottom, 7)
      if card.state == .asking {
        choices
      } else {
        fact("folder", face.folder ?? "No project", note: face.folderNote)
      }
      fact("terminal", card.name, note: "in its own worktree")
      if let left = face.undoLeft {
        GeometryReader { space in
          Capsule().fill(Tone.lilac).frame(width: max(0, space.size.width * left), height: 2)
        }
        .frame(height: 2)
        .padding(.top, 7)
        .accessibilityHidden(true)
      }
      footer.padding(.top, 6)
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .frame(width: ActionPanel.cardWidth, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: 12).fill(Tone.fill))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(contrast == .increased ? Color.white : face.attention ? Tone.amber : Tone.edge, lineWidth: contrast == .increased ? 1.5 : 1))
    .accessibilityElement(children: .contain)
  }

  private var header: some View {
    HStack(spacing: 6) {
      Image(systemName: face.attention ? "exclamationmark.triangle" : face.busy ? "arrow.up.right" : "play.circle")
        .font(.system(size: 12, weight: .medium)).foregroundStyle(accent).frame(width: 16, height: 16).accessibilityHidden(true)
      Text(face.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(accent).lineLimit(1)
      Spacer(minLength: 4)
      if !face.busy {
        Button {
          model.drop(card.id)
        } label: {
          Image(systemName: "xmark").font(.system(size: 10, weight: .medium)).foregroundStyle(Tone.muted).frame(width: 21, height: 21).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Drop card")
      }
    }
    .frame(minHeight: 21)
  }

  private func fact(_ symbol: String, _ text: String, note: String?) -> some View {
    VStack(spacing: 0) {
      Tone.line.frame(height: 1)
      HStack(alignment: .firstTextBaseline, spacing: 5) {
        Image(systemName: symbol).font(.system(size: 10)).foregroundStyle(Tone.row).frame(width: 13)
        Text(text).foregroundStyle(Tone.text).lineLimit(1).truncationMode(.middle)
        Spacer(minLength: 8)
        if let note { Text(note).foregroundStyle(Tone.muted).lineLimit(1) }
      }
      .font(.system(size: 11))
      .padding(.vertical, 5)
    }
  }

  /// No folder was clear: the ones he picked in the menu, to choose from.
  private var choices: some View {
    VStack(alignment: .leading, spacing: 4) {
      Tone.line.frame(height: 1)
      ForEach(card.choices.prefix(6), id: \.path) { project in
        Button {
          model.pick(card.id, project)
        } label: {
          HStack(spacing: 5) {
            Image(systemName: "folder").font(.system(size: 10))
            Text(project.name).lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 0)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(ActionButton())
        .accessibilityLabel("Start it in \(project.name)")
      }
    }
    .padding(.bottom, 5)
  }

  private var footer: some View {
    HStack(spacing: 6) {
      if let keys = face.keys {
        Text(keys).font(.system(size: 11)).foregroundStyle(Tone.muted).lineLimit(1)
      }
      Spacer(minLength: 4)
      if face.canPress {
        Button(face.undoLeft != nil ? "Start now" : card.state == .waiting ? "Start" : "Try again") { model.press(card.id) }
          .buttonStyle(ActionButton(strong: true))
          .accessibilityLabel("Start the session")
      }
    }
    .frame(minHeight: 19)
  }
}

/// One connector card: what he asked, what the run read, and, when a call waits, the call
/// itself line by line. The whole text of a mail is on it, so the press is a yes to exactly this.
private struct ConnectorCardView: View {
  let card: ConnectorCard
  let face: ConnectorFace
  @ObservedObject var model: ActionStackModel
  @Environment(\.colorSchemeContrast) private var contrast

  private var accent: Color { face.attention ? Tone.amber : Tone.lilac }

  private var symbol: String {
    if face.attention { return "exclamationmark.triangle" }
    switch card.state {
    case .held(let sheet): return sheet.kind == .event ? "calendar.badge.plus" : sheet.kind == .draft ? "square.and.pencil" : "paperplane"
    case .doing: return "arrow.up.right"
    case .answer: return "text.bubble"
    default: return card.ask.topic == .calendar ? "calendar" : card.ask.topic == .files ? "doc.text.magnifyingglass" : "envelope"
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      header
      if let hint = face.hint {
        Text(hint).font(.system(size: 11)).foregroundStyle(Tone.amber).fixedSize(horizontal: false, vertical: true).padding(.top, 3)
      }
      Text(face.said)
        .font(.system(size: 11))
        .foregroundStyle(Tone.row)
        .lineSpacing(2)
        .lineLimit(4)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, 6)
        .padding(.bottom, 7)
        .accessibilityLabel("You said: \(face.said)")
      // The call itself. When it is taller than the display has room for, it scrolls here,
      // between the title and the key's line, and nothing of it is cut.
      ViewThatFits(in: .vertical) {
        call
        ScrollView(.vertical) { call }.scrollIndicators(.visible)
      }
      .frame(maxHeight: model.room)
      if let left = face.undoLeft {
        GeometryReader { space in
          Capsule().fill(Tone.lilac).frame(width: max(0, space.size.width * left), height: 2)
        }
        .frame(height: 2)
        .padding(.top, 7)
        .accessibilityHidden(true)
      }
      footer.padding(.top, 6)
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .frame(width: ActionPanel.cardWidth, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: 12).fill(Tone.fill))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(contrast == .increased ? Color.white : face.attention ? Tone.amber : Tone.edge, lineWidth: contrast == .increased ? 1.5 : 1))
    .accessibilityElement(children: .contain)
  }

  private var call: some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(face.lines.enumerated()), id: \.offset) { _, line in row(line) }
      if let body = face.body, !body.isEmpty { text(body) }
      ForEach(face.notes, id: \.self) { note in
        Text(note).font(.system(size: 10.5)).foregroundStyle(Tone.muted).fixedSize(horizontal: false, vertical: true).padding(.top, 5)
      }
      if let reads = face.reads {
        Text(reads).font(.system(size: 10.5)).foregroundStyle(Tone.muted).lineLimit(2).padding(.top, 5)
      }
      if let refused = face.refused {
        Text(refused).font(.system(size: 10.5)).foregroundStyle(Tone.amber).fixedSize(horizontal: false, vertical: true).padding(.top, 5)
      }
    }
  }

  private var header: some View {
    HStack(spacing: 6) {
      Image(systemName: symbol).font(.system(size: 12, weight: .medium)).foregroundStyle(accent).frame(width: 16, height: 16).accessibilityHidden(true)
      Text(face.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(accent).lineLimit(1)
      Spacer(minLength: 4)
      if case .doing = card.state {
        EmptyView()
      } else {
        Button {
          model.dropRun(card.id)
        } label: {
          Image(systemName: "xmark").font(.system(size: 10, weight: .medium)).foregroundStyle(Tone.muted).frame(width: 21, height: 21).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Drop card")
      }
    }
    .frame(minHeight: 21)
  }

  /// One line of the call: its label, and its value in full, wrapped and never cut.
  private func row(_ line: SheetLine) -> some View {
    VStack(spacing: 0) {
      Tone.line.frame(height: 1)
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(line.label).foregroundStyle(line.amber ? Tone.amber : Tone.muted).frame(width: 52, alignment: .leading)
        Text(line.value).foregroundStyle(line.amber ? Tone.amber : Tone.text).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
        Spacer(minLength: 0)
      }
      .font(.system(size: 11))
      .padding(.vertical, 5)
      .accessibilityElement(children: .combine)
    }
  }

  /// The mail's whole text, or the answer. A long one scrolls inside the card: all of it is
  /// there to read before the press.
  private func text(_ words: String) -> some View {
    let label = Text(words).font(.system(size: 12)).foregroundStyle(Tone.text).lineSpacing(2.5).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(8)
    return ViewThatFits(in: .vertical) {
      label
      ScrollView(.vertical) { label }.scrollIndicators(.visible)
    }
    .frame(maxHeight: 260)
    .background(RoundedRectangle(cornerRadius: 7).fill(Tone.quiet))
    .overlay(RoundedRectangle(cornerRadius: 7).stroke(Tone.line, lineWidth: 1))
    .padding(.top, 2)
  }

  private var footer: some View {
    HStack(spacing: 6) {
      if face.busy { ProgressView().controlSize(.mini).scaleEffect(0.8).frame(width: 12, height: 12) }
      if let keys = face.keys {
        Text(keys).font(.system(size: 11)).foregroundStyle(Tone.muted).lineLimit(1).minimumScaleFactor(0.85)
      }
      Spacer(minLength: 4)
      if let button = face.button {
        Button(button) { model.pressRun(card.id) }
          .buttonStyle(ActionButton(strong: true))
      }
    }
    .frame(minHeight: 19)
  }
}

struct ActionStackView: View {
  @ObservedObject var model: ActionStackModel

  var body: some View {
    VStack(spacing: 5) {
      ForEach(model.runs) { card in
        ConnectorCardView(card: card, face: ConnectorFace(card, at: model.now, key: model.key, keyed: model.runKey == card.id, escapes: model.runEscape == card.id), model: model)
      }
      ForEach(model.cards) { card in
        ActionCardView(card: card, face: ActionFace(card, at: model.now, key: model.key, home: NSHomeDirectory(), keyed: model.keyCard == card.id, escapes: model.escapeCard == card.id), model: model)
      }
    }
    .padding(2)
    .frame(width: ActionPanel.cardWidth + 4)
  }
}

/// A view that takes the first click, so a button works although the panel is never the key window.
private final class FirstClickHost<Content: View>: NSHostingView<Content> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

private final class StillPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

/// The action cards, under the rewrite cards at the edge of the display. The panel takes
/// clicks and never the keyboard, so the cursor stays where it is.
final class ActionPanel {
  static let cardWidth: CGFloat = 306

  let model = ActionStackModel()
  private let panel: StillPanel
  private let host: NSView

  init() {
    panel = StillPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.level = .statusBar
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.becomesKeyOnlyIfNeeded = true
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    host = FirstClickHost(rootView: ActionStackView(model: model))
    panel.contentView = host
  }

  /// The room for the call on one card: the display's height shared by the cards, less a
  /// card's title, what he said and its last line.
  static func room(display: CGFloat, cards: Int) -> CGFloat {
    max(120, (display - 40) / CGFloat(max(1, cards)) - 150)
  }

  /// Shows these cards. `above` is the frame of the rewrite cards when they show: these go under them.
  func show(
    _ cards: [ActionCard], runs: [ConnectorCard] = [], now: TimeInterval, key: String, keyCard: Int?, escapeCard: Int?, runKey: Int? = nil, runEscape: Int? = nil, above: CGRect?
  ) {
    model.now = now
    model.key = key
    model.keyCard = keyCard
    model.escapeCard = escapeCard
    model.runKey = runKey
    model.runEscape = runEscape
    model.cards = cards
    model.runs = runs
    guard !cards.isEmpty || !runs.isEmpty else {
      if panel.isVisible { panel.orderOut(nil) }
      return
    }
    let screen = above.flatMap { frame in NSScreen.screens.first { $0.frame.intersects(frame) } } ?? NSScreen.main
    let visible = screen?.visibleFrame ?? .zero
    model.room = Self.room(display: visible.height, cards: cards.count + runs.count)
    host.layoutSubtreeIfNeeded()
    let size = host.fittingSize
    let frame: CGRect
    if let above {
      frame = CGRect(x: above.minX, y: max(visible.minY + 8, above.minY - 5 - size.height), width: size.width, height: size.height)
    } else {
      frame = CGRect(x: visible.maxX - size.width - 9, y: visible.maxY - 8 - size.height, width: size.width, height: size.height)
    }
    panel.setFrame(frame, display: true)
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

  /// The cards as they are drawn right now, as a PNG. For the self-test.
  func snapshot() -> Data? {
    guard panel.isVisible, host.bounds.width > 0, let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return nil }
    host.cacheDisplay(in: host.bounds, to: rep)
    return rep.representation(using: .png, properties: [:])
  }
}
