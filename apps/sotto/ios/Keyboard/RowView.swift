import SottoCore
import SwiftUI
import UIKit

/// The row: the key that changes keyboards where iOS asks for one, the pill, delete, return.
/// System colours, and the pill is the only accent.
struct RowView: View {
  @ObservedObject var model: KeyboardModel
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  static let key: CGFloat = 46
  private static let gap: CGFloat = 6
  /// The text grows with his text size, as far as one line of the row can.
  private static let sizes = DynamicTypeSize.xSmall...DynamicTypeSize.xxLarge
  private static var lineHeight: CGFloat { min(38, UIFontMetrics(forTextStyle: .footnote).scaledValue(for: 26)) }

  static func height(line: Bool) -> CGFloat { gap * 2 + key + (line ? lineHeight : 0) }

  private var canCancel: Bool { model.face == .listening(handsFree: true) || model.face == .replace }

  var body: some View {
    VStack(spacing: 0) {
      if let line = model.line {
        Text(line.text)
          .font(.footnote)
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .minimumScaleFactor(0.7)
          .padding(.horizontal, 12)
          .frame(maxWidth: .infinity)
          .frame(height: Self.lineHeight, alignment: .bottom)
          .accessibilityIdentifier("sotto.line")
      }
      HStack(spacing: Self.gap) {
        if canCancel {
          Button(action: model.cancel) { KeyFace(symbol: "xmark") }
            .buttonStyle(KeyStyle())
            .frame(width: Self.key)
            .accessibilityLabel("Cancel")
        } else if model.showsSwitchKey {
          SwitchKey(model: model)
            .frame(width: Self.key)
        }
        pill
        DeleteKey(model: model)
          .frame(width: 52)
        Button(action: model.pressReturn) { KeyFace(symbol: model.returnTitle == nil ? "return" : nil, title: model.returnTitle) }
          .buttonStyle(KeyStyle())
          .frame(width: model.returnTitle == nil ? 64 : 82)
          .disabled(!model.returnEnabled)
          .accessibilityLabel(model.returnTitle ?? "Return")
      }
      .frame(height: Self.key)
      .padding(.vertical, Self.gap)
    }
    .padding(.horizontal, Self.gap)
    .frame(maxHeight: .infinity, alignment: .bottom)
    .dynamicTypeSize(Self.sizes)
    .animation(reduceMotion ? nil : .snappy(duration: 0.22), value: canCancel)
  }

  @ViewBuilder private var pill: some View {
    if model.face.opensApp {
      Link(destination: URL(string: model.face == .needsApp ? "sottophone://hold" : "sottophone://setup")!) { PillFace(face: model.face, levels: model.levels) }
        .accessibilityLabel(model.face.title)
        .accessibilityHint(model.line?.text ?? "Opens Sotto. Then come back here.")
    } else if model.face == .replace {
      Button(action: model.replace) { PillFace(face: model.face, levels: model.levels) }
        .buttonStyle(.plain)
    } else {
      PillFace(face: model.face, levels: model.levels)
        .overlay { PillTouch(model: model).accessibilityHidden(true) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityHint(hint)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { model.activate() }
        .accessibilityIdentifier("sotto.pill")
    }
  }

  private var spoken: String {
    switch model.face {
    case .ready: "Talk"
    case .listening: "Listening"
    default: model.face.title
    }
  }

  private var hint: String {
    switch model.face {
    case .ready: "Double tap to start talking. Double tap again to finish."
    case .listening: "Double tap to finish."
    default: ""
    }
  }
}

/// The pill in each of its states.
struct PillFace: View {
  let face: PhoneFace
  let levels: [Double]
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private var isAccent: Bool {
    switch face {
    case .ready, .listening, .writing, .gettingReady, .replace: true
    case .noFullAccess, .setupNotFinished, .needsApp, .letGo: false
    }
  }

  var body: some View {
    HStack(spacing: 9) {
      switch face {
      case .listening(let handsFree):
        Bars(levels: levels, still: reduceMotion)
        if handsFree { Image(systemName: "stop.fill").font(.footnote) }
      case .writing, .gettingReady:
        ProgressView().tint(.white)
        title
      case .ready:
        Image(systemName: "mic.fill")
        title
      case .needsApp:
        Image(systemName: "mic").foregroundStyle(.blue)
        title
      case .setupNotFinished:
        Image(systemName: "arrow.up.forward").foregroundStyle(.blue)
        title
      case .noFullAccess, .letGo, .replace:
        title
      }
    }
    .font(.body.weight(.medium))
    .foregroundStyle(isAccent ? AnyShapeStyle(.white) : AnyShapeStyle(Color(.label)))
    .padding(.horizontal, 14)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(isAccent ? AnyShapeStyle(.blue) : AnyShapeStyle(Color.sottoKey), in: .capsule)
    .shadow(color: .black.opacity(0.18), radius: 0, y: 1)
    .contentShape(.capsule)
  }

  private var title: some View {
    Text(face.title).lineLimit(1).minimumScaleFactor(0.7)
  }
}

/// How loud he is. The newest value is in the middle and moves outwards.
private struct Bars: View {
  let levels: [Double]
  let still: Bool

