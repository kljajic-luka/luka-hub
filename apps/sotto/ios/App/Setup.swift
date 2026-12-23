import Foundation
import Observation

/// What iOS and the keyboard say about the three steps. The microphone's state is the `Holder`'s.
@MainActor @Observable
final class Setup {
  /// Sotto is in the list of keyboards in Settings.
  private(set) var keyboardAdded = false
  /// The keyboard reached the shared folder, which it can only do with Full Access. It says so
  /// each time it comes into view. Nothing tells an app that the switch was turned off later:
  /// the keyboard itself says that.
  private(set) var fullAccessSeen = false

  func refresh() {
    let keyboards = UserDefaults.standard.stringArray(forKey: "AppleKeyboards") ?? []
    let own = "\(Bundle.main.bundleIdentifier ?? "").keyboard"
    keyboardAdded = keyboards.contains { $0.hasPrefix(own) }
    fullAccessSeen = keyboardAdded && Place.read(KeyboardSeen.self, from: KeyboardSeen.file) != nil
  }
}
