import UIKit

/// The app's light or dark, changed in one step (ADR 0073 F70 A, M11).
///
/// When the system's appearance changed, iOS cross-faded the app for half a second from one
/// theme to the other; in the middle the page's words and its background met at the same grey
/// (a near-blank frame) and Soot's body vanished into the page for a frame. Now the window is
/// always pinned to the style the app wants, so the system's change animates nothing here; this
/// controller then flips the window at once, under a picture of the last frame, and takes the
/// picture away when the page says it painted the new theme (`themePainted`), or after
/// `coverLimit` for a page that never says so. The reader sees the old frame, then the new one.
///
/// The style: Luka's saved theme from the page's switch, else the system's.
@MainActor
final class Appearance {
  /// The page's choice: "light", "dark" or "system" (or nil before the page said anything).
  var saved: String? {
    didSet { apply() }
  }
  private(set) var covering = false
  /// How many times the window changed style (for tests and the probe).
  private(set) var changes = 0

  private weak var window: UIWindow?
  private var system: UIUserInterfaceStyle = .unspecified
  private var cover: UIView?
  private var coverID = 0
  private let coverLimit: TimeInterval
  private var registration: UITraitChangeRegistration?

  /// Whether the app is in front. A change that comes while it is not (Settings, Control Center,
  /// the evening switch while the app sleeps) is applied at once when it comes back.
  private let isActive: @MainActor () -> Bool

  init(saved: String? = nil, coverLimit: TimeInterval = 0.6,
       isActive: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState != .background }) {
    self.saved = saved
    self.coverLimit = coverLimit
    self.isActive = isActive
  }

  nonisolated static func resolve(saved: String?, system: UIUserInterfaceStyle) -> UIUserInterfaceStyle {
    switch saved {
    case "light": return .light
    case "dark": return .dark
    default: return system == .light ? .light : .dark
    }
  }

  /// Pins `window` from now on and follows the system through its scene, whose traits the
  /// window's own override never changes.
  func attach(_ window: UIWindow, system: UIUserInterfaceStyle? = nil) {
    guard self.window !== window else { return }
    self.window = window
    self.system = system ?? window.windowScene?.traitCollection.userInterfaceStyle ?? .unspecified
    if let scene = window.windowScene {
      registration = scene.registerForTraitChanges([UITraitUserInterfaceStyle.self]) { [weak self] (scene: UIWindowScene, _) in
        self?.systemChanged(scene.traitCollection.userInterfaceStyle)
      }
    }
    // The first pin happens before anything is on screen: no cover.
    let style = Self.resolve(saved: saved, system: self.system)
    if window.overrideUserInterfaceStyle != style {
      UIView.performWithoutAnimation { window.overrideUserInterfaceStyle = style }
    }
  }

  /// How long after the system's change the window flips (see the type comment). Debug builds
  /// take `-qaThemeDelay <seconds>` to measure it.
  var systemDelay: TimeInterval = {
    #if DEBUG
    if UserDefaults.standard.object(forKey: "qaThemeDelay") != nil { return UserDefaults.standard.double(forKey: "qaThemeDelay") }
    #endif
    return 0.6
  }()
  private var pending: DispatchWorkItem?

  private var waitingForFront = false

  func systemChanged(_ style: UIUserInterfaceStyle) {
    guard style != .unspecified, style != system else { return }
    system = style
    pending?.cancel()
    pending = nil
    // Not on screen: no fade to wait out. The flip happens the moment the app is back.
    guard isActive() else {
      waitingForFront = true
      return
    }
    let work = DispatchWorkItem { [weak self] in self?.apply() }
    pending = work
    DispatchQueue.main.asyncAfter(deadline: .now() + systemDelay, execute: work)
  }

  /// The app is in front again: a change from while it was away lands now, with no delay
  /// (`systemDelay` is only for iOS's own cross-fade, which plays while the app is on screen).
  func sceneBecameActive() {
    guard waitingForFront else { return }
    waitingForFront = false
    pending?.cancel()
    pending = nil
    apply()
  }

  /// The page painted its new theme: the picture comes off at once.
  func pagePainted() {
    removeCover()
  }

  private func apply() {
    guard let window else { return }
    let style = Self.resolve(saved: saved, system: system)
    guard window.overrideUserInterfaceStyle != style else { return }
    changes += 1
    if cover == nil, window.bounds.width > 0, let picture = window.snapshotView(afterScreenUpdates: false) {
      picture.frame = window.bounds
      picture.isUserInteractionEnabled = false
      picture.accessibilityElementsHidden = true
      window.addSubview(picture)
      cover = picture
    }
    covering = cover != nil
    coverID += 1
    let id = coverID
    UIView.performWithoutAnimation {
      window.overrideUserInterfaceStyle = style
      window.layoutIfNeeded()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + coverLimit) { [weak self] in
      guard let self, id == self.coverID else { return }
      self.removeCover()
    }
  }

  private func removeCover() {
    cover?.removeFromSuperview()
    cover = nil
    covering = false
  }
}
