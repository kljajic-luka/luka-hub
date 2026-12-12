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
    source: "window.__lukaNativeSheet = 1;",
    injectionTime: .atDocumentStart,
    forMainFrameOnly: true
  )

  @Published var isPresented = false
  @Published var detent: PresentationDetent = .medium
  @Published private(set) var webView: WKWebView?
  /// UI tests only: the last sheet's id, detent and time to paint.
  @Published private(set) var probeText = ""
  let probing = UserDefaults.standard.bool(forKey: "composerProbe")

  weak var page: WKWebView?
  var onPresent: (() -> Void)?
  private var sheetID = ""
  private var closedByPage = false

  /// The child window the page asked for. WebKit requires the configuration it hands over.
  func adopt(_ configuration: WKWebViewConfiguration, uiDelegate: WKUIDelegate) -> WKWebView {
    let child = WKWebView(frame: UIScreen.main.bounds, configuration: configuration)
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

  func handle(_ cmd: String, _ body: [String: Any]) {
    switch cmd {
    case "sheet":
      let open = body["open"] as? Bool ?? false
      guard webView != nil else { return }
      if open {
        sheetID = body["id"] as? String ?? ""
        let wanted: PresentationDetent = (body["detent"] as? String) == "large" ? .large : .medium
        if !isPresented || body["retarget"] as? Bool == true { detent = wanted }
        if !isPresented {
          onPresent?()
          isPresented = true
        }
      } else if isPresented {
        closedByPage = true
        isPresented = false
      }
    case "sheetPainted":
      let ms = (body["ms"] as? NSNumber)?.doubleValue ?? -1
      probeText = String(format: "sheet=%@ detent=%@ paint=%.0f", body["id"] as? String ?? "", detent == .large ? "large" : "medium", ms)
    default:
      break
    }
  }

  /// SwiftUI calls this after any dismissal; only a swipe is news to the page.
  func didDismiss() {
    if closedByPage {
      closedByPage = false
      return
    }
    post(["type": "dismissed", "id": sheetID])
  }

  func detentChanged() {
    guard isPresented else { return }
    post(["type": "detent", "id": sheetID, "detent": detent == .large ? "large" : "medium"])
  }

  /// A new document: its child window went with the old one.
  func pageDidStartLoading() {
    if isPresented {
      closedByPage = true
      isPresented = false
    }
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
  private var active: Bool { inSheet || !model.isPresented }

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
      .presentationDetents([.medium, .large], selection: $model.detent)
      .presentationDragIndicator(.visible)
      // The thread stays usable behind a half-height sheet.
      .presentationBackgroundInteraction(.enabled(upThrough: .medium))
      .onChange(of: model.detent) { _, _ in model.detentChanged() }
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
    content.sheet(isPresented: $model.isPresented, onDismiss: model.didDismiss) {
      SheetContent(model: model)
    }
  }
}
