import AVFoundation
import SottoCore
import SwiftUI

struct HomeView: View {
  @Bindable var home: Home
  @State private var showsSettings = false
  @State private var trial = ""
  @FocusState private var tries: Bool

  private var isSetUp: Bool {
    home.setup.keyboardAdded && home.setup.fullAccessSeen && home.holder.allowed == .granted && home.download.state == .ready
  }

  var body: some View {
    NavigationStack {
      List {
        if !isSetUp { SetupSections(home: home) }
        if home.holder.allowed == .granted, home.download.state == .ready { MicrophoneSection(holder: home.holder) }
        if home.setup.keyboardAdded {
          Section {
            TextField("Try the keyboard here", text: $trial, axis: .vertical)
              .lineLimit(2...6)
              .focused($tries)
              .accessibilityIdentifier("sotto.try")
          } footer: {
            if tries { Text("Hold the globe and choose Sotto. Then hold the pill and talk.") }
          }
        }
        TakesSection(home: home)
      }
      .navigationTitle("Sotto")
      .scrollDismissesKeyboard(.interactively)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button("Settings", systemImage: "gearshape") { showsSettings = true }
        }
      }
      .sheet(isPresented: $showsSettings) { SettingsView(home: home) }
      .fullScreenCover(isPresented: $home.showsReady) { ReadyView(home: home) }
      .onChange(of: home.holder.saved) { home.reader.refresh() }
      // The keyboard in this very app: the words arrive after the take was saved.
      .onChange(of: trial) { home.reader.refresh() }
      .onChange(of: home.holder.isHolding) { _, holds in if !holds { home.reader.readLeftOvers() } }
    }
  }
}

/// After a tap on the pill: the microphone is open, and he goes back.
private struct ReadyView: View {
  let home: Home

  var body: some View {
    VStack(spacing: 18) {
      Spacer()
      Image(systemName: symbol)
        .font(.system(size: 54, weight: .medium))
        .foregroundStyle(home.holder.isHolding ? AnyShapeStyle(.blue) : AnyShapeStyle(.secondary))
        .contentTransition(.symbolEffect(.replace))
        .accessibilityHidden(true)
      Text(title)
        .font(.title.weight(.semibold))
        .accessibilityIdentifier("sotto.ready")
      Text(detail)
        .font(.body)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
      Spacer()
      Button { home.showsReady = false } label: {
        Text("Stay in Sotto").font(.body).padding(.horizontal, 16).frame(minHeight: 44).contentShape(.rect)
      }
      .padding(.bottom, 1)
    }
    .padding(.horizontal, 32)
    .frame(maxWidth: .infinity)
    .background(Color(.systemBackground))
  }

  private var refused: Bool { home.holder.allowed == .denied }
  private var symbol: String { home.holder.isHolding ? "mic.fill" : (refused || home.holder.microphoneDidNotOpen ? "mic.slash" : "mic") }

  private var title: String {
    if home.holder.isHolding { return "Ready" }
    if refused { return "The microphone is off" }
    return home.holder.microphoneDidNotOpen ? "The microphone did not open" : "One moment"
  }

  private var detail: String {
    if home.holder.isHolding { return "Swipe right along the bottom edge to go back." }
    if refused { return "Allow it for Sotto in Settings." }
    return home.holder.microphoneDidNotOpen ? "Another app may be using it. Try once more in a moment." : ""
  }
}

private struct MicrophoneSection: View {
  let holder: Holder

  var body: some View {
    Section {
      TextAndButton(alignment: .center) {
        Image(systemName: holder.isHolding ? "mic.fill" : "mic")
          .foregroundStyle(holder.isHolding ? AnyShapeStyle(.blue) : AnyShapeStyle(.secondary))
          .frame(width: 24)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(holder.isHolding ? "Ready for the keyboard" : "The microphone is closed")
          Group {
            if holder.isTaking {
              Text("Listening")
            } else if let closes = holder.closesAt {
              Text("Closes at \(closes, format: .dateTime.hour().minute())")
            } else if let why {
              Text(why)
            }
          }
          .font(.footnote)
          .foregroundStyle(.secondary)
        }
      } button: {
        Button(holder.isHolding ? "Close" : "Open") { holder.isHolding ? holder.close() : holder.open() }
          .buttonStyle(.bordered)
          .accessibilityLabel(holder.isHolding ? "Close the microphone" : "Open the microphone")
      }
    } footer: {
      if holder.isHolding { Text("Audio is kept only while you talk. What comes in between is thrown away as it arrives.") }
    }
  }

  private var why: String? {
    if holder.microphoneDidNotOpen { return "It did not open. Another app may be using it." }
    switch holder.ended {
    case .taken: return "A call or another app took it."
    case .lost: return "It went away."
    case .timeOver, .byHand, nil: return nil
    }
  }
}

/// What a row says, with its button beside it. Under it when the letters are very large, where
/// both would be squeezed.
struct TextAndButton<Words: View, Action: View>: View {
  let alignment: VerticalAlignment
  @ViewBuilder let words: Words
  @ViewBuilder let button: Action
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let outer = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10)) : AnyLayout(HStackLayout(alignment: alignment, spacing: 12))
    outer {
      HStack(alignment: alignment, spacing: 12) { words }
      if !size.isAccessibilitySize { Spacer(minLength: 0) }
      button.fixedSize()
    }
  }
}

struct SettingsView: View {
  @Bindable var home: Home
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    @Bindable var holder = home.holder
    NavigationStack {
      Form {
        Section {
          Picker("Stays open for", selection: $holder.minutes) {
            ForEach(PhoneHold.choices, id: \.self) { Text("\($0) minutes").tag($0) }
          }
          .pickerStyle(.inline)
          .labelsHidden()
        } header: {
          Text("The microphone stays open for")
        } footer: {
          Text("After your last take. The orange dot is on for as long as it is open.")
        }
        Section {
          LabeledContent("Speech model", value: home.download.state == .ready ? "On this phone" : "Not downloaded")
          LabeledContent("Takes are kept", value: "7 days")
        } footer: {
          Text("Audio and words stay on this phone.")
        }
      }
      .navigationTitle("Settings")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
    }
    .presentationDetents([.medium, .large])
  }
}
