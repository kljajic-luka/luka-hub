import XCTest
@testable import SottoCore

/// Every tool the five connectors had on 2026-12-23 (CLI 2.1.340, asked with `mcp_status`),
/// and what Sotto does with each. A tool that is not in a list below is refused as unlisted.
final class ActionToolsTests: XCTestCase {
  private func name(_ server: ActionServer, _ tool: String) -> String { ["mcp", server.slug, tool].joined(separator: "__") }

  private func verdict(_ server: ActionServer, _ tool: String) -> ActionVerdict {
    ActionTools.verdict(tool: name(server, tool), server: server.reported, source: "claudeai")
  }

  private let reading: [ActionServer: [String]] = [
    .gmail: ["search_threads", "get_thread", "get_message", "list_drafts", "get_draft", "list_labels"],
    .calendar: ["list_events", "search_events", "get_event", "list_calendars", "suggest_time"],
    .drive: ["search_files", "list_recent_files", "get_file_metadata", "read_file_content"],
    .sheets: ["get_spreadsheet", "get_values"],
    .microsoft: ["get_me", "outlook_email_search", "outlook_calendar_search", "read_resource", "search_people", "sharepoint_search", "sharepoint_folder_search"]
  ]

  private let deleting: [ActionServer: [String]] = [
    .gmail: ["delete_draft", "delete_label", "trash_message", "trash_thread", "untrash_message", "untrash_thread"],
    .calendar: ["delete_event"],
    .drive: ["trash_file"],
    .sheets: ["batch_clear_values"],
    .microsoft: ["outlook_batch_delete_messages", "outlook_delete_draft", "outlook_delete_event", "outlook_delete_label", "outlook_trash_thread", "outlook_untrash_thread", "sharepoint_delete_item"]
  ]

  private let sharing: [ActionServer: [String]] = [.drive: ["share_file", "request_access", "get_file_permissions"]]

  private let rules: [ActionServer: [String]] = [
    .gmail: [
      "create_label", "update_label", "label_message", "label_thread", "unlabel_message", "unlabel_thread", "update_message_labels",
      "apply_sensitive_message_label", "apply_sensitive_thread_label", "mark_message_spam", "mark_thread_spam", "unmark_message_spam", "unmark_thread_spam"
    ],
    .microsoft: ["outlook_batch_modify_labels", "outlook_create_label", "outlook_modify_labels", "outlook_modify_thread_labels", "outlook_update_label"]
  ]

  private let files: [ActionServer: [String]] = [
    .gmail: ["download_gmail_attachment"],
    .drive: ["create_file", "update_file", "copy_file", "download_file_content", "list_file_revisions"],
    .sheets: ["append_values", "copy_sheet_to_another_spreadsheet", "insert_dimension", "update_formulas", "update_spreadsheet", "update_values"],
    .microsoft: ["sharepoint_copy_item", "sharepoint_create_folder", "sharepoint_move_item", "sharepoint_rename_item", "sharepoint_update_file", "sharepoint_upload_file"]
  ]

  private let changing: [ActionServer: [String]] = [
    .gmail: ["update_draft", "forward"],
    .calendar: ["update_event", "respond_to_event"],
    .microsoft: ["outlook_update_draft", "outlook_update_event", "outlook_respond_to_event", "outlook_send_draft", "outlook_forward_mail"]
  ]

  private let unlisted: [ActionServer: [String]] = [
    .drive: ["list_shared_drives", "get_shared_drive_metadata"],
    .microsoft: ["get_granted_scopes", "outlook_create_reply_all_draft"]
  ]

  func testReadingRunsWithoutAPress() {
    for (server, tools) in reading {
      for tool in tools { XCTAssertEqual(verdict(server, tool), .allowed(server, tool: tool, .read), tool) }
    }
  }

  func testTheCallsThatNeedThePress() {
    XCTAssertEqual(verdict(.gmail, "create_draft"), .allowed(.gmail, tool: "create_draft", .draft))
    XCTAssertEqual(verdict(.gmail, "send_message"), .allowed(.gmail, tool: "send_message", .send))
    XCTAssertEqual(verdict(.gmail, "reply"), .allowed(.gmail, tool: "reply", .send))
    XCTAssertEqual(verdict(.calendar, "create_event"), .allowed(.calendar, tool: "create_event", .event))
    XCTAssertEqual(verdict(.microsoft, "outlook_create_draft"), .allowed(.microsoft, tool: "outlook_create_draft", .draft))
    XCTAssertEqual(verdict(.microsoft, "outlook_create_reply_draft"), .allowed(.microsoft, tool: "outlook_create_reply_draft", .draft))
    XCTAssertEqual(verdict(.microsoft, "outlook_send_mail"), .allowed(.microsoft, tool: "outlook_send_mail", .send))
    XCTAssertEqual(verdict(.microsoft, "outlook_create_event"), .allowed(.microsoft, tool: "outlook_create_event", .event))
  }

