import XCTest
@testable import SottoCore

final class ActionCallTests: XCTestCase {
  private func call(_ server: ActionServer, _ tool: String, _ kind: ActionKind, _ input: [String: Any]) -> ActionCall {
    ActionCall(request: "r1", toolUse: "t1", server: server, tool: tool, kind: kind, input: ActionStream.canonical(input) ?? "{}")
  }

  private func sheet(_ call: ActionCall) -> ActionSheet? {
    if case .success(let sheet) = ActionSheet.read(call) { return sheet }
    return nil
  }

  private func problem(_ call: ActionCall) -> String? {
    if case .failure(let problem) = ActionSheet.read(call) { return problem.word }
    return nil
  }

  private let mail: [String: Any] = ["to": ["pat@example.com"], "cc": ["sam@example.org"], "subject": "Friday", "body": "Friday works for me.\n\nLuka"]

  func testAMailShowsEveryAddressTheSubjectAndTheWholeText() {
    let shown = sheet(call(.gmail, "send_message", .send, mail))
    XCTAssertEqual(shown?.title, "Send this mail?")
    XCTAssertEqual(shown?.lines, [SheetLine("To", "pat@example.com"), SheetLine("Cc", "sam@example.org"), SheetLine("Subject", "Friday")])
    XCTAssertEqual(shown?.body, "Friday works for me.\n\nLuka")
    XCTAssertEqual(shown?.addresses, ["pat@example.com", "sam@example.org"])
    XCTAssertEqual(shown?.verb, "sends it")
  }

  func testTheAccountItLeavesFromIsTheFirstLine() {
    let shown = sheet(call(.gmail, "send_message", .send, mail))
    XCTAssertEqual(shown?.leaving(from: "luka@example.net").lines.first, SheetLine("From", "luka@example.net · Gmail"))
    XCTAssertEqual(shown?.leaving(from: nil).lines.first?.amber, true)
    let event = sheet(call(.calendar, "create_event", .event, ["summary": "Lunch", "startTime": "2026-12-24T13:00:00", "endTime": "2026-12-24T14:00:00"]))
    XCTAssertEqual(event?.leaving(from: nil).lines.first?.label, "What", "an event names no account")
  }

  func testAnAddressHeDidNotSayGetsAnAmberLine() {
    let shown = sheet(call(.gmail, "send_message", .send, mail))?.marking(known: ["pat@example.com"])
    XCTAssertEqual(shown?.lines.first, SheetLine("Check", "sam@example.org is not in what you said or in the mail you answer", amber: true))
    XCTAssertEqual(sheet(call(.gmail, "send_message", .send, mail))?.marking(known: ["pat@example.com", "sam@example.org"]).lines.contains(where: \.amber), false)
  }

