import Foundation

/// A place where he may have taken words back (ADR 0086 decision 5): a word such as "no",
/// "actually" or "sorry" with a pause beside it. Whether he did is for the model on the device
/// to say, asked in two ways. Code finds the place, hands over his words, and takes an answer
/// only as one stretch of those words removed, up to the cue and with it. Nothing here lists
/// what a correction looks like, so a phrasing nobody thought of reaches the model like any other.
public struct SoftCue {
  /// What the model reads: the sentence with the cue, and the one before it when the cue opens
  /// its sentence. The name of a direction stays out of it. The speech model often writes a
  /// correction as a question and a new sentence ("on Thursday? No, actually Friday."), so the
  /// cue is handed over between commas, without a mark he never said.
  public let input: String
  let prefix: String
  let suffix: String
  /// The same words as the speech model wrote them.
  private let scope: String
  /// Where each word before the cue starts, where the last of them ends, and where the words
  /// after the cue start.
  private let starts: [String.Index]
  private let leadEnd: String.Index
  private let rest: String.Index
  private let cue: Set<String>
  /// Two cues in a row ("no, actually", "no wait") or "Thomas, not Thomas, Tobias": said like
  /// this he nearly always corrects himself.
  private let strong: Bool

  private static let word = #"(?:no|actually|sorry|wait|or\s+rather|rather|i\s+meant?|make\s+that|scratch\s+that|not\s+that)"#
  private static let one = try! NSRegularExpression(pattern: #"\b"# + word + #"\b"#, options: .caseInsensitive)
  private static let pattern = try! NSRegularExpression(pattern: #"\b"# + word + #"\b(?:[\s,.!?…-]+"# + word + #"\b)*"#, options: .caseInsensitive)
  /// "Thomas, not Thomas, Tobias": the "not" and the words he says again are the cue.
  private static let again = try! NSRegularExpression(
    pattern: #"\b([\p{L}\p{N}']+(?:\s+[\p{L}\p{N}']+){0,2})\s*[,.!?…-]+\s*(not\s+\1)\b"#, options: .caseInsensitive)
  private static let pauses = ",.;:!?…—–-"
  /// A correction inside a sentence reaches back this many words at most, or to the start of a
  /// sentence. The model picks among them, so a long take does not get a long list.
  private static let furthest = 12

  /// Every place in the text where words may have been taken back. Empty: the model is not asked
  /// and the take does not wait.
  public static func found(in text: String, spellings: [String] = []) -> [SoftCue] {
    let whole = NSRange(text.startIndex..., in: text)
    let said = again.matches(in: text, range: whole).map { ($0.range(at: 2), true) } + pattern.matches(in: text, range: whole).map { ($0.range, false) }
    var end = 0
    return said.sorted { $0.0.location < $1.0.location }.compactMap { span, repeated in
      guard span.location >= end, let range = Range(span, in: text) else { return nil }
      end = span.location + span.length
      return SoftCue(text, at: range, repeated: repeated, spellings: spellings)
    }
  }

  private init?(_ text: String, at span: Range<String.Index>, repeated: Bool, spellings: [String]) {
    guard let next = text[span.upperBound...].firstIndex(where: Self.isWordCharacter),
      !text[span.upperBound..<next].contains(where: \.isNewline) else { return nil }
    var start = Self.sentenceStart(in: text, before: span.lowerBound)
    let end = Self.sentenceEnd(in: text, from: next)
    if !text[start..<span.lowerBound].contains(where: Self.isWordCharacter) {
      // The cue opens its sentence, so what it takes back is in the one before.
      guard let before = text[..<start].lastIndex(where: Self.isWordCharacter), !text[before..<start].contains(where: \.isNewline) else { return nil }
      start = Self.sentenceStart(in: text, before: text.index(after: before))
    }
    start = Self.afterName(in: text, from: start, spellings: spellings)
    guard start < span.lowerBound, let last = text[start..<span.lowerBound].lastIndex(where: Self.isWordCharacter) else { return nil }

    let scope = String(text[start..<end]), offset = start.utf16Offset(in: text)
    func moved(_ index: String.Index) -> String.Index { String.Index(utf16Offset: index.utf16Offset(in: text) - offset, in: scope) }
    self.scope = scope
    leadEnd = moved(text.index(after: last))
    rest = moved(next)
    var starts = [String.Index](), inWord = false
    for index in scope[..<leadEnd].indices {
      let gap = scope[index].isWhitespace
      if !gap, !inWord, scope[index...].prefix(while: { !$0.isWhitespace }).contains(where: Self.isWordCharacter) { starts.append(index) }
      inWord = !gap
    }
    self.starts = starts
    prefix = String(text[..<start])
    suffix = String(text[end...])

    let said = String(text[span]), gap = text[span.upperBound..<next]
    var cue = said.replacingOccurrences(of: #"[.!?…]+"#, with: ",", options: .regularExpression)
    if !cue.hasPrefix("I ") { cue = cue.prefix(1).lowercased() + cue.dropFirst() }
    self.cue = Set(TakeBack.tokens(cue.lowercased()))
    input = String(scope[..<leadEnd]) + ", " + cue + (gap.contains(where: { ".!?…".contains($0) }) ? ", " : String(gap)) + String(scope[rest...])
    strong = repeated || Self.one.numberOfMatches(in: said, range: NSRange(said.startIndex..., in: said)) > 1
    // A pause on one side, a strong cue, or a word he says again after it ("the 9th no the
    // 10th"). Without any of them the word is part of his sentence: "I have no idea", "I actually
    // like it", "I would rather walk".
    let pause = (text[text.index(after: last)..<span.lowerBound] + gap).contains { Self.pauses.contains($0) }
    guard pause || strong || retraced != nil else { return nil }
  }

  // MARK: What he may have taken back

  /// In his own words: each stretch that ends at the cue. The model picks one of these or none.
  public var choices: [String] {
    cuts.map { String(scope[starts[$0]..<leadEnd]) }
  }

  /// The whole text without what he took back, or nil when the two answers do not show that he
  /// took anything back: `rewritten` is the model's own version of `input`, `picked` the one of
  /// `choices` it named. Both have to mean the same stretch. After a strong cue one is enough.
  /// `verbs` says where the verbs of `input` are that tell something (`TakeBackModel` asks the
  /// system's tagger).
  public func settled(rewritten: String?, picked: String?, verbs: (String) -> [Range<String.Index>] = { _ in [] }) -> String? {
    let wrote = rewritten.flatMap(cut(rewritten:)), chose = picked.flatMap { choices.firstIndex(of: $0) }.map { aligned(cuts[$0]) }
    guard let cut = wrote == chose ? wrote : strong ? wrote ?? chose : nil, replaces(cut, verbs: verbs(input)) else { return nil }
    var own = without(cut)
    guard let answer = rewritten?.trimmingCharacters(in: .whitespacesAndNewlines) else { return prefix + own + suffix }
    // The model's version as it wrote it when the words are the same: its commas fit the
    // sentence that is left. Its question mark is taken when the speech model heard one too.
    let mine = TakeBack.tokens(own), theirs = TakeBack.tokens(answer)
    if mine.dropFirst() == theirs.dropFirst(), mine.first?.lowercased() == theirs.first?.lowercased() {
      // The first letter stays as he has it: the speech model does not always start with a capital.
      return prefix + own.prefix(1) + answer.dropFirst() + suffix
    }
    if answer.hasSuffix("?"), own.hasSuffix("."), scope.contains("?") { own = own.dropLast() + "?" }
    return prefix + own + suffix
  }

  private var cuts: [Int] {
    starts.indices.filter { starts.count - $0 <= Self.furthest || opensSentence($0) }
  }

  private func opensSentence(_ cut: Int) -> Bool {
    cut == 0 || scope[..<starts[cut]].last(where: { !$0.isWhitespace }).map { ".!?…".contains($0) } == true
  }

  private func word(from index: String.Index) -> String {
    scope[index...].prefix { !$0.isWhitespace }.lowercased().trimmingCharacters(in: .punctuationCharacters)
  }

  /// A repair often starts with a word he said before: "to Petra, no, to Paula", "print the
  /// first page, no, print the last page". The stretch that goes then starts at that word, the
  /// nearest one to the cue.
  private var retraced: Int? {
    let first = word(from: rest)
    return starts.indices.last { starts.count - $0 <= Self.furthest && word(from: starts[$0]) == first }
  }

  private func aligned(_ cut: Int) -> Int {
    guard let retraced, word(from: starts[cut]) != word(from: rest) else { return cut }
    return retraced
  }

  /// The stretch the model's rewrite took out, or nil when its answer is anything else than his
  /// words without one stretch that ends at the cue. A cue word it left behind does not count.
  private func cut(rewritten answer: String) -> Int? {
    let said = TakeBack.tokens(answer).map { $0.lowercased() }
    func found(_ said: [String]) -> Int? { cuts.last { TakeBack.tokens(without($0)).map { $0.lowercased() } == said } }
    return (found(said) ?? found(said.filter { !cue.contains($0) })).map(aligned)
  }

  /// Whether the words after the cue can stand in for that stretch. When they have a verb of
  /// their own before the next pause and the stretch has none, he says something new: "Take the
  /// stairs, wait, the lift works again".
  private func replaces(_ cut: Int, verbs: [Range<String.Index>]) -> Bool {
    let from = String.Index(utf16Offset: starts[cut].utf16Offset(in: scope), in: input)
    let to = String.Index(utf16Offset: leadEnd.utf16Offset(in: scope), in: input)
    let tail = input.index(input.endIndex, offsetBy: -scope[rest...].count)
    let end = input[tail...].firstIndex { Self.pauses.contains($0) } ?? input.endIndex
    return !verbs.contains { (tail..<end).overlaps($0) } || verbs.contains { (from..<to).overlaps($0) }
  }

  private func without(_ cut: Int) -> String {
    var kept = String(scope[rest...])
    let old = scope[starts[cut]], new = kept.first
    if opensSentence(cut), old.isUppercase {
      kept = kept.prefix(1).uppercased() + kept.dropFirst()
    } else if let new, new != old, word(from: starts[cut]) == word(from: rest) {
      // "Bring the tea. No. The coffee.": the same word again, in the middle of his sentence.
      kept = String(old) + kept.dropFirst()
    }
    return String(scope[..<starts[cut]]) + kept
  }

  // MARK: Words

  private static func isWordCharacter(_ character: Character) -> Bool { character.isLetter || character.isNumber }

  private static func sentenceStart(in text: String, before index: String.Index) -> String.Index {
    var at = index
    while at > text.startIndex {
      let previous = text.index(before: at)
      if text[previous].isNewline { break }
      if at < text.endIndex, text[at].isWhitespace, ".!?…".contains(text[previous]) { break }
      at = previous
    }
    while at < index, text[at].isWhitespace { at = text.index(after: at) }
    return at
  }

  private static func sentenceEnd(in text: String, from index: String.Index) -> String.Index {
    var at = index
    while at < text.endIndex {
      if text[at].isNewline { return at }
      let next = text.index(after: at)
      if ".!?…".contains(text[at]), next == text.endIndex || text[next].isWhitespace { return next }
      at = next
    }
    return at
  }

  /// The name of a direction is never part of what the model may take out.
  private static func afterName(in text: String, from start: String.Index, spellings: [String]) -> String.Index {
    let name = text[start...].prefix(while: \.isLetter)
    guard Directions.accepted(spellings).contains(name.lowercased()) else { return start }
    return text[name.endIndex...].firstIndex { !$0.isWhitespace && !",:".contains($0) } ?? start
  }
}
