// # REASON: no credentials in this file; it holds SwiftUI views and the hub's public address setting.
import ActivityKit
import SwiftUI

@main
struct LukaHubApp: App {
  @StateObject private var model = HubModel()

  init() {
    _ = VoiceRecorder.shared // registers the Live Activity Stop button handler early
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
    }
  }
}

struct ContentView: View {
  @ObservedObject var model: HubModel

  var body: some View {
    ZStack {
      Color("HubBackground").ignoresSafeArea()
      // Edge to edge (the page pads itself for the notch and home bar), but not under the
      // keyboard: the web view shrinks above it, so the composer rises with the keyboard
      // instead of the page scrolling to find the caret.
      HubWebView(model: model)
        .ignoresSafeArea(.container)
        .opacity(model.loadError == nil ? 1 : 0)

      if let error = model.loadError {
        OfflineView(message: error, retry: model.load, settings: { model.showSettings = true })
      } else if model.isLoading && !model.hasLoaded {
        ProgressView().controlSize(.large)
      }
    }
    .sheet(isPresented: $model.showSettings) {
      SettingsView(model: model)
    }
    // Follows the hub's own theme switch, so the status bar text stays readable.
    .preferredColorScheme(model.theme == "light" ? .light : model.theme == "dark" ? .dark : nil)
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
      Text(message)
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
      Text("Check that Tailscale is on (VPN icon in the status bar) and the Mac is awake.")
        .font(.footnote)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
      HStack(spacing: 12) {
        Button("Try again", action: retry).buttonStyle(.borderedProminent)
        Button("Settings", action: settings).buttonStyle(.bordered)
      }
      .padding(.top, 6)
    }
    .padding(32)
  }
}

struct SettingsView: View {
  @ObservedObject var model: HubModel
  @Environment(\.dismiss) private var dismiss
  @State private var address = HubSettings.hubURL.absoluteString
  @State private var invalid = false
  @AppStorage(HubSettings.hapticsKey) private var haptics = true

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

        Section {
          Button("Reload the hub") {
            model.reload()
            dismiss()
          }
        }

        Section {
          Toggle("Haptics", isOn: $haptics)
        } footer: {
          Text("Light taps when you send, pick from a menu, and when a run finishes or hits a snag.")
        }

        Section("Voice notes") {
          LabeledContent("Microphone", value: VoiceRecorder.shared.inputName)
          LabeledContent("Saved on this phone", value: "\(VoiceRecorder.shared.pending().count)")
          Text("Recordings keep going when the phone is locked. Each one stays on the phone until its text is in the hub's composer.")
            .font(.footnote)
            .foregroundStyle(.secondary)
        }

        Section {
          LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?")
          LabeledContent("Signing expires", value: SigningInfo.expiryText)
        } footer: {
          Text("Free Apple ID: reinstall from Xcode every 7 days (docs/iphone-app.md). Open Settings any time with a two-finger long press.")
        }
      }
      .navigationTitle("Luka Hub")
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
