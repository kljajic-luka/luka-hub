import Foundation

/// A word such as "actually" or "sorry" that may take back what came just before it (ADR 0086
/// decision 5). It is far more often a plain word, so code decides three things around the
/// model: whether it is asked at all, what it may take out, and what the text then is.
///
/// The model only says how far back the correction reaches. It picks one run of his words that
/// ends at the cue, and only where what follows the cue can stand in for that run. A correction
/// this misses lands as he said it. A plain line that changed would be the worse mistake.
public struct SoftCue {
  /// What the model reads: the sentence with the cue, and the one before it when the cue opens
  /// its sentence. The name of a direction stays out of it.
  public let input: String
  let prefix: String
  let suffix: String
  /// The words before the cue and after it, inside `input`.
  private let lead: [Word]
  private let tail: [Word]
  private let cue: String
  /// The sentence is a direction.
  private let named: Bool
  /// The cue opens a sentence, so the correction reaches back over a full stop.
  private let crosses: Bool

  private struct Word {
    let text: String
    let range: Range<String.Index>
    var plain: String { text.lowercased().replacingOccurrences(of: "’", with: "'") }
  }

  // MARK: Finding one

  private static let pattern = try! NSRegularExpression(
    pattern: #"\b(or\s+rather|rather|actually|sorry|wait|i\s+meant|make\s+that)\b"#, options: .caseInsensitive)

  /// Every soft cue in the text that could be a correction. Empty: the model is not asked.
  public static func found(in text: String, spellings: [String] = []) -> [SoftCue] {
    pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
      Range(match.range, in: text).flatMap { SoftCue(text, at: $0, spellings: spellings) }
    }
  }

  /// Right after the cue and with no comma between, these make it a plain word: "sorry for the
  /// mess", "wait until Sunday", "I meant to call", "make that work".
  private static let goesOn: [String: Set<String>] = [
    "sorry": ["for", "about", "to", "that", "if", "but", "i", "i'm", "we", "you", "this", "it", "again", "and"],
    "wait": ["for", "until", "till", "to", "and", "a", "an", "here", "there", "outside", "inside", "in", "with", "by", "at", "my", "your", "while", "before", "longer", "i", "we", "you"],
    "rather": ["than"],
    "or rather": ["than"],
    "actually": [],
    "i meant": ["to", "it", "what", "when", "every", "no", "well", "nothing", "that"],
    "make that": ["work", "happen", "clear", "sure", "change", "call", "your", "my", "our", "his", "her", "their", "one", "mistake"]
  ]
  private static let spans: Set<String> = ["second", "seconds", "minute", "minutes", "hour", "hours", "day", "days", "week", "weeks", "month", "months", "moment"]
  private static let adding: Set<String> = ["then", "and", "but", "so", "because", "or", "if", "when", "which", "who", "even", "more", "less", "better", "worse", "very", "really", "quite", "twice", "not"]
  private static let said: Set<String> = ["said", "say", "says", "wrote", "write", "asked", "called", "told", "yelled", "shouted", "word", "phrase"]

  private init?(_ text: String, at span: Range<String.Index>, spellings: [String]) {
    let cue = text[span].lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
    var start = Self.sentenceStart(in: text, before: span.lowerBound)
    let end = Self.sentenceEnd(in: text, from: span.upperBound)
    let crosses = !text[start..<span.lowerBound].contains(where: Self.isWordCharacter)
    if crosses {
      let before = text[..<start].lastIndex { !$0.isWhitespace && !".!?…\"'”’)".contains($0) }
      guard let before else { return nil }
      start = Self.sentenceStart(in: text, before: text.index(after: before))
    }
    let body = Self.afterName(in: text, from: start, spellings: spellings)
    let named = body != start
    start = body
    guard start < span.lowerBound else { return nil }

    let lead = Self.words(in: text, start..<span.lowerBound), tail = Self.words(in: text, span.upperBound..<end)
    guard let last = lead.last, let next = tail.first else { return nil }
    let pauseBefore = text[last.range.upperBound..<span.lowerBound].contains { !$0.isWhitespace }
    let pauseAfter = text[span.upperBound..<next.range.lowerBound].contains { !$0.isWhitespace }
    if !pauseAfter {
      if Self.goesOn[cue]?.contains(next.plain) == true { return nil }
      if cue == "wait", tail.prefix(3).contains(where: { Self.spans.contains($0.plain) }) { return nil }
    }
    // With no comma before it the word is part of his sentence, unless it stands between two of
    // a kind: "on Monday wait Tuesday". "Or rather" says by itself what it is.
    if !pauseBefore, cue != "or rather" {
      let after = tail.count > 1 && Self.small.contains(next.plain) ? tail[1] : next
      guard let kind = Self.kind(last), kind == Self.kind(after) else { return nil }
    }
    if Self.said.contains(last.plain) { return nil }
    // "Wait, then open the door", "actually your scarf too": more is said, nothing is taken back.
    if Self.adding.contains(next.plain) || tail.contains(where: { $0.plain == "too" || $0.plain == "also" }) { return nil }
    if cue == "i meant", lead.contains(where: { Self.said.contains($0.plain) }) { return nil }

    self.cue = cue
    self.crosses = crosses
    self.named = named
    prefix = String(text[..<start])
    input = String(text[start..<end])
    suffix = String(text[end...])
    // The words are kept with their place in `input`, where the cut is made.
    let offset = text.distance(from: text.startIndex, to: start)
    let own = input
    func moved(_ words: [Word]) -> [Word] {
      words.map { word in
        let low = own.index(own.startIndex, offsetBy: text.distance(from: text.startIndex, to: word.range.lowerBound) - offset)
        return Word(text: word.text, range: low..<own.index(low, offsetBy: word.text.count))
      }
    }
    self.lead = moved(lead)
    self.tail = moved(tail)
    // Nothing he said could be what he takes back: the word is plain and the model is not asked.
    if choices.isEmpty { return nil }
  }

