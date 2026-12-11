import ActivityKit
import Foundation
import UIKit

/// Starts, updates and ends the run Live Activity (ADR 0048 F6) from what the page sends with
/// `{cmd: "runActivity", activity: {…} | null}`. The page decides which thread to show
/// (`apps/web/src/utils/runActivity.ts`).
///
/// iOS suspends the app soon after it leaves the screen, and the hub has no push service
/// (APNs) yet, so updates stop then. Each update is therefore good for `freshFor` only: after
/// that iOS marks the activity stale and the widget says it may be out of date.
@MainActor
final class RunActivityController {
  private typealias State = RunActivityAttributes.ContentState

  private static let freshFor: TimeInterval = 90
  /// How long a finished run stays on the Lock Screen.
  private static let keepFinished: TimeInterval = 5 * 60

  private var activity: Activity<RunActivityAttributes>?
  private var last: State?
  private var heartbeat: Timer?
  /// Updates run one after another, so an older one can't land last.
  private var queue: Task<Void, Never>?

  init() {
    // One left over from the last launch: take it over, the page corrects it once it has loaded.
    activity = Activity<RunActivityAttributes>.activities.first { $0.activityState == .active || $0.activityState == .stale }
  }

  func receive(_ raw: [String: Any]?) {
    guard let raw, let state = Self.parse(raw) else {
      last = nil
      stopHeartbeat()
      end(nil, after: 0)
      return
    }
    guard state != last else { return }
    last = state
    if state.phase == .done || state.phase == .failed {
      stopHeartbeat()
      end(state, after: Self.keepFinished)
    } else {
      show(state)
      startHeartbeat()
    }
  }

  static func parse(_ raw: [String: Any]) -> RunActivityAttributes.ContentState? {
    guard let threadId = raw["threadId"] as? String, !threadId.isEmpty,
          let phase = (raw["phase"] as? String).flatMap(RunActivityAttributes.Phase.init(rawValue:)),
          let since = raw["sinceMs"] as? Double else { return nil }
    return .init(
      threadId: threadId,
      title: raw["title"] as? String ?? "",
      project: raw["project"] as? String ?? "",
      agent: raw["agent"] as? String ?? "",
      step: raw["step"] as? String ?? "",
      phase: phase,
      since: Date(timeIntervalSince1970: since / 1000),
      worked: (raw["workedMs"] as? Double).map { $0 / 1000 },
      others: raw["others"] as? Int ?? 0
    )
  }

  private func show(_ state: State) {
    let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(Self.freshFor))
    if let activity, activity.activityState == .active || activity.activityState == .stale {
      enqueue { await activity.update(content) }
      return
    }
    // iOS starts one only while the app is on screen, and only if Luka allows them in Settings.
    guard ActivityAuthorizationInfo().areActivitiesEnabled, UIApplication.shared.applicationState != .background else { return }
    do {
      activity = try Activity.request(attributes: RunActivityAttributes(), content: content, pushType: nil)
    } catch {
      NSLog("LukaHub run activity: %@", error.localizedDescription)
    }
  }

  private func end(_ state: State?, after seconds: TimeInterval) {
    guard let ended = activity else { return }
    activity = nil
    let content = state.map { ActivityContent(state: $0, staleDate: nil) }
    enqueue { await ended.end(content, dismissalPolicy: seconds > 0 ? .after(Date().addingTimeInterval(seconds)) : .immediate) }
  }

  private func enqueue(_ work: @escaping @MainActor () async -> Void) {
    let before = queue
    queue = Task { @MainActor in
      await before?.value
      await work()
    }
  }

  /// Nothing new from the page is not the same as out of date: say so while the app runs.
  private func startHeartbeat() {
    guard heartbeat == nil else { return }
    heartbeat = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
      Task { @MainActor in
        guard let self, let state = self.last else { return }
        self.show(state)
      }
    }
  }

  private func stopHeartbeat() {
    heartbeat?.invalidate()
    heartbeat = nil
  }
}
