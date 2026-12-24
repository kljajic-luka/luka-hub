import SottoCore
import SwiftUI

/// Lists Sotto's Claude sessions on the Mac as Working, Needs you, and Done (ADR 0086 decision 10).
///
/// Asks the Mac only while this view is open and the app is active. Leaving this screen or moving
/// the app to the background cancels polling immediately.
struct SessionsView: View {
  let hub: URL
  let fetch: @Sendable (URL) async -> Result<[RemoteSessionRow], PhoneFault>
  let pollSeconds: UInt64

  @State private var sessions: [RemoteSessionRow] = []
  @State private var isLoading = true
  @State private var fault: PhoneFault?
  @Environment(\.scenePhase) private var scenePhase

  init(
    hub: URL,
    fetch: @escaping @Sendable (URL) async -> Result<[RemoteSessionRow], PhoneFault> = { await MacLine.sessions(from: $0) },
    pollSeconds: UInt64 = 10
  ) {
    self.hub = hub
    self.fetch = fetch
    self.pollSeconds = pollSeconds
  }

  private var needsYou: [RemoteSessionRow] { sessions.filter { $0.parsedState == .needsMe } }
  private var working: [RemoteSessionRow] { sessions.filter { $0.parsedState == .working } }
  private var done: [RemoteSessionRow] { sessions.filter { $0.parsedState == .done } }

  var body: some View {
    List {
      if isLoading && sessions.isEmpty {
        Section {
          HStack(spacing: 12) {
            ProgressView()
            Text("Checking your Mac")
              .foregroundStyle(.secondary)
          }
          .padding(.vertical, 6)
        }
      } else if let fault, sessions.isEmpty {
        Section {
          VStack(alignment: .leading, spacing: 10) {
            Label(fault.text, systemImage: "exclamationmark.triangle")
              .foregroundStyle(.secondary)
            Button("Try again") {
              Task { await load() }
            }
            .buttonStyle(.bordered)
            .frame(minHeight: 44)
          }
          .padding(.vertical, 4)
        }
      } else if sessions.isEmpty {
        Section {
          VStack(alignment: .leading, spacing: 6) {
            Text("No Claude sessions")
              .font(.headline)
            Text("Sessions started from Sotto on your Mac or iPhone appear here.")
              .font(.footnote)
              .foregroundStyle(.secondary)
          }
          .padding(.vertical, 6)
        }
      } else {
        if let fault {
          Section {
            Label(fault.text, systemImage: "exclamationmark.triangle")
              .font(.footnote)
              .foregroundStyle(.secondary)
          }
        }
        if !needsYou.isEmpty {
          sessionSection("Needs you", rows: needsYou)
        }
        if !working.isEmpty {
          sessionSection("Working", rows: working)
        }
        if !done.isEmpty {
          sessionSection("Done", rows: done)
        }
      }
    }
    .navigationTitle("Claude sessions")
    .navigationBarTitleDisplayMode(.inline)
    .refreshable { await load() }
    .task(id: scenePhase == .active) {
      guard scenePhase == .active else { return }
      while !Task.isCancelled {
        await load()
        guard pollSeconds > 0 else { break }
        try? await Task.sleep(for: .seconds(pollSeconds))
      }
    }
  }

  private func sessionSection(_ title: String, rows: [RemoteSessionRow]) -> some View {
    Section(title) {
      ForEach(rows, id: \.id) { row in
        SessionItemRow(row: row)
      }
    }
  }

  @MainActor
  private func load() async {
    if sessions.isEmpty { isLoading = true }
    let result = await fetch(hub)
    guard !Task.isCancelled else { return }
    isLoading = false
    switch result {
    case .success(let rows):
      sessions = rows
      fault = nil
    case .failure(let error):
      fault = error
    }
  }
}

private struct SessionItemRow: View {
  let row: RemoteSessionRow
  @Environment(\.dynamicTypeSize) private var dynamicTypeSize

  private static let isoFormatter: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]
    return formatter
  }()

  private static let fractionalFormatter: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }()

  private var updatedDate: Date? {
    Self.isoFormatter.date(from: row.updatedAt) ?? Self.fractionalFormatter.date(from: row.updatedAt)
  }

  private var badgeTitle: String { row.parsedState.label }

  private var badgeSymbol: String {
    switch row.parsedState {
    case .needsMe: return "exclamationmark.circle.fill"
    case .working: return "bolt.circle.fill"
    case .done: return "checkmark.circle.fill"
    }
  }

  private var badgeColor: Color {
    switch row.parsedState {
    case .needsMe: return Color(.systemOrange)
    case .working: return .blue
    case .done: return .secondary
    }
  }

  var body: some View {
    let layout = dynamicTypeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
      : AnyLayout(HStackLayout(alignment: .center, spacing: 12))

    layout {
      VStack(alignment: .leading, spacing: 4) {
        Text(row.name)
          .font(.body.weight(.medium))
          .foregroundStyle(.primary)
          .fixedSize(horizontal: false, vertical: true)

        HStack(spacing: 8) {
          Label(row.folder, systemImage: "folder")
            .lineLimit(1)
            .truncationMode(.middle)
          if let date = updatedDate {
            Text(date, format: .relative(presentation: .named))
              .lineLimit(1)
          }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
      }

      if !dynamicTypeSize.isAccessibilitySize {
        Spacer(minLength: 4)
      }

      HStack(spacing: 5) {
        if row.parsedState == .working {
          ProgressView()
            .controlSize(.mini)
            .tint(badgeColor)
        } else {
          Image(systemName: badgeSymbol)
            .font(.footnote)
            .foregroundStyle(badgeColor)
            .accessibilityHidden(true)
        }
        Text(badgeTitle)
          .font(.caption.weight(.semibold))
          .foregroundStyle(badgeColor)
      }
      .padding(.horizontal, 8)
      .padding(.vertical, 4)
      .background(badgeColor.opacity(0.14), in: .capsule)
    }
    .padding(.vertical, 3)
    .frame(minHeight: 44, alignment: .leading)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(row.name), in \(row.folder), \(badgeTitle)")
    .accessibilityIdentifier("sotto.session.\(row.id)")
  }
}