  // MARK: What he may have taken back

  /// In his own words: each run that ends at the cue and that the
  /// words after the cue can stand in for. The model picks one of these or none, so an answer
  /// can never hold a word he did not say.
  public var choices: [String] {
    cuts.map { String(input[lead[$0].range.lowerBound..<lead[lead.count - 1].range.upperBound]) }
  }

  /// The cut code is sure of, so the model is not asked. Two of a kind with the cue between them:
  /// "Thursday, actually Friday", "six, make that seven", "the red folder, sorry, the green
  /// folder". Or a direction that starts again, which `TakeBack` settles in code too.
  public var certain: String? {
    let next = tail.count > 1 && Self.places.contains(tail[0].plain) ? tail[1] : tail[0]
    if let last = lead.last, let kind = Self.kind(last), kind == Self.kind(next) {
      // The shortest run: only the day or the number, with its "on" or "at" when he said it again.
      return choices.last
    }
    for cut in cuts where !opensSentence(cut) && lead.count - cut >= 2 && tail.count >= lead.count - cut {
      // Both begin alike and end on the same word. "I like tea, actually green tea" only ends so.
      let last = lead[lead.count - 1].plain, first = (lead[cut], tail[0])
      let alike = first.0.plain == first.1.plain || (Self.kind(first.0) != nil && Self.kind(first.0) == Self.kind(first.1))
      if alike, !Self.small.contains(last), tail[lead.count - cut - 1].plain == last {
        return String(input[lead[cut].range.lowerBound..<lead[lead.count - 1].range.upperBound])
      }
    }
    return named && lead[0].plain == tail[0].plain && Directions.asks.contains(lead[0].plain) ? choices.first : nil
  }

  /// The whole text without the words the model picked, or nil when it picked none of them.
  public func settled(_ picked: String) -> String? {
    guard let at = choices.firstIndex(of: picked) else { return nil }
    let cut = cuts[at]
    var rest = String(input[tail[0].range.lowerBound...])
    let before = String(input[..<lead[cut].range.lowerBound])
    if opensSentence(cut), input[lead[cut].range].first?.isUppercase == true {
      rest = rest.prefix(1).uppercased() + rest.dropFirst()
    }
    return prefix + before + closed(rest) + suffix
  }

  private var cuts: [Int] { lead.indices.filter(stands) }

  private func opensSentence(_ cut: Int) -> Bool {
    cut == 0 || input[lead[cut - 1].range.upperBound..<lead[cut].range.lowerBound].contains { ".!?…\n".contains($0) }
  }

  /// "Ask Petra, actually Jonas, to come": the second comma only closed the aside.
  private func closed(_ rest: String) -> String {
    guard let last = lead.last, let first = tail.first else { return rest }
    let join = input[last.range.upperBound..<first.range.lowerBound]
    guard join.first == ",", !join.dropFirst().contains(","), let comma = rest.firstIndex(of: ",") else { return rest }
    guard Self.words(in: rest, rest.startIndex..<comma).count <= 3 else { return rest }
    return String(rest[..<comma]) + rest[rest.index(after: comma)...]
  }

