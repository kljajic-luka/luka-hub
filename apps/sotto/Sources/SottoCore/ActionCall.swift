import Foundation

/// One connector call a run wants to make, as the CLI handed it to Sotto before running it.
public struct ActionCall: Equatable, Sendable {
  /// The CLI's id for its question. The answer names it.
  public let request: String
  /// The model's id for the call. The call's result names it.
  public let toolUse: String?
  public let server: ActionServer
  /// The tool's own name, without the server: "send_message".
  public let tool: String
  public let kind: ActionKind
  /// The call's input, exactly as it came, as JSON with sorted keys. This text is what the
  /// card is read from and what goes back when he presses: there is no second copy.
  public let input: String

  public init(request: String, toolUse: String?, server: ActionServer, tool: String, kind: ActionKind, input: String) {
    self.request = request
    self.toolUse = toolUse
    self.server = server
    self.tool = tool
    self.kind = kind
    self.input = input
  }
}

/// The mail a reply answers, as the run read it. `from` is nil when the run read that mail
/// but Sotto could not find its sender in what came back.
public struct AnsweredMail: Equatable, Sendable {
  public let from: String?
  public let subject: String?

  public init(from: String?, subject: String?) {
    self.from = from
    self.subject = subject
  }
}

/// One line of a card: "To", and every address in full.
public struct SheetLine: Equatable, Sendable {
  public let label: String
  public let value: String
  /// Amber: he should look at this one before he presses.
  public let amber: Bool

  public init(_ label: String, _ value: String, amber: Bool = false) {
    self.label = label
    self.value = value
    self.amber = amber
  }
}

/// Why a call cannot be put on a card. The model is told, so it can leave the part out. What
/// a card cannot show never runs.
public struct SheetProblem: Error, Equatable, Sendable {
  /// What the model is told.
  public let message: String
  /// A word for the log, never the content.
  public let word: String
}

/// What the card shows of a call that changes something: the call itself, read by code from
/// its input, and not the model's words about it (ADR 0085 decision 4).
///
/// Every field of the input is either on the card or the call is refused. So there is nothing
/// in a call that he did not see: no second recipient, no hidden text, no attachment.
public struct ActionSheet: Equatable, Sendable {
  public let kind: ActionKind
  public let server: ActionServer
  /// "Send this mail?"
  public let title: String
  /// What the press does: "sends it".
  public let verb: String
  /// What the notice says when it ran: "Mail sent".
  public let done: String
  public let lines: [SheetLine]
  /// The whole text of the mail, or the event's description.
  public let body: String
  /// Every address the call names, lowercase, in the order of the card.
  public let addresses: [String]
  /// The ids of the mail this one answers, when it answers one.
  public let answers: [String]
  /// Small print: what the service adds by itself.
  public let notes: [String]

  /// Mail leaves an account. An event does not need one named.
  public var isMail: Bool { kind == .send || kind == .draft }

  // MARK: Reading a call

