import CoreFoundation
import Foundation

/// WKScriptMessage bridges both booleans and numbers as NSNumber. Avoid
/// accepting a revision of true or treating a malformed open as a close.
enum CalmCommand: Equatable {
  case back(enabled: Bool, revision: Int)
  case open(id: String, large: Bool, retarget: Bool)
  case close
  case painted(id: String, ms: Double)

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
