import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct LukaHubWidgetBundle: WidgetBundle {
  var body: some Widget {
    RecordingLiveActivity()
    RunLiveActivity()
  }
}

struct RecordingLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RecordingActivityAttributes.self) { context in
      LockScreenView(state: context.state, inputName: context.state.inputName)
        .activityBackgroundTint(Color.black.opacity(0.85))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Label {
            Text(context.state.paused ? "Paused" : "Recording")
          } icon: {
            Image(systemName: context.state.paused ? "pause.circle.fill" : "mic.circle.fill")
              .foregroundStyle(context.state.paused ? .orange : .red)
          }
          .font(.caption)
        }
        DynamicIslandExpandedRegion(.trailing) {
          TimerText(state: context.state)
            .font(.title3.monospacedDigit())
        }
        DynamicIslandExpandedRegion(.bottom) {
          HStack {
            Text(context.state.inputName)
              .font(.caption)
              .foregroundStyle(.secondary)
            Spacer()
            StopButton()
          }
        }
      } compactLeading: {
        Image(systemName: "mic.fill").foregroundStyle(context.state.paused ? .orange : .red)
      } compactTrailing: {
        TimerText(state: context.state)
          .font(.caption.monospacedDigit())
          .frame(maxWidth: 44)
      } minimal: {
        Image(systemName: "mic.fill").foregroundStyle(context.state.paused ? .orange : .red)
      }
    }
  }
}

private struct LockScreenView: View {
  let state: RecordingActivityAttributes.ContentState
  let inputName: String

  var body: some View {
    HStack(spacing: 14) {
      Image(systemName: state.paused ? "pause.circle.fill" : "mic.circle.fill")
        .font(.system(size: 34))
        .foregroundStyle(state.paused ? .orange : .red)
      VStack(alignment: .leading, spacing: 2) {
        Text(state.paused ? "Luka Hub · paused" : "Luka Hub · recording")
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(.white)
        TimerText(state: state)
          .font(.title2.monospacedDigit().weight(.semibold))
          .foregroundStyle(.white)
        Text("\(inputName) · stops at \(Int(state.limitSeconds / 60)) min")
          .font(.caption)
          .foregroundStyle(.white.opacity(0.6))
      }
      Spacer()
      StopButton()
    }
    .padding(16)
  }
}

private struct TimerText: View {
  let state: RecordingActivityAttributes.ContentState

  var body: some View {
    if state.paused {
      Text(Self.format(state.elapsed))
    } else {
      Text(
        timerInterval: state.timerStart...state.timerStart.addingTimeInterval(state.limitSeconds),
        countsDown: false
      )
    }
  }

  static func format(_ seconds: TimeInterval) -> String {
    let s = Int(seconds)
    return String(format: "%d:%02d", s / 60, s % 60)
  }
}

private struct StopButton: View {
  var body: some View {
    Button(intent: StopRecordingIntent()) {
      Label("Stop", systemImage: "stop.fill")
        .font(.subheadline.weight(.semibold))
    }
    .tint(.red)
    .buttonStyle(.borderedProminent)
  }
}