  func testDeletingIsRefused() {
    for (server, tools) in deleting { for tool in tools { XCTAssertEqual(verdict(server, tool), .refused(.deleting), tool) } }
  }

  func testSharingIsRefused() {
    for (server, tools) in sharing { for tool in tools { XCTAssertEqual(verdict(server, tool), .refused(.sharing), tool) } }
  }

  func testRulesLabelsAndFiltersAreRefused() {
    for (server, tools) in rules { for tool in tools { XCTAssertEqual(verdict(server, tool), .refused(.rules), tool) } }
  }

  func testFilesAreRefused() {
    for (server, tools) in files { for tool in tools { XCTAssertEqual(verdict(server, tool), .refused(.files), tool) } }
  }

  func testChangingWhatIsThereIsRefused() {
    for (server, tools) in changing { for tool in tools { XCTAssertEqual(verdict(server, tool), .refused(.changing), tool) } }
  }

  func testEverythingElseIsRefused() {
    for (server, tools) in unlisted { for tool in tools { XCTAssertEqual(verdict(server, tool), .refused(.unlisted), tool) } }
    // A tool a connector gets tomorrow.
    XCTAssertEqual(verdict(.gmail, "schedule_send"), .refused(.changing))
    XCTAssertEqual(verdict(.gmail, "summon"), .refused(.unlisted))
    XCTAssertEqual(verdict(.calendar, "run_command"), .refused(.unlisted))
  }

  func testAShellAFileOfTheMacOrAnotherServerIsNotAConnector() {
    for tool in ["Bash", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Agent", "ToolSearch"] {
      XCTAssertEqual(ActionTools.verdict(tool: tool, server: nil, source: nil), .refused(.notAConnector), tool)
    }
    // The Claude Docs connector, and a server from a settings file that calls itself Gmail.
    XCTAssertEqual(ActionTools.verdict(tool: ["mcp", "claude_ai_Claude_Docs", "read"].joined(separator: "__"), server: "claude.ai Claude Docs", source: "claudeai"), .refused(.notAConnector))
    XCTAssertEqual(ActionTools.verdict(tool: name(.gmail, "search_threads"), server: "claude.ai Gmail", source: "project"), .refused(.notAConnector))
    XCTAssertEqual(ActionTools.verdict(tool: name(.gmail, "search_threads"), server: "Gmail", source: "claudeai"), .refused(.notAConnector))
    XCTAssertEqual(ActionTools.verdict(tool: name(.gmail, "search_threads"), server: nil, source: nil), .refused(.notAConnector))
    XCTAssertEqual(ActionTools.verdict(tool: name(.gmail, "search_threads") + "__x", server: "claude.ai Gmail", source: "claudeai"), .refused(.notAConnector))
  }

  func testEveryToolOfTheFiveConnectorsIsDecidedHere() {
    let counts: [ActionServer: Int] = [.gmail: 31, .calendar: 9, .drive: 15, .sheets: 9, .microsoft: 36]
    let writing: [ActionServer: Int] = [.gmail: 3, .calendar: 1, .microsoft: 4]
    for server in ActionServer.allCases {
      let listed = [reading, deleting, sharing, rules, files, changing, unlisted].map { $0[server]?.count ?? 0 }.reduce(0, +) + (writing[server] ?? 0)
      XCTAssertEqual(listed, counts[server], "\(server.rawValue): the lists above cover every tool the connector had")
    }
    // The allow-list has nothing the lists above do not name.
    for (server, tools) in ActionTools.allowed {
      let reads = tools.filter { $0.value == .read }.keys.sorted()
      XCTAssertEqual(reads, (reading[server] ?? []).sorted(), server.rawValue)
      XCTAssertEqual(tools.count - reads.count, writing[server] ?? 0, server.rawValue)
    }
  }

  func testAReadAsksForAPlainResourceOnly() {
    func problem(_ address: String) -> String? { ActionTools.problem(inRead: "read_resource", input: ActionStream.canonical(["uri": address]) ?? "{}") }
    for address in ["mail:///messages/m1", "mail:///folders/f1", "calendar:///events/e1", "file:///d1/i1", "drive:///users/me"] {
      XCTAssertNil(problem(address), address)
    }
    for address in [
      "file:///d1/i1?as=file", "mail:///messages/m1?owner=boss@example.org", "attachment:///m1/a1", "teams:///chats/c1/messages/m1", "site:///s1/g1",
      "meeting-transcript:///events/t1", "file:///d1/i1%3Fas%3Dfile", "file:///d1/i1#as=file", "https://example.org/x"
    ] {
      XCTAssertNotNil(problem(address), address)
    }
    XCTAssertNotNil(ActionTools.problem(inRead: "read_resource", input: "{}"))
    XCTAssertNil(ActionTools.problem(inRead: "get_thread", input: #"{"threadId":"t-1?as=file"}"#), "only the one tool that takes an address")
  }
}