  var body: some View {
    if still {
      Image(systemName: "waveform", variableValue: levels.last ?? 0).font(.title3)
    } else {
      HStack(spacing: 3.5) {
        ForEach(levels.indices, id: \.self) { index in
          Capsule().frame(width: 3.5, height: 4 + 24 * level(index))
        }
      }
      .frame(height: 28)
      .animation(.linear(duration: 0.1), value: levels)
    }
  }

  private func level(_ index: Int) -> Double {
    let fromMiddle = abs(index - levels.count / 2)
    return min(1, max(0, levels[levels.count - 1 - fromMiddle]))
  }
}

// MARK: Keys

extension Color {
  /// The colour of a letter key on Apple's keyboard.
  static let sottoKey = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.2) : .white })
  static let sottoKeyDown = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.36) : UIColor(white: 0.72, alpha: 1) })
}

struct KeyFace: View {
  var symbol: String?
  var title: String?
  var isDown = false

  var body: some View {
    Group {
      if let title {
        Text(title).lineLimit(1).minimumScaleFactor(0.6).padding(.horizontal, 6)
      } else if let symbol {
        Image(systemName: symbol).font(.body.weight(.medium))
      }
    }
    .foregroundStyle(.primary)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(isDown ? Color.sottoKeyDown : Color.sottoKey, in: .rect(cornerRadius: 12, style: .continuous))
    .shadow(color: .black.opacity(0.18), radius: 0, y: 1)
  }
}

private struct KeyStyle: ButtonStyle {
  @Environment(\.isEnabled) private var isEnabled
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .opacity(isEnabled ? 1 : 0.45)
      .brightness(configuration.isPressed ? -0.12 : 0)
      .contentShape(.rect)
  }
}

private struct DeleteKey: View {
  @ObservedObject var model: KeyboardModel
  @State private var isDown = false

  var body: some View {
    KeyFace(symbol: isDown ? "delete.left.fill" : "delete.left", isDown: isDown)
      .overlay { DeleteTouch(model: model, isDown: $isDown).accessibilityHidden(true) }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("Delete")
      .accessibilityAddTraits([.isButton, .isKeyboardKey])
      .accessibilityAction { _ = model.delete(held: 0) }
  }
}

/// iOS shows the list of keyboards from this key, so it needs the real events.
private struct SwitchKey: View {
  let model: KeyboardModel
  var body: some View {
    KeyFace(symbol: "globe")
      .overlay { SwitchTouch(model: model) }
  }
}

private struct SwitchTouch: UIViewRepresentable {
  let model: KeyboardModel

  final class Coordinator: NSObject {
    let model: KeyboardModel
    init(_ model: KeyboardModel) { self.model = model }
    @MainActor @objc func touched(_ button: UIButton, _ event: UIEvent) { model.switchKeyboard(from: button, with: event) }
  }

  func makeCoordinator() -> Coordinator { Coordinator(model) }
  func makeUIView(context: Context) -> UIButton {
    let button = UIButton(type: .custom)
    button.accessibilityLabel = "Next keyboard"
    button.addTarget(context.coordinator, action: #selector(Coordinator.touched), for: .allTouchEvents)
    return button
  }
  func updateUIView(_ view: UIButton, context: Context) {}
}

// MARK: Touches

/// The pill's finger. UIKit gives the time of the touch itself, and audio is kept from then.
private struct PillTouch: UIViewRepresentable {
  let model: KeyboardModel

  final class Finger: UIView {
    var model: KeyboardModel?
    /// How far the finger may leave the pill before letting go means cancel.
    private static let slack: CGFloat = 36
    private var finger: UITouch?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
      guard finger == nil, let touch = touches.first else { return }
      finger = touch
      model?.press(at: touch.timestamp)
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
      guard let finger, touches.contains(finger) else { return }
      model?.slide(away: !bounds.insetBy(dx: -Self.slack, dy: -Self.slack).contains(finger.location(in: self)))
    }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
      guard let finger, touches.contains(finger) else { return }
      self.finger = nil
      model?.lift(at: finger.timestamp)
    }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
      guard let finger, touches.contains(finger) else { return }
      self.finger = nil
      model?.touchLost(at: finger.timestamp)
    }
  }

  func makeUIView(context: Context) -> Finger {
    let view = Finger()
    view.model = model
    return view
  }
  func updateUIView(_ view: Finger, context: Context) {}
}

private struct DeleteTouch: UIViewRepresentable {
  let model: KeyboardModel
  @Binding var isDown: Bool

  final class Finger: UIView {
    var model: KeyboardModel?
    var onChange: ((Bool) -> Void)?
    private var since: TimeInterval = 0
    private var coming: DispatchWorkItem?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
      since = Place.now
      onChange?(true)
      go()
    }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) { stop() }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { stop() }

    private func go() {
      let held = coming == nil ? 0 : Place.now - since
      let wait = model?.delete(held: held) ?? PhoneDelete.every
      let work = DispatchWorkItem { [weak self] in self?.go() }
      coming = work
      DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: work)
    }
    private func stop() {
      coming?.cancel()
      coming = nil
      onChange?(false)
    }
  }

  func makeUIView(context: Context) -> Finger {
    let view = Finger()
    view.model = model
    view.onChange = { isDown = $0 }
    return view
  }
  func updateUIView(_ view: Finger, context: Context) {}
}
