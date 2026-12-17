import SwiftUI
import UIKit
import WebKit

/// Home, Thread and Projects in a bar at the bottom (ADR 0073 NavA, F09, F10; ADR 0075 F69).
///
/// One web view shows one screen at a time, and the page keeps all the state: the thread, each
/// draft, the Projects list and where Back goes. The app keeps pictures of the screens it left.
/// To move, it covers the web view with a picture of the current screen, lets the page change,
/// then slides the picture out and the web view in. Back from a thread follows the finger: the
/// thread moves and the picture of where it came from moves in beside it. A cancelled swipe
/// changes nothing in the page, so the draft, focus and scroll stay exactly as they were.
///
/// page → app: `nav` (a report), `navWill`, `navPainted` (see `CalmCommand`).
/// app → page: `window.__lukaNav({type: "ready" | "go", ...})` (see `apps/web/src/utils/nativeNav.ts`).
@MainActor
final class NavController: ObservableObject {
  /// Set before the page's own code runs, on a phone only. `defaults write … webNav -bool YES`
  /// turns it off, leaving the page's own Projects button and Back (the older bridge).
  static let capabilityScript = WKUserScript(
    source: "if (typeof window.webkit?.messageHandlers?.lukaApp?.postMessage === \"function\") window.__lukaNativeNav = 1;",
    injectionTime: .atDocumentStart,
    forMainFrameOnly: true
  )
  static var enabled: Bool {
    UIDevice.current.userInterfaceIdiom == .phone && !UserDefaults.standard.bool(forKey: "webNav")
  }

  @Published private(set) var state = NavState()
  /// Where a tap or a released swipe is going, before the page has got there: the bar shows it
  /// at once, and the message bar leaves at once for Projects.
  @Published private(set) var arriving: NavDestination?
  /// What the bar shows as selected.
  var shown: NavDestination? { arriving ?? state.destination }
  @Published private(set) var keyboardUp = false
  /// Where the bar's top edge is on screen, kept while the keyboard hides the bar. The message
  /// bar stays above it, and only the keyboard can lift it higher (`ComposerLayer`).
  @Published private(set) var barTop: CGFloat?
  /// From the bar's top to the bottom of the screen: the page pads its lists by this much.
  private var barInset: CGFloat = 0

  let stage: NavStage
  private var webView: WKWebView { stage.webView }

  /// The pictures of screens left behind, for an edge swipe back to them.
  private var pictures: [NavDestination: UIView] = [:]
  /// What lies over the web view while the page changes, then slides away.
  private var cover: UIView?
  private var animator: UIViewPropertyAnimator?
  private struct Pending {
    let fromApp: Bool
    let id: Int
    let from: NavDestination
    /// A finished swipe: the picture already lies in place, swap without a slide.
    let swiped: Bool
  }
  private var pending: Pending?
  private var coveredAt = Date.distantPast
  private var timeout: Task<Void, Never>?
  private var nextID = 0
  private var swipe: (under: UIView, target: NavDestination)?
  /// UI tests: whether the last swipe showed a real picture under the thread or the plain fallback.
  private var underKind = "plain"
  private var sentInset: CGFloat = -1
  /// UI tests only: what the bar last did, read through an invisible label.
  @Published private(set) var probeText = ""
  let probing = UserDefaults.standard.bool(forKey: "composerProbe")

  var isActive: Bool { state.report != nil }
  var barVisible: Bool { wantsBar && !keyboardUp }
  var wantsBar: Bool { state.report?.bar == true }
  var isMoving: Bool { cover != nil || swipe != nil || animator?.state == .active }

