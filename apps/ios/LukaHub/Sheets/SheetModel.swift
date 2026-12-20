import SwiftUI
import WebKit

/// Native sheets that show web content (ADR 0048 F5).
///
/// The page opens one child window at launch (`about:blank#luka-sheet`); it shares the page's
/// process, so the page renders its inspector and file previews into it as ordinary React
/// portals. The app keeps that web view in the window, hidden behind the page, so it is laid
/// out and painting before a sheet is ever asked for, and moves it into a SwiftUI sheet when
/// the page says `{cmd: "sheet", open: true}`. Swiping the sheet away tells the page.
///
/// app → page: `window.__lukaSheet({type: "dismissed" | "detent", ...})`
@MainActor
final class SheetModel: ObservableObject {
  static let windowURL = "about:blank#luka-sheet"
  /// The page's content starts below this (`padding-top` of `.native-sheet-content`).
  static let grabHeight: CGFloat = 26

  /// Set before the page's own code runs. `defaults write … webSheets -bool YES` is the way back.
  static let capabilityScript = WKUserScript(
    source: """
      if (typeof window.webkit?.messageHandlers?.lukaApp?.postMessage === "function") {
        window.__lukaNativeSheet = 1;
        window.__lukaCalmRoot = 1;
      }
      """,
    injectionTime: .atDocumentStart,
    forMainFrameOnly: true
  )

  @Published private var session = SheetSession()
  let discovery = DiscoveryPresenter()
  var canShowDiscovery: Bool { !session.settingsWanted }
  var discoveryOnScreen: Bool { session.onScreen == .discovery }
  func showDiscovery() {
    if !isPresented { onPresent?() }
    session.showDiscovery()
  }
  func hideDiscovery() { session.hideDiscovery() }

  /// The page's sheet, Settings, or one of them still leaving (ADR 0075 F36).
  var isPresented: Bool { session.isActive }
  var hostsWebView: Bool { session.hostsWebView }
  /// The one presentation. SwiftUI writes nil when the reader closes it (swipe, a touch
  /// outside, Done); the getter going nil makes SwiftUI close it.
  var presentation: Binding<SheetKind?> {
    let generation = session.generation
    let kind = session.presented
    return Binding(get: { self.session.presented }, set: { next in
      if next == nil, let kind { self.session.userClosed(kind, generation: generation) }
    })
  }
  /// A picture of the content the page took away while its sheet was still on screen (F11).
  @Published private(set) var cover: UIView?

  var detents: Set<PresentationDetent> {
    session.fixed && session.large ? [.large] : [.medium, .large]
  }
  // SwiftUI writes this binding on interactive changes. Updating the model from
  // the page never invokes the setter, unlike observing every detent change.
  var selection: Binding<PresentationDetent> {
    let generation = session.generation
    return Binding(get: { self.session.large ? .large : .medium }, set: { value in
      guard value == .large || value == .medium, let id = self.session.id,
            self.session.resize(large: value == .large, generation: generation) else { return }
      self.post(["type": "detent", "id": id, "detent": self.session.large ? "large" : "medium"])
    })
  }
  @Published private(set) var webView: WKWebView?
  /// UI tests only: the last sheet's id, detent and time to paint.
  @Published private var paint: Double?
  var probeText: String {
    // A sheet on its way out: does it still hold the page's content, or a picture of it (F11)?
    if session.id == nil, session.hostsWebView {
      return "sheet=closing host=\(webInSheet ? "sheet" : "page") cover=\(cover != nil ? 1 : 0)"
    }
    guard let id = session.id, let paint else { return "" }
    let left = lastLeave.map { " left=\($0)" } ?? ""
    return String(format: "sheet=%@ detent=%@ paint=%.0f", id, session.large ? "large" : "medium", paint) + left
  }
  /// UI tests only: how the last page sheet left. "sheet" when its content rode it to the end,
  /// "+cover" when that content was the app's picture of what the page had already removed.
  private var lastLeave: String?
  let probing = UserDefaults.standard.bool(forKey: "composerProbe")

  weak var page: WKWebView?
  /// Which slot holds the web view (UI tests read it through the probe).
  fileprivate(set) var webInSheet = false
  var onPresent: (() -> Void)?

  /// The child window the page asked for. WebKit requires the configuration it hands over.
  func adopt(_ configuration: WKWebViewConfiguration, uiDelegate: WKUIDelegate) -> WKWebView {
    let child = WKWebView(frame: page?.bounds ?? .zero, configuration: configuration)
    child.uiDelegate = uiDelegate
    child.isOpaque = false
    child.backgroundColor = .clear
    child.scrollView.backgroundColor = .clear
    child.scrollView.contentInsetAdjustmentBehavior = .never
    child.scrollView.bounces = false
    child.scrollView.isScrollEnabled = false // the content scrolls inside its own scrollers
    #if DEBUG
    child.isInspectable = true
    #endif
    webView = child
    return child
  }

