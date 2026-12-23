import Foundation
import SottoCore

/// What Luka sets for mail and calendar: whether Sotto may use his connectors at all, and the
/// address each mail connector sends from.
enum ActionSettings {
  /// The same preferences as `Settings`: the installed app's own, or by name for a bare build.
  private static let defaults: UserDefaults = Bundle.main.bundleIdentifier == nil ? UserDefaults(suiteName: Settings.appDomain) ?? .standard : .standard

  /// On unless he switched it off. Off, no take ever reaches a connector.
  static var connectors: Bool {
    get { defaults.object(forKey: "actionConnectors") as? Bool ?? true }
    set { defaults.set(newValue, forKey: "actionConnectors") }
  }

  /// The connectors that send mail.
  static let mailServers: [ActionServer] = [.gmail, .microsoft]

  /// The address each mail connector sends from, as he typed it. A connector cannot be asked
  /// which account it is on, so the card shows what he said here, and a mail is not sent
  /// from a connector he has not named an address for.
  static var accounts: [ActionServer: String] {
    var found: [ActionServer: String] = [:]
    for server in mailServers {
      if let address = defaults.string(forKey: "actionAccount." + server.rawValue), !address.isEmpty { found[server] = address }
    }
    return found
  }

  /// Keeps a plain address, or forgets the one that was there when the text is empty. False
  /// when the text is neither.
  @discardableResult
  static func setAccount(_ server: ActionServer, _ text: String) -> Bool {
    let address = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard address.isEmpty || ActionSheet.addresses(in: address) == [address.lowercased()] else { return false }
    defaults.set(address.isEmpty ? nil : address, forKey: "actionAccount." + server.rawValue)
    return true
  }
}
