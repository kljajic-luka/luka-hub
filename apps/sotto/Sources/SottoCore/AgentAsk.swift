import Foundation

/// A take that hands work to an agent: "Sotto, have Claude fix the failing test in the hub".
public struct AgentAsk: Equatable {
  /// The work, as he said it, without the name and without "have Claude".
  public let task: String
  /// What else he said in the take. It goes along as context, below the task.
  public let rest: String

  public init(task: String, rest: String) {
    self.task = task
    self.rest = rest
  }
}

/// Finds a task for an agent in a take (ADR 0085 decision 5).
///
/// Code decides this, never a model: it decides whether a take can start a session at all.
/// The rule is narrow on purpose. A take it misses goes on as today, as a rewrite or as plain
/// text, where he sees it at once. A take it finds starts nothing either: it opens a card that
/// waits for Shift plus the key.
public enum AgentAsks {
  /// How the speech model writes "Claude". "Cloud" is how it hears the name without a nudge.
  static let agentNames: Set<String> = ["claude", "claud", "clawed", "cloud"]
  /// "Have Claude fix it", "get Claude to fix it".
  static let handing: Set<String> = ["have", "get"]
  /// "Ask Claude to fix it", "tell Claude to fix it". Without "to" it is a message to write:
  /// "tell Claude that the build is red".
  static let telling: Set<String> = ["ask", "tell"]
  /// "Start a session that fixes it", "open a Claude session to fix it".
  static let starting: Set<String> = ["start", "open", "launch", "begin", "run"]
  static let sessionWords: Set<String> = ["session", "agent"]
  static let articles: Set<String> = ["a", "an", "another", "new", "one", "background", "the"]
  /// Between "a session" and the work: "that fixes", "to fix", "which fixes".
  static let linking: Set<String> = ["that", "to", "which", "and", "for"]
  /// Words a direction may open with before it gets to its verb.
  static let openers: Set<String> = ["please", "can", "could", "would", "will", "you", "just", "now", "also", "kindly", "go", "and"]
  /// With no comma after the name, these make a sentence about Sotto and not one to it.
  static let aboutSotto: Set<String> = ["can", "could", "would", "will", "should", "may", "might", "must", "is", "was", "has", "had", "does", "did", "cannot", "can't", "won't"]
  /// The longest task and the longest rest a card can show in full. A longer take is not a
  /// task: what the card cannot show is never sent.
  public static let longestTask = 400
  public static let longestRest = 1200
  /// After "have Claude" these do not start a piece of work: "have Claude is", "have Claude's".
  static let notWork: Set<String> = ["is", "was", "has", "had", "are", "were", "will", "would", "should", "could", "can", "be", "been", "and", "or", "in", "on", "as"]

  /// The task of a take, when the take holds exactly one sentence to Sotto and that sentence
  /// hands work to an agent. A take with another direction beside it is not clear enough to
  /// start a session from, and stays what it is today.
  public static func find(in transcript: String, spellings: [String] = [Directions.name]) -> AgentAsk? {
    let names = Set(Directions.accepted(spellings))
    var task: String?
    var rest: [String] = []
    for piece in Directions.sentences(transcript) {
      // "Atlas went down last night." starts with the name and asks for nothing.
      guard let said = addressed(piece.sentence, names: names), self.task(in: said) != nil || Directions.direction(in: piece.sentence, names: names) != nil else {
        rest.append(piece.sentence)
        continue
      }
      // A second sentence to Sotto: two asks in one take.
      guard task == nil, let found = self.task(in: said) else { return nil }
      task = found
    }
    guard let task else { return nil }
    let others = rest.joined(separator: " ")
    guard task.count <= longestTask, others.count <= longestRest else { return nil }
    return AgentAsk(task: task, rest: others)
  }

  /// What follows the name when the sentence starts with it, or nil when it does not.
  static func addressed(_ sentence: String, names: Set<String>) -> String? {
    let start = sentence.drop { !$0.isLetter && !$0.isNumber }
    let word = start.prefix { $0.isLetter }
    guard names.contains(word.lowercased()) else { return nil }
    let rest = start.dropFirst(word.count)
    // "Sotto's card", "Sotto2": a longer word that only begins with the name.
    guard let next = rest.first, next == "," || next == ":" || next.isWhitespace else { return nil }
    let said = rest.drop { $0 == "," || $0 == ":" || $0.isWhitespace }.trimmingCharacters(in: .whitespaces)
    // "Sotto can have Claude fix it" is a sentence about Sotto. "Sotto, can you ..." and
    // "Sotto can you ..." are said to it.
    if next.isWhitespace {
      let words = said.split(whereSeparator: { $0.isWhitespace }).prefix(2).map { $0.lowercased() }
      if let first = words.first, aboutSotto.contains(first), words.count < 2 || words[1] != "you" { return nil }
    }
    return said
  }

