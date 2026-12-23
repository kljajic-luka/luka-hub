import Foundation

/// One session Sotto started.
public struct AgentEntry: Codable, Equatable, Sendable {
  public let id: String
  public let name: String
  /// The project's folder name, for the menu's row.
  public let project: String
  public let startedAt: Date
  public var state: AgentState
  /// When `state` last changed.
  public var changedAt: Date
  /// How many lists in a row did not have it.
  public var missed: Int?
}

/// What changed in the list since it was last read, as far as Luka wants to hear of it.
public enum AgentNews: Equatable {
  case needsYou(String)
  case done(String)
  case stopped(String)

  /// A short line at the edge of the display.
  public var line: String {
    switch self {
    case .needsYou(let name): return "Claude needs you · \(name)"
    case .done(let name): return "Claude is done · \(name)"
    case .stopped(let name): return "Claude stopped · \(name)"
    }
  }
}

/// Sotto's own sessions (ADR 0085 decision 5).
///
/// The CLI lists every session on this Mac. Sotto shows only the ones it started, by the ids
/// the CLI gave it at their start, so a session of Luka's own never shows up here and is
/// never opened or counted by mistake.
public struct AgentBook: Codable, Equatable, Sendable {
  /// A finished session leaves the menu after this. The CLI keeps its conversation.
  public static let keepFinishedFor: TimeInterval = 24 * 3600
  /// The most rows the menu shows.
  public static let shown = 6

  /// Oldest first.
  public private(set) var entries: [AgentEntry] = []

  public init() {}

  public mutating func add(id: String, name: String, project: String, at now: Date) {
    guard AgentLaunch.isID(id), !entries.contains(where: { $0.id == id }) else { return }
    entries.append(AgentEntry(id: id, name: name, project: project, startedAt: now, state: .working, changedAt: now))
  }

  /// A session is working, as far as Sotto knows. Only then is the CLI asked by a clock: with
  /// nothing working and the menu closed, Sotto starts no process at all.
  public var hasWork: Bool { entries.contains { $0.state == .working } }

  /// How many wait for him, for the menu bar.
  public var waiting: Int { entries.filter { $0.state == .needsYou }.count }

  /// A session missing from this many lists in a row was removed by hand.
  public static let goneAfter = 3

  /// Takes in the CLI's list. A session that stays gone from it was removed by hand and
  /// leaves here too. One list without it proves nothing: another profile, or a service
  /// that is starting, gives an empty list too. Returns what he should hear of: only
  /// changes, and only once.
  public mutating func merge(_ listed: [AgentSession], at now: Date) -> [AgentNews] {
    var news: [AgentNews] = []
    let byID = Dictionary(listed.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    entries = entries.compactMap { entry in
      guard let session = byID[entry.id] else {
        var absent = entry
        absent.missed = (entry.missed ?? 0) + 1
        return (absent.missed ?? 0) >= Self.goneAfter ? nil : absent
      }
      var seen = entry
      seen.missed = nil
      guard session.state != entry.state else { return seen }
      var changed = seen
      changed.state = session.state
      changed.changedAt = now
      switch session.state {
      case .needsYou: news.append(.needsYou(entry.name))
      case .done: news.append(.done(entry.name))
      case .stopped: news.append(.stopped(entry.name))
      case .working: break
      }
      return changed
    }
    entries.removeAll { ($0.state == .done || $0.state == .stopped) && now.timeIntervalSince($0.changedAt) > Self.keepFinishedFor }
    return news
  }

  /// The menu's rows: what needs him first, then what works, then what is done. Newest first
  /// within each.
  public var rows: [AgentEntry] {
    func rank(_ state: AgentState) -> Int {
      switch state {
      case .needsYou: return 0
      case .working: return 1
      case .done: return 2
      case .stopped: return 3
      }
    }
    let sorted = entries.sorted { rank($0.state) != rank($1.state) ? rank($0.state) < rank($1.state) : $0.startedAt > $1.startedAt }
    return Array(sorted.prefix(Self.shown))
  }

  /// A row's words: "Needs you · sotto-fix-test-0k3 · luka-ai-hub".
  public static func title(of entry: AgentEntry) -> String {
    "\(entry.state.label) · \(entry.name) · \(entry.project)"
  }
}
