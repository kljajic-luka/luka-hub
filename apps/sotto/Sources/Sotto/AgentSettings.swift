import Foundation
import SottoCore

/// The folders a session may start in. Luka picks each one in the menu, and Sotto never adds one.
enum AgentSettings {
  /// The same preferences as `Settings`: the installed app's own, or by name for a bare build.
  private static let defaults: UserDefaults = Bundle.main.bundleIdentifier == nil ? UserDefaults(suiteName: Settings.appDomain) ?? .standard : .standard

  static var projects: [AgentProject] {
    get { (defaults.stringArray(forKey: "agentProjects") ?? []).filter { $0.hasPrefix("/") }.map(AgentProject.init(path:)) }
    set { defaults.set(newValue.map(\.path), forKey: "agentProjects") }
  }

  static func add(_ path: String) {
    let project = AgentProject(path: path)
    guard path.hasPrefix("/"), !projects.contains(project) else { return }
    projects += [project]
  }

  static func remove(_ path: String) {
    projects = projects.filter { $0.path != path }
  }
}
