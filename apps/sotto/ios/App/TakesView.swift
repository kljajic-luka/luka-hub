import SottoCore
import SwiftUI
import UIKit

/// The takes of the last seven days. Each can be copied, and what he said first stands beside
/// the text when something was taken back.
struct TakesSection: View {
  let home: Home

  var body: some View {
    if !home.reader.takes.isEmpty {
      Section {
        ForEach(home.reader.takes, id: \.id) { TakeRow(take: $0, reader: home.reader, again: home.again, holds: home.holder.isHolding) }
      } header: {
        Text("Recent takes")
      } footer: {
        Text("Kept for seven days, on this phone.")
      }
    }
  }
}

/// Small letters with room for a finger around them. The room does not push the row apart.
private struct SmallButton: ViewModifier {
  func body(content: Content) -> some View {
    content
      .buttonStyle(.borderless)
      .foregroundStyle(.blue)
      .frame(minWidth: 44, minHeight: 44, alignment: .trailing)
      .contentShape(Rectangle())
      .padding(.vertical, -14)
  }
}

private struct TakeRow: View {
  let take: TakeRecord
  let reader: Reader
  let again: Again
  let holds: Bool
  @State private var copied = false
  @AppStorage(Place.timesKey, store: Place.settings) private var showsTimes = false

  /// A result that did not land is what he wants to copy. His words stand below it.
  private var text: String? { take.kept ?? take.text }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let text {
        Text(text).textSelection(.enabled)
        if let before = PhoneNote.textBefore(take) {
          Text("The text was: \(before)").font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
        }
        if let original = take.kept == nil ? take.original : take.text {
          Text("You said: \(original)").font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
        }
      } else {
        Text(state).foregroundStyle(.secondary)
      }
      HStack(spacing: 6) {
        Text(take.createdAt, format: .relative(presentation: .named))
        if again.running == take.id {
          Text(again.step ?? "")
        } else if text != nil, take.outcome != .landed {
          Text("Not typed")
        } else if PhoneNote.needsALook(take) {
          Text("Please check the text")
        }
        Spacer()
        if let text {
          if again.running == take.id {
            ProgressView()
          } else if PhoneNote.canTryAgain(take) {
            Button("Try again") { again.start(take) { reader.refresh() } }
              .modifier(SmallButton())
              .disabled(again.running != nil)
              .accessibilityHint("Sends this take to your Mac once more.")
          }
          Button(copied ? "Copied" : "Copy") {
            UIPasteboard.general.string = text
            copied = true
            Task {
              try? await Task.sleep(for: .seconds(2))
              copied = false
            }
          }
          .modifier(SmallButton())
          .accessibilityLabel("Copy this take")
        } else if reader.reading.contains(take.id) {
          ProgressView()
        } else {
          Button("Write it down") { reader.read(take.id) }
            .modifier(SmallButton())
            .accessibilityHint(holds ? "The microphone closes for this." : "")
        }
      }
      .font(.footnote)
      .foregroundStyle(.secondary)
      if again.running == nil, let failed = again.failed, failed.take == take.id {
        Text(failed.why).font(.footnote).foregroundStyle(.secondary)
      }
      if showsTimes, let times = take.timesLine {
        Text(times).font(.caption2).foregroundStyle(.secondary).accessibilityIdentifier("sotto.times")
      }
    }
    .padding(.vertical, 2)
  }

  private var state: String {
    if reader.reading.contains(take.id) { return reader.gettingReady ? "Getting ready" : "Writing" }
    let length = Duration.seconds(take.seconds).formatted(.units(allowed: [.minutes, .seconds], width: .wide, maximumUnitCount: 2))
    return take.outcome == .cancelled ? "Cancelled, \(length)" : "Not written down yet, \(length)"
  }
}