  init(webView: WKWebView) {
    stage = NavStage(webView: webView)
    stage.onResize = { [weak self] in self?.resized() }
    for (name, up) in [(UIResponder.keyboardWillShowNotification, true), (UIResponder.keyboardWillHideNotification, false)] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.keyboardMoved(up: up) }
      }
    }
  }

  // MARK: the page's side

  func handle(_ report: NavReport) {
    guard state.apply(report) else { return }
    sendInset()
  }

  /// The page is about to change destination: picture this one first.
  func will(id: Int) {
    if isActive, let from = state.destination, swipe == nil {
      coverCurrent(from: from)
      wait(Pending(fromApp: false, id: id, from: from, swiped: false))
    }
    send("{type:'ready',id:\(id)}")
  }

  func painted(fromApp: Bool, id: Int) {
    guard let pending, pending.fromApp == fromApp, pending.id == id else { return }
    reveal()
  }

  /// A new document: its reports and pictures went with the old one.
  func pageDidStartLoading() {
    animator?.stopAnimation(true)
    animator = nil
    endSwipe()
    removeCover()
    pending = nil
    arriving = nil
    timeout?.cancel()
    pictures.removeAll()
    state.reset()
    sentInset = -1
  }

  // MARK: the bar

  func select(_ destination: NavDestination) {
    guard let current = state.destination, state.canSelect(destination), swipe == nil else { return }
    if HubSettings.hapticsEnabled { UISelectionFeedbackGenerator().selectionChanged() }
    nextID += 1
    if destination != current {
      coverCurrent(from: current)
      wait(Pending(fromApp: true, id: nextID, from: current, swiped: false))
      arriving = destination
    }
    send("{type:'go',to:'\(destination.rawValue)',id:\(nextID)}")
  }

  func barMoved(frame: CGRect) {
    let bottom = stage.convert(stage.bounds, to: nil).maxY
    barInset = max(0, bottom - frame.minY)
    if barTop.map({ abs($0 - frame.minY) > 0.5 }) ?? true { barTop = frame.minY }
    sendInset()
  }

  // MARK: Back with the finger (F09)

  /// At touch-down on the left edge: only a settled thread with somewhere to go back to.
  func canBeginSwipe() -> Bool {
    isActive && state.backTarget != nil && !isMoving && pending == nil && !keyboardUp
  }

  func swipeMoved(x: CGFloat) {
    guard let target = state.backTarget else { return }
    let width = stage.bounds.width
    if swipe == nil {
      let under = picture(of: target)
      underKind = under === pictures[target] ? "picture" : "plain"
      stage.insertSubview(under, belowSubview: webView)
      swipe = (under, target)
    }
    let x = min(max(0, x), width)
    webView.transform = CGAffineTransform(translationX: x, y: 0)
    swipe?.under.transform = CGAffineTransform(translationX: x - width, y: 0)
  }

  func swipeEnded(x: CGFloat, velocity: CGFloat) {
    guard let (under, _) = swipe else { return }
    let width = stage.bounds.width
    let commit = NavState.commits(translation: x, velocity: velocity, width: width)
    let distance = commit ? width - x : -x
    let animator = Self.spring(velocity: distance == 0 ? 0 : velocity / distance)
    animator.addAnimations {
      self.webView.transform = commit ? CGAffineTransform(translationX: width, y: 0) : .identity
      under.transform = commit ? .identity : CGAffineTransform(translationX: -width, y: 0)
    }
    animator.addCompletion { [weak self] position in
      guard let self, position == .end else { return }
      if commit {
        // The picture now covers the screen; the page goes back behind it.
        self.swipe = nil
        self.cover = under
        self.coveredAt = Date()
        self.arriving = self.state.backTarget
        self.nextID += 1
        self.wait(Pending(fromApp: true, id: self.nextID, from: .thread, swiped: true))
        self.send("{type:'go',to:'back',id:\(self.nextID)}")
        self.log("under=\(self.underKind) swipe back")
      } else {
        self.endSwipe()
        self.log("under=\(self.underKind) swipe cancelled")
      }
    }
    self.animator = animator
    animator.startAnimation()
  }

  /// Interrupted before release (a sheet, the keyboard, the app leaving): the thread settles back.
  /// Once released, the swipe's own spring decides and is left to finish.
  func swipeCancelled() {
    guard swipe != nil, animator?.state != .active else { return }
    swipeEnded(x: 0, velocity: 0)
  }

  // MARK: moving

  /// Puts a picture of what is on screen over the web view. Mid-slide that is both halves as
  /// they stand, so a second tap carries on from where the first one is, with no flash.
  private func coverCurrent(from: NavDestination) {
    let moving = animator?.state == .active
    if moving {
      animator?.stopAnimation(true)
      animator = nil
    }
    let picture: UIView
    if moving || cover != nil, let composite = stage.snapshotView(afterScreenUpdates: false) {
      picture = composite
    } else if let shot = webView.snapshotView(afterScreenUpdates: false) {
      picture = shot
      pictures[from] = shot
    } else {
      picture = Self.plain(stage.bounds)
    }
    endSwipe()
    removeCover()
    webView.transform = .identity
    picture.frame = stage.bounds
    picture.transform = .identity
    stage.addSubview(picture)
    cover = picture
    coveredAt = Date()
  }

  private func wait(_ next: Pending) {
    pending = next
    timeout?.cancel()
    // A page that never says it painted still gets its screen back.
    timeout = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 600_000_000)
      guard !Task.isCancelled, let self, self.pending?.id == next.id else { return }
      self.reveal()
    }
  }

  /// The page painted the new screen: slide the picture out and the web view in.
  private func reveal() {
    guard let pending else { return }
    self.pending = nil
    arriving = nil
    timeout?.cancel()
    guard let cover, let to = state.destination else { return removeCover() }
    let direction = NavState.direction(from: pending.from, to: to)
    let waited = Int(Date().timeIntervalSince(coveredAt) * 1000)
    if pending.swiped || direction == 0 || UIAccessibility.isReduceMotionEnabled {
      webView.transform = .identity
      removeCover()
      log("wait=\(waited) \(pending.from.rawValue)>\(to.rawValue) \(pending.swiped ? "swiped" : "instant")")
      announce()
      return
    }
    let width = stage.bounds.width
    webView.transform = CGAffineTransform(translationX: direction * width, y: 0)
    let animator = Self.spring(velocity: 0)
    animator.addAnimations {
      self.webView.transform = .identity
      cover.transform = CGAffineTransform(translationX: -direction * width, y: 0)
    }
    animator.addCompletion { [weak self] position in
      guard let self, position == .end, self.cover === cover else { return }
      self.removeCover()
      self.announce()
    }
    self.animator = animator
    animator.startAnimation()
    log("wait=\(waited) \(pending.from.rawValue)>\(to.rawValue) slide")
  }

  private func removeCover() {
    guard let cover else { return }
    cover.removeFromSuperview()
    cover.transform = .identity
    self.cover = nil
  }

  private func endSwipe() {
    guard let swipe else { return }
    swipe.under.removeFromSuperview()
    swipe.under.transform = .identity
    self.swipe = nil
    webView.transform = .identity
  }

  /// The picture of a screen left behind, or the plain background where there is none (a cold
  /// start straight into a thread) or it was taken at another size (the phone turned).
  private func picture(of destination: NavDestination) -> UIView {
    // The keyboard changes the height and the picture keeps its own: the top is what shows.
    if let shot = pictures[destination], shot.superview == nil, shot.bounds.width == stage.bounds.width {
      shot.frame = CGRect(origin: .zero, size: shot.bounds.size)
      return shot
    }
    return Self.plain(stage.bounds)
  }

  private static func plain(_ frame: CGRect) -> UIView {
    let view = UIView(frame: frame)
    view.backgroundColor = UIColor(named: "HubBackground")
    return view
  }

  /// One spring for every move: critically damped, about 0.4 s, carrying the finger's speed.
  private static func spring(velocity: CGFloat) -> UIViewPropertyAnimator {
    let timing = UISpringTimingParameters(dampingRatio: 1, initialVelocity: CGVector(dx: velocity, dy: 0))
    let animator = UIViewPropertyAnimator(duration: 0.42, timingParameters: timing)
    animator.isInterruptible = true
    return animator
  }

  private func resized() {
    // Turning the phone ends any move where it was going; old pictures no longer fit.
    if let animator, animator.state == .active {
      animator.stopAnimation(false)
      animator.finishAnimation(at: .end)
    }
    if swipe != nil { endSwipe() }
    if let cover { cover.frame = CGRect(origin: .zero, size: cover.bounds.size) }
    // Only a turn makes the pictures wrong; the keyboard only changes the height.
    pictures = pictures.filter { $0.value.bounds.width == stage.bounds.width }
  }

  private func keyboardMoved(up: Bool) {
    guard keyboardUp != up else { return }
    // In the keyboard's own update, not an animation of ours: the message bar then moves on the
    // keyboard's one curve from above the bar to above the keys, with no overshoot.
    keyboardUp = up
    if up { swipeCancelled() }
    sendInset()
  }

  /// The page pads its own lists (Projects) by the bar's height.
  private func sendInset() {
    let inset = barVisible ? barInset : 0
    guard inset != sentInset else { return }
    sentInset = inset
    webView.evaluateJavaScript(
      "document.documentElement.style.setProperty('--native-nav-h','\(Int(inset.rounded()))px')", completionHandler: nil)
  }

  private func send(_ message: String) {
    webView.evaluateJavaScript("window.__lukaNav && window.__lukaNav(\(message))", completionHandler: nil)
  }

  private func announce() {
    UIAccessibility.post(notification: .screenChanged, argument: nil)
  }

  private func log(_ text: String) {
    guard probing else { return }
    probeText = "nav=\(state.destination?.rawValue ?? "-") back=\(state.report?.back.rawValue ?? "-") \(text)"
  }
}

