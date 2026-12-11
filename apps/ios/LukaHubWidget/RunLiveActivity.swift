import ActivityKit
import SwiftUI
import WidgetKit

/// A running task on the Lock Screen and in the Dynamic Island (ADR 0048 F6). Quiet grey while
/// it works; amber only when it needs Luka (principle P1). A tap opens the thread.
struct RunLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RunActivityAttributes.self) { context in
      RunLockScreenView(state: context.state, stale: context.isStale)
        .widgetURL(context.state.threadURL)
        .activityBackgroundTint(RunStyle.canvas.opacity(0.92))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      let state = context.state
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          PhaseGlyph(phase: state.phase).font(.title3).padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          RunClock(state: state).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary).padding(.trailing, 4)
        }
        DynamicIslandExpandedRegion(.center) {
          Text(state.title).font(.subheadline.weight(.semibold)).lineLimit(1)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 2) {
            StepText(state: state, stale: context.isStale).font(.subheadline).lineLimit(2)
            SourceText(state: state).font(.caption).foregroundStyle(.secondary).lineLimit(1)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 4)
        }
      } compactLeading: {
        PhaseGlyph(phase: state.phase)
      } compactTrailing: {
        if state.phase == .needsYou {
          Text("Needs you").font(.caption.weight(.semibold)).foregroundStyle(RunStyle.attention)
        } else {
          RunClock(state: state).font(.caption.monospacedDigit()).frame(maxWidth: 48)
        }
      } minimal: {
        PhaseGlyph(phase: state.phase)
      }
      .widgetURL(state.threadURL)
      .keylineTint(state.phase == .needsYou ? RunStyle.attention : nil)
    }
  }
}

enum RunStyle {
  /// The dark theme's `surface-canvas`, `attention` and `danger` (apps/web/src/styles.css).
  static let canvas = Color(red: 19 / 255, green: 19 / 255, blue: 22 / 255)
  static let attention = Color(red: 253 / 255, green: 190 / 255, blue: 69 / 255)
  static let danger = Color(red: 251 / 255, green: 151 / 255, blue: 149 / 255)
}

private struct RunLockScreenView: View {
  let state: RunActivityAttributes.ContentState
  let stale: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 8) {
        PhaseGlyph(phase: state.phase).font(.subheadline)
        Text(state.title)
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(.white)
          .lineLimit(1)
        Spacer(minLength: 8)
        RunClock(state: state)
          .font(.subheadline.monospacedDigit())
          .foregroundStyle(.white.opacity(0.7))
      }
      StepText(state: state, stale: stale)
        .font(.subheadline)
        .foregroundStyle(state.phase == .needsYou ? RunStyle.attention : .white.opacity(0.85))
        .lineLimit(2)
      SourceText(state: state)
        .font(.caption)
        .foregroundStyle(.white.opacity(0.6))
        .lineLimit(1)
    }
    .padding(16)
    .accessibilityElement(children: .combine)
  }
}

/// The app's status marks: they differ in shape as well as colour.
private struct PhaseGlyph: View {
  let phase: RunActivityAttributes.Phase

  var body: some View {
    switch phase {
    case .working: Image(systemName: "circle.dotted").foregroundStyle(.secondary).accessibilityLabel("Working")
    case .needsYou: Image(systemName: "circle.fill").foregroundStyle(RunStyle.attention).accessibilityLabel("Needs you")
    case .done: Image(systemName: "checkmark.circle").foregroundStyle(.primary).accessibilityLabel("Done")
    case .failed: Image(systemName: "exclamationmark.circle").foregroundStyle(RunStyle.danger).accessibilityLabel("Failed")
    }
  }
}

private struct StepText: View {
  let state: RunActivityAttributes.ContentState
  let stale: Bool

  var body: some View {
    // iOS has paused the app, so the step may have moved on (no push updates yet).
    if stale, state.phase == .working {
      Text("Last seen: \(state.step)").foregroundStyle(.secondary)
    } else if state.phase == .needsYou {
      Text(state.step.isEmpty ? "Waiting for your answer" : state.step)
    } else {
      Text(state.step)
    }
  }
}

private struct SourceText: View {
  let state: RunActivityAttributes.ContentState

  var body: some View {
    Text([state.phase == .needsYou ? "Needs you" : "", state.agent, state.project, state.others > 0 ? "\(state.others) more" : ""].filter { !$0.isEmpty }.joined(separator: " · "))
  }
}

/// Counts up by itself between updates; frozen once the run is over.
private struct RunClock: View {
  let state: RunActivityAttributes.ContentState

  var body: some View {
    if let worked = state.worked {
      Text(Duration.seconds(Int(worked)), format: .time(pattern: worked >= 3600 ? .hourMinuteSecond : .minuteSecond))
    } else if state.phase == .working || state.phase == .needsYou {
      Text(timerInterval: state.since...state.since.addingTimeInterval(12 * 3600), countsDown: false)
        .multilineTextAlignment(.trailing)
    }
  }
}
