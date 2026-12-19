// # REASON: no credentials in this file; it holds SwiftUI views and the hub's public address setting.
import ActivityKit
import SwiftUI
import UserNotifications

@main
struct LukaHubApp: App {
  @StateObject private var model = HubModel()

  init() {
    _ = VoiceRecorder.shared // registers the Live Activity Stop button handler early
    UNUserNotificationCenter.current().delegate = NotificationRouter.shared
    // A Live Activity left over from a run the system ended can't stop anything any more.
    Task {
      for activity in Activity<RecordingActivityAttributes>.activities {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
  }

  var body: some Scene {
    WindowGroup {
      ContentView(model: model)
        .onOpenURL { url in
          model.handleDeepLink(url)
        }
        .onAppear {
          NotificationRouter.shared.openThread = { tid in
            if let url = URL(string: "lukahub://thread/\(tid)") { model.handleDeepLink(url) }
          }
        }
    }
  }
}

struct ContentView: View {
  @ObservedObject var model: HubModel
  @Environment(\.scenePhase) private var scenePhase
  @State private var dismissedSigningBanner = false

  var body: some View {
    ZStack {
      Color("HubBackground").ignoresSafeArea()
        // Pins the window's light or dark from the first frame, before the page loads (F70 A).
        .background(WindowReader { window in model.appearance.attach(window) })
      // Edge to edge (the page pads itself for the notch and home bar), but not under the
      // keyboard: the web view shrinks above it, so the composer rises with the keyboard
      // instead of the page scrolling to find the caret.
      // The sheets' web view waits here, behind the page, laid out and painting.
      SheetSlot(model: model.sheets, inSheet: false)
        .ignoresSafeArea(.container)
        .accessibilityHidden(true)
      HubWebView(model: model)
        .ignoresSafeArea(.container)
        .opacity(model.loadError == nil && model.hasPainted && !model.returning ? 1 : 0)
        .accessibilityHidden(!model.hasPainted || model.returning || model.loadError != nil)

      // The message bar sits on the keyboard (or on the app's bar) and the page leaves room for it.
      if model.loadError == nil && model.hasPainted {
        Group {
          ComposerLayer(composer: model.composer, nav: model.nav)
          NavLayer(nav: model.nav)
        }
        .opacity(model.returning ? 0 : 1)
        .accessibilityHidden(model.returning)
        .allowsHitTesting(!model.returning)
      }

      if let error = model.loadError {
        OfflineView(message: error, retry: model.load, settings: model.sheets.showSettings)
      } else if !model.hasPainted || model.returning {
        ConnectingView(isSlow: model.isSlowLoading, retry: model.load, settings: model.sheets.showSettings)
      }

      if model.hasPainted, !model.returning, !dismissedSigningBanner, let warning = SigningInfo.expiryBannerText {
        VStack {
          SigningBanner(message: warning) {
            dismissedSigningBanner = true
          }
          Spacer()
        }
        .padding(.top, 8)
        .padding(.horizontal, 12)
      }
    }
    // One presenter for every sheet, Settings included (ADR 0075 F36).
    .modifier(NativeSheets(model: model.sheets) { SettingsView(model: model) })
    .onChange(of: scenePhase) { _, phase in
      if phase == .active {
        model.onSceneActive()
      } else if phase == .background {
        model.onSceneBackground()
      }
    }
    // Light or dark: the window is pinned by `model.appearance` (the page's switch, else the
    // system's), which changes it in one step instead of the system's cross-fade (F70 A).
  }
}

/// The native composer (ADR 0048 F4), pinned to the bottom safe area: above the home bar,
/// or riding the keyboard. It reports its top edge so the page can end the thread there.
private struct ComposerLayer: View {
  @ObservedObject var composer: ComposerModel
  @ObservedObject var nav: NavController

  var body: some View {
    // Above the app's bar while it shows, above the keyboard while typing. Worked out in the same
    // layout pass as the keyboard's, so the message bar moves on the keyboard's one curve.
    GeometryReader { proxy in
      let bottom = proxy.frame(in: .global).maxY
      let room = nav.wantsBar ? max(0, bottom - (nav.barTop ?? bottom)) : 0
      bar(room: room)
    }
    #if DEBUG
    .overlay(alignment: .topLeading) {
      if composer.probing {
        Text(composer.probeText)
          .font(.system(size: 6))
          // Read by UI tests only: clear ink keeps it in the accessibility tree and out of every screenshot.
          .foregroundStyle(.clear)
          .accessibilityIdentifier("composer-probe")
      }
    }
    #endif
    .animation(.easeOut(duration: 0.12), value: composer.isVisible)
  }

  private func bar(room: CGFloat) -> some View {
    VStack(spacing: 0) {
      Spacer(minLength: 0)
      // Projects has no message bar: hide it at once rather than when the page notices.
      if composer.isVisible && nav.shown != .projects {
        ComposerBar(model: composer)
          .onGeometryChange(for: CGFloat.self) { proxy in
            proxy.frame(in: .global).minY
          } action: { top in
            composer.barMoved(top: top)
          }
          .onGeometryChange(for: CGRect.self) { proxy in
            proxy.frame(in: .global)
          } action: { frame in
            nav.messageBarFrame = frame
          }
          .onDisappear { nav.messageBarFrame = nil }
          .transition(.opacity)
      }
      Color.clear.frame(height: room)
    }
    // While its screen moves the message bar waits, hidden; a picture of it moves instead (F10 A).
    // Still laid out, so the page keeps its room.
    .opacity(nav.messageBarHeld ? 0 : 1)
    .allowsHitTesting(!nav.messageBarHeld)
    .accessibilityHidden(nav.messageBarHeld)
    .animation(!nav.messageBarHeld && nav.messageBarFadesIn ? .easeOut(duration: 0.15) : nil, value: nav.messageBarHeld)
  }
}

/// Home, Thread and Projects (ADR 0073 NavA). Pinned above the home bar and left there while
/// the keyboard is up: it fades out then, and the message bar rides the keyboard alone.
private struct NavLayer: View {
  @ObservedObject var nav: NavController

  var body: some View {
    VStack(spacing: 0) {
      Spacer(minLength: 0)
      if nav.barVisible {
        NavBar(nav: nav)
          .onGeometryChange(for: CGRect.self) { proxy in
            proxy.frame(in: .global)
          } action: { frame in
            nav.barMoved(frame: frame)
          }
          .transition(.opacity)
      }
    }
    .ignoresSafeArea(.keyboard)
    #if DEBUG
    .overlay(alignment: .topTrailing) {
      if nav.probing {
        Text(nav.probeText)
          .font(.system(size: 6))
          // Read by UI tests only: clear ink keeps it in the accessibility tree and out of every screenshot.
          .foregroundStyle(.clear)
          .accessibilityIdentifier("nav-probe")
      }
    }
    #endif
    .animation(.easeOut(duration: 0.15), value: nav.barVisible)
  }
}

private struct ConnectingView: View {
  let isSlow: Bool
  let retry: () -> Void
  let settings: () -> Void

  var body: some View {
    VStack(spacing: 14) {
      // Still, without a spinner or placeholder cards. Same pixel art as miniSootPaths("working").
      Image("LaunchSoot").resizable().interpolation(.none)
        .frame(width: 48, height: 48)
        .accessibilityLabel("Opening Luka Hub")
      if isSlow {
        HStack(spacing: 12) {
          Button("Retry", action: retry).buttonStyle(.bordered)
          Button("Settings", action: settings).buttonStyle(.bordered)
        }
        .padding(.top, 4)
      }
    }
    .padding(24)
  }
}

private struct SigningBanner: View {
  let message: String
  let dismiss: () -> Void
  /// Native glass off under Reduce Transparency (ADR 0048 E2): a solid card instead.
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: "exclamationmark.triangle.fill")
        .foregroundStyle(.orange)
      Text(message)
        .font(.caption.weight(.medium))
        .lineLimit(2)
      Spacer(minLength: 4)
      Button(action: dismiss) {
        Image(systemName: "xmark")
          .font(.caption.weight(.semibold))
          .foregroundStyle(.secondary)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Dismiss signing warning")
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 9)
    .background(
      reduceTransparency ? AnyShapeStyle(Color(uiColor: .secondarySystemBackground)) : AnyShapeStyle(.ultraThinMaterial),
      in: RoundedRectangle(cornerRadius: 12, style: .continuous)
    )
    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(.orange.opacity(0.35), lineWidth: 1))
  }
}

