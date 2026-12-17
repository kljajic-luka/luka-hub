import SwiftUI
import UIKit

/// The hub's colours for native chrome, matched to the page's tokens (`apps/web/src/styles.css`,
/// dark first): the bar must read as part of the thread, not as a system control on top of it.
enum HubPalette {
  private static func dynamic(dark: (CGFloat, CGFloat, CGFloat), light: (CGFloat, CGFloat, CGFloat)) -> Color {
    Color(uiColor: UIColor { traits in
      let c = traits.userInterfaceStyle == .dark ? dark : light
      return UIColor(red: c.0, green: c.1, blue: c.2, alpha: 1)
    })
  }

  /// `--color-fg`
  static let ink = dynamic(dark: (0.920, 0.920, 0.932), light: (0.102, 0.102, 0.119))
  /// `--color-fg-2`
  static let inkSecondary = dynamic(dark: (0.71, 0.71, 0.732), light: (0.32, 0.32, 0.349))
  /// `--color-fg-3`
  static let inkTertiary = dynamic(dark: (0.593, 0.594, 0.621), light: (0.385, 0.386, 0.416))
  /// `--color-surface-canvas`
  static let canvas = dynamic(dark: (0.076, 0.076, 0.088), light: (0.986, 0.986, 0.992))
  /// `--color-surface-raised`
  static let raised = dynamic(dark: (0.107, 0.107, 0.121), light: (1, 1, 1))
  /// `--color-surface-selected`
  static let selected = dynamic(dark: (0.163, 0.163, 0.182), light: (0.887, 0.888, 0.905))
  /// `--color-accent`
  static let accent = dynamic(dark: (0.405, 0.391, 0.781), light: (0.366, 0.334, 0.777))
  /// `--color-accent-fg`: accent text, readable on the canvas in both themes.
  static let accentInk = dynamic(dark: (0.703, 0.695, 0.987), light: (0.326, 0.286, 0.724))
  /// `--color-accent-tint`: the accent at 16 %, for a selected place.
  static let accentTint = Color(uiColor: UIColor { traits in
    traits.userInterfaceStyle == .dark
      ? UIColor(red: 0.405, green: 0.391, blue: 0.781, alpha: 0.22) : UIColor(red: 0.366, green: 0.334, blue: 0.777, alpha: 0.14)
  })
  /// `--color-danger`
  static let danger = dynamic(dark: (0.913, 0.312, 0.303), light: (0.844, 0.201, 0.217))
  static let hairline = Color(uiColor: UIColor { traits in
    traits.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.10) : UIColor(white: 0, alpha: 0.10)
  })
}

/// One calm row above the keyboard (ADR 0048 F4, Luka's choice): ＋, the text field, mic, send.
/// Model, thinking, agent, mode and the smaller actions live in the ＋ menu.
struct ComposerBar: View {
  @ObservedObject var model: ComposerModel
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

  private static let control: CGFloat = 44
  private static let radius: CGFloat = 22

  @State private var micHelp = false

  var body: some View {
    Group {
      if model.state.editor != nil {
        PhoneWritingLayout(home: model.homeLayout ? 1 : 0) {
          plusMenu
          ComposerTextView(model: model, placeholder: placeholder)
            .frame(minHeight: ComposerTextView.minHeight)
          micButton
          primaryButton
        }
        .padding(7)
        .modifier(BarSurface(shape: RoundedRectangle(cornerRadius: 18, style: .continuous), solid: reduceTransparency))
      } else { legacy }
    }
    .alert("Dictation unavailable", isPresented: $micHelp) {
      Button("OK") {}
    } message: { Text([model.state.editor?.micReason, "You can type your message instead."].compactMap { $0 }.joined(separator: " ")) }
    .padding(.horizontal, model.state.editor == nil ? 12 : 16)
    .padding(.top, 6)
    .padding(.bottom, 8)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("composer-bar")
    .simultaneousGesture(
      DragGesture(minimumDistance: 16).onEnded { drag in
        guard model.textView?.isScrollEnabled != true else { return }
        if drag.translation.height > 36, abs(drag.translation.width) < 60 { model.blur() }
      }
    )
  }

