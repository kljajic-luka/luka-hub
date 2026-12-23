import SottoCore
import SwiftUI
import UIKit

/// Round hold-to-confirm button for phone action cards (ADR 0086 decision 7).
///
/// The button stays hidden during reading time, fills a crisp ring over ~0.8 s while pressed,
/// plays a haptic tick at completion, and resets cleanly if the finger lifts or slides away early.
/// A tap never triggers `onComplete`.
struct HoldRingButton: View {
  /// Touch target diameter (strictly >= 44 pt per Apple HIG).
  static let diameter: CGFloat = 54
  private static let ringWidth: CGFloat = 3.5

  let label: String
  let symbolName: String
  let readingMs: Int
  let expiresInMs: Int
  let attention: Bool
  let isCancelled: Bool
  let onComplete: () -> Void
  let onExpire: (() -> Void)?

  @State private var hold: PhoneActionHold
  @State private var timer: Timer?
  @State private var haptic = UIImpactFeedbackGenerator(style: .medium)
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(
    label: String,
    symbolName: String,
    readingMs: Int,
    expiresInMs: Int = PhoneActionHold.defaultExpiresInMs,
    attention: Bool = false,
    isCancelled: Bool = false,
    shownAt: TimeInterval = ProcessInfo.processInfo.systemUptime,
    onComplete: @escaping () -> Void,
    onExpire: (() -> Void)? = nil
  ) {
    self.label = label
    self.symbolName = symbolName
    self.readingMs = readingMs
    self.expiresInMs = expiresInMs
    self.attention = attention
    self.isCancelled = isCancelled
    self.onComplete = onComplete
    self.onExpire = onExpire
    _hold = State(initialValue: PhoneActionHold(shownAt: shownAt, readingMs: readingMs, expiresInMs: expiresInMs))
  }

  private var accent: Color {
    attention ? Color(.systemOrange) : .blue
  }

  var body: some View {
    Group {
      switch hold.phase {
      case .reading:
        readingCue
      case .ready, .holding:
        ringControl
      case .triggered:
        completedMark
      case .cancelled, .expired:
        EmptyView()
      }
    }
    .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: hold.isButtonVisible)
    .onAppear { startTimer() }
    .onDisappear { stopTimer() }
    .onChange(of: isCancelled) { _, cancelled in
      if cancelled {
        hold.cancel()
        stopTimer()
      }
    }
  }

  /// Calm indicator while reading time has not yet elapsed. No touch target is shown.
  private var readingCue: some View {
    HStack(spacing: 6) {
      Image(systemName: "eye")
        .font(.footnote)
        .accessibilityHidden(true)
      Text("Read first")
        .font(.footnote.weight(.medium))
        .lineLimit(1)
        .minimumScaleFactor(0.75)
    }
    .foregroundStyle(.secondary)
    .padding(.horizontal, 12)
    .frame(minHeight: Self.diameter)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("Read before confirming \(label)")
    .accessibilityIdentifier("sotto.hold.reading")
  }

  private var ringControl: some View {
    HStack(spacing: 10) {
      Text(hold.isHolding ? "Keep holding" : "Hold to \(label)")
        .font(.footnote.weight(.medium))
        .foregroundStyle(hold.isHolding ? accent : .secondary)
        .lineLimit(2)
        .minimumScaleFactor(0.75)
        .multilineTextAlignment(.trailing)

      ZStack {
        Circle()
          .fill(hold.isHolding ? accent.opacity(0.16) : Color.sottoKey)
          .shadow(color: .black.opacity(0.16), radius: 0, y: 1)

        Circle()
          .stroke(Color(.tertiarySystemFill), lineWidth: Self.ringWidth)
          .padding(Self.ringWidth / 2)

        Circle()
          .trim(from: 0, to: hold.progress)
          .stroke(accent, style: StrokeStyle(lineWidth: Self.ringWidth, lineCap: .round))
          .rotationEffect(.degrees(-90))
          .padding(Self.ringWidth / 2)

        Image(systemName: symbolName)
          .font(.body.weight(.semibold))
          .foregroundStyle(accent)
      }
      .frame(width: Self.diameter, height: Self.diameter)
      .scaleEffect(hold.isHolding && !reduceMotion ? 0.94 : 1.0)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: hold.isHolding)
      .overlay {
        HoldTouch(
          onPress: { handlePress(at: $0) },
          onSlideAway: { handleSlideAway(at: $0) },
          onRelease: { handleRelease(at: $0) },
          onCancel: { handleTouchCancel(at: $0) }
        )
        .accessibilityHidden(true)
      }
      .contentShape(Circle())
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Hold to \(label)")
    .accessibilityHint("Double tap and hold until it ticks. Tapping does nothing.")
    .accessibilityValue(hold.isHolding ? "\(Int((hold.progress * 100).rounded())) percent" : "Ready")
    .accessibilityAddTraits(.isButton)
    .accessibilityIdentifier("sotto.hold.button")
  }

  private var completedMark: some View {
    ZStack {
      Circle()
        .fill(Color(.systemGreen).opacity(0.18))
      Circle()
        .stroke(Color(.systemGreen), lineWidth: Self.ringWidth)
        .padding(Self.ringWidth / 2)
      Image(systemName: "checkmark")
        .font(.body.weight(.bold))
        .foregroundStyle(Color(.systemGreen))
    }
    .frame(width: Self.diameter, height: Self.diameter)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Confirmed")
    .accessibilityIdentifier("sotto.hold.done")
  }

  // MARK: Clock & touch handlers

  private func handlePress(at timestamp: TimeInterval) {
    haptic.prepare()
    apply(hold.press(at: timestamp))
    updateTimerCadence()
  }

  private func handleSlideAway(at timestamp: TimeInterval) {
    apply(hold.slideAway(at: timestamp))
    updateTimerCadence()
  }

  private func handleRelease(at timestamp: TimeInterval) {
    apply(hold.release(at: timestamp))
    updateTimerCadence()
  }

  private func handleTouchCancel(at timestamp: TimeInterval) {
    apply(hold.touchCancelled(at: timestamp))
    updateTimerCadence()
  }

  private func tick() {
    apply(hold.tick(at: ProcessInfo.processInfo.systemUptime))
    if hold.isTerminal { stopTimer() }
  }

  private func apply(_ effects: [PhoneActionHold.Effect]) {
    for effect in effects {
      switch effect {
      case .armed:
        updateTimerCadence()
        UIAccessibility.post(notification: .announcement, argument: "Ready. Hold to \(label).")
      case .triggered:
        haptic.impactOccurred()
        stopTimer()
        UIAccessibility.post(notification: .announcement, argument: "Confirmed.")
        onComplete()
      case .expired:
        stopTimer()
        onExpire?()
      }
    }
  }

  private func startTimer() {
    updateTimerCadence()
  }

  private func updateTimerCadence() {
    stopTimer()
    guard !hold.isTerminal else { return }
    let interval: TimeInterval = hold.isHolding ? 0.016 : 0.05
    let next = Timer(timeInterval: interval, repeats: true) { _ in
      MainActor.assumeIsolated { tick() }
    }
    // Common RunLoop modes keep the reading-time countdown running while scrolling long cards.
    RunLoop.main.add(next, forMode: .common)
    timer = next
  }

  private func stopTimer() {
    timer?.invalidate()
    timer = nil
  }
}