/// The web view, with room beside it for the pictures that slide.
final class NavStage: UIView {
  let webView: WKWebView
  var onResize: (() -> Void)?
  private var lastSize: CGSize = .zero

  init(webView: WKWebView) {
    self.webView = webView
    super.init(frame: .zero)
    clipsToBounds = true
    backgroundColor = UIColor(named: "HubBackground")
    addSubview(webView)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func layoutSubviews() {
    super.layoutSubviews()
    // Bounds and centre, not frame: the web view may be moved by a transform.
    webView.bounds = CGRect(origin: .zero, size: bounds.size)
    webView.center = CGPoint(x: bounds.midX, y: bounds.midY)
    if bounds.size != lastSize {
      lastSize = bounds.size
      onResize?()
    }
  }
}

/// The bar: Home, Thread and Projects. Hidden while typing (NavA), so the keyboard has the room.
struct NavBar: View {
  @ObservedObject var nav: NavController
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  /// Landscape on a phone: icon beside label, as the system's own bar does, to keep the height.
  @Environment(\.verticalSizeClass) private var verticalSizeClass
  private var compact: Bool { verticalSizeClass == .compact }

  var body: some View {
    HStack(spacing: 2) {
      ForEach(NavDestination.allCases, id: \.self) { destination in
        tab(destination)
      }
    }
    .padding(compact ? 2 : 4)
    .modifier(BarSurface(shape: Capsule(), solid: reduceTransparency))
    .frame(maxWidth: compact ? 520 : .infinity)
    .padding(.horizontal, 16)
    .padding(.top, 4)
    .padding(.bottom, 2)
    // Like the system's tab bar: the labels stop growing at the larger text sizes, and a long
    // press shows the tab in the Large Content Viewer instead.
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nav-bar")
  }