  private var legacy: some View {
    HStack(alignment: .bottom, spacing: 8) {
      plusMenu
      field
    }

  }

  // MARK: ＋

  private var plusMenu: some View {
    Menu {
      if model.state.editor == nil {
        Button { model.insertNewline() } label: { Label("New line", systemImage: "return") }
      }
      ForEach(Array(ComposerLogic.sections(model.state.menu).enumerated()), id: \.offset) { _, section in
        Section {
          ForEach(section) { item in MenuRow(item: item, pick: model.pick) }
        }
      }
    } label: {
      Image(systemName: "plus")
        .font(.system(size: 19, weight: .medium))
        .foregroundStyle(HubPalette.ink)
        .frame(width: Self.control, height: Self.control)
        .modifier(BarSurface(shape: Circle(), solid: reduceTransparency))
    }
    .menuOrder(.fixed)
    .accessibilityLabel(model.state.editor == nil ? "More: model, mode, new line" : "Attachments and writing actions")
    .accessibilityIdentifier("composer-plus")
  }

  // MARK: field, mic, send

  private var field: some View {
    HStack(alignment: .bottom, spacing: 0) {
      ComposerTextView(model: model, placeholder: placeholder)
        .frame(minHeight: ComposerTextView.minHeight)
        .padding(.leading, 16)
      micButton
      primaryButton
        .padding(.trailing, 2)
    }
    .modifier(BarSurface(shape: RoundedRectangle(cornerRadius: Self.radius, style: .continuous), solid: reduceTransparency))
    .contentShape(RoundedRectangle(cornerRadius: Self.radius, style: .continuous))
    .onTapGesture { model.focus() }
  }

  private var placeholder: String {
    model.state.voice == "recording"
      ? "Listening… \(ComposerLogic.elapsed(model.state.voiceElapsed))"
      : model.state.voice == "transcribing" ? "Transcribing…" : model.state.placeholder
  }

  @ViewBuilder private var micButton: some View {
    let voice = model.state.voice
    Button {
      if voice == "off", model.state.editor != nil { micHelp = true }
      else { model.mic() }
    } label: {
      Group {
        switch voice {
        case "recording":
          Image(systemName: "stop.fill")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 30, height: 30)
            .background(HubPalette.danger, in: Circle())
        case "starting", "transcribing":
          ProgressView().controlSize(.small)
        default:
          Image(systemName: "mic")
            .font(.system(size: 18, weight: .regular))
            .foregroundStyle(voice == "off" ? HubPalette.inkTertiary.opacity(0.6) : HubPalette.inkTertiary)
        }
      }
      .frame(width: model.state.editor == nil ? 40 : Self.control, height: Self.control)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled((voice == "off" && model.state.editor == nil) || voice == "starting" || voice == "transcribing")
    .simultaneousGesture(DragGesture(minimumDistance: 0).onChanged { drag in
      if drag.translation == .zero, voice == "idle" { model.micPrepare() }
    })
    .accessibilityLabel(voice == "recording" ? "Stop dictation" : voice == "transcribing" ? "Transcribing" : "Dictate")
    .accessibilityValue(voice == "recording" ? ComposerLogic.elapsed(model.state.voiceElapsed) : "")
    .accessibilityIdentifier("composer-mic")
  }