/// UIKit touch recognizer for `HoldRingButton`, delivering exact touch timestamps and detecting
/// finger slide-away cleanly (matching the touch pattern in `RowView.swift`).
private struct HoldTouch: UIViewRepresentable {
  let onPress: (TimeInterval) -> Void
  let onSlideAway: (TimeInterval) -> Void
  let onRelease: (TimeInterval) -> Void
  let onCancel: (TimeInterval) -> Void

  final class Finger: UIView {
    var onPress: ((TimeInterval) -> Void)?
    var onSlideAway: ((TimeInterval) -> Void)?
    var onRelease: ((TimeInterval) -> Void)?
    var onCancel: ((TimeInterval) -> Void)?

    /// How far the finger may drift outside the circle before the hold cancels.
    private static let slack: CGFloat = 36
    private var activeTouch: UITouch?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
      guard activeTouch == nil, let touch = touches.first else { return }
      activeTouch = touch
      onPress?(touch.timestamp)
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
      guard let activeTouch, touches.contains(activeTouch) else { return }
      let allowed = bounds.insetBy(dx: -Self.slack, dy: -Self.slack)
      if !allowed.contains(activeTouch.location(in: self)) {
        self.activeTouch = nil
        onSlideAway?(activeTouch.timestamp)
      }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
      guard let activeTouch, touches.contains(activeTouch) else { return }
      self.activeTouch = nil
      onRelease?(activeTouch.timestamp)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
      guard let activeTouch, touches.contains(activeTouch) else { return }
      self.activeTouch = nil
      onCancel?(activeTouch.timestamp)
    }
  }

  func makeUIView(context: Context) -> Finger {
    let view = Finger()
    view.isMultipleTouchEnabled = false
    updateUIView(view, context: context)
    return view
  }

  func updateUIView(_ view: Finger, context: Context) {
    view.onPress = onPress
    view.onSlideAway = onSlideAway
    view.onRelease = onRelease
    view.onCancel = onCancel
  }
}
