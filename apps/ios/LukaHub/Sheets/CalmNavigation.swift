import CoreFoundation
import Foundation

/// WKScriptMessage bridges both booleans and numbers as NSNumber. Avoid
/// accepting a revision of true or treating a malformed open as a close.
enum CalmCommand: Equatable {
  case back(enabled: Bool, revision: Int)
  case open(id: String, large: Bool, retarget: Bool, fixed: Bool = false)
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
      if body["fixed"] != nil, flag("fixed") == nil { return nil }
      self = .open(id: id, large: detent == "large", retarget: retarget, fixed: flag("fixed") ?? false)
    case "nav":
      guard let revision = number("revision") as? Int, revision > 0,
            let destination = (body["destination"] as? String).flatMap(NavDestination.init(rawValue:)),
            let back = (body["back"] as? String).flatMap(NavDestination.init(rawValue:)), back != .thread,
            let thread = flag("thread"), let bar = flag("bar") else { return nil }
      // A page from before Files 07 never says it.
      if body["file"] != nil, flag("file") == nil { return nil }
      self = .nav(NavReport(revision: revision, destination: destination, thread: thread, back: back, bar: bar,
                            file: flag("file") ?? false))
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

/// What the app's one sheet presenter shows (ADR 0075 F36): the page's sheet or Settings.
enum SheetKind: String, Identifiable {
  case web, settings, discovery
  var id: String { rawValue }
}

/// The app's one sheet presenter (ADR 0075 F36, ADR 0073 F11). Only the currently visible
/// portal lives here. React owns the stack and restores the last user-selected detent when a
/// covered entry returns.
///
/// One sheet is on screen at a time, and a sheet still sliding away counts: the next one waits
/// for `didDismiss`. Settings asked for over the page's sheet makes that sheet step aside (the
/// page keeps it open) and brings it back when Settings closes.
struct SheetSession {
  private(set) var id: String?
  private(set) var large = false
  /// True when the sheet keeps one detent (no half-height pause on pull down, F59).
  private(set) var fixed = false
  private(set) var generation = 0
  private var dismissedID: String?
  /// Settings was asked for and not closed yet.
  private(set) var settingsWanted = false
  private(set) var discoveryWanted = false
  /// What SwiftUI has on screen, a sheet still sliding away included. Cleared by `didDismiss`.
  private(set) var onScreen: SheetKind?
  /// The page closed its sheet while it showed: its last picture stays until the sheet is gone.
  private(set) var coverID: String?

  /// What the presenter should show now. Nil while the sheet on screen has to leave first.
  var presented: SheetKind? {
    switch onScreen {
    case .web: settingsWanted || discoveryWanted || id == nil ? nil : .web
    case .settings: settingsWanted ? .settings : nil
    case .discovery: discoveryWanted ? .discovery : nil
    case nil: nil
    }
  }

  /// The page's web view belongs in the sheet from presentation until its dismissal completes,
  /// so a closing sheet slides away with its content (F11).
  var hostsWebView: Bool { onScreen == .web }

  /// Anything presented, asked for or still leaving.
  var isActive: Bool { onScreen != nil || id != nil || settingsWanted || discoveryWanted }

  mutating func open(_ id: String, large: Bool, retarget: Bool, fixed: Bool = false) {
    if self.id != id || retarget {
      generation += 1
      self.large = large
      self.fixed = fixed
    }
    self.id = id
    dismissedID = nil
    coverID = nil
    settle()
  }

  /// The page closed its sheet. True when the sheet is on screen and leaves now, so the app
  /// should hold a picture of its content: the page has already removed it.
  @discardableResult
  mutating func close() -> Bool {
    let leaving = id != nil && presented == .web
    if leaving { coverID = id }
    id = nil
    fixed = false
    dismissedID = nil
    settle()
    return leaving
  }

  mutating func resize(large: Bool, generation: Int) -> Bool {
    guard id != nil, self.generation == generation, self.large != large else { return false }
    self.large = large
    return true
  }

  mutating func showDiscovery() {
    guard !settingsWanted else { return }
    discoveryWanted = true
    settle()
  }
  mutating func hideDiscovery() { discoveryWanted = false }

  mutating func showSettings() {
    discoveryWanted = false
    settingsWanted = true
    settle()
  }

  // SwiftUI writes the binding on user dismissal (swipe, tap outside, Done). Wait for
  // onDismiss before reporting it, since the page may close, suspend or replace the presentation.
  mutating func userClosed(_ kind: SheetKind, generation: Int) {
    // SwiftUI also writes nil when the app took the sheet away (stepping aside for Settings,
    // the page's own close) and again when a closed sheet has gone. Only the sheet still
    // meant to show is the reader's to close.
    guard presented == kind else { return }
    switch kind {
    case .discovery: discoveryWanted = false
    case .settings:
      settingsWanted = false
    case .web:
      guard self.generation == generation, let id else { return }
      dismissedID = id
      self.id = nil
    }
  }

  /// The sheet on screen finished leaving. Returns the id to report as dismissed by the reader,
  /// once; nothing when the page closed it or it only stepped aside for Settings.
  mutating func didDismiss() -> String? {
    let dismissed = onScreen == .web ? dismissedID : nil
    if onScreen == .web { coverID = nil }
    onScreen = nil
    if id == nil { fixed = false }
    dismissedID = nil
    settle()
    return dismissed
  }

  /// Nothing on screen: show what is wanted, Settings first.
  private mutating func settle() {
    guard onScreen == nil else { return }
    onScreen = settingsWanted ? .settings : discoveryWanted ? .discovery : id != nil ? .web : nil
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
  /// A file lies over the thread (ADR 0082). The way back is out of the file first, and the page
  /// follows that swipe itself: the thread is right under the file.
  var file = false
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

  /// A file lies over the thread on screen.
  var fileOpen: Bool { report?.destination == .thread && report?.file == true }

  /// Back is a swipe from the thread to where it came from. Not while a file lies over it.
  var backTarget: NavDestination? {
    guard let report, report.destination == .thread, !report.file else { return nil }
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