  private func tab(_ destination: NavDestination) -> some View {
    let selected = nav.shown == destination
    let enabled = nav.state.canSelect(destination)
    return Button {
      nav.select(destination)
    } label: {
      let layout = compact ? AnyLayout(HStackLayout(spacing: 6)) : AnyLayout(VStackLayout(spacing: 2))
      layout {
        Image(systemName: selected ? destination.symbol + ".fill" : destination.symbol)
          .font(.system(size: compact ? 16 : 18, weight: .medium))
          .frame(height: compact ? 20 : 22)
        Text(destination.title)
          .font((compact ? Font.footnote : .caption2).weight(selected ? .semibold : .medium))
          .lineLimit(1)
          .minimumScaleFactor(0.8)
      }
      .foregroundStyle(selected ? HubPalette.accentInk : HubPalette.inkSecondary)
      .frame(maxWidth: .infinity, minHeight: compact ? 44 : 48)
      .background {
        if selected { Capsule().fill(HubPalette.accentTint) }
      }
      .contentShape(Capsule())
      .opacity(enabled ? 1 : 0.4)
    }
    .buttonStyle(.plain)
    .disabled(!enabled)
    .accessibilityLabel(destination.title)
    .accessibilityAddTraits(selected ? .isSelected : [])
    .accessibilityHint(enabled ? "" : "No conversation yet")
    .accessibilityIdentifier("nav-\(destination.rawValue)")
    .accessibilityShowsLargeContentViewer {
      Label(destination.title, systemImage: destination.symbol)
    }
  }
}