  /// Whether what follows the cue can stand in for the words from `cut` up to it.
  private func stands(in cut: Int) -> Bool {
    let gone = lead[cut...].map(\.plain), new = tail.map(\.plain)
    let sameHead = gone[0] == new[0]
    let shared = !Set(gone).intersection(new).subtracting(Self.small).isEmpty

    if opensSentence(cut) {
      // He starts the sentence again. The same pronoun or article alone proves nothing: "I
      // can't come, sorry, I have a wedding", "The first floor is full. Actually, the second is too".
      guard sameHead, !Self.small.contains(gone[0]) else { return false }
      if Self.subjects.contains(gone[0]) { return gone[0].contains("'") || (gone.count > 1 && new.count > 1 && gone[1] == new[1]) }
      return true
    }
    // The new words are a clause of their own, so they replace nothing in his sentence.
    if new.prefix(4).contains(where: { Self.subjects.contains($0) || Self.finite.contains($0) }) { return false }

    // The run begins with the kind of word the new words begin with, so that no "on" or "is"
    // goes missing and none stands twice.
    if lead[cut - 1].plain == new[0] { return false }
    if Self.places.contains(new[0]), !Self.places.contains(gone[0]), Self.kind(lead[cut]) == nil { return false }
    if !sameHead, gone.contains(where: { Self.subjects.contains($0) || Self.finite.contains($0) }) { return false }
    if Self.places.contains(gone[0]), !Self.places.contains(new[0]) { return false }
    if !sameHead, gone.contains(new[0]) || opensAgain { return false }
    // "Mix the eggs, wait, add the flour.": the next thing to do, not another word for the eggs.
    if Directions.asks.contains(new[0]) || Self.doing.contains(new[0]), !sameHead { return false }
    // "Try the cheese, actually delicious.", "two sons, actually twins": after "the" or a number
    // the new words need a noun of their own, as in "the red, sorry, green folder".
    if !sameHead, Self.articles.contains(lead[cut - 1].plain) || Self.kind(lead[cut - 1]) == .number, tail.count <= gone.count, Self.kind(lead[cut]) == nil { return false }
    // "The sink, actually the whole kitchen", "a summary, actually a short one": he says more about it.
    if cue != "or rather", !Self.growing.intersection(new.prefix(3)).isSubset(of: gone) { return false }
    // "A good dinner, actually the best this year": the article before the run would stay.
    if Self.articles.contains(new[0]), let near = lead.suffix(4).lastIndex(where: { Self.articles.contains($0.plain) }), near < cut { return false }
    // He gives about as many words as he takes back. More would be lost without a new one.
    let part = input[tail[0].range.lowerBound...].firstIndex(of: ",").map { comma in tail.prefix { $0.range.lowerBound < comma }.count } ?? tail.count
    if gone.count > part + 1 { return false }
    // "An hour, actually longer", "a hole in the roof, sorry, wet floor": a thing with an article
    // is replaced by another one, by a name or by a number.
    if Self.articles.contains(gone[0]), !Self.articles.contains(new[0]), !shared, !Self.isName(tail[0]), Self.kind(tail[0]) == nil { return false }
    // "She plays chess, actually professionally.": how, not what.
    if new[0].hasSuffix("ly"), !gone[0].hasSuffix("ly"), !Self.isName(tail[0]) { return false }
    // "We need milk. Wait, plenty of milk.": all he said is still there.
    if ["actually", "sorry", "wait"].contains(cue), Set(gone).isSubset(of: new) { return false }
    // "Actually" often adds: "cheap, actually free", "her brother, actually a nice guy", "at home,
    // actually on the balcony". It corrects where both sides are built the same way.
    if cue == "actually" {
      if Self.loose.contains(new[0]), Self.articles.contains(gone[0]), !Self.loose.contains(gone[0]) { return false }
      if Self.places.contains(gone[0]), !sameHead, !lead[cut...].contains(where: { Self.kind($0) != nil }) { return false }
      if Self.finite.contains(lead[cut - 1].plain), !Self.articles.contains(gone[0]), !Self.places.contains(gone[0]), Self.kind(lead[cut]) == nil, !Self.isName(lead[cut]) { return false }
    }

    // A day or a number needs another one in its place, and a word that hung on it would be
    // lost: "five pizzas, make that six" has no reading with words only removed.
    let head = tail.prefix(4)
    var sameKind = false
    for kind in [Kind.day, .month, .number] {
      let old = lead.lastIndex { Self.kind($0) == kind }, at = head.firstIndex { Self.kind($0) == kind }
      if let old, old >= cut {
        guard let at else { return false }
        if old < lead.count - 1, at == tail.count - 1 || Self.small.contains(tail[at + 1].plain) { return false }
        // "Closed on Sunday, sorry, come back on Monday": the days match and the rest does not.
        if !sameHead, lead[cut..<old].contains(where: { !Self.small.contains($0.plain) && !Self.places.contains($0.plain) }) { return false }
        sameKind = true
      } else if old != nil, at != nil {
        return false
      }
    }
    if Self.kind(lead[cut]) != nil, Self.kind(tail[0]) == nil, !Self.small.contains(new[0]) { return false }
    // A name alone may be the person he talks to: "I forgot your book, wait, Ana." After "sorry"
    // nobody can tell, "The keys are with Peter, sorry, Ana.", so his words stay.
    if part == 1, Self.isName(tail[0]), Self.kind(tail[0]) == nil {
      guard cue != "sorry", let last = lead.last, Self.isName(last) else { return false }
    }
    // Without "or" before it, "rather" corrects only a place or a time: "rather in the afternoon".
    if cue == "rather" { return sameKind || Self.places.contains(new[0]) }
    // These are most often said plainly, so the two sides have to match.
    if crosses || cue == "make that" { return sameHead || sameKind || shared }
    // "We ran out of bread, sorry, busy morning.": two bare words prove nothing after "sorry" or
    // "actually". Two names, two things with an article or two places do.
    if cue == "sorry" || cue == "actually" {
      return sameHead || sameKind || shared || (Self.isName(lead[cut]) && Self.isName(tail[0]))
        || [Self.articles, Self.places].contains { $0.contains(gone[0]) && $0.contains(new[0]) }
    }
    return true
  }

