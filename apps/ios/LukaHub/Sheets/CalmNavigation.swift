import CoreFoundation
import Foundation

/// WKScriptMessage bridges both booleans and numbers as NSNumber. Avoid
/// accepting a revision of true or treating a malformed open as a close.
enum CalmCommand: Equatable {
  case back(enabled: Bool, revision: Int)
  case open(id: String, large: Bool, retarget: Bool)
  case close
  case painted(id: String, ms: Double)
  /// The page's destination changed (ADR 0073 NavA).
  case nav(NavReport)
  /// The page is about to change destination: take a picture of this one, then say ready.
  case navWill(id: Int)
  /// The change is on screen. `fromApp` is true for a change the app asked for.
  case navPainted(fromApp: Bool, id: Int)

  init?(_ cmd: String, _ body: [String: Any]) {
    func flag(_ key: String) -> Bool? {
      guard let value = body[key] as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else { return nil }
      return value.boolValue
    }
    func number(_ key: String) -> NSNumber? {
      guard let value = body[key] as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(),
            value.doubleValue.isFinite else { return nil }
      return value
    }
    switch cmd {
    case "calmBack":
      guard let enabled = flag("enabled"), let revision = number("revision") as? Int, revision > 0 else { return nil }
      self = .back(enabled: enabled, revision: revision)
    case "sheet":
      guard let open = flag("open") else { return nil }
      guard open else { self = .close; return }
      guard let id = body["id"] as? String, !id.isEmpty,
            let detent = body["detent"] as? String, ["medium", "large"].contains(detent),
            let retarget = flag("retarget") else { return nil }
      self = .open(id: id, large: detent == "large", retarget: retarget)
    case "nav":
      guard let revision = number("revision") as? Int, revision > 0,
            let destination = (body["destination"] as? String).flatMap(NavDestination.init(rawValue:)),
            let back = (body["back"] as? String).flatMap(NavDestination.init(rawValue:)), back != .thread,
            let thread = flag("thread"), let bar = flag("bar") else { return nil }
      self = .nav(NavReport(revision: revision, destination: destination, thread: thread, back: back, bar: bar))
    case "navWill":
      guard let id = number("id") as? Int, id > 0 else { return nil }
      self = .navWill(id: id)
    case "navPainted":
      guard let id = number("id") as? Int, id > 0,
            let from = body["from"] as? String, ["app", "page"].contains(from) else { return nil }
      self = .navPainted(fromApp: from == "app", id: id)
    case "sheetPainted":
      guard let id = body["id"] as? String, !id.isEmpty,
            let ms = number("ms")?.doubleValue, ms >= 0 else { return nil }
      self = .painted(id: id, ms: ms)
    default:
      return nil
    }
  }
}

/// The page owns navigation. A revision authorizes at most one completed edge pan.
struct CalmBack {
  private var latest = 0
  private var enabled = false
  private var started: Int?

  mutating func update(enabled: Bool, revision: Int) {
    guard revision > latest || (revision == latest && !enabled) else { return }
    cancel()
    latest = revision
    self.enabled = enabled
  }

  mutating func begin() -> Bool {
    started = enabled ? latest : nil
    return enabled
  }

  mutating func cancel() { started = nil }

  mutating func finish(x: Double, y: Double, width: Double) -> Int? {
    defer { cancel() }
    guard let started, started == latest, enabled, width > 0,
          x >= width / 3, x > abs(y) else { return nil }
    enabled = false
    return started
  }
}

/// Only the currently visible portal lives here. React owns the stack and restores
/// the last user-selected detent when a covered entry returns.
struct SheetSession {
  private(set) var id: String?
  private(set) var large = false
  private(set) var generation = 0
  private var dismissedID: String?

  mutating func open(_ id: String, large: Bool, retarget: Bool) {
    if self.id != id || retarget {
      generation += 1
      self.large = large
    }
    self.id = id
    dismissedID = nil
  }

  mutating func close() {
    id = nil
    dismissedID = nil
  }

  mutating func resize(large: Bool, generation: Int) -> Bool {
    guard id != nil, self.generation == generation, self.large != large else { return false }
    self.large = large
    return true
  }

  // SwiftUI writes the binding on user dismissal. Wait for onDismiss before
  // reporting it, since the page may close, suspend or replace the presentation.
  mutating func userClosed(generation: Int) {
    guard self.generation == generation, let id else { return }
    dismissedID = id
    self.id = nil
  }

  mutating func didDismiss() -> String? {
    defer { dismissedID = nil }
    return dismissedID
  }
}

// MARK: Native destinations (ADR 0073 NavA, F09, F10; ADR 0075 F69)

/// The iPhone's three screens, in the bar's order.
enum NavDestination: String, CaseIterable {
  case home, thread, projects

  var index: Int { Self.allCases.firstIndex(of: self) ?? 0 }
  var title: String {
    switch self {
    case .home: "Home"
    case .thread: "Thread"
    case .projects: "Projects"
    }
  }
  var symbol: String {
    switch self {
    case .home: "house"
    case .thread: "text.bubble"
    case .projects: "folder"
    }
  }
}

/// What the page last said about its destination. The page owns the state; this is a copy.
struct NavReport: Equatable {
  let revision: Int
  let destination: NavDestination
  /// The Thread tab has a conversation to show.
  let thread: Bool
  /// Where Back from the thread goes: Home or Projects.
  let back: NavDestination
  /// The page has nothing of its own where the bar would lie.
  let bar: Bool
}

/// The bar's rules, kept apart from UIKit so they can be tested.
struct NavState {
  private(set) var report: NavReport?

  /// An older report arriving late never wins (a reload starts again at 1, see `reset`).
  @discardableResult
  mutating func apply(_ next: NavReport) -> Bool {
    if let report, next.revision <= report.revision { return false }
    report = next
    return true
  }

  mutating func reset() { report = nil }

  var destination: NavDestination? { report?.destination }

  func canSelect(_ destination: NavDestination) -> Bool {
    guard let report else { return false }
    return destination != .thread || report.thread || report.destination == .thread
  }

  /// Back is a swipe from the thread to where it came from.
  var backTarget: NavDestination? {
    guard let report, report.destination == .thread else { return nil }
    return report.back
  }

  /// 1: the new screen comes in from the right. -1: from the left. 0: no move.
  /// Another thread over a thread comes in from the right, as anything opened does.
  static func direction(from: NavDestination, to: NavDestination) -> CGFloat {
    if from == to { return from == .thread ? 1 : 0 }
    return to.index > from.index ? 1 : -1
  }

  /// A released edge swipe goes back when it is past half the width, or thrown that way.
  /// Where it would come to rest decides, so a fast short flick counts and a slow
  /// drag pulled back does not (F09: the finger decides, including reversal).
  static func commits(translation: CGFloat, velocity: CGFloat, width: CGFloat) -> Bool {
    guard width > 0, translation > 0 else { return false }
    if velocity < -50 { return false }
    let rest = translation + velocity * 0.18
    return rest > width / 2
  }
}
