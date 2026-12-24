import Foundation

/// What he says on the keyboard's Ask button (ADR 0086, slice 14). The whole take is one direction
/// and needs no name in front: "make this shorter", "put this in Serbian".
public enum PhoneDirection {
  /// The one direction in the take, in the form the Mac reads, or why there is none.
  public static func read(_ transcript: String) -> Result<String, PhoneFault> {
    // The speech model breaks a long take into lines. That is no second sentence.
    var said = transcript.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    // "Okay, make this shorter", "Hey Atlas, ...". He may say the name all the same, and the
    // speech model may end a sentence after it.
    let front = sounds.union(Directions.accepted())
    while let rest = dropping(front, from: said) { said = rest }
    guard said.contains(where: { $0.isLetter || $0.isNumber }) else { return .failure(.noAsk) }
    let sentences = Directions.sentences(said).map(\.sentence)
    // "Answer this. I can do Friday." or "Answer this, I can do Friday." is refused on the phone
    // before anything leaves: a keyboard cannot see what is in front of him.
    if sentences.contains(where: { action(in: $0) == .failure(.needsScreen) }) {
      return .failure(.needsScreen)
    }
    if sentences.count == 1, let matched = action(in: sentences[0]) {
      guard case .success(let normalized) = matched else { return matched }
      guard normalized.utf16.count <= RemoteProtocol.longestDirection,
        normalized.count <= AgentAsks.longestTask
      else { return .failure(.tooLong) }
      guard Directions.sentences(normalized).count == 1 else { return .failure(.notOne) }
      return .success(normalized)
    }
    if sentences.count > 1, sentences.contains(where: { action(in: $0) != nil }) {
      return .failure(.notOne)
    }
    // The way `RemoteTake.read` reads it on the Mac. The past form the speech model writes and the
    // closing full stop are its business too.
    let split = Directions.split("\(Directions.name), \(said)")
    let one = split.text.isEmpty && split.directions.count == 1 ? split.directions[0].said : nil
    guard (one ?? said).utf16.count <= RemoteProtocol.longestDirection else { return .failure(.tooLong) }
    guard let one else { return .failure(sentences.count > 1 ? .notOne : .unclear) }
    return .success(one)
  }

  // MARK: Actions (mail, calendar, files, Claude)

  /// Whether a normalized direction is an agent task or connector ask in protocol v2.
  static func isAction(_ said: String) -> Bool {
    AgentAsks.task(in: said) != nil || ActionAsks.kind(of: said) != nil
  }

  /// Recognizes a mail, calendar, files or Claude ask, normalizing leading small words, a near
  /// wake word, or a past-form verb into the canonical sentence `RemoteTake.read` (v2) accepts.
  /// Returns `.failure(.needsScreen)` for screen-dependent asks such as "answer this", and `nil`
  /// for plain text or rewrite/research directions.
  static func action(in said: String) -> Result<String, PhoneFault>? {
    for start in starts(of: said) {
      if AgentAsks.task(in: start) != nil {
        let trimmed = trimDot(start)
        return .success(AgentAsks.task(in: trimmed) != nil ? trimmed : start)
      }
      if let found = ActionAsks.kind(of: start) {
        if found.needsScreen { return .failure(.needsScreen) }
        let trimmed = trimDot(start)
        return .success(ActionAsks.kind(of: trimmed) != nil ? trimmed : start)
      }
    }
    return nil
  }

  private static func trimDot(_ said: String) -> String {
    var out = said.trimmingCharacters(in: .whitespacesAndNewlines)
    while out.hasSuffix(".") { out.removeLast() }
    return out.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// Sounds and small words before he gets to the ask. They say nothing, so they are not sent.
  private static let sounds: Set<String> = ["okay", "ok", "so", "um", "umm", "uhm", "uh", "er", "erm", "hm", "hmm", "oh", "hey", "well", "alright", "and", "then"]
  /// Small words that may mean something for a text. They are only looked behind.
  private static let small: Set<String> = sounds.union(AgentAsks.openers).union(["let's", "lets", "maybe", "perhaps", "actually", "quickly", "first", "next", "yes", "yeah", "right", "hi", "hello"])

  /// The direction, and what is left of it behind small words, behind a name that was spelled
  /// wrong, and behind the first comma. Each also with its verb out of the past form.
  private static func starts(of said: String) -> [String] {
    var out = [said]
    var at = 0
    // Every step is shorter than the one before, so this ends.
    while at < out.count {
      let start = out[at]
      for next in [dropping(small, from: start), withoutNearName(start), behindComma(start), plain(start)] {
        if let next, !out.contains(next) { out.append(next) }
      }
      at += 1
    }
    return out
  }

  /// "Atls have Claude ...": no comma, and still the name.
  private static func withoutNearName(_ said: String) -> String? {
    let word = firstWord(said).lowercased()
    guard word.count >= 3, Directions.accepted().contains(where: { Directions.distance(word, $0) <= 2 }) else { return nil }
    return dropping([word], from: said)
  }

  /// "Atls, have Claude ...": one or two words before a comma can be the name, whatever they are.
  private static func behindComma(_ said: String) -> String? {
    guard let comma = said.firstIndex(of: ","), said[..<comma].split(whereSeparator: \.isWhitespace).count <= 2 else { return nil }
    return String(said[comma...].drop { !$0.isLetter && !$0.isNumber })
  }

  /// "Mailed Petra that ...": the speech model writes an ask in the past form (see
  /// `Directions.plainForm`). These are the verbs of the two rules, which that list does not hold.
  private static let verbs: Set<String> = AgentAsks.telling.union(AgentAsks.starting).union(ActionAsks.answering).union(ActionAsks.adding).union(ActionAsks.looking)
    .union(["mail", "email", "e-mail", "invite", "draft", "save", "create"])
  private static let irregular = [
    "had": "have", "got": "get", "told": "tell", "began": "begin", "ran": "run", "sent": "send", "made": "make", "wrote": "write", "found": "find", "gave": "give"
  ]

  private static func plain(_ said: String) -> String? {
    let word = said.prefix { $0.isLetter || $0 == "-" }
    let heard = word.lowercased()
    let verb = irregular[heard] ?? verbs.first { heard == $0 + "ed" || ($0.hasSuffix("e") && heard == $0 + "d") || ($0.hasSuffix("y") && heard == $0.dropLast() + "ied") || heard == $0 + $0.suffix(1) + "ed" }
    return verb.map { $0 + said.dropFirst(word.count) }
  }

  // MARK: Words

  private static func firstWord(_ said: String) -> String {
    String(said.drop { !$0.isLetter && !$0.isNumber }.prefix { $0.isLetter || $0 == "'" || $0 == "’" })
  }

  /// What stands behind the first word, or nil when that is none of these.
  private static func dropping(_ words: Set<String>, from said: String) -> String? {
    let word = firstWord(said)
    guard words.contains(word.lowercased().replacingOccurrences(of: "’", with: "'")) else { return nil }
    let rest = said.drop { !$0.isLetter && !$0.isNumber }.dropFirst(word.count)
    // "Atlas-like", "Well-known": a longer word that only begins with it.
    if let next = rest.first, !next.isWhitespace, !",:;.!?…".contains(next) { return nil }
    return String(rest.drop { !$0.isLetter && !$0.isNumber })
  }
}
