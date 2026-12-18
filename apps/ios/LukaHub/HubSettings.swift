import Foundation

/// Where the hub lives. Defaults to `LukaHubDefaultURL` in Info.plist (the Mac's Tailscale Serve
/// address); Luka can change it in the in-app Settings sheet. Tailscale supplies the login.
enum HubSettings {
  private static let key = "hubURL"

  static var defaultURL: URL {
    let raw = Bundle.main.object(forInfoDictionaryKey: "LukaHubDefaultURL") as? String
    return URL(string: raw ?? "") ?? URL(string: "https://lukas-macbook-air.tail4850c4.ts.net")!
  }

  static var hubURL: URL {
    get {
      if let raw = UserDefaults.standard.string(forKey: key), let url = normalized(raw) { return url }
      return defaultURL
    }
    set {
      UserDefaults.standard.set(newValue.absoluteString, forKey: key)
    }
  }

  /// The Haptics switch in Settings (on by default).
  static var hapticsEnabled: Bool {
    get { UserDefaults.standard.object(forKey: hapticsKey) as? Bool ?? true }
    set { UserDefaults.standard.set(newValue, forKey: hapticsKey) }
  }
  static let hapticsKey = "hapticsEnabled"

  /// The Sounds switch in Settings (off by default, ADR 0048 E4): sent, needs you, done.
  static var soundsEnabled: Bool {
    get { UserDefaults.standard.object(forKey: soundsKey) as? Bool ?? false }
    set { UserDefaults.standard.set(newValue, forKey: soundsKey) }
  }
  static let soundsKey = "soundsEnabled"
  static let calmUiKey = "calmUi"
  /// The Calm UI switch in Settings (ADR 0066, ADR 0071). On when nothing is stored (plan slice
  /// 21); a stored choice, on or off, always wins and is never rewritten.
  static var calmUi: Bool {
    get { storedSwitch(calmUiKey, orElse: true) }
    set { UserDefaults.standard.set(newValue, forKey: calmUiKey) }
  }

  /// A Settings switch: `fallback` while nothing is stored, else the stored value. `bool(forKey:)`
  /// reads it, because a launch argument such as `-calmUi NO` arrives as a string, not a Bool.
  static func storedSwitch(_ key: String, orElse fallback: Bool, in defaults: UserDefaults = .standard) -> Bool {
    defaults.object(forKey: key) == nil ? fallback : defaults.bool(forKey: key)
  }

  /// The page's last theme ("light" or "dark"), so the next launch starts in the same colours.
  static var lastTheme: String? {
    get { UserDefaults.standard.string(forKey: "hubTheme") }
    set { UserDefaults.standard.set(newValue, forKey: "hubTheme") }
  }

  static func reset() {
    UserDefaults.standard.removeObject(forKey: key)
  }

  /// Accepts "host", "host:port" or a full URL; returns nil for anything that isn't http(s).
  static func normalized(_ raw: String) -> URL? {
    var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty { return nil }
    if !text.contains("://") { text = "https://\(text)" }
    guard var components = URLComponents(string: text),
          let scheme = components.scheme?.lowercased(),
          scheme == "https" || scheme == "http",
          let host = components.host, !host.isEmpty else { return nil }
    components.scheme = scheme
    if components.path == "/" { components.path = "" }
    return components.url
  }
}