  /// The work in what was said to Sotto, or nil when it does not hand work to an agent.
  static func task(in said: String) -> String? {
    let tokens = said.split(whereSeparator: { $0.isWhitespace }).map(String.init)
    let words = tokens.map { $0.lowercased().replacingOccurrences(of: "’", with: "'").trimmingCharacters(in: CharacterSet(charactersIn: ",.!?;:\"“”")) }
    var at = 0
    while at < words.count, openers.contains(words[at]) { at += 1 }
    guard at < words.count else { return nil }

    var from: Int?
    if handing.contains(words[at]) || telling.contains(words[at]) {
      // "Get Claude to fix it". Without "to", "get cloud storage prices" is not a task.
      let needsTo = telling.contains(words[at]) || words[at] == "get"
      var next = at + 1
      guard next < words.count, agentNames.contains(words[next]) else { return nil }
      next += 1
      if next < words.count, words[next] == "code" { next += 1 }
      if next < words.count, words[next] == "to" {
        next += 1
      } else if needsTo {
        return nil
      }
      from = next
    } else if starting.contains(words[at]) {
      var next = at + 1
      // "spin up" and friends are not here: one verb, then what is started.
      while next < words.count, articles.contains(words[next]) { next += 1 }
      if next < words.count, agentNames.contains(words[next]) { next += 1 }
      if next < words.count, words[next] == "code" { next += 1 }
      guard next < words.count, sessionWords.contains(words[next]) else { return nil }
      next += 1
      guard next < words.count, linking.contains(words[next]) else { return nil }
      from = next + 1
    }
    guard let from, from < words.count, !notWork.contains(words[from]) else { return nil }
    // One word is not a piece of work: "have Claude help".
    guard words.count - from >= 2 else { return nil }
    var task = tokens[from...].joined(separator: " ")
    while let last = task.last, ".!".contains(last) || last.isWhitespace { task.removeLast() }
    guard task.contains(where: { $0.isLetter }) else { return nil }
    return task
  }

  // MARK: What the session is told

  /// The lines Sotto adds below the task. They are on the card word for word, so what he
  /// reads is what the session gets.
  public static let rules = """
    I started this session by voice through Sotto and I am not watching it. Work only in this worktree and follow this repository's own rules. \
    When the work is done and its checks pass, open a pull request. You may merge it when the checks pass, if the repository's rules let an agent merge. \
    Never push to the main branch and never go around a permission or a check. If you need a decision from me, stop and ask.
    """

  /// The whole message for the session.
  public static func prompt(for ask: AgentAsk) -> String {
    var parts = [sentence(ask.task)]
    let rest = ask.rest.trimmingCharacters(in: .whitespacesAndNewlines)
    if !rest.isEmpty { parts.append("What I said with it:\n\(rest)") }
    parts.append(rules)
    return parts.joined(separator: "\n\n")
  }

  /// The task as a sentence: a capital first, a full stop last.
  public static func sentence(_ task: String) -> String {
    var text = task.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let first = text.first else { return text }
    text = first.uppercased() + text.dropFirst()
    if let last = text.last, !".!?".contains(last) { text += "." }
    return text
  }

  /// Words that say nothing about the work, left out of a session's name.
  static let filler: Set<String> = ["the", "a", "an", "in", "on", "of", "to", "for", "and", "that", "this", "it", "is", "my", "our", "with", "at", "from", "please"]

  /// A name for the session and its worktree: lowercase letters, digits and dashes, so it is
  /// safe as a folder and as a branch. `stamp` keeps two sessions for the same task apart.
  public static func sessionName(for task: String, stamp: Int) -> String {
    let words = task.lowercased().split(whereSeparator: { !("a"..."z").contains($0) && !("0"..."9").contains($0) }).map(String.init)
    let kept = words.filter { !filler.contains($0) }.prefix(4).map { String($0.prefix(12)) }
    let tail = String(abs(stamp) % 46_656, radix: 36)
    return (["sotto"] + kept + [String(repeating: "0", count: max(0, 3 - tail.count)) + tail]).joined(separator: "-")
  }
}
