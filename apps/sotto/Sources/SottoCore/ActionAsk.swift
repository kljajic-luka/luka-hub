import Foundation

/// What a connector ask is about. It picks the card's words while the run reads.
public enum ActionTopic: String, Equatable, Sendable {
  case mail, calendar, files

  public var looking: String {
    switch self {
    case .mail: return "Looking at your mail"
    case .calendar: return "Looking at your calendar"
    case .files: return "Looking at your files"
    }
  }
}

/// A take that asks for something in Luka's mail, calendar or files:
/// "Sotto, when am I free on Thursday?", "Sotto, answer this, I can do Friday".
public struct ConnectorAsk: Equatable, Sendable {
  /// What he said to Sotto, without the name.
  public let said: String
  /// What else he said in the take.
  public let rest: String
  public let topic: ActionTopic
  /// "This", "him": it is about what is in front of him, so it needs the text on screen.
  public let needsScreen: Bool

  public init(said: String, rest: String, topic: ActionTopic, needsScreen: Bool) {
    self.said = said
    self.rest = rest
    self.topic = topic
    self.needsScreen = needsScreen
  }
}

/// Finds a connector ask in a take (ADR 0085 decision 7).
///
/// Code decides this, never a model, as for agents: it decides whether a take may reach his
/// mail at all. The rule is narrow. "Make this a mail to Ana" and "write a mail" shape text
/// and stay what they are today. A take this rule misses goes on as a rewrite or as plain
/// text. A take it finds reads only after the undo window and changes nothing without the press.
public enum ActionAsks {
  static let mailWords: Set<String> = ["mail", "mails", "email", "emails", "e-mail", "e-mails", "inbox"]
  static let calendarWords: Set<String> = ["calendar", "meeting", "meetings", "event", "events", "appointment", "appointments", "schedule"]
  /// A question or a look: "what", "check", "find".
  static let looking: Set<String> = [
    "what", "what's", "whats", "when", "when's", "who", "which", "how", "am", "is", "are", "do", "does", "did", "has", "have", "any",
    "check", "find", "search", "look", "show", "list", "read", "summarize", "summarise", "tell", "give"
  ]
  static let answering: Set<String> = ["answer", "reply", "respond"]
  static let adding: Set<String> = ["add", "put", "schedule", "book", "create", "plan", "set"]
  /// What "this" can be when he answers what is in front of him.
  static let pointing: Set<String> = ["this", "that", "it", "him", "her", "them"]
  static let phrases: [(String, ActionTopic)] = [
    ("am i free", .calendar), ("are we free", .calendar), ("do i have time", .calendar), ("my calendar", .calendar), ("my schedule", .calendar),
    ("my next meeting", .calendar), ("my next appointment", .calendar), ("my meetings", .calendar), ("my appointments", .calendar),
    ("my inbox", .mail), ("my mail", .mail), ("my mails", .mail), ("my email", .mail), ("my emails", .mail), ("mail from", .mail), ("email from", .mail), ("mails from", .mail), ("emails from", .mail),
    ("any mail", .mail), ("any mails", .mail), ("any email", .mail), ("any emails", .mail), ("new mail", .mail), ("new mails", .mail), ("new email", .mail), ("new emails", .mail),
    ("my drive", .files), ("google drive", .files), ("onedrive", .files), ("one drive", .files), ("sharepoint", .files), ("my spreadsheet", .files), ("my sheets", .files), ("google sheets", .files)
  ]

  /// The ask of a take, when the take holds exactly one sentence to Sotto and that sentence
  /// is about his mail, calendar or files.
  public static func find(in transcript: String, spellings: [String] = [Directions.name]) -> ConnectorAsk? {
    let names = Set(Directions.accepted(spellings))
    var found: (said: String, topic: ActionTopic, needsScreen: Bool)?
    var rest: [String] = []
    for piece in Directions.sentences(transcript) {
      // "Atlas went down last night." starts with the name and asks for nothing.
      guard let said = AgentAsks.addressed(piece.sentence, names: names), kind(of: said) != nil || Directions.direction(in: piece.sentence, names: names) != nil else {
        rest.append(piece.sentence)
        continue
      }
      guard found == nil, let kind = kind(of: said) else { return nil }
      found = (said, kind.topic, kind.needsScreen)
    }
    guard let found else { return nil }
    let others = rest.joined(separator: " ")
    guard found.said.count <= AgentAsks.longestTask, others.count <= AgentAsks.longestRest else { return nil }
    return ConnectorAsk(said: found.said, rest: others, topic: found.topic, needsScreen: found.needsScreen)
  }

  /// Words that say the take is about the text in front of him, not about his mailbox.
  static let shaping: Set<String> = [
    "typo", "typos", "spelling", "grammar", "tone", "shorter", "longer", "tighter", "rewrite", "rephrase", "reword", "polite", "politely", "formal",
    "formally", "friendlier", "translate", "proofread"
  ]
  /// Words that name a day or a time.
  static let timeWords: Set<String> = [
    "today", "tomorrow", "tonight", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "week", "weekend", "morning",
    "afternoon", "evening", "noon", "midnight", "am", "pm", "o'clock"
  ]
  /// A question about how to do something is research, not a look into his own things.
  static let howTo = [" how do i ", " how to ", " how can i ", " how should i ", " how do you ", " how would i "]

