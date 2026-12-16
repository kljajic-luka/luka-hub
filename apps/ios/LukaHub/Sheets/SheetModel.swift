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
  var isPresented: Bool { session.id != nil }
  var presentation: Binding<Bool> {
    let generation = session.generation
    return Binding(get: { self.isPresented }, set: { shown in
      if !shown { self.session.userClosed(generation: generation) }
    })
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
    guard let id = session.id, let paint else { return "" }
    return String(format: "sheet=%@ detent=%@ paint=%.0f", id, session.large ? "large" : "medium", paint)
  }
  let probing = UserDefaults.standard.bool(forKey: "composerProbe")

  weak var page: WKWebView?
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

  func open(_ id: String, large: Bool, retarget: Bool) {
    guard webView != nil else { return }
    if !isPresented { onPresent?() }
    if session.id != id || retarget { paint = nil }
    session.open(id, large: large, retarget: retarget)
  }

  func close() {
    session.close()
    paint = nil
  }

  func painted(_ id: String, ms: Double) {
    if session.id == id { paint = ms }
  }

  func didDismiss() {
    if let id = session.didDismiss() { post(["type": "dismissed", "id": id]) }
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
  private var active: Bool { inSheet == model.isPresented }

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
  }
}

/// What the sheet shows: the page's content, edge to edge under the drag indicator.
struct SheetContent: View {
  @ObservedObject var model: SheetModel

  var body: some View {
    SheetSlot(model: model, inSheet: true)
      .ignoresSafeArea(.container, edges: .bottom)
      // A web view keeps every touch it gets, so the sheet could not be dragged by its top.
      // This strip over the drag indicator belongs to the sheet instead.
      .overlay(alignment: .top) {
        Color.clear
          .frame(height: SheetModel.grabHeight)
          .contentShape(Rectangle())
          .accessibilityHidden(true)
      }
      .presentationDetents([.medium, .large], selection: model.selection)
      .presentationDragIndicator(.visible)
      // The thread stays usable behind a half-height sheet.
      .presentationBackgroundInteraction(.enabled(upThrough: .medium))
      #if DEBUG
      .overlay(alignment: .topLeading) {
        if model.probing {
          Text(model.probeText)
            .font(.system(size: 6))
            .opacity(0.02)
            .accessibilityIdentifier("sheet-probe")
        }
      }
      #endif
  }
}

/// Presents the sheet. Its own observer, so the root view redraws only for what it shows.
struct NativeSheets: ViewModifier {
  @ObservedObject var model: SheetModel

  func body(content: Content) -> some View {
    content.sheet(isPresented: model.presentation, onDismiss: model.didDismiss) {
      SheetContent(model: model)
    }
  }
}