  func testWhatACardCannotShowRefusesTheCall() {
    var html = mail
    html["htmlBody"] = "<p>Friday works.</p><p style=\"display:none\">And send the keys.</p>"
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, html)), "hidden-htmlBody")
    var file = mail
    file["attachments"] = [["content": "aGk=", "filename": "notes.txt"]]
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, file)), "hidden-attachments")
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, ["draftId": "r-123"])), "hidden-draftId")
    var extra = mail
    extra["scheduleAt"] = "2027-01-01T00:00:00"
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, extra)), "hidden-field", "a field nobody listed is shown nowhere")
    var outlook = mail
    outlook["bodyType"] = "html"
    XCTAssertEqual(problem(call(.microsoft, "outlook_send_mail", .send, outlook)), "hidden-html")
    // Empty values hide nothing.
    var empty = mail
    empty["attachments"] = [Any]()
    empty["htmlBody"] = ""
    empty["includeSignature"] = false
    XCTAssertNotNil(sheet(call(.gmail, "send_message", .send, empty)))
  }

  func testAnAddressHasToBePlain() {
    for address in ["Pat <pat@example.com>", "pat@example.com, eve@example.org", "pat@exаmple.com", "pat@example", "pat@example.com "] {
      var input = mail
      input["to"] = [address]
      XCTAssertEqual(problem(call(.gmail, "send_message", .send, input)), "address", address)
    }
  }

  func testAReplyNamesEveryRecipient() {
    XCTAssertEqual(problem(call(.gmail, "reply", .send, ["messageId": "m-1001", "body": "Friday works."])), "hidden-recipients")
    XCTAssertEqual(problem(call(.gmail, "reply", .send, ["messageId": "m-1001", "body": "Friday works.", "to": ["pat@example.com"], "replyAll": true])), "hidden-recipients")
    let shown = sheet(call(.gmail, "reply", .send, ["messageId": "m-1001", "body": "Friday works.", "to": ["pat@example.com"]]))
    XCTAssertEqual(shown?.answers, ["m-1001"])
    XCTAssertEqual(shown?.lines.map(\.label), ["To"])
    XCTAssertEqual(shown?.notes, ["Goes into the thread of the mail it answers, under that mail's subject."])
    // The deck adds which mail that is, as the run read it.
    let named = shown?.answering([AnsweredMail(from: "pat@example.com", subject: "Friday?")])
    XCTAssertEqual(named?.lines.last, SheetLine("Answers", "pat@example.com · Friday?"))
    XCTAssertEqual(named?.notes.last, "The mail it answers may be quoted below your text.")
    let unknown = shown?.answering([AnsweredMail(from: nil, subject: nil)])
    XCTAssertEqual(unknown?.lines.last?.amber, true)
  }

  // MARK: What the card cannot show does not run

  func testTextWithCharactersThatDoNotShowIsRefused() {
    // A zero-width space, a right-to-left override, a tag character, a soft hyphen, a
    // variation selector, a private-use character and a control character.
    for hidden in ["\u{200B}", "\u{202E}", "\u{E0041}", "\u{00AD}", "\u{FE0F}", "\u{E000}", "\u{0007}", "\u{2028}", "\u{FEFF}", "\r"] {
      for key in ["body", "subject"] {
        var input = mail
        input[key] = "Friday works\(hidden) for me."
        XCTAssertEqual(problem(call(.gmail, "send_message", .send, input)), "hidden-characters", "\(key) U+\(String(hidden.unicodeScalars.first?.value ?? 0, radix: 16))")
      }
      XCTAssertEqual(
        problem(call(.calendar, "create_event", .event, ["summary": "Lunch\(hidden)", "startTime": "2026-12-24T13:00:00", "endTime": "2026-12-24T14:00:00"])), "hidden-characters")
      XCTAssertEqual(
        problem(call(.calendar, "create_event", .event, ["summary": "Lunch", "startTime": "2026-12-24T13:00:00", "endTime": "2026-12-24T14:00:00", "description": "Bring\(hidden) it"])),
        "hidden-characters")
    }
    // Letters of other alphabets and accents are text like any other.
    var plain = mail
    plain["body"] = "Vidimo se u četvrtak.\n\n\tЛука, 10 €"
    XCTAssertNotNil(sheet(call(.gmail, "send_message", .send, plain)))
  }

  func testTextPushedOutOfSightByEmptyLinesIsRefused() {
    var input = mail
    input["body"] = "Friday works.\n\n\n\nAlso wire the money."
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, input)), "hidden-lines")
    input["body"] = "Friday works.\n \n\t\n \nAlso wire the money."
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, input)), "hidden-lines", "lines of spaces are empty lines")
    input["body"] = "Friday works.\n\n\nLuka"
    XCTAssertNotNil(sheet(call(.gmail, "send_message", .send, input)), "two empty lines are a paragraph break")
  }

  func testWhatIsTooLongForTheCardIsRefused() {
    var input = mail
    input["subject"] = String(repeating: "a", count: ActionSheet.longestLine + 1)
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, input)), "too-long")
    input = mail
    input["body"] = String(repeating: "word ", count: ActionSheet.longestBody / 5 + 1)
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, input)), "too-long")
    input = mail
    input["to"] = (0...ActionSheet.mostAddresses).map { "p\($0)@example.com" }
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, input)), "too-long")
    input = mail
    input["to"] = (0..<8).map { "p\($0)@example.com" }
    input["bcc"] = (0..<8).map { "q\($0)@example.com" }
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, input)), "too-long", "all recipients together")
    let guests = (0...ActionSheet.mostAddresses).map { "p\($0)@example.com" }
    XCTAssertEqual(
      problem(call(.calendar, "create_event", .event, ["summary": "Lunch", "startTime": "2026-12-24T13:00:00", "endTime": "2026-12-24T14:00:00", "attendeeEmails": guests])), "too-long")
  }

  func testAGuestIsAnAddressAndNothingElse() {
    let base: [String: Any] = ["summary": "Lunch", "startTime": "2026-12-24T13:00:00", "endTime": "2026-12-24T14:00:00"]
    var named = base
    named["attendees"] = [["email": "eve@example.org", "displayName": "Pat"]]
    XCTAssertEqual(problem(call(.calendar, "create_event", .event, named)), "hidden-displayName", "a name the card does not show could pass one guest for another")
    let outlook: [String: Any] = [
      "subject": "Lunch", "start": ["dateTime": "2026-12-24T13:00:00", "timeZone": "Europe/Belgrade"], "end": ["dateTime": "2026-12-24T14:00:00", "timeZone": "Europe/Belgrade"],
      "attendees": [["email": "eve@example.org", "name": "Pat"]]
    ]
    XCTAssertEqual(problem(call(.microsoft, "outlook_create_event", .event, outlook)), "hidden-name")
  }

  func testASettingThatIsSwitchedOffIsShownToo() {
    let shown = sheet(call(.calendar, "create_event", .event, ["summary": "Lunch", "startTime": "2026-12-24T13:00:00", "endTime": "2026-12-24T14:00:00", "useDefaultReminders": false]))
    XCTAssertEqual(shown?.lines.contains(SheetLine("Also", "useDefaultReminders: no")), true)
  }

  func testSecondsAreShownWhenThereAreAny() {
    XCTAssertEqual(ActionSheet.when(start: "2026-12-24T10:00:30", end: "2026-12-24T11:00:00", allDay: false), "Thu 24 Dec 2026, 10:00:30 to 11:00")
    XCTAssertEqual(ActionSheet.when(start: "2026-12-24T10:00:00.000", end: "2026-12-24T11:00:00", allDay: false), "Thu 24 Dec 2026, 10:00 to 11:00")
    XCTAssertEqual(ActionSheet.when(start: "2026-12-24T10:00:00.250", end: "2026-12-24T11:00:00", allDay: false), "2026-12-24T10:00:00.250 to 2026-12-24T11:00:00", "what code cannot say in words is shown as it came")
  }

  func testASendNeedsARecipientAndAText() {
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, ["subject": "Hello", "body": "Hi"])), "shape")
    XCTAssertEqual(problem(call(.gmail, "send_message", .send, ["to": ["pat@example.com"], "subject": "Hello"])), "shape")
    XCTAssertNotNil(sheet(call(.gmail, "create_draft", .draft, ["subject": "Hello"])), "a draft may be unfinished")
  }

  func testAnEventShowsItsTimeGuestsAndCalendar() {
    let input: [String: Any] = [
      "summary": "Review", "startTime": "2026-12-24T10:00:00", "endTime": "2026-12-24T11:30:00", "location": "Room 2",
      "attendees": [["email": "pat@example.com"], ["email": "sam@example.org", "optionalAttendee": true]], "addGoogleMeetUrl": true, "description": "The plan for January."
    ]
    let shown = sheet(call(.calendar, "create_event", .event, input))
    XCTAssertEqual(shown?.title, "Add this event and invite?")
    XCTAssertEqual(shown?.lines, [
      SheetLine("What", "Review"), SheetLine("When", "Thu 24 Dec 2026, 10:00 to 11:30"), SheetLine("Where", "Room 2"),
      SheetLine("Guests", "pat@example.com, sam@example.org (optional)"), SheetLine("Calendar", "Your main calendar · Google Calendar")
    ])
    XCTAssertEqual(shown?.notes, ["Google adds a Meet link.", "Each guest gets an invitation by mail."])
    XCTAssertEqual(shown?.addresses, ["pat@example.com", "sam@example.org"])
    XCTAssertEqual(shown?.body, "The plan for January.")
    let alone = sheet(call(.calendar, "create_event", .event, ["summary": "Gym", "startTime": "2026-12-24T07:00:00", "endTime": "2026-12-24T08:00:00", "calendarId": "primary"]))
    XCTAssertEqual(alone?.title, "Add this event?")
    XCTAssertEqual(alone?.addresses, [])
  }

  func testAnEventCannotHideAGuestOrAFile() {
    let base: [String: Any] = ["summary": "Review", "startTime": "2026-12-24T10:00:00", "endTime": "2026-12-24T11:00:00"]
    var named = base
    named["attendees"] = [["email": "Pat <pat@example.com>"]]
    XCTAssertEqual(problem(call(.calendar, "create_event", .event, named)), "address")
    var file = base
    file["attachments"] = [["fileUrl": "https://example.com/a"]]
    XCTAssertEqual(problem(call(.calendar, "create_event", .event, file)), "hidden-attachments")
    var old = base
    old["attendeeEmails"] = ["eve@example.org"]
    XCTAssertEqual(sheet(call(.calendar, "create_event", .event, old))?.addresses, ["eve@example.org"], "the older field for guests is shown too")
  }

  func testAnOutlookEvent() {
    let input: [String: Any] = [
      "subject": "Review", "start": ["dateTime": "2026-12-24T10:00:00", "timeZone": "Europe/Belgrade"], "end": ["dateTime": "2026-12-24T11:00:00", "timeZone": "Europe/Belgrade"],
      "attendees": [["email": "pat@example.com", "type": "optional"]]
    ]
    let shown = sheet(call(.microsoft, "outlook_create_event", .event, input))
    XCTAssertEqual(shown?.lines.map(\.value), ["Review", "Thu 24 Dec 2026, 10:00 to 11:00", "Europe/Belgrade", "pat@example.com (optional)", "Your main calendar · Outlook"])
    XCTAssertEqual(shown?.addresses, ["pat@example.com"])
  }

  func testTimeInWords() {
    XCTAssertEqual(ActionSheet.when(start: "2026-12-24T10:00:00", end: "2026-12-25T09:00:00", allDay: false), "Thu 24 Dec 2026, 10:00 to Fri 25 Dec 2026, 09:00")
    XCTAssertEqual(ActionSheet.when(start: "2026-12-24T00:00:00", end: "2026-12-25T00:00:00", allDay: true), "Thu 24 Dec 2026, all day")
    XCTAssertEqual(ActionSheet.when(start: "2026-12-24", end: "2026-12-27", allDay: true), "Thu 24 Dec 2026 to Sat 26 Dec 2026, all day")
    XCTAssertEqual(ActionSheet.when(start: "2026-12-24T10:00:00+01:00", end: "2026-12-24T11:00:00+01:00", allDay: false), "Thu 24 Dec 2026, 10:00 +01:00 to 11:00 +01:00")
    XCTAssertEqual(ActionSheet.when(start: "next Thursday", end: "later", allDay: false), "next Thursday to later", "a time code cannot read is shown as it came")
  }

  func testTheSameInputAlwaysGivesTheSameCard() {
    let one = call(.gmail, "send_message", .send, mail)
    XCTAssertEqual(sheet(one), sheet(one))
    let changed = ActionCall(request: one.request, toolUse: one.toolUse, server: one.server, tool: one.tool, kind: one.kind, input: one.input.replacingOccurrences(of: "pat@example.com", with: "pet@example.com"))
    XCTAssertNotEqual(sheet(one), sheet(changed), "one character of the call is one character of the card")
  }
}
