import ActivityKit
import AppIntents
import Foundation

/// Live Activity shown on the lock screen and in the Dynamic Island while a voice note records.
/// Compiled into both the app and the widget extension.
struct RecordingActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// When the timer would read 0:00 if it had never paused. `Text(timerInterval:)` counts from here.
    var timerStart: Date
    /// Seconds recorded so far; shown frozen while paused.
    var elapsed: TimeInterval
    var paused: Bool
    /// Hard stop (30 minutes), so the timer can show how much is left.
    var limitSeconds: TimeInterval
    /// Active audio input route name, updated live on AirPods connect/disconnect.
    var inputName: String
  }

  /// Initial input name at start, e.g. "AirPods Pro".
  var inputName: String
}

/// Stop button on the Live Activity. iOS runs a `LiveActivityIntent` in the app's process, where
/// `handler` is set at launch; inside the widget extension it stays nil and the intent does nothing.
struct StopRecordingIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Stop recording"
  static var description = IntentDescription("Stops the Luka Hub voice note. It is transcribed when you open the app.")
  static var openAppWhenRun = false

  @MainActor static var handler: (() async -> Void)?

  init() {}

  @MainActor
  func perform() async throws -> some IntentResult {
    await Self.handler?()
    return .result()
  }
}
