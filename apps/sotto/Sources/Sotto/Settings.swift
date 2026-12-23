import Foundation
import SottoCore

/// The few things Luka can set, kept in the app's own preferences on this Mac.
///
/// Nothing here is a secret. The engine's settings folder is a path, chosen once in the menu:
/// Sotto never looks for a login by itself and never opens what is inside that folder.
enum Settings {
  /// The installed app's own preferences. A bare build run from the command line (the golden
  /// set) has no bundle, so it is pointed at the same place by name.
  private static let defaults: UserDefaults = Bundle.main.bundleIdentifier == nil ? UserDefaults(suiteName: appDomain) ?? .standard : .standard
  static let appDomain = "dev.lukakljajic.sotto"

  static var engine: EngineSettings {
    get {
      EngineSettings(
        binary: defaults.string(forKey: "engineBinary") ?? "",
        configFolder: defaults.string(forKey: "engineConfigFolder") ?? "",
        model: defaults.string(forKey: "engineModel") ?? EngineSettings.defaultModel,
        effort: defaults.string(forKey: "engineEffort") ?? EngineSettings.defaultEffort
      )
    }
    set {
      defaults.set(newValue.configFolder, forKey: "engineConfigFolder")
      defaults.set(newValue.binary, forKey: "engineBinary")
      defaults.set(newValue.model, forKey: "engineModel")
      defaults.set(newValue.effort, forKey: "engineEffort")
    }
  }

  /// The key to talk with. A value this build does not know is the standard key.
  static var key: TriggerKey {
    get { defaults.string(forKey: "triggerKey").flatMap(TriggerKey.init) ?? .standard }
    set { defaults.set(newValue.rawValue, forKey: "triggerKey") }
  }

  /// Off until Luka switches it on (the plan, "Settings").
  static var sounds: Bool {
    get { defaults.bool(forKey: "sounds") }
    set { defaults.set(newValue, forKey: "sounds") }
  }

  static var support: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Sotto", isDirectory: true)
  }

  /// The spellings of the name that the hearing test measured on this Mac, one per line. The
  /// file is written by `npm run sotto:bakeoff -- accept` and stays on the Mac: a spelling is
  /// how one voice is heard, so it is in no repository.
  static var nameSpellings: [String] {
    let file = support.appendingPathComponent("name-spellings.txt")
    guard let text = try? String(contentsOf: file, encoding: .utf8) else { return [] }
    return text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && !$0.hasPrefix("#") }
  }
}
