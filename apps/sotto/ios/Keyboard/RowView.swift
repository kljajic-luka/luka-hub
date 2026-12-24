import SottoCore
import SwiftUI
import UIKit

/// The row: the key that changes keyboards where iOS asks for one, the pill, Ask, delete, return.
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

  static func height(line: Bool, card: PhoneCardState?) -> CGFloat {
    if let card { return PhoneActionCardView.preferredHeight(for: card.viewContent) }
    return height(line: line)
  }

  private var canCancel: Bool { model.face.canCancel }
  /// On a phone with a home button the row has one key more, and Undo stands where Ask does.
  private var showsAsk: Bool { model.askKey != .hidden && !(model.canUndo && model.showsSwitchKey) }

  var body: some View {
    Group {
      if let activeCard = model.activeCard {
        PhoneActionCardView(
          content: activeCard.viewContent,
          shownAt: activeCard.shownAt,
          onHoldComplete: { model.confirmHold(for: $0) },
          onCancel: model.cancelCard,
          onPickFolder: model.pickFolder,
          onInsertAnswer: { _ in model.insertAnswer() },
          onCopyAnswer: model.copyAnswer,
          onDismiss: model.dismissCard,
          onExpire: model.expireCard
        )
      } else {
        slimRow
      }
    }
    .animation(reduceMotion ? nil : .snappy(duration: 0.22), value: model.activeCard != nil)
  }

  private var slimRow: some View {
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
        if model.canUndo {
          Button(action: model.undo) { KeyFace(title: "Undo") }
            .buttonStyle(KeyStyle())
            .frame(width: 58)
        }
        pill
        // The keys beside it are a little narrower with it, and the pill keeps its words.
        if showsAsk {
          AskKey(model: model)
            .frame(width: Self.key)
        }
        DeleteKey(model: model)
          .frame(width: showsAsk ? Self.key : 52)
        Button(action: model.pressReturn) { KeyFace(symbol: model.returnTitle == nil ? "return" : nil, title: model.returnTitle) }
          .buttonStyle(KeyStyle())
          .frame(width: model.returnTitle == nil ? (showsAsk ? 52 : 64) : (showsAsk ? 72 : 82))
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
    .animation(reduceMotion ? nil : .snappy(duration: 0.22), value: model.canUndo)
    .animation(reduceMotion ? nil : .snappy(duration: 0.22), value: showsAsk)
  }

  @ViewBuilder private var pill: some View {
    if model.face.opensApp {
      Link(destination: URL(string: model.face == .needsApp ? "sottophone://hold" : "sottophone://setup")!) { PillFace(face: model.face, levels: model.levels) }
        .accessibilityLabel(model.face.title)
        .accessibilityHint(model.line?.text ?? "Opens Sotto. Then come back here.")
    } else if let press {
      Button(action: press) { PillFace(face: model.face, levels: model.levels) }
        .buttonStyle(.plain)
    } else {
      PillFace(face: model.face, levels: model.levels)
        .overlay { TalkTouch(model: model, asks: false).accessibilityHidden(true) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityHint(hint)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { model.activate(asks: false) }
        .accessibilityIdentifier("sotto.pill")
    }
  }

  /// The faces that are one plain button.
  private var press: (() -> Void)? {
    switch model.face {
    case .replace: model.replace
    case .keep: model.keepWords
    case .putIn: model.putIn
    default: nil
    }
  }

  private var spoken: String {
    switch model.face {
    case .ready: "Talk"
    case .listening: "Listening"
    case .asking: "Ask, listening"
    default: model.face.title
    }
  }

  private var hint: String {
    switch model.face {
    case .ready: "Double tap to start talking. Double tap again to finish."
    case .listening, .asking: "Double tap to finish."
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
    case .ready, .listening, .asking, .writing, .gettingReady, .replace, .asked, .working, .putIn: true
    case .noFullAccess, .setupNotFinished, .needsApp, .letGo, .keep, .card: false
    }
  }

  var body: some View {
    HStack(spacing: 9) {
      switch face {
      case .listening(let handsFree):
        Bars(levels: levels, still: reduceMotion)
        if handsFree { Image(systemName: "stop.fill").font(.footnote) }
      case .asking(let handsFree):
        title
        // Fewer bars before the word gets smaller.
        ViewThatFits(in: .horizontal) {
          Bars(levels: levels, still: reduceMotion)
          Bars(levels: levels.suffix(7), still: reduceMotion)
        }
        if handsFree { Image(systemName: "stop.fill").font(.footnote) }
      case .asked:
        Image(systemName: AskKey.symbol)
        title
      case .writing, .gettingReady, .working:
        ProgressView().tint(.white)
        title
      case .ready:
        Image(systemName: "mic.fill")
        ViewThatFits(in: .horizontal) {
          Text(face.title)
          Text("Talk")
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
      case .needsApp:
        Image(systemName: "mic").foregroundStyle(.blue)
        title
      case .setupNotFinished:
        Image(systemName: "arrow.up.forward").foregroundStyle(.blue)
        title
      case .noFullAccess, .letGo, .replace, .keep, .putIn, .card:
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

  init(levels: some Sequence<Double>, still: Bool) {
    self.levels = Array(levels)
    self.still = still
  }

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

/// The pill's gesture on a key of its own: what he says here is a direction and needs no name.
struct AskKey: View {
  @ObservedObject var model: KeyboardModel
  static let symbol = "wand.and.stars"

  private var isDown: Bool { model.askKey == .down }

  var body: some View {
    Image(systemName: Self.symbol)
      .font(.body.weight(.medium))
      .foregroundStyle(isDown ? AnyShapeStyle(.white) : AnyShapeStyle(.primary))
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(isDown ? AnyShapeStyle(.blue) : AnyShapeStyle(Color.sottoKey), in: .rect(cornerRadius: 12, style: .continuous))
      .shadow(color: .black.opacity(0.18), radius: 0, y: 1)
      .opacity(model.askKey == .waiting ? 0.45 : 1)
      .overlay { TalkTouch(model: model, asks: true).accessibilityHidden(true) }
      .allowsHitTesting(model.askKey != .waiting)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("Ask Sotto")
      .accessibilityHint(isDown ? "Double tap to finish." : "Double tap, say what to do with the text, and double tap again.")
      .accessibilityAddTraits(isDown ? [.isButton, .isSelected] : .isButton)
      .accessibilityAction { model.activate(asks: true) }
      .accessibilityIdentifier("sotto.ask")
      .disabled(model.askKey == .waiting)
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

/// The finger on the pill or on Ask. UIKit gives the time of the touch itself, and audio is kept
/// from then.
private struct TalkTouch: UIViewRepresentable {
  let model: KeyboardModel
  let asks: Bool

  final class Finger: UIView {
    var model: KeyboardModel?
    var asks = false
    /// How far the finger may leave it before letting go means cancel.
    private static let slack: CGFloat = 36
    private var finger: UITouch?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
      guard finger == nil, let touch = touches.first else { return }
      finger = touch
      model?.press(at: touch.timestamp, asks: asks)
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
    view.asks = asks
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
