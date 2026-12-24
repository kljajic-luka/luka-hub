import SottoCore
import SwiftUI
import UIKit

/// Action card rendered inside the iPhone keyboard extension when Sotto holds a mail, draft,
/// event, Claude session, calendar answer, or "answer this" notice (ADR 0086 decisions 3, 7, 10).
///
/// Designed to grow seamlessly from `RowView` and scroll inside itself so tall mail bodies or
/// prompts never overflow the keyboard extension height.
struct PhoneActionCardView: View {
  /// Keyboard height targets for each card shape (kept well inside iOS keyboard limits).
  static let cardHeight: CGFloat = 286
  static let answerHeight: CGFloat = 188
  static let unsupportedHeight: CGFloat = 136
  private static let buttonMinHeight: CGFloat = 44
  private static let cornerRadius: CGFloat = 14
  private static let sizes = DynamicTypeSize.xSmall...DynamicTypeSize.accessibility2

  enum Content: Equatable {
    case action(PhoneActionCard, pendingFolder: String? = nil, isSending: Bool = false)
    case answer(PhoneActionAnswer)
    case unsupported(PhoneActionUnsupported)
  }

  let content: Content
  let shownAt: TimeInterval
  let onHoldComplete: (PhoneActionCard) -> Void
  let onCancel: () -> Void
  let onPickFolder: (String) -> Void
  let onInsertAnswer: (String) -> Void
  let onCopyAnswer: (String) -> Void
  let onDismiss: () -> Void
  let onExpire: (() -> Void)?

  @State private var copied = false
  @State private var cancelled = false
  @Environment(\.dynamicTypeSize) private var dynamicTypeSize

  init(
    content: Content,
    shownAt: TimeInterval = ProcessInfo.processInfo.systemUptime,
    onHoldComplete: @escaping (PhoneActionCard) -> Void = { _ in },
    onCancel: @escaping () -> Void = {},
    onPickFolder: @escaping (String) -> Void = { _ in },
    onInsertAnswer: @escaping (String) -> Void = { _ in },
    onCopyAnswer: @escaping (String) -> Void = { _ in },
    onDismiss: @escaping () -> Void = {},
    onExpire: (() -> Void)? = nil
  ) {
    self.content = content
    self.shownAt = shownAt
    self.onHoldComplete = onHoldComplete
    self.onCancel = onCancel
    self.onPickFolder = onPickFolder
    self.onInsertAnswer = onInsertAnswer
    self.onCopyAnswer = onCopyAnswer
    self.onDismiss = onDismiss
    self.onExpire = onExpire
  }

  static func preferredHeight(for content: Content) -> CGFloat {
    switch content {
    case .action: return cardHeight
    case .answer: return answerHeight
    case .unsupported: return unsupportedHeight
    }
  }

  var body: some View {
    Group {
      switch content {
      case .action(let card, let pendingFolder, let isSending):
        actionCard(card, pendingFolder: pendingFolder, isSending: isSending)
      case .answer(let answer):
        answerCard(answer)
      case .unsupported(let unsupported):
        unsupportedCard(unsupported)
      }
    }
    .padding(10)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background(cardBackground)
    .padding(.horizontal, 6)
    .padding(.vertical, 6)
    .dynamicTypeSize(Self.sizes)
    .onChange(of: content) { _, _ in
      cancelled = false
      copied = false
    }
  }

  private var cardBackground: some View {
    RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
      .fill(Color(.secondarySystemGroupedBackground))
      .overlay(
        RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
          .stroke(borderColor, lineWidth: borderWidth)
      )
      .shadow(color: .black.opacity(0.12), radius: 2, y: 1)
  }

  private var borderColor: Color {
    switch content {
    case .action(let card, _, _) where card.hasAmberWarning:
      return Color(.systemOrange).opacity(0.7)
    default:
      return Color(.separator).opacity(0.6)
    }
  }

  private var borderWidth: CGFloat {
    if case .action(let card, _, _) = content, card.hasAmberWarning { return 1.5 }
    return 0.75
  }

  // MARK: Action card (mail, draft, event, Claude session, folder picker)

  private func actionCard(_ card: PhoneActionCard, pendingFolder: String?, isSending: Bool) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      actionHeader(card)

