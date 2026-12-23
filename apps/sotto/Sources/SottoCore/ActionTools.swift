import Foundation

/// The connectors Sotto may use (ADR 0085 decision 7). Both accounts behind them are Luka's own.
public enum ActionServer: String, CaseIterable, Equatable, Sendable {
  case gmail = "Gmail"
  case calendar = "Google Calendar"
  case drive = "Google Drive"
  case sheets = "Google Sheets"
  case microsoft = "Microsoft 365"

  /// The name the CLI reports for the server.
  public var reported: String { "claude.ai " + rawValue }

  /// The server's part of a tool's name.
  var slug: String { "claude_ai_" + rawValue.replacingOccurrences(of: " ", with: "_") }

  /// The short name for a card: "Outlook" is what he calls the mail of Microsoft 365.
  public var label: String {
    switch self {
    case .microsoft: return "Outlook"
    default: return rawValue
    }
  }
}

/// What a call does, as far as the press goes.
public enum ActionKind: String, Equatable, Sendable {
  /// Changes nothing. Runs after the undo window, with no press.
  case read
  /// Saves a draft. Nothing leaves the account.
  case draft
  /// Adds an event. With guests it also invites them.
  case event
  /// Sends a mail.
  case send
}

/// Why a call is refused, in the groups the plan names.
public enum ActionRefusal: String, Equatable, Sendable {
  case deleting, sharing, rules, files, changing
  /// A tool nobody listed. New tools of a connector land here until somebody decides.
  case unlisted
  /// Not one of Luka's connectors: another server, or a tool of the CLI itself.
  case notAConnector

  /// What the model is told. It is a refusal, not a hint how to get around it.
  public var message: String {
    switch self {
    case .deleting: return "Sotto never deletes or trashes anything. Do not try another way."
    case .sharing: return "Sotto never shares a file or asks for access. Do not try another way."
    case .rules: return "Sotto never changes labels, rules, filters or spam marks. Do not try another way."
    case .files: return "Sotto never creates, changes, moves or downloads a file. Do not try another way."
    case .changing: return "Sotto does not change or forward what is already there, and does not answer invitations. Do not try another way."
    case .unlisted: return "Sotto does not use this tool. Do not try another way."
    case .notAConnector: return "This is not one of the connectors Sotto uses."
    }
  }

  /// A word for the card and the log.
  public var word: String {
    switch self {
    case .deleting: return "deleting"
    case .sharing: return "sharing"
    case .rules: return "rules"
    case .files: return "files"
    case .changing: return "changing"
    case .unlisted: return "unlisted"
    case .notAConnector: return "not-a-connector"
    }
  }
}

public enum ActionVerdict: Equatable, Sendable {
  case allowed(ActionServer, tool: String, ActionKind)
  case refused(ActionRefusal)
}

/// Which connector calls a run may make, by tool name (ADR 0085 decision 7, the plan's
/// "its own launcher and allow-list").
///
/// A call runs only when its exact name is in `allowed`. Everything else is refused: a tool
/// added to a connector tomorrow is refused until somebody lists it here. The refusal groups
/// exist for the message and the tests, never to let something through.
public enum ActionTools {
  /// The whole allow-list. Reading, saving a draft, adding an event, sending and inviting.
  static let allowed: [ActionServer: [String: ActionKind]] = [
    .gmail: [
      "search_threads": .read, "get_thread": .read, "get_message": .read, "list_drafts": .read, "get_draft": .read, "list_labels": .read,
      "create_draft": .draft, "send_message": .send, "reply": .send
    ],
    .calendar: [
      "list_events": .read, "search_events": .read, "get_event": .read, "list_calendars": .read, "suggest_time": .read,
      "create_event": .event
    ],
    .drive: ["search_files": .read, "list_recent_files": .read, "get_file_metadata": .read, "read_file_content": .read],
    .sheets: ["get_spreadsheet": .read, "get_values": .read],
    .microsoft: [
      "get_me": .read, "outlook_email_search": .read, "outlook_calendar_search": .read, "read_resource": .read, "search_people": .read,
      "sharepoint_search": .read, "sharepoint_folder_search": .read,
      "outlook_create_draft": .draft, "outlook_create_reply_draft": .draft, "outlook_send_mail": .send, "outlook_create_event": .event
    ]
  ]

  /// The full name of a connector's tool, as the CLI writes it.
  public static func name(of tool: String, on server: ActionServer) -> String {
    ["mcp", server.slug, tool].joined(separator: "__")
  }

  /// The two parts of a connector tool's name, or nil when the name has another shape.
  static func parts(of tool: String) -> (server: ActionServer, name: String)? {
    let pieces = tool.components(separatedBy: "__")
    guard pieces.count == 3, pieces[0] == "mcp", !pieces[2].isEmpty else { return nil }
    guard let server = ActionServer.allCases.first(where: { $0.slug == pieces[1] }) else { return nil }
    return (server, pieces[2])
  }

  /// What to do with a call. `server` and `source` are what the CLI says about where the
  /// tool comes from: a tool that only carries a connector's name is refused.
  public static func verdict(tool: String, server: String?, source: String?) -> ActionVerdict {
    guard let (owner, name) = parts(of: tool), source == "claudeai", server == owner.reported else { return .refused(.notAConnector) }
    if let kind = allowed[owner]?[name] { return .allowed(owner, tool: name, kind) }
    return .refused(group(of: name))
  }

  /// Why a reading call may not run with this input, or nil. A read is passed without a
  /// press, so what it asks for is looked at too: a resource address may not carry an
  /// option, since one of them saves the file on this Mac and another opens somebody
  /// else's mailbox.
  static func problem(inRead tool: String, input: String) -> String? {
    guard tool == "read_resource" else { return nil }
    guard let data = input.data(using: .utf8), let fields = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let address = fields["uri"] as? String else {
      return "Sotto could not read this call."
    }
    // A scheme, three slashes, and for mail one of two folders. Written without a double
    // slash, so the test that holds this line can read it.
    let root = ":" + String(repeating: "/", count: 3)
    let kinds = ["mail" + root + "messages/", "mail" + root + "folders/", "calendar" + root, "file" + root, "drive" + root]
    guard kinds.contains(where: { address.hasPrefix($0) }) else { return "Sotto reads mail, calendar and files only." }
    let lower = address.lowercased()
    guard !["?", "&", "#", "%3f", "%26", "%23", "%3d"].contains(where: { lower.contains($0) }) else {
      return "Give the resource's address as it is, with nothing after it: Sotto saves no file and reads no other mailbox."
    }
    return nil
  }

  /// The group a refused tool belongs to, by the words in its name.
  static func group(of name: String) -> ActionRefusal {
    let words = Set(name.lowercased().split(separator: "_").map(String.init))
    if !words.isDisjoint(with: ["delete", "trash", "untrash", "clear"]) { return .deleting }
    if !words.isDisjoint(with: ["share", "access", "permissions"]) { return .sharing }
    if !words.isDisjoint(with: ["label", "labels", "unlabel", "spam", "sensitive", "rule", "rules", "filter", "filters"]) { return .rules }
    if !words.isDisjoint(with: ["file", "files", "upload", "download", "folder", "item", "copy", "move", "rename", "values", "formulas", "spreadsheet", "dimension", "attachment"]) { return .files }
    if !words.isDisjoint(with: ["update", "forward", "respond", "send", "modify"]) { return .changing }
    return .unlisted
  }
}
