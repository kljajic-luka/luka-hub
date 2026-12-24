import SottoCore
import SwiftUI

/// Sotto on the iPhone (ADR 0086). The app holds the microphone for its keyboard, keeps the
/// takes and shows what is left to set up. Only a take with a direction needs the hub and the Mac.
@main
struct SottoPhoneApp: App {
  @State private var home = Home()
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      HomeView(home: home)
        .onOpenURL { home.opened($0) }
        .onChange(of: phase, initial: true) { _, now in
          if now == .active { home.cameToFront() }
          if now == .background { home.wentAway() }
        }
    }
  }
}

/// What the screens share.
@MainActor @Observable
final class Home {
  let holder = Holder.shared
  let download = ModelDownload()
  let reader = Reader()
  let again = Again()
  let setup = Setup()
  /// The keyboard opened the app: one screen that says he can go back.
  var showsReady = false

  init() {
    #if targetEnvironment(simulator)
    Place.settings.set(ProcessInfo.processInfo.environment["SOTTO_SHOW"], forKey: "show")
    if let hub = ProcessInfo.processInfo.environment["SOTTO_HUB"] { Place.settings.set(hub, forKey: Place.hubKey) }
    #endif
    Signal.listen(.keyboard) { [setup] in MainActor.assumeIsolated { setup.refresh() } }
  }

  /// `sottophone://hold` comes from the pill. Any other address only opens the app.
  func opened(_ url: URL) {
    guard url.host() == "hold" else { return }
    showsReady = true
    holder.open()
  }

  func cameToFront() {
    holder.refresh()
    download.check()
    setup.refresh()
    // Not in the moment the keyboard opens it: that is for the microphone.
    if !showsReady { reader.readLeftOvers() }
  }

  func wentAway() {
    showsReady = false
    again.stop()
  }
}