      Divider()

      ScrollView(.vertical, showsIndicators: true) {
        VStack(alignment: .leading, spacing: 8) {
          // 1. Amber warning lines ALWAYS render first, in distinct amber styling.
          //    When a session section is present, skip plain Session/Folder lines that
          //    `sessionSection` renders directly so nothing is duplicated.
          ForEach(Array(visibleLines(for: card).enumerated()), id: \.offset) { _, line in
            if line.amber {
              amberLineView(line)
            } else {
              fieldLineView(line)
            }
          }

          // 2. Claude session details & folder picker when present.
          if let session = card.session {
            sessionSection(session, kind: card.kind, pendingFolder: pendingFolder)
          }

          // 3. Full mail body / event description (never truncated; omit duplicate of session.prompt).
          if !card.body.isEmpty, card.session == nil || card.body != card.session?.prompt {
            bodyBox(card.body, label: card.kind == .event ? "Details" : "Message")
          }

          // 4. Small-print notes from the Mac, plus scroll hint for tall content.
          if !card.notes.isEmpty || card.isLongBody {
            notesSection(card.notes + (card.isLongBody ? ["Scroll inside the card to read all of it."] : []))
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 2)
      }
      .frame(maxHeight: .infinity)
      .accessibilityIdentifier("sotto.card.scroll")

      Divider()

      actionFooter(card, isSending: isSending)
    }
  }

  private func visibleLines(for card: PhoneActionCard) -> [PhoneActionCard.Line] {
    guard card.session != nil else { return card.orderedLines }
    return card.orderedLines.filter { $0.amber || ($0.label != "Session" && $0.label != "Folder") }
  }

  private func actionHeader(_ card: PhoneActionCard) -> some View {
    HStack(alignment: .center, spacing: 8) {
      Image(systemName: card.hasAmberWarning ? "exclamationmark.triangle.fill" : card.symbolName)
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(card.hasAmberWarning ? Color(.systemOrange) : .blue)
        .accessibilityHidden(true)

      Text(card.title)
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(.primary)
        .lineLimit(2)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("sotto.card.title")

      Spacer(minLength: 4)
    }
  }

  private func amberLineView(_ line: PhoneActionCard.Line) -> some View {
    HStack(alignment: .top, spacing: 8) {
      Image(systemName: "exclamationmark.triangle.fill")
        .font(.footnote.weight(.semibold))
        .foregroundStyle(Color(.systemOrange))
        .padding(.top, 2)
        .accessibilityHidden(true)

      VStack(alignment: .leading, spacing: 2) {
        if !line.label.isEmpty {
          Text(line.label)
            .font(.caption.weight(.semibold))
            .foregroundStyle(Color(.systemOrange))
        }
        Text(line.value)
          .font(.footnote.weight(.medium))
          .foregroundStyle(.primary)
          .fixedSize(horizontal: false, vertical: true)
      }
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .background(
      RoundedRectangle(cornerRadius: 10, style: .continuous)
        .fill(Color(.systemOrange).opacity(0.14))
        .overlay(
          RoundedRectangle(cornerRadius: 10, style: .continuous)
            .stroke(Color(.systemOrange).opacity(0.45), lineWidth: 1)
        )
    )
    .accessibilityElement(children: .combine)
    .accessibilityLabel("Warning. \(line.label): \(line.value)")
    .accessibilityIdentifier("sotto.card.amber")
  }

  private func fieldLineView(_ line: PhoneActionCard.Line) -> some View {
    let layout = dynamicTypeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
      : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))

    return layout {
      Text(line.label)
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)
        .frame(minWidth: dynamicTypeSize.isAccessibilitySize ? nil : 62, alignment: .leading)

      Text(line.value)
        .font(.footnote)
        .foregroundStyle(.primary)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(line.label): \(line.value)")
  }

  @ViewBuilder
  private func sessionSection(
    _ session: PhoneActionCard.Session,
    kind: PhoneActionCard.Kind,
    pendingFolder: String?
  ) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      fieldLineView(PhoneActionCard.Line(label: "Session", value: session.name))

      if let folderName = session.folderName ?? session.folder, !folderName.isEmpty {
        let note = session.folderSourceNote.map { " (\($0))" } ?? ""
        fieldLineView(PhoneActionCard.Line(label: "Folder", value: "\(folderName)\(note)"))
        if let path = session.folder, path != folderName {
          Text(path)
            .font(.caption2.monospaced())
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
        }
      }

      if !session.prompt.isEmpty {
        bodyBox(session.prompt, label: "Prompt")
      }

      if kind == .agentAskFolder {
        folderPickerList(session.choices, pendingFolder: pendingFolder)
      }
    }
  }

  private func folderPickerList(_ choices: [PhoneActionCard.FolderChoice], pendingFolder: String?) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("Pick a project folder")
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)

      if choices.isEmpty {
        Text("No project folders are set up on the Mac.")
          .font(.footnote)
          .foregroundStyle(.secondary)
      } else {
        ForEach(choices, id: \.path) { choice in
          let isPicked = pendingFolder == choice.path
          Button {
            onPickFolder(choice.path)
          } label: {
            HStack(spacing: 10) {
              Image(systemName: isPicked ? "checkmark.circle.fill" : "folder")
                .font(.body)
                .foregroundStyle(isPicked ? .blue : .secondary)
                .accessibilityHidden(true)

              VStack(alignment: .leading, spacing: 1) {
                Text(choice.name)
                  .font(.subheadline.weight(.medium))
                  .foregroundStyle(.primary)
                  .fixedSize(horizontal: false, vertical: true)
                Text(choice.path)
                  .font(.caption2.monospaced())
                  .foregroundStyle(.secondary)
                  .lineLimit(1)
                  .truncationMode(.middle)
              }

              Spacer(minLength: 4)

              if isPicked {
                ProgressView()
                  .controlSize(.small)
              } else {
                Image(systemName: "chevron.right")
                  .font(.caption.weight(.semibold))
                  .foregroundStyle(.tertiary)
                  .accessibilityHidden(true)
              }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(minHeight: Self.buttonMinHeight)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
              RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(isPicked ? Color.blue.opacity(0.12) : Color(.tertiarySystemFill))
            )
            .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
          }
          .buttonStyle(.plain)
          .disabled(pendingFolder != nil)
          .accessibilityLabel("Project \(choice.name)")
          .accessibilityHint("Selects \(choice.name) as the folder for this Claude session.")
          .accessibilityIdentifier("sotto.folder.\(choice.name)")
        }
      }
    }
    .accessibilityIdentifier("sotto.card.folderPicker")
  }

  private func bodyBox(_ text: String, label: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label)
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)
      Text(text)
        .font(.footnote)
        .foregroundStyle(.primary)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(8)
        .background(
          RoundedRectangle(cornerRadius: 9, style: .continuous)
            .fill(Color(.tertiarySystemFill))
        )
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(label): \(text)")
    .accessibilityIdentifier("sotto.card.body")
  }

  private func notesSection(_ notes: [String]) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      ForEach(Array(notes.enumerated()), id: \.offset) { _, note in
        Text(note)
          .font(.caption)
          .foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  private func actionFooter(_ card: PhoneActionCard, isSending: Bool) -> some View {
    HStack(alignment: .center, spacing: 10) {
      Button {
        cancelled = true
        onCancel()
      } label: {
        Text("Cancel")
          .font(.subheadline.weight(.medium))
          .foregroundStyle(.primary)
          .padding(.horizontal, 14)
          .frame(minWidth: 74, minHeight: Self.buttonMinHeight)
          .background(Color.sottoKey, in: .capsule)
          .shadow(color: .black.opacity(0.14), radius: 0, y: 1)
          .contentShape(.capsule)
      }
      .buttonStyle(.plain)
      .disabled(isSending)
      .opacity(isSending ? 0.45 : 1)
      .accessibilityLabel("Cancel")
      .accessibilityIdentifier("sotto.card.cancel")

      Spacer(minLength: 4)

      if isSending {
        HStack(spacing: 8) {
          ProgressView()
            .controlSize(.small)
          Text("Sending…")
            .font(.footnote.weight(.medium))
            .foregroundStyle(.secondary)
        }
        .frame(minHeight: HoldRingButton.diameter)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Sending")
        .accessibilityIdentifier("sotto.card.sending")
      } else if card.canConfirmWithHold {
        // Keyed by cardId so an updated card (e.g. after folder pick) resets reading time cleanly.
        HoldRingButton(
          label: card.holdLabel,
          symbolName: card.symbolName,
          readingMs: card.effectiveReadingMs,
          expiresInMs: card.expiresInMs,
          attention: card.hasAmberWarning,
          isCancelled: cancelled,
          shownAt: shownAt,
          onComplete: { onHoldComplete(card) },
          onExpire: onExpire
        )
        .id(card.cardId)
      } else {
        Text("Pick a project")
          .font(.footnote)
          .foregroundStyle(.secondary)
          .frame(minHeight: Self.buttonMinHeight)
          .accessibilityIdentifier("sotto.card.pickHint")
      }
    }
  }

  // MARK: Calendar / read-only answer card

  private func answerCard(_ answer: PhoneActionAnswer) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 8) {
        Image(systemName: "text.bubble.fill")
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(.blue)
          .accessibilityHidden(true)
        Text("Answer")
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(.primary)
          .accessibilityAddTraits(.isHeader)
        Spacer()
        dismissIconButton
      }

      Divider()

      ScrollView(.vertical, showsIndicators: true) {
        VStack(alignment: .leading, spacing: 6) {
          Text(answer.text)
            .font(.subheadline)
            .foregroundStyle(.primary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("sotto.answer.text")

          if !answer.notes.isEmpty {
            notesSection(answer.notes)
          }
        }
      }
      .frame(maxHeight: .infinity)

      HStack(spacing: 8) {
        Button {
          onInsertAnswer(answer.text)
        } label: {
          Label("Insert", systemImage: "text.insert")
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: Self.buttonMinHeight)
            .background(.blue, in: .capsule)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Insert answer at cursor")
        .accessibilityIdentifier("sotto.answer.insert")

        Button {
          copied = true
          onCopyAnswer(answer.text)
        } label: {
          Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc")
            .font(.subheadline.weight(.medium))
            .foregroundStyle(.primary)
            .padding(.horizontal, 14)
            .frame(minHeight: Self.buttonMinHeight)
            .background(Color.sottoKey, in: .capsule)
            .shadow(color: .black.opacity(0.14), radius: 0, y: 1)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(copied ? "Copied" : "Copy answer")
        .accessibilityIdentifier("sotto.answer.copy")
      }
    }
  }

  // MARK: "Answer this" unsupported state

  private func unsupportedCard(_ unsupported: PhoneActionUnsupported) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 8) {
        Image(systemName: "eye.slash")
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(Color(.systemOrange))
          .accessibilityHidden(true)
        Text(unsupported.title)
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(.primary)
          .accessibilityAddTraits(.isHeader)
          .accessibilityIdentifier("sotto.unsupported.title")
        Spacer()
        dismissIconButton
      }

      Text(unsupported.message)
        .font(.footnote)
        .foregroundStyle(.primary)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("sotto.unsupported.message")

      if let suggestion = unsupported.suggestion {
        Text(suggestion)
          .font(.caption)
          .foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
      }

      Spacer(minLength: 0)
    }
  }

  private var dismissIconButton: some View {
    Button(action: onDismiss) {
      Image(systemName: "xmark")
        .font(.footnote.weight(.semibold))
        .foregroundStyle(.secondary)
        .frame(width: Self.buttonMinHeight, height: Self.buttonMinHeight)
        .background(Color(.tertiarySystemFill), in: Circle())
        .contentShape(Circle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Dismiss")
    .accessibilityIdentifier("sotto.card.dismiss")
  }
}

extension PhoneCardState {
  var viewContent: PhoneActionCardView.Content {
    switch self {
    case .action(let card, _, let pendingFolder, let isSending):
      return .action(card, pendingFolder: pendingFolder, isSending: isSending)
    case .answer(let answer):
      return .answer(answer)
    case .unsupported(let unsupported):
      return .unsupported(unsupported)
    }
  }

  var shownAt: TimeInterval {
    switch self {
    case .action(_, let shownAt, _, _): return shownAt
    case .answer, .unsupported: return Place.now
    }
  }
}
