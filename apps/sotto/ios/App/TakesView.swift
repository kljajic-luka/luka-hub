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
        ForEach(home.reader.takes, id: \.id) { TakeRow(take: $0, reader: home.reader, holds: home.holder.isHolding) }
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
  let holds: Bool
  @State private var copied = false

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let text = take.text {
        Text(text).textSelection(.enabled)
        if let original = take.original {
          Text("You said: \(original)").font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
        }
      } else {
        Text(state).foregroundStyle(.secondary)
      }
      HStack(spacing: 6) {
        Text(take.createdAt, format: .relative(presentation: .named))
        if take.text != nil, take.outcome != .landed { Text("Not typed") }
        Spacer()
        if let text = take.text {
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
    }
    .padding(.vertical, 2)
  }

  private var state: String {
    if reader.reading.contains(take.id) { return reader.gettingReady ? "Getting ready" : "Writing" }
    let length = Duration.seconds(take.seconds).formatted(.units(allowed: [.minutes, .seconds], width: .wide, maximumUnitCount: 2))
    return take.outcome == .cancelled ? "Cancelled, \(length)" : "Not written down yet, \(length)"
  }
}