  /// "Close the front window. Sorry, close the back window.": the whole sentence starts again.
  private var opensAgain: Bool {
    lead[0].plain == tail[0].plain && !Self.small.contains(tail[0].plain)
  }

  // MARK: Words

  private enum Kind { case day, month, number }
  private static let days: Set<String> = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "today", "tomorrow", "yesterday", "tonight"]
  private static let months: Set<String> = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
  // "One" is left out: "the blue one" is no number.
  private static let numbers: Set<String> = [
    "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
    "eighteen", "nineteen", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand",
    "noon", "midnight"
  ]
  /// Words that say nothing about what is replaced.
  private static let small: Set<String> = ["the", "a", "an", "on", "at", "in", "for", "by", "from", "to", "of", "with", "under", "and", "or", "it", "this", "that", "my", "your", "our", "is", "are", "was"]
  private static let articles: Set<String> = ["the", "a", "an", "my", "your", "our", "his", "her", "their", "this", "that", "these", "those", "both", "all", "some", "any", "every", "each"]
  private static let loose: Set<String> = ["a", "an", "any", "some", "every", "each", "all", "both"]
  private static let places: Set<String> = ["past", "towards", "without", "on", "at", "in", "for", "by", "from", "to", "of", "with", "under", "until", "after", "before", "into", "over", "near", "around", "between", "through"]
  private static let growing: Set<String> = ["one", "ones", "whole", "entire", "most", "best", "only"]
  /// What one is told to do next, beside the verbs a direction opens with.
  private static let doing: Set<String> = ["stir", "listen", "look", "open", "close", "press", "push", "pull", "turn", "take", "go", "come", "relax", "stop", "start", "bring", "let", "hold", "read", "sit", "stand", "breathe"]
  private static let subjects: Set<String> = [
    "i", "we", "you", "he", "she", "they", "it", "i'll", "we'll", "you'll", "he'll", "she'll", "they'll", "i'm", "we're", "you're", "they're", "he's",
    "she's", "it's", "i've", "we've", "i'd", "we'd", "there", "there's", "let's"
  ]
  private static let finite: Set<String> = ["is", "are", "was", "were", "will", "has", "had", "can", "can't", "could", "would", "should", "don't", "isn't", "wasn't", "works", "please", "no"]

  private static func kind(_ word: Word) -> Kind? {
    if days.contains(word.plain) { return .day }
    if months.contains(word.plain), isName(word) { return .month }
    return numbers.contains(word.plain) || word.text.first?.isNumber == true ? .number : nil
  }

  private static func isName(_ word: Word) -> Bool { word.text.first?.isUppercase == true }

  private static func isWordCharacter(_ character: Character) -> Bool { character.isLetter || character.isNumber }

  /// The words, each with its place. "4:30", "9.50" and "I'll" are one word.
  private static func words(in text: String, _ range: Range<String.Index>) -> [Word] {
    text[range].split { $0.isWhitespace || ",!?;…\"“”()".contains($0) }.compactMap { piece in
      guard let low = piece.firstIndex(where: isWordCharacter), let high = piece.lastIndex(where: isWordCharacter) else { return nil }
      return Word(text: String(piece[low...high]), range: low..<piece.index(after: high))
    }
  }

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
