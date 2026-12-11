import ActivityKit
import Foundation

/// Live Activity for a running task (ADR 0048 F6): its current step, how long it has run, and
/// an amber Needs-you state. Compiled into both the app and the widget extension. There is one
/// at a time: when another thread becomes the one to show, the same activity switches to it.
struct RunActivityAttributes: ActivityAttributes {
  enum Phase: String, Codable, Hashable {
    case working, needsYou = "needs-you", done, failed
  }

  struct ContentState: Codable, Hashable {
    var threadId: String
    var title: String
    var project: String
    /// The kind of work or the plan's item, or how it ended. The page keeps prompt text, code
    /// and questions out of it (`apps/web/src/utils/runActivity.ts`).
    var step: String
    var phase: Phase
    /// When this phase began: the run's start, or when the question was asked.
    var since: Date
    /// How long the run took, once it is over.
    var worked: TimeInterval?

    var threadURL: URL? { URL(string: "lukahub://thread/\(threadId)") }
  }
}