  @ViewBuilder private var primaryButton: some View {
    let primary = ComposerLogic.primary(text: model.text, state: model.state)
    let active = primary == .send || (primary == .queue && model.state.canSend) || (primary == .stop && model.state.canStop)
    Button {
      switch primary {
      case .send, .queue: model.submit(touch: true)
      case .stop: model.stop()
      case .stopping, .sending, .idle: break
      }
    } label: {
      Group {
        switch primary {
        case .sending, .stopping:
          ProgressView().controlSize(.small)
        case .stop:
          Image(systemName: "stop.fill").font(.system(size: 12, weight: .semibold))
        case .queue:
          Image(systemName: Self.queueSymbol).font(.system(size: 15, weight: .semibold))
        case .send, .idle:
          Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold))
        }
      }
      .foregroundStyle(active ? HubPalette.canvas : HubPalette.inkTertiary)
      .frame(width: 32, height: 32)
      .background(active ? HubPalette.ink : HubPalette.selected, in: Circle())
      .frame(width: model.state.editor == nil ? 40 : Self.control, height: Self.control)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(!active)
    .accessibilityLabel(Self.label(primary))
    .accessibilityIdentifier("composer-send")
  }

  /// A queue glyph when this iOS has it, else the send arrow (the label still says Queue).
  private static let queueSymbol: String =
    UIImage(systemName: "text.line.last.and.arrowtriangle.forward") != nil ? "text.line.last.and.arrowtriangle.forward"
      : UIImage(systemName: "text.badge.plus") != nil ? "text.badge.plus" : "arrow.up"

  private static func label(_ primary: ComposerLogic.Primary) -> String {
    switch primary {
    case .send, .idle: return "Send message"
    case .queue: return "Queue follow-up"
    case .stop: return "Stop generation"
    case .stopping: return "Stopping generation"
    case .sending: return "Sending message"
    }
  }
}

/// Stable subviews matter more than a matching picture: changing Home into a thread must not
/// replace the UITextView that owns the keyboard, selection, marked text or undo history.
private struct PhoneWritingLayout: Layout {
  var home: CGFloat
  var animatableData: CGFloat { get { home } set { home = newValue } }
  private let control: CGFloat = 44
  private func metrics(_ width: CGFloat, _ subviews: Subviews) -> (CGFloat, CGFloat, CGFloat) {
    let narrow = max(1, width - 3 * control - 8)
    let fieldWidth = narrow + (width - narrow) * home
    let fieldHeight = max(control + 10 * home,
                          subviews[1].sizeThatFits(.init(width: fieldWidth, height: nil)).height)
    return (fieldWidth, fieldHeight, fieldHeight + (control + 8) * home)
  }
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 358
    return CGSize(width: width, height: metrics(width, subviews).2)
  }
  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let (w, h, total) = metrics(bounds.width, subviews)
    let row = bounds.minY + total - control
    let button = ProposedViewSize(width: control, height: control)
    subviews[0].place(at: .init(x: bounds.minX, y: row), anchor: .topLeading, proposal: button)
    subviews[1].place(at: .init(x: bounds.minX + (control + 4) * (1 - home), y: bounds.minY),
                      anchor: .topLeading, proposal: .init(width: w, height: h))
    subviews[2].place(at: .init(x: bounds.maxX - 2 * control, y: row), anchor: .topLeading, proposal: button)
    subviews[3].place(at: .init(x: bounds.maxX - control, y: row), anchor: .topLeading, proposal: button)
  }
}

/// Glass on iOS 26; a solid raised card with a hairline under Reduce Transparency (ADR 0048 E2).
struct BarSurface<S: Shape>: ViewModifier {
  let shape: S
  let solid: Bool

  func body(content: Content) -> some View {
    if solid {
      content
        .background(HubPalette.raised, in: shape)
        .overlay(shape.stroke(HubPalette.hairline, lineWidth: 1))
    } else {
      content.glassEffect(.regular, in: shape)
    }
  }
}

/// One row of the ＋ menu; a row with children opens a submenu with the current pick ticked.
private struct MenuRow: View {
  let item: ComposerLogic.MenuItem
  let pick: (String) -> Void

  var body: some View {
    if item.children.isEmpty {
      Button(role: item.destructive ? .destructive : nil) {
        pick(item.id)
      } label: {
        label
      }
      .disabled(item.disabled)
    } else {
      Menu {
        ForEach(item.children) { child in
          Button {
            pick(child.id)
          } label: {
            if child.checked {
              Label(child.title, systemImage: "checkmark")
            } else {
              Text(child.title)
            }
            if let subtitle = child.subtitle { Text(subtitle) }
          }
          .disabled(child.disabled)
        }
      } label: {
        label
      }
      .disabled(item.disabled)
    }
  }

  @ViewBuilder private var label: some View {
    if let symbol = item.symbol, UIImage(systemName: symbol) != nil {
      Label(item.title, systemImage: symbol)
    } else {
      Text(item.title)
    }
    if let subtitle = item.subtitle { Text(subtitle) }
  }
}