  func open(_ id: String, large: Bool, retarget: Bool, fixed: Bool = false) {
    guard webView != nil else { return }
    if !isPresented { onPresent?() }
    // The same content growing (F40) or coming back is already painted.
    if session.id != id { paint = nil }
    session.open(id, large: large, retarget: retarget, fixed: fixed)
    cover = nil
  }

  func close() {
    // The page has removed the content in the same task that posted this, and WebKit paints
    // that removal after this message: the sheet's web view still shows it now (F11).
    if session.close(), let web = webView, web.window != nil {
      cover = web.snapshotView(afterScreenUpdates: false)
    }
    paint = nil
  }

  /// Settings, from the gear, the offline screen or the page (ADR 0075 F36: one sheet).
  func showSettings() {
    if !isPresented { onPresent?() }
    session.showSettings()
  }

  func painted(_ id: String, ms: Double) {
    if session.id == id { paint = ms }
  }

  /// The sheet finished leaving. Tells the page once, and only when the reader closed it.
  func didDismiss() {
    if session.hostsWebView { lastLeave = (webInSheet ? "sheet" : "page") + (cover != nil ? "+cover" : "") }
    let wasDiscovery = discoveryOnScreen
    let dismissed = session.didDismiss()
    if wasDiscovery { discovery.didDismiss() }
    if session.coverID == nil { cover = nil }
    if let dismissed { post(["type": "dismissed", "id": dismissed]) }
  }

  /// A new document: its child window went with the old one.
  func pageDidStartLoading() {
    close()
    webView?.removeFromSuperview()
    webView = nil
  }

  private func post(_ message: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: message),
          let json = String(data: data, encoding: .utf8) else { return }
    page?.evaluateJavaScript("window.__lukaSheet && window.__lukaSheet(\(json))", completionHandler: nil)
  }
}

/// Holds the sheet's web view while `active`. Two of these exist: one behind the page (so the
/// web view keeps painting between sheets) and one inside the presented sheet.
struct SheetSlot: UIViewRepresentable {
  @ObservedObject var model: SheetModel
  /// The slot inside the presented sheet; the other one holds the web view between sheets.
  let inSheet: Bool
  /// The web view stays in the sheet until the sheet has finished leaving (F11).
  private var active: Bool { inSheet == model.hostsWebView }

  func makeUIView(context: Context) -> UIView {
    let view = UIView()
    view.backgroundColor = .clear
    return view
  }

  func updateUIView(_ view: UIView, context: Context) {
    guard active, let web = model.webView, web.superview !== view else { return }
    web.frame = view.bounds
    web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(web)
    model.webInSheet = inSheet
  }
}

/// A picture the app holds over the sheet's content while the sheet leaves (F11).
private struct SheetCover: UIViewRepresentable {
  let picture: UIView

  func makeUIView(context: Context) -> UIView {
    let view = UIView()
    view.isUserInteractionEnabled = false
    return view
  }

  func updateUIView(_ view: UIView, context: Context) {
    guard picture.superview !== view else { return }
    view.subviews.forEach { $0.removeFromSuperview() }
    picture.frame = view.bounds
    picture.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(picture)
  }
}

/// What the sheet shows: the page's content, edge to edge under the drag indicator.
struct SheetContent: View {
  @ObservedObject var model: SheetModel

  var body: some View {
    SheetSlot(model: model, inSheet: true)
      .overlay {
        if let cover = model.cover {
          SheetCover(picture: cover).accessibilityHidden(true)
        }
      }
      .ignoresSafeArea(.container, edges: .bottom)
      // A web view keeps every touch it gets, so the sheet could not be dragged by its top.
      // This strip over the drag indicator belongs to the sheet instead.
      .overlay(alignment: .top) {
        Color.clear
          .frame(height: SheetModel.grabHeight)
          .contentShape(Rectangle())
          .accessibilityHidden(true)
      }
      .presentationDetents(model.detents, selection: model.selection)
      .presentationDragIndicator(.visible)
      // Only the sheet is live (ADR 0075 F36): the page behind dims, a touch there closes the
      // sheet, and VoiceOver stays inside it.
      #if DEBUG
      .overlay(alignment: .topLeading) {
        if model.probing {
          Text(model.probeText)
            .font(.system(size: 6))
            // Read by UI tests only: clear ink keeps it in the accessibility tree and out of every screenshot.
            .foregroundStyle(.clear)
            .accessibilityIdentifier("sheet-probe")
        }
      }
      #endif
  }
}

/// The app's one sheet presenter: the page's sheet or Settings, one at a time (ADR 0075 F36).
/// Its own observer, so the root view redraws only for what it shows.
struct NativeSheets<Settings: View>: ViewModifier {
  @ObservedObject var model: SheetModel
  @ViewBuilder let settings: () -> Settings

  func body(content: Content) -> some View {
    content.sheet(item: model.presentation, onDismiss: model.didDismiss) { kind in
      switch kind {
      case .web: SheetContent(model: model)
      case .settings: settings()
      case .discovery:
        if let nav = model.discovery.controller { DiscoverySurface(navigation: nav) }
      }
    }
  }
}