private struct OfflineView: View {
  let message: String
  let retry: () -> Void
  let settings: () -> Void

  var body: some View {
    VStack(spacing: 14) {
      Image(systemName: "wifi.exclamationmark")
        .font(.system(size: 44))
        .foregroundStyle(.secondary)
      Text("Can't reach the hub")
        .font(.title3.weight(.semibold))
        .multilineTextAlignment(.center)
      // S22: one clear sentence. The system's own wording is not repeated under it; the code is
      // enough for a bug report.
      let parts = HubLoadFailure.parts(of: message)
      Text(parts.message)
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
        .accessibilityIdentifier("offline-reason")
      Text("Check that Tailscale is on (VPN icon in the status bar) and the Mac is awake.")
        .font(.footnote)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
      if let code = parts.code {
        Text(code)
          .font(.caption.monospacedDigit())
          .foregroundStyle(.tertiary)
      }
      // 44 pt targets (ADR 0075 F53); side by side while both words fit, stacked at large type.
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 12) { offlineButtons }
        VStack(spacing: 10) { offlineButtons }
      }
      .controlSize(.large)
      .padding(.top, 6)
    }
    .padding(32)
  }

  @ViewBuilder private var offlineButtons: some View {
    Button("Try again", action: retry).buttonStyle(.borderedProminent).fixedSize()
    Button("Settings", action: settings).buttonStyle(.bordered).fixedSize()
  }
}

