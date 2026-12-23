import AVFoundation
import SottoModels
import SwiftUI

/// Three steps and the speech model, each with its true state.
struct SetupSections: View {
  let home: Home

  var body: some View {
    Section {
      Step(done: home.setup.keyboardAdded, title: "Add the keyboard", detail: "In Settings, under Keyboards, turn on Sotto.", button: "Settings", action: openSettings)
      Step(
        done: home.setup.fullAccessSeen, title: "Allow Full Access",
        detail: home.setup.keyboardAdded ? "The keyboard needs it to reach this app, which holds the microphone. The check comes when you first open the keyboard." : "The keyboard needs it to reach this app, which holds the microphone.",
        button: "Settings", action: openSettings)
      Step(
        done: home.holder.allowed == .granted, title: "Allow the microphone", detail: home.holder.allowed == .denied ? "It was turned off. Allow it in Settings." : "Audio stays on this phone.",
        button: home.holder.allowed == .denied ? "Settings" : "Allow",
        action: home.holder.allowed == .denied ? openSettings : allow)
    } header: {
      Text("Set up")
    }
    Section {
      model
    } footer: {
      if home.download.state != .ready { Text("Downloaded once. Without it nothing can be typed.") }
    }
  }

  @ViewBuilder private var model: some View {
    switch home.download.state {
    case .ready: Step(done: true, title: "Speech model", detail: "On this phone.")
    case .loading(let share):
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          Text("Speech model")
          Spacer()
          Text(share, format: .percent.precision(.fractionLength(0))).monospacedDigit().foregroundStyle(.secondary)
        }
        ProgressView(value: share).accessibilityLabel("Downloading the speech model")
        Text("Keep Sotto open. If it stops, it goes on from here.").font(.footnote).foregroundStyle(.secondary)
      }
      .padding(.vertical, 4)
    case .missing, .failed:
      Step(
        done: false, title: "Speech model",
        detail: home.download.state == .failed ? "The download stopped. Try again, it goes on where it was." : "\(Speech.displayName), \(ModelDownload.size).",
        button: "Download", label: "Download the speech model, \(ModelDownload.size)", action: home.download.start)
    }
  }

  /// Sotto's own page in Settings: it holds the keyboard, Full Access and the microphone.
  private func openSettings() {
    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
  }

  private func allow() {
    Task {
      _ = await AVAudioApplication.requestRecordPermission()
      home.holder.refresh()
    }
  }
}

private struct Step: View {
  let done: Bool
  let title: String
  let detail: String
  var button: String?
  var label: String?
  var action: () -> Void = {}

  var body: some View {
    TextAndButton(alignment: .firstTextBaseline) {
      Image(systemName: done ? "checkmark.circle.fill" : "circle")
        .foregroundStyle(done ? AnyShapeStyle(.green) : AnyShapeStyle(.tertiary))
        .frame(width: 24)
        .accessibilityLabel(done ? "Done" : "To do")
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
        if !done { Text(detail).font(.footnote).foregroundStyle(.secondary) }
      }
    } button: {
      if !done, let button {
        Button(button, action: action).buttonStyle(.bordered).accessibilityLabel(label ?? "\(button), \(title)")
      }
    }
    .padding(.vertical, 2)
  }
}
