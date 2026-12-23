import Foundation

public enum TakeBack {
  private static let cue = try! NSRegularExpression(
    pattern: #"\b(no[\s,!.]+no[\s,!.]+(?:no|actually)|not[\s,]+that|scratch[\s,]+that|i[\s,]+mean|no[\s,!.]+wait|actually[\s,]+no)\b"#,
    options: .caseInsensitive)

  private static func correction(in text: String, range: NSRange) -> NSTextCheckingResult? {
    if let match = cue.firstMatch(in: text, range: range) { return match }
    // Two bare "no"s need stronger evidence than three.
    guard let days = changeDay.firstMatch(in: text, range: range) else { return nil }
    return doubleNo.firstMatch(in: text, range: days.range)
  }

  private static let doubleNo = try! NSRegularExpression(pattern: #"\bno[,\s!.]+no\b"#, options: .caseInsensitive)

  public static func detected(_ text: String) -> Bool {
    let range = NSRange(text.startIndex..., in: text)
    guard let match = correction(in: text, range: range), let span = Range(match.range, in: text) else { return false }
    let before = text[..<span.lowerBound].lowercased()
    let after = text[span.upperBound...].trimmingCharacters(in: .punctuationCharacters.union(.whitespacesAndNewlines))
    guard !after.isEmpty, before.contains(where: \.isLetter),
      before.range(of: #"\b(said|says|yelled|shouted|wrote|say|means?|word|phrase)[\s,:"“]*$"#, options: .regularExpression) == nil
    else { return false }
    // "Not that version" and "I mean it" often mean exactly what they say.
    let phrase = text[span].lowercased()
    // "Buy eggs. No, wait for me.": here he asks somebody to wait.
    if phrase.hasSuffix("wait"), text[span.upperBound...].range(of: #"^\s+(for|until|till|here|there|outside|inside)\b"#, options: [.regularExpression, .caseInsensitive]) != nil {
      return false
    }
    if phrase.hasPrefix("not") || phrase.hasPrefix("i") {
      return text[span.upperBound...].first?.isPunctuation == true
    }
    if phrase.hasPrefix("actually") || phrase.hasPrefix("scratch") {
      return text[span.upperBound...].first?.isPunctuation == true || before.last(where: { !$0.isWhitespace })?.isPunctuation == true
    }
    return true
  }

  /// Whether the built-in model is asked at all. A take with no cue goes on with no wait.
  /// `detected` finds the phrases that nearly always take something back, `SoftCue` the words
  /// that sometimes do.
  public static func wakes(_ text: String, spellings: [String] = []) -> Bool {
    detected(text) || !SoftCue.found(in: text, spellings: spellings).isEmpty
  }

  // Speech can put a question mark before a correction. When a short phrase
  // restarts with the same preposition, keep the original question and its stem.
  private static let restart = try! NSRegularExpression(
    pattern: #"\b(on|at|in|for|by|from|to)\s+[\p{L}\p{N}]+([?!.]?)[,\s]+no[,\s!.]+no[,\s!.]+no[,\s!.]+(?:not\s+that[,\s!.]+)?\1\s+([\p{L}\p{N}]+)(?:,?\s+actually)?([.!?]?)\s*$"#,
    options: .caseInsensitive)

  // A day can be corrected without repeating a preposition. Require a day
  // on both sides, so reported speech and unrelated uses of "no" stay intact.
  private static let day = #"(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|today|tomorrow|yesterday)"#
  private static let changeDay = try! NSRegularExpression(
    pattern: #"\b"# + day + #"([?!.]?)[,\s]+no[,\s!.]+no[,\s!.]+(?:no[,\s!.]+)?(?:(?:actually|not\s+that)[,\s!.]+)?(?:on\s+)?("# + day + #")(?:,?\s+actually)?([.!?]?)\s*$"#,
    options: .caseInsensitive)

  private static func restarted(_ text: String, cueAt cue: String.Index) -> (String, String)? {
    if let match = changeDay.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
      let span = Range(match.range, in: text), span.contains(cue),
      let first = Range(match.range(at: 1), in: text), let replacement = Range(match.range(at: 2), in: text),
      let last = Range(match.range(at: 3), in: text) {
      let ending = text[first] == "?" ? "?" : String(text[last])
      return (String(text[..<span.lowerBound]), String(text[replacement]) + ending)
    }
    guard let match = restart.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
      let span = Range(match.range, in: text), span.contains(cue),
      let preposition = Range(match.range(at: 1), in: text), let replacement = Range(match.range(at: 3), in: text),
      let first = Range(match.range(at: 2), in: text), let last = Range(match.range(at: 4), in: text) else { return nil }
    let ending = text[first] == "?" ? "?" : String(text[last])
    return (String(text[..<preposition.upperBound]) + " ", String(text[replacement]) + ending)
  }

  /// Give the editor only the sentence being corrected. A sentence starting with
  /// "scratch that" reaches back one sentence. Earlier paragraphs stay byte-for-byte.
  public static func scope(_ text: String, spellings: [String]) -> (prefix: String, input: String) {
    guard let match = correction(in: text, range: NSRange(text.startIndex..., in: text)),
      let span = Range(match.range, in: text) else { return ("", text) }
    if let fixed = restarted(text, cueAt: span.lowerBound) { return fixed }
    let lead = text[..<span.lowerBound]
    let before = lead.dropLast(lead.reversed().prefix { $0.isWhitespace || ".!?".contains($0) }.count)
    let start = before.indices.last { ".!?".contains(before[$0]) && before[before.index(after: $0)].isWhitespace }
    let sentence = text[(start.map { text.index(after: $0) } ?? text.startIndex)...].drop(while: \.isWhitespace)
    let name = sentence.prefix(while: \.isLetter)
    var body = sentence
    if Directions.accepted(spellings).contains(name.lowercased()),
      let next = sentence.dropFirst(name.count).first, next == "," || next == ":" || next.isWhitespace {
      body = sentence.dropFirst(name.count).drop { $0.isWhitespace || ",:".contains($0) }
    }
    let prefix = String(text[..<body.startIndex])
    // Explicit restarts have an unambiguous cut. Only a further correction needs inference.
    let tail = text[span.upperBound...].drop { $0.isWhitespace || ",:.".contains($0) }
    let verb = body.prefix(while: \.isLetter).lowercased()
    let repeatedAsk = Directions.asks.contains(verb) && tail.prefix(while: \.isLetter).lowercased() == verb
    let scratch = text[span].lowercased() == "scratch that" && lead.last(where: { !$0.isWhitespace }) == "."
    if !tail.isEmpty, scratch || repeatedAsk {
      let input = scratch ? tail.prefix(1).uppercased() + tail.dropFirst() : String(tail)
      return (prefix, input)
    }
    return (prefix, String(body))
  }

  /// Restore the spoken casing when a direction was edited as a standalone sentence.
  public static func joined(prefix: String, input: String, answer: String) -> String {
    guard !prefix.isEmpty, let first = input.first, first.isLowercase, answer.hasPrefix(first.uppercased()) else { return prefix + answer }
    return prefix + String(first) + answer.dropFirst()
  }

  private static func tokens(_ text: String) -> [String] {
    text.split { $0.isWhitespace || ",.!?;:…".contains($0) }.map(String.init)
  }

  public static func checked(_ answer: String, original: String, spellings: [String] = []) -> String {
    let result = answer.trimmingCharacters(in: .whitespacesAndNewlines)
    let source = tokens(original), kept = tokens(result)
    guard !kept.isEmpty, kept.count < source.count, !detected(result) else { return original }
    var cursor = 0
    for word in kept {
      let start = cursor
      while cursor < source.count {
        let next = source[cursor]
        if next == word || (cursor > start && next.prefix(1).uppercased() + next.dropFirst() == word) { break }
        cursor += 1
      }
      guard cursor < source.count else { return original }
      cursor += 1
    }
    let names = Set(Directions.accepted(spellings))
    func mentions(_ line: String) -> [String] {
      line.lowercased().split { !$0.isLetter }.map(String.init).filter(names.contains)
    }
    guard mentions(original) == mentions(result),
      Directions.split(original, spellings: spellings).directions.count == Directions.split(result, spellings: spellings).directions.count
    else { return original }
    return result
  }
}