struct SettingsView: View {
  @ObservedObject var model: HubModel
  @ObservedObject private var recorder = VoiceRecorder.shared
  @Environment(\.dismiss) private var dismiss
  @State private var address = HubSettings.hubURL.absoluteString
  @State private var invalid = false
  @AppStorage(HubSettings.hapticsKey) private var haptics = true
  @AppStorage(HubSettings.calmUiKey) private var calmUi = true
  @AppStorage(HubSettings.soundsKey) private var sounds = false

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("https://…ts.net", text: $address)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
          if invalid {
            Text("Enter an http(s) address").font(.footnote).foregroundStyle(.red)
          }
          Button("Use the default") { address = HubSettings.defaultURL.absoluteString }
        } header: {
          Text("Hub address")
        } footer: {
          Text("Your Mac's Tailscale address. Tailscale on this iPhone handles the sign-in.")
        }

        // Updates live in Settings (ADR 0075 F18): only when one is ready, never an idle button.
        if let update = model.hubUpdate {
          Section("Hub update") {
            LabeledContent("Ready", value: update)
            Button("Review update") {
              dismiss()
              model.reviewHubUpdate()
            }
            .accessibilityIdentifier("settings-review-update")
          }
        }

        Section {
          Button("Reload the hub") {
            model.reload()
            dismiss()
          }
        }

        Section {
          Toggle("Calm UI", isOn: $calmUi)
        }

        Section {
          Toggle("Haptics", isOn: $haptics)
        } footer: {
          Text("Light taps when you send, pick from a menu, and when a run finishes or hits a snag.")
        }

        Section {
          Toggle("Sounds", isOn: $sounds)
        } footer: {
          Text("Three quiet sounds: a message sent, a thread that needs you, and a long run that finished while you watched.")
        }

        Section("Voice notes") {
          LabeledContent("Microphone", value: recorder.inputName)
          LabeledContent("Saved on this phone", value: "\(recorder.pending().count)")
          Text("Recordings keep going when the phone is locked. Each one stays on the phone until its text is in the hub's composer.")
            .font(.footnote)
            .foregroundStyle(.secondary)
        }

        // How this copy of the app was installed: for whoever keeps it running, not for every day (S21).
        Section {
          DisclosureGroup("Details") {
            LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?")
            LabeledContent("Signing expires", value: SigningInfo.expiryText)
            Text("Installed from Xcode with a free Apple ID: install it again every 7 days (docs/iphone-app.md).")
              .font(.footnote)
              .foregroundStyle(.secondary)
          }
        }
      }
      .navigationTitle("Settings")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") {
            guard let url = HubSettings.normalized(address) else { invalid = true; return }
            if url == HubSettings.defaultURL { HubSettings.reset() } else { HubSettings.hubURL = url }
            model.load()
            dismiss()
          }
        }
      }
    }
  }
}

/// Hands the window a view lands in to `found`, once it is there.
private struct WindowReader: UIViewRepresentable {
  let found: (UIWindow) -> Void

  func makeUIView(context: Context) -> Reader { Reader(found: found) }
  func updateUIView(_ view: Reader, context: Context) {}

  final class Reader: UIView {
    let found: (UIWindow) -> Void
    init(found: @escaping (UIWindow) -> Void) {
      self.found = found
      super.init(frame: .zero)
      isUserInteractionEnabled = false
      isAccessibilityElement = false
    }
    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
    override func didMoveToWindow() {
      super.didMoveToWindow()
      if let window { found(window) }
    }
  }
}