  /// What the sentence asks for, or nil when it is not for a connector.
  ///
  /// The rules are narrow on purpose. A reading run starts 1.5 seconds after a take this
  /// finds, so a sentence that only shapes the text in front of him must not be found.
  static func kind(of said: String) -> (topic: ActionTopic, needsScreen: Bool)? {
    let strip = CharacterSet(charactersIn: ",.!?;:\"“”")
    let original = said.split(whereSeparator: { $0.isWhitespace }).map { $0.replacingOccurrences(of: "’", with: "'").trimmingCharacters(in: strip) }.filter { !$0.isEmpty }
    let words = original.map { $0.lowercased() }
    var at = 0
    while at < words.count, AgentAsks.openers.contains(words[at]) { at += 1 }
    guard at < words.count else { return nil }
    let first = words[at]
    let after = Array(words[(at + 1)...])
    let afterOriginal = Array(original[(at + 1)...])
    let all = Set(words)
    let line = " " + words.joined(separator: " ") + " "
    guard all.isDisjoint(with: shaping), !howTo.contains(where: { line.contains($0) }) else { return nil }

    /// A person or an address: a word that starts with a capital letter, or holds an "@".
    func names(_ index: Int) -> Bool {
      guard index < afterOriginal.count else { return false }
      let word = afterOriginal[index]
      return word.contains("@") || (word.first?.isUppercase == true && !pointing.contains(word.lowercased()) && word.lowercased() != "i")
    }
    let hasMailWord = !all.isDisjoint(with: mailWords)
    let hasTime = !all.isDisjoint(with: timeWords) || words.contains(where: { $0.range(of: "^\\d{1,2}([:.]\\d{2})?(am|pm)?$", options: .regularExpression) != nil })

    // "Answer this, I can do Friday." "Reply to Ana that Friday works."
    if answering.contains(first) {
      // A question he wants answered is research, not mail.
      if after.prefix(3).contains(where: { $0.hasPrefix("question") }) { return nil }
      guard let next = after.first else { return nil }
      if pointing.contains(next) { return (.mail, true) }
      if next == "to", let object = after.dropFirst().first {
        if pointing.contains(object) { return (.mail, true) }
        // "Reply to Ana": a person. "Reply to the mail from Ana": a mail he names.
        if names(1) || hasMailWord { return (.mail, false) }
        return nil
      }
      // "Reply that Friday works": the mail in front is meant.
      if first != "answer", next == "that" { return (.mail, true) }
      // "Answer the mail from Ana."
      return hasMailWord ? (.mail, false) : nil
    }
    // "Send Ana a mail that I am late." "Send this as a mail to Ana" is about the text in front.
    if first == "send", !all.isDisjoint(with: mailWords.union(["reply", "invite", "invitation"])) {
      return (.mail, !all.isDisjoint(with: ["this", "that"]) && after.first.map(pointing.contains) == true)
    }
    // "Email Ana that Friday works."
    if ["email", "e-mail", "mail"].contains(first), names(0) { return (.mail, false) }
    // "Draft a reply to this." "Save a draft to Ana about Friday."
    if first == "draft" || (["save", "make", "create", "write"].contains(first) && all.contains("draft")) {
      guard hasMailWord || !all.isDisjoint(with: ["reply", "answer"]) || line.contains(" draft to ") else { return nil }
      return (.mail, !all.isDisjoint(with: ["this", "him", "her", "them"]))
    }
    // "Invite Ana to the review on Monday at three."
    if first == "invite", names(0) || hasTime { return (.calendar, false) }
    // The event is what is added and it has a time ("schedule a meeting tomorrow at ten"),
    // or the calendar is where it goes ("to my calendar"). "Add a meeting summary section"
    // and "create an event handler" are neither.
    if adding.contains(first) {
      let object = !Set(after.prefix(3)).isDisjoint(with: ["meeting", "event", "appointment", "call"])
      let place = line.contains(" my calendar ") || line.contains(" the calendar ")
      if (object && hasTime) || place { return (.calendar, false) }
    }
    // "When am I free on Thursday?" "Check my inbox for the invoice."
    if looking.contains(first) {
      if let phrase = phrases.first(where: { line.contains(" \($0.0) ") }) { return (phrase.1, false) }
      if line.contains(" do i have ") {
        if !all.isDisjoint(with: calendarWords) { return (.calendar, false) }
        if hasMailWord { return (.mail, false) }
      }
      // "What do I have on Friday?" Not "what do I have to change here?"
      if line.contains(" what do i have ") || line.contains(" what have i got "), hasTime { return (.calendar, false) }
      // "What did Ana write me about the offer?" Not "what did Shakespeare write?"
      if ["what", "did", "has"].contains(first), !all.isDisjoint(with: ["write", "wrote", "written", "mailed", "emailed", "mail", "email"]),
        hasMailWord || !all.isDisjoint(with: ["me", "us", "back"])
      {
        return (.mail, false)
      }
    }
    return nil
  }
}