  /// The card for a call, or why there is none.
  public static func read(_ call: ActionCall) -> Result<ActionSheet, SheetProblem> {
    guard let data = call.input.data(using: .utf8), let input = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return .failure(SheetProblem(message: "Sotto could not read this call.", word: "unreadable"))
    }
    do {
      switch (call.server, call.tool) {
      case (.gmail, "send_message"), (.gmail, "create_draft"), (.gmail, "reply"): return .success(try gmail(call, input))
      case (.microsoft, "outlook_send_mail"), (.microsoft, "outlook_create_draft"), (.microsoft, "outlook_create_reply_draft"): return .success(try outlook(call, input))
      case (.calendar, "create_event"): return .success(try googleEvent(call, input))
      case (.microsoft, "outlook_create_event"): return .success(try outlookEvent(call, input))
      default: return .failure(SheetProblem(message: "Sotto has no card for this tool.", word: "no-card"))
      }
    } catch let problem as SheetProblem {
      return .failure(problem)
    } catch {
      return .failure(SheetProblem(message: "Sotto could not read this call.", word: "unreadable"))
    }
  }

  /// The same card with an amber line for every address that is not known: not in what he
  /// said, not in the mail being answered and not his own (the plan, connectors step 4).
  public func marking(known: Set<String>) -> ActionSheet {
    let strangers = addresses.filter { !known.contains($0) }
    guard !strangers.isEmpty else { return self }
    let extra = strangers.map { SheetLine("Check", "\($0) is not in what you said or in the mail you answer", amber: true) }
    // First on the card, so they are read before anything else.
    return ActionSheet(kind: kind, server: server, title: title, verb: verb, done: done, lines: extra + lines, body: body, addresses: addresses, answers: answers, notes: notes)
  }

  /// The same card with a line for the mail it answers, as the run read that mail: who
  /// wrote it and its subject. The model picks which mail a reply answers, so the card says
  /// which. A mail Sotto could not read gets an amber line.
  public func answering(_ mails: [AnsweredMail]) -> ActionSheet {
    guard !mails.isEmpty else { return self }
    let extra = mails.map { mail -> SheetLine in
      guard let from = mail.from else { return SheetLine("Answers", "Sotto could not read which mail this answers. Check it in your mail.", amber: true) }
      return SheetLine("Answers", "\(from) · \(mail.subject ?? "(no subject)")")
    }
    let quoted = "The mail it answers may be quoted below your text."
    return ActionSheet(
      kind: kind, server: server, title: title, verb: verb, done: done, lines: lines + extra, body: body, addresses: addresses, answers: answers,
      notes: notes.contains(quoted) ? notes : notes + [quoted])
  }

  /// The same card with the account the mail leaves from as its first line.
  public func leaving(from account: String?) -> ActionSheet {
    guard isMail else { return self }
    let line = account.map { SheetLine("From", "\($0) · \(server.label)") } ?? SheetLine("From", "Sotto does not know this account's address. Set it in Sotto's menu.", amber: true)
    return ActionSheet(kind: kind, server: server, title: title, verb: verb, done: done, lines: [line] + lines, body: body, addresses: addresses, answers: answers, notes: notes)
  }

  // MARK: Text the card can show

  /// The longest subject, title, place or other short field a card shows in full.
  static let longestLine = 300
  /// The longest text of a mail or an event.
  static let longestBody = 20_000
  /// The most recipients or guests a card lists.
  static let mostAddresses = 12

  /// Why a text cannot be shown as it is, or nil. What the card shows has to be all there
  /// is: no character that does not draw, none that reorders the line, and no run of empty
  /// lines that pushes the rest out of sight.
  static func problem(inShown text: String, key: String, limit: Int = longestLine) -> SheetProblem? {
    if text.count > limit {
      return SheetProblem(message: "`\(key)` is too long for the card: \(limit) characters at most. Make it shorter.", word: "too-long")
    }
    for scalar in text.unicodeScalars where scalar != "\n" && scalar != "\t" {
      let hidden: Bool
      switch scalar.properties.generalCategory {
      case .control, .format, .privateUse, .surrogate, .unassigned, .lineSeparator, .paragraphSeparator: hidden = true
      default: hidden = scalar.properties.isDefaultIgnorableCodePoint || scalar.properties.isVariationSelector
      }
      if hidden {
        let code = String(scalar.value, radix: 16, uppercase: true)
        return SheetProblem(message: "`\(key)` holds a character that does not show (U+\(code)). Write it in plain characters, with no emoji and no invisible marks.", word: "hidden-characters")
      }
    }
    var empty = 0
    for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
      empty = line.allSatisfy(\.isWhitespace) ? empty + 1 : 0
      if empty > 2 { return SheetProblem(message: "`\(key)` has more than two empty lines in a row. Take them out.", word: "hidden-lines") }
    }
    return nil
  }

  /// A text from outside, for a line that only describes: what does not draw is taken out
  /// and a long one is cut. Never used for what a call sends.
  public static func shownShort(_ text: String, limit: Int = 120) -> String {
    let kept = String(String.UnicodeScalarView(text.unicodeScalars.map { $0.properties.isWhitespace ? " " : $0 }.filter { scalar in
      switch scalar.properties.generalCategory {
      case .control, .format, .privateUse, .surrogate, .unassigned, .lineSeparator, .paragraphSeparator: return false
      default: return !scalar.properties.isDefaultIgnorableCodePoint && !scalar.properties.isVariationSelector
      }
    }))
    let one = kept.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    return one.count > limit ? String(one.prefix(limit)) + "\u{2026}" : one
  }

  // MARK: Addresses

  /// Every mail address in a text, lowercase.
  public static func addresses(in text: String) -> [String] {
    guard let pattern = try? NSRegularExpression(pattern: "[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+") else { return [] }
    let ns = text as NSString
    return pattern.matches(in: text, range: NSRange(location: 0, length: ns.length)).map { ns.substring(with: $0.range).lowercased() }
  }

  /// A plain address and nothing else: no name around it, no second address inside it, and
  /// only the letters a keyboard has, so a look-alike letter cannot pass for another.
  static func isPlainAddress(_ text: String) -> Bool {
    text.range(of: "^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}$", options: .regularExpression) != nil
  }

  // MARK: Fields

  /// The fields of one call, taken one by one. What is left at the end and is not empty
  /// was shown nowhere, and that refuses the call.
  private struct Fields {
    var left: [String: Any]

    init(_ input: [String: Any]) {
      left = input
    }

    static func isEmpty(_ value: Any) -> Bool {
      if value is NSNull { return true }
      if let text = value as? String { return text.isEmpty }
      if let list = value as? [Any] { return list.isEmpty }
      if let map = value as? [String: Any] { return map.isEmpty }
      if let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() { return !number.boolValue }
      return false
    }

    mutating func take(_ key: String) -> Any? {
      guard let value = left.removeValue(forKey: key), !Self.isEmpty(value) else { return nil }
      return value
    }

    /// A text the card shows in full, or the reason it cannot.
    mutating func text(_ key: String, limit: Int = ActionSheet.longestLine) throws -> String? {
      guard let value = take(key) else { return nil }
      guard let text = value as? String else { throw SheetProblem(message: "`\(key)` has to be text.", word: "shape") }
      if let problem = ActionSheet.problem(inShown: text, key: key, limit: limit) { throw problem }
      return text
    }

    mutating func flag(_ key: String) throws -> Bool {
      guard let value = take(key) else { return false }
      guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { throw SheetProblem(message: "`\(key)` has to be true or false.", word: "shape") }
      return number.boolValue
    }

    /// A list of plain addresses.
    mutating func addresses(_ key: String) throws -> [String] {
      guard let value = take(key) else { return [] }
      guard let list = value as? [Any] else { throw SheetProblem(message: "`\(key)` has to be a list of addresses.", word: "shape") }
      guard list.count <= ActionSheet.mostAddresses else { throw SheetProblem(message: "`\(key)` names more people than the card can list: \(ActionSheet.mostAddresses) at most.", word: "too-long") }
      return try list.map { entry in
        guard let text = entry as? String, ActionSheet.isPlainAddress(text) else {
          throw SheetProblem(message: "Every entry of `\(key)` has to be one plain mail address, with no name around it.", word: "address")
        }
        return text
      }
    }

    /// Refuses a field Sotto cannot show, with what to do instead.
    mutating func never(_ key: String, _ instead: String) throws {
      if take(key) != nil { throw SheetProblem(message: "Sotto cannot show `\(key)`, so the call cannot run with it. \(instead)", word: "hidden-\(key)") }
    }

    /// Small settings, shown as they are. A setting that is switched off is shown too: "no"
    /// is not always what the service does by itself.
    mutating func also(_ keys: [String]) throws -> [SheetLine] {
      try keys.sorted().compactMap { key in
        guard let value = left.removeValue(forKey: key), !(value is NSNull) else { return nil }
        if !(value is NSNumber), Self.isEmpty(value) { return nil }
        let shown = ActionSheet.plain(value)
        if let problem = ActionSheet.problem(inShown: shown, key: key) { throw problem }
        return SheetLine("Also", "\(key): \(shown)")
      }
    }

    /// Nothing may be left that the card did not show.
    func finish() throws {
      let hidden = left.filter { !Self.isEmpty($0.value) }.keys.sorted()
      if let first = hidden.first { throw SheetProblem(message: "Sotto cannot show `\(first)`, so the call cannot run with it. Leave it out.", word: "hidden-field") }
    }
  }

  /// A value as short text, for a line under "Also".
  static func plain(_ value: Any) -> String {
    if let text = value as? String { return text }
    if let number = value as? NSNumber { return CFGetTypeID(number) == CFBooleanGetTypeID() ? (number.boolValue ? "yes" : "no") : number.stringValue }
    guard JSONSerialization.isValidJSONObject(value), let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .withoutEscapingSlashes]) else { return "?" }
    return String(decoding: data, as: UTF8.self)
  }

  // MARK: Mail

  private static func words(for kind: ActionKind, guests: Bool = false) -> (title: String, verb: String, done: String) {
    switch kind {
    case .send: return ("Send this mail?", "sends it", "Mail sent")
    case .draft: return ("Save this draft?", "saves it", "Draft saved")
    case .event: return guests ? ("Add this event and invite?", "adds it and invites", "Event added · Guests invited") : ("Add this event?", "adds it", "Event added")
    case .read: return ("", "", "")
    }
  }

  private static func mailLines(to: [String], cc: [String], bcc: [String], subject: String?) -> [SheetLine] {
    var lines: [SheetLine] = []
    if !to.isEmpty { lines.append(SheetLine("To", to.joined(separator: ", "))) }
    if !cc.isEmpty { lines.append(SheetLine("Cc", cc.joined(separator: ", "))) }
    if !bcc.isEmpty { lines.append(SheetLine("Bcc", bcc.joined(separator: ", "))) }
    if let subject { lines.append(SheetLine("Subject", subject)) }
    return lines
  }

  private static func gmail(_ call: ActionCall, _ input: [String: Any]) throws -> ActionSheet {
    var fields = Fields(input)
    try fields.never("htmlBody", "Put plain text in `body`.")
    try fields.never("attachments", "Sotto sends no attachments.")
    try fields.never("draftId", "Put the recipients, the subject and the text in the call itself.")
    let to = try fields.addresses("to")
    let cc = try fields.addresses("cc")
    let bcc = try fields.addresses("bcc")
    let body = try fields.text("body", limit: longestBody) ?? ""
    var notes: [String] = []
    var answers: [String] = []
    var lines: [SheetLine]
    if call.tool == "reply" {
      guard let message = try fields.text("messageId") else { throw SheetProblem(message: "A reply needs `messageId`.", word: "shape") }
      if try fields.flag("replyAll") { throw SheetProblem(message: "Sotto cannot show who a reply to all goes to. Name every recipient in `to` and `cc`, and leave `replyAll` out.", word: "hidden-recipients") }
      guard !to.isEmpty else { throw SheetProblem(message: "Name every recipient in `to`, as plain addresses, so they can be shown.", word: "hidden-recipients") }
      answers = [message]
      lines = mailLines(to: to, cc: cc, bcc: bcc, subject: nil)
      notes.append("Goes into the thread of the mail it answers, under that mail's subject.")
    } else {
      let subject = try fields.text("subject")
      for key in ["replyToMessageId", "replyThreadId"] {
        if let id = try fields.text(key) { answers.append(id) }
      }
      lines = mailLines(to: to, cc: cc, bcc: bcc, subject: subject ?? "(none)")
      if !answers.isEmpty { notes.append("Goes into the thread of the mail it answers.") }
    }
    if try fields.flag("includeSignature") { notes.append("Gmail adds your signature.") }
    try fields.finish()
    guard (to + cc + bcc).count <= mostAddresses else { throw SheetProblem(message: "The call names more people than the card can list: \(mostAddresses) at most.", word: "too-long") }
    if call.kind == .send {
      guard !(to + cc + bcc).isEmpty else { throw SheetProblem(message: "A mail needs a recipient in `to`.", word: "shape") }
      guard !body.isEmpty else { throw SheetProblem(message: "A mail needs its text in `body`.", word: "shape") }
    }
    let words = words(for: call.kind)
    return ActionSheet(
      kind: call.kind, server: call.server, title: words.title, verb: words.verb, done: words.done, lines: lines, body: body,
      addresses: (to + cc + bcc).map { $0.lowercased() }, answers: answers, notes: notes)
  }

  private static func outlook(_ call: ActionCall, _ input: [String: Any]) throws -> ActionSheet {
    var fields = Fields(input)
    if let type = try fields.text("bodyType"), type != "text" {
      throw SheetProblem(message: "Sotto shows plain text only. Set `bodyType` to \"text\" and write `body` without HTML.", word: "hidden-html")
    }
    let words = words(for: call.kind)
    if call.tool == "outlook_create_reply_draft" {
      guard let message = try fields.text("messageId") else { throw SheetProblem(message: "A reply draft needs `messageId`.", word: "shape") }
      let body = try fields.text("body", limit: longestBody) ?? fields.text("comment", limit: longestBody) ?? ""
      try fields.finish()
      return ActionSheet(
        kind: call.kind, server: call.server, title: words.title, verb: words.verb, done: words.done,
        lines: [SheetLine("To", "The sender of the mail it answers")],
        body: body, addresses: [], answers: [message], notes: ["Outlook fills in the recipient and the subject. Nothing is sent."])
    }
    let to = try fields.addresses("to")
    let cc = try fields.addresses("cc")
    let bcc = try fields.addresses("bcc")
    let subject = try fields.text("subject")
    let body = try fields.text("body", limit: longestBody) ?? ""
    try fields.finish()
    guard (to + cc + bcc).count <= mostAddresses else { throw SheetProblem(message: "The call names more people than the card can list: \(mostAddresses) at most.", word: "too-long") }
    if call.kind == .send {
      guard !to.isEmpty else { throw SheetProblem(message: "A mail needs a recipient in `to`.", word: "shape") }
      guard !body.isEmpty else { throw SheetProblem(message: "A mail needs its text in `body`.", word: "shape") }
    }
    return ActionSheet(
      kind: call.kind, server: call.server, title: words.title, verb: words.verb, done: words.done, lines: mailLines(to: to, cc: cc, bcc: bcc, subject: subject ?? "(none)"),
      body: body, addresses: (to + cc + bcc).map { $0.lowercased() }, answers: [], notes: [])
  }

  // MARK: Events

  private static func googleEvent(_ call: ActionCall, _ input: [String: Any]) throws -> ActionSheet {
    var fields = Fields(input)
    try fields.never("attachments", "Sotto adds no attachments.")
    try fields.never("workingLocationProperties", "Leave it out.")
    guard let summary = try fields.text("summary"), let start = try fields.text("startTime"), let end = try fields.text("endTime") else {
      throw SheetProblem(message: "An event needs `summary`, `startTime` and `endTime`.", word: "shape")
    }
    let allDay = try fields.flag("allDay")
    var guests = try fields.addresses("attendeeEmails")
    var optional: [String] = []
    if let listed = fields.take("attendees") {
      guard let list = listed as? [[String: Any]] else { throw SheetProblem(message: "`attendees` has to be a list of guests.", word: "shape") }
      for entry in list {
        var guest = Fields(entry)
        guard let email = try guest.text("email"), isPlainAddress(email) else { throw SheetProblem(message: "Every guest needs one plain mail address in `email`.", word: "address") }
        try guest.never("displayName", "Give only the guest's address.")
        if try guest.flag("optionalAttendee") { optional.append(email) }
        if let status = try guest.text("responseStatus"), status != "needsAction" { throw SheetProblem(message: "Leave `responseStatus` out: a guest answers for themselves.", word: "hidden-field") }
        try guest.finish()
        guests.append(email)
      }
    }
    guard guests.count <= mostAddresses else { throw SheetProblem(message: "The event names more guests than the card can list: \(mostAddresses) at most.", word: "too-long") }
    var lines = [SheetLine("What", summary), SheetLine("When", when(start: start, end: end, allDay: allDay))]
    if let zone = try fields.text("timeZone") { lines.append(SheetLine("Zone", zone)) }
    if let place = try fields.text("location") { lines.append(SheetLine("Where", place)) }
    if !guests.isEmpty { lines.append(SheetLine("Guests", guests.map { optional.contains($0) ? "\($0) (optional)" : $0 }.joined(separator: ", "))) }
    let calendar = try fields.text("calendarId")
    lines.append(SheetLine("Calendar", calendar == nil || calendar == "primary" ? "Your main calendar · Google Calendar" : "\(calendar ?? "") · Google Calendar"))
    if let rules = fields.take("recurrenceData") {
      guard let list = rules as? [String] else { throw SheetProblem(message: "`recurrenceData` has to be a list of rules.", word: "shape") }
      let shown = list.joined(separator: "; ")
      if let problem = problem(inShown: shown, key: "recurrenceData") { throw problem }
      lines.append(SheetLine("Repeats", shown))
    }
    var notes: [String] = []
    if try fields.flag("addGoogleMeetUrl") { notes.append("Google adds a Meet link.") }
    let level = try fields.text("notificationLevel")
    if !guests.isEmpty { notes.append(level == "NONE" ? "Guests get no mail about it." : "Each guest gets an invitation by mail.") }
    let body = try fields.text("description", limit: longestBody) ?? ""
    lines += try fields.also(["availability", "visibility", "eventType", "colorId", "googleMeetUrl", "guestPermissions", "overrideReminders", "useDefaultReminders"])
    if let level, level != "NONE", level != "ALL" { lines.append(SheetLine("Also", "notificationLevel: \(level)")) }
    try fields.finish()
    let words = words(for: .event, guests: !guests.isEmpty)
    return ActionSheet(
      kind: .event, server: call.server, title: words.title, verb: words.verb, done: words.done, lines: lines, body: body,
      addresses: guests.map { $0.lowercased() }, answers: [], notes: notes)
  }

  private static func outlookEvent(_ call: ActionCall, _ input: [String: Any]) throws -> ActionSheet {
    var fields = Fields(input)
    if let type = try fields.text("bodyType"), type != "text" {
      throw SheetProblem(message: "Sotto shows plain text only. Set `bodyType` to \"text\" and write `body` without HTML.", word: "hidden-html")
    }
    func moment(_ key: String) throws -> (time: String, zone: String) {
      guard let value = fields.take(key) as? [String: Any], let time = value["dateTime"] as? String, let zone = value["timeZone"] as? String, value.count == 2 else {
        throw SheetProblem(message: "`\(key)` has to be {dateTime, timeZone}.", word: "shape")
      }
      return (time, zone)
    }
    guard let subject = try fields.text("subject") else { throw SheetProblem(message: "An event needs `subject`, `start` and `end`.", word: "shape") }
    let start = try moment("start")
    let end = try moment("end")
    let allDay = try fields.flag("isAllDay")
    var guests: [String] = []
    var notes: [String] = []
    if let listed = fields.take("attendees") {
      guard let list = listed as? [[String: Any]] else { throw SheetProblem(message: "`attendees` has to be a list of guests.", word: "shape") }
      for entry in list {
        var guest = Fields(entry)
        guard let email = try guest.text("email"), isPlainAddress(email) else { throw SheetProblem(message: "Every guest needs one plain mail address in `email`.", word: "address") }
        try guest.never("name", "Give only the guest's address.")
        let type = try guest.text("type")
        try guest.finish()
        guests.append(type == nil || type == "required" ? email : "\(email) (\(type ?? ""))")
      }
    }
    guard guests.count <= mostAddresses else { throw SheetProblem(message: "The event names more guests than the card can list: \(mostAddresses) at most.", word: "too-long") }
    for (key, moment) in [("start", start), ("end", end)] {
      if let problem = problem(inShown: moment.time, key: key) ?? problem(inShown: moment.zone, key: key) { throw problem }
    }
    var lines = [SheetLine("What", subject), SheetLine("When", when(start: start.time, end: end.time, allDay: allDay))]
    lines.append(SheetLine("Zone", start.zone == end.zone ? start.zone : "\(start.zone) to \(end.zone)"))
    if let place = try fields.text("location") { lines.append(SheetLine("Where", place)) }
    if !guests.isEmpty {
      lines.append(SheetLine("Guests", guests.joined(separator: ", ")))
      notes.append("Each guest gets an invitation by mail.")
    }
    let calendar = try fields.text("calendarId")
    lines.append(SheetLine("Calendar", calendar.map { "\($0) · Outlook" } ?? "Your main calendar · Outlook"))
    if let rule = fields.take("recurrence") {
      let shown = plain(rule)
      if let problem = problem(inShown: shown, key: "recurrence") { throw problem }
      lines.append(SheetLine("Repeats", shown))
    }
    if try fields.flag("isOnlineMeeting") { notes.append("Outlook adds a Teams meeting.") }
    let body = try fields.text("body", limit: longestBody) ?? ""
    lines += try fields.also(["importance", "sensitivity", "showAs", "responseRequested"])
    try fields.finish()
    let words = words(for: .event, guests: !guests.isEmpty)
    return ActionSheet(
      kind: .event, server: call.server, title: words.title, verb: words.verb, done: words.done, lines: lines, body: body,
      addresses: guests.map { address in String(address.split(separator: " ")[0]).lowercased() }, answers: [], notes: notes)
  }

  // MARK: Time

  private struct Moment {
    let year: Int, month: Int, day: Int, hour: Int, minute: Int, second: Int
    /// What follows the minutes and is not seconds: an offset, when the call gave one.
    let offset: String

    init?(_ text: String) {
      // A fraction of a second is shown by nothing here, so only zeros may stand there.
      let pattern = "^(\\d{4})-(\\d{2})-(\\d{2})(?:T(\\d{2}):(\\d{2})(?::(\\d{2})(?:\\.0+)?)?(Z|[+-]\\d{2}:?\\d{2})?)?$"
      guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
      let ns = text as NSString
      guard let match = regex.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
      func number(_ index: Int) -> Int? { match.range(at: index).location == NSNotFound ? nil : Int(ns.substring(with: match.range(at: index))) }
      guard let year = number(1), let month = number(2), let day = number(3), (1...12).contains(month), (1...31).contains(day) else { return nil }
      self.year = year
      self.month = month
      self.day = day
      hour = number(4) ?? 0
      minute = number(5) ?? 0
      second = number(6) ?? 0
      offset = match.range(at: 7).location == NSNotFound ? "" : " " + ns.substring(with: match.range(at: 7))
    }

    private static let calendar: Calendar = {
      var calendar = Calendar(identifier: .gregorian)
      calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
      return calendar
    }()

    var date: Date? { Self.calendar.date(from: DateComponents(year: year, month: month, day: day)) }

    /// "Thu 24 Dec 2026"
    func dayText(_ date: Date? = nil) -> String {
      guard let date = date ?? self.date else { return "\(year)-\(month)-\(day)" }
      let parts = Self.calendar.dateComponents([.weekday, .day, .month, .year], from: date)
      let days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
      let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
      return "\(days[(parts.weekday ?? 1) - 1]) \(parts.day ?? day) \(months[(parts.month ?? 1) - 1]) \(parts.year ?? year)"
    }

    var clock: String { String(format: second == 0 ? "%02d:%02d" : "%02d:%02d:%02d", hour, minute, second) + offset }

    func dayBefore() -> String {
      guard let date, let before = Self.calendar.date(byAdding: .day, value: -1, to: date) else { return dayText() }
      return dayText(before)
    }
  }

  /// The time of an event in words, read by code from the call. A time code cannot read is
  /// shown as it came.
  static func when(start: String, end: String, allDay: Bool) -> String {
    guard let from = Moment(start), let to = Moment(end) else { return "\(start) to \(end)" }
    if allDay {
      // The call's end is the day after the last day.
      let last = to.dayBefore()
      return last == from.dayText() ? "\(from.dayText()), all day" : "\(from.dayText()) to \(last), all day"
    }
    if from.dayText() == to.dayText() { return "\(from.dayText()), \(from.clock) to \(to.clock)" }
    return "\(from.dayText()), \(from.clock) to \(to.dayText()), \(to.clock)"
  }
}
