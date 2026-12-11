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
  /// Asks the page for the runs now; off screen it does not poll by itself.
  var askPage: (() -> Void)?
  private var asking: Timer?
  private var borrowed = UIBackgroundTaskIdentifier.invalid
  private var observers: [NSObjectProtocol] = []

  init() {
    // One left over from the last launch: take it over, the page corrects it once it has loaded.
    activity = Activity<RunActivityAttributes>.activities.first { $0.activityState == .active || $0.activityState == .stale }
    let center = NotificationCenter.default
    observers = [
      center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.borrowTime() }
      },
      center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self else { return }
          self.returnTime()
          if let last = self.last, last.phase == .working || last.phase == .needsYou { self.startHeartbeat() }
        }
      }
    ]
  }

  deinit { observers.forEach(NotificationCenter.default.removeObserver) }

  /// iOS lends an app about half a minute after it leaves the screen. With a run on show the
  /// page keeps asking the hub for that long, so a run that ends or asks right then still shows.
  private func borrowTime() {
    guard heartbeat != nil, borrowed == .invalid else { return }
    borrowed = UIApplication.shared.beginBackgroundTask(withName: "Run Live Activity") { [weak self] in
      MainActor.assumeIsolated {
        // Nobody asks the hub from here on, so the card must be allowed to go stale.
        self?.stopHeartbeat()
        self?.returnTime()
      }
    }
    asking = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        if self.heartbeat == nil { self.returnTime() } else { self.askPage?() }
      }
    }
  }

  private func returnTime() {
    asking?.invalidate()
    asking = nil
    guard borrowed != .invalid else { return }
    UIApplication.shared.endBackgroundTask(borrowed)
    borrowed = .invalid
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
      step: raw["step"] as? String ?? "",
      phase: phase,
      since: Date(timeIntervalSince1970: since / 1000),
      worked: (raw["workedMs"] as? Double).map { $0 / 1000 }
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

  /// Nothing new from the page is not the same as out of date: say so while the page asks the hub.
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
