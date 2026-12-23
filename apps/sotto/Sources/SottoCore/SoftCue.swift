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
  /// `tail` up to the next comma.
  private let clause: [Word]
  private let cue: String
  /// He said "no" in front of the cue, or "no" is all he said: "Thursday, no, actually Friday".
  private let refused: Bool
  /// The sentence is a direction.
  private let named: Bool
  /// The cue opens a sentence, so the correction reaches back over a full stop.
  private let crosses: Bool

  private struct Word {
    let text: String
    let range: Range<String.Index>
    /// A number in several words is one word here: "twenty five", "9 30".
    var parts: Int { text.split(whereSeparator: \.isWhitespace).count }
    var plain: String { text.lowercased().replacingOccurrences(of: "’", with: "'") }
  }

  // MARK: Finding one

  private static let pattern = try! NSRegularExpression(
    pattern: #"\b(?:no[\s,.!]+)?(or\s+rather|rather|actually|sorry|wait|i\s+meant|make\s+that)\b|\bno\b"#, options: .caseInsensitive)

  /// Every soft cue in the text that could be a correction. Empty: the model is not asked.
  public static func found(in text: String, spellings: [String] = []) -> [SoftCue] {
    pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
      guard let span = Range(match.range, in: text) else { return nil }
      if let cue = SoftCue(text, at: span, spellings: spellings) { return cue }
      // "Say no, actually say yes": with no pause before it, the "no" is one of his words.
      guard let word = Range(match.range(at: 1), in: text), word != span,
        text[..<span.lowerBound].last(where: { !$0.isWhitespace })?.isPunctuation == false else { return nil }
      return SoftCue(text, at: word, spellings: spellings)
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
  private static let spans: Set<String> = ["second", "seconds", "minute", "minutes", "hour", "hours", "day", "days", "week", "weeks", "month", "months", "year", "years", "moment"]
  private static let adding: Set<String> = ["then", "and", "but", "so", "because", "or", "if", "when", "which", "who", "even", "more", "less", "better", "worse", "very", "really", "quite", "twice", "not"]
  private static let said: Set<String> = ["said", "say", "says", "wrote", "write", "asked", "called", "told", "yelled", "shouted", "word", "phrase"]

  private init?(_ text: String, at span: Range<String.Index>, spellings: [String]) {
    var said = text[span].lowercased().split { $0.isWhitespace || ",.!".contains($0) }.map(String.init)
    let refused = said[0] == "no"
    if refused, said.count > 1 { said.removeFirst() }
    let cue = said.joined(separator: " ")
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

    let lead = Self.words(in: text, start..<span.lowerBound), tail = Self.words(in: text, span.upperBound..<end)
    guard let last = lead.last, let next = tail.first else { return nil }
    let pauseBefore = text[last.range.upperBound..<span.lowerBound].contains { !$0.isWhitespace }
    /// "So is it on Monday", "Mia, is it on Monday": one word may stand before the question.
    func asks(_ words: [Word]) -> Bool {
      if Self.asking.contains(words[0].plain) { return true }
      guard words.count > 1, Self.asking.contains(words[1].plain) else { return false }
      return Self.openers.contains(words[0].plain) || text[words[0].range.upperBound..<words[1].range.lowerBound].contains { !$0.isWhitespace }
    }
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
    if refused {
      // "Is it on Monday? No, Tuesday.": the "no" answers. After a quote somebody else says it.
      if text[last.range.upperBound..<span.lowerBound].contains(where: { "?\"“”„«»‘’'".contains($0) }) { return nil }
      // Speech often drops the question mark: "Is it on Monday. No, Tuesday."
      if crosses, asks(lead) || lead.contains(where: { Self.reporting.contains($0.plain) }) { return nil }
      // "He shouted Marko, no, Petar.": these are the words he heard.
      if lead.count > 1, Self.said.contains(lead[lead.count - 2].plain) { return nil }
      // "He insists it's at four, no, at five, according to Ana."
      if tail.contains(where: { $0.plain == "according" }) { return nil }
      // "Monday, no, Tuesday, okay.", but not "the old pan, no, the good pan".
      if tail.indices.dropFirst().contains(where: { at in
        Self.agreeing.contains(tail[at].plain) && text[tail[at - 1].range.upperBound..<tail[at].range.lowerBound].contains { !$0.isWhitespace }
          && (at == tail.count - 1 || text[tail[at].range.upperBound..<tail[at + 1].range.lowerBound].contains { !$0.isWhitespace })
      }) { return nil }
      // "Not on Monday, no, on Tuesday": the "no" says it again. "Monday, no, Tuesday, yes": it answers.
      if (lead + tail).contains(where: { Self.answers.contains($0.plain) }) { return nil }
      if lead.contains(where: { Self.denies.contains($0.plain) || $0.plain.hasSuffix("n't") }) { return nil }
    }
    // "Wait, then open the door", "actually your scarf too": more is said, nothing is taken back.
    if Self.adding.contains(next.plain) || tail.contains(where: { $0.plain == "too" || $0.plain == "also" }) { return nil }
    if cue == "i meant", lead.contains(where: { Self.said.contains($0.plain) }) { return nil }

    self.cue = cue
    self.refused = refused
    self.crosses = crosses
    self.named = named
    prefix = String(text[..<start])
    input = String(text[start..<end])
    suffix = String(text[end...])
    // The words are kept with their place in `input`, where the cut is made.
    let whole = input, offset = start.utf16Offset(in: text)
    func moved(_ words: [Word]) -> [Word] {
      words.map { word in
        let place = [word.range.lowerBound, word.range.upperBound].map { String.Index(utf16Offset: $0.utf16Offset(in: text) - offset, in: whole) }
        return Word(text: word.text, range: place[0]..<place[1])
      }
    }
    self.lead = moved(lead)
    self.tail = moved(tail)
    let pause = tail.indices.dropLast().first { at in text[tail[at].range.upperBound..<tail[at + 1].range.lowerBound].contains { !$0.isWhitespace } }
    clause = Array(self.tail.prefix((pause ?? tail.count - 1) + 1))
    // Nothing he said could be what he takes back: the word is plain and the model is not asked.
    if choices.isEmpty { return nil }
    // A "no" alone is asked about nowhere: it counts where code is sure.
    if cue == "no", certain == nil || !pauseBefore || !pauseAfter { return nil }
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
    // The shortest run first: only the day or the number, with its "on" or "at" when he said it again.
    for cut in cuts.reversed() where !opensSentence(cut) {
      let old = Array(lead[cut...])
      guard let rest = after(cut), Self.closes(rest) else { continue }
      let last = old[old.count - 1]
      let run = String(input[old[0].range.lowerBound..<last.range.upperBound])
      if old.count == 1, let kind = Self.kind(old[0]) {
        let next = Self.places.contains(tail[0].plain) && tail.count > 1 ? tail[1] : tail[0]
        if kind == Self.kind(next) { return run }
      }
      // "Send it to Marko, no, Petar."
      // More after the name is said to somebody: "I'm with Ana, no, Petar, come later."
      if refused, old.count == 1, clause.count == 1, Self.isName(old[0]), Self.isName(tail[0]), Self.kind(tail[0]) == nil,
        tail.count == 1 || Self.small.contains(tail[1].plain) || Self.articles.contains(tail[1].plain) { return run }
      // "Send it to Marko, no, to Petar.", "in the morning, no, in the afternoon": the same small
      // word, then one word on both sides, with nothing after them. Not "step by step, no, by heart".
      if refused, old.count == tail.count, Self.places.contains(old[0].plain), old[0].plain == tail[0].plain,
        lead[cut - 1].plain != last.plain, old.count == 2 || (old.count == 3 && Self.articles.contains(old[1].plain) && Self.articles.contains(tail[1].plain)),
        let new = tail.last, Self.kind(last) == Self.kind(new), !Self.small.contains(last.plain), !Self.small.contains(new.plain) { return run }
      // Both begin alike, end alike and have their days and numbers in the same places. "I like
      // tea, actually green tea" only ends so.
      guard clause.count >= old.count, !Self.small.contains(last.plain) else { continue }
      let pairs = Array(zip(old, clause))
      if Self.alike(pairs[0]), Self.alike(pairs[pairs.count - 1]), pairs.allSatisfy({ Self.kind($0) == Self.kind($1) }) { return run }
    }
    return named && lead[0].plain == tail[0].plain && Directions.asks.contains(lead[0].plain) ? choices.first : nil
  }

  private static func alike(_ pair: (Word, Word)) -> Bool {
    pair.0.plain == pair.1.plain || (kind(pair.0) != nil && kind(pair.0) == kind(pair.1)) || (dayparts.contains(pair.0.plain) && dayparts.contains(pair.1.plain))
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
    return prefix + before + closed(rest, from: tail[0].range.lowerBound) + suffix
  }

  /// The whole sentence, or about as many words as he gives back. More would be lost without a
  /// new one, and a long take would keep him waiting while every start was tried.
  private var cuts: [Int] {
    lead.indices.filter { (lead.count - $0 <= min(clause.count + 1, Self.furthest) || opensSentence($0)) && stands(in: $0) }
  }

  private func opensSentence(_ cut: Int) -> Bool {
    cut == 0 || input[lead[cut - 1].range.upperBound..<lead[cut].range.lowerBound].contains { ".!?…\n".contains($0) }
  }

  /// "Give Boris, actually Lena, the key": the second comma only closed the aside. In "tea,
  /// actually coffee, milk and bread" it belongs to a list and stays.
  private func closed(_ rest: String, from start: String.Index) -> String {
    guard clause.count < tail.count, clause.count <= 3 else { return rest }
    var join = String(input[lead[lead.count - 1].range.upperBound..<tail[0].range.lowerBound])
    if refused, let no = join.range(of: #"no[\s,]+"#, options: [.regularExpression, .caseInsensitive]) { join.removeSubrange(no) }
    let end = clause[clause.count - 1].range.upperBound, next = tail[clause.count]
    guard join.first == ",", !join.dropFirst().contains(","), input[end] == ",",
      Self.small.contains(next.plain) || Self.places.contains(next.plain) || Self.articles.contains(next.plain) else { return rest }
    let comma = rest.index(rest.startIndex, offsetBy: input.distance(from: start, to: end))
    return String(rest[..<comma]) + rest[rest.index(after: comma)...]
  }

  /// Whether what follows the cue can stand in for the words from `cut` up to it.
  private func stands(in cut: Int) -> Bool {
    let gone = lead[cut...].map(\.plain), new = tail.map(\.plain)
    let sameHead = gone[0] == new[0]
    let shared = !Set(gone).intersection(new).subtracting(Self.small).isEmpty

    if opensSentence(cut) {
      // He starts the sentence again. The same pronoun or article alone proves nothing: "I
      // can't stay, sorry, I need some sleep", "The first floor is full. Actually, the second is too".
      guard sameHead, !Self.small.contains(gone[0]) else { return false }
      // "Water the plants. Wait, water is off today.": the same word, and this time no order.
      if new.count > 1, Self.finite.contains(new[1]), gone.count < 2 || gone[1] != new[1] { return false }
      // "Wash the car. Actually, wash it tomorrow.": what "it" is would be gone.
      if !Self.pointing.isDisjoint(with: new), Self.pointing.union(["this", "that"]).isDisjoint(with: gone) { return false }
      if Self.subjects.contains(gone[0]) { return gone[0].contains("'") || (gone.count > 1 && new.count > 1 && gone[1] == new[1]) }
      return true
    }
    // The new words are a clause of their own, so they replace nothing in his sentence.
    if new.prefix(4).contains(where: { Self.subjects.contains($0) || Self.finite.contains($0) }) { return false }
    guard after(cut) != nil else { return false }

    // The run begins with the kind of word the new words begin with, so that no "on" or "is"
    // goes missing and none stands twice.
    if lead[cut - 1].plain == new[0] { return false }
    if Self.places.contains(new[0]), !Self.places.contains(gone[0]), Self.kind(lead[cut]) == nil { return false }
    // "From two to three, sorry, from three to four": it reaches back to the first "from".
    if Self.places.contains(new[0]), !sameHead, lead.contains(where: { $0.plain == new[0] }) || Self.places.contains(lead[cut - 1].plain) { return false }
    if !sameHead, gone.contains(where: { Self.subjects.contains($0) || Self.finite.contains($0) }) { return false }
    if Self.places.contains(gone[0]), !Self.places.contains(new[0]) { return false }
    if !sameHead, gone.contains(new[0]) || opensAgain { return false }
    // "Mix the eggs, wait, add the flour.": the next thing to do, not another word for the eggs.
    if Directions.asks.contains(new[0]) || Self.doing.contains(new[0]), !sameHead { return false }
    // "Try the cheese, actually delicious.", "two sons, actually twins": after "the" or a number
    // the new words need a noun of their own, as in "the red, sorry, green folder".
    if !sameHead, Self.articles.contains(lead[cut - 1].plain) || Self.kind(lead[cut - 1]) == .number, !strong || tail.count <= gone.count, Self.kind(lead[cut]) == nil { return false }
    // "A good dinner, actually the best this year": the article before the run would stay.
    if Self.articles.contains(new[0]), let near = lead.suffix(4).lastIndex(where: { Self.articles.contains($0.plain) }), near < cut { return false }
    // "Please call Ana, wait, Ben": one bare word stands in for one, not for the verb as well.
    if !sameHead, !Self.articles.contains(gone[0]), !Self.places.contains(gone[0]), Self.kind(lead[cut]) == nil, gone.count > 1 { return false }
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
        // "From two to three, sorry, three to four", "9 30, sorry, 45": he gives another range,
        // or only the end of the number, and what is left would be neither.
        if clause.filter({ Self.kind($0) == kind }).count != lead[cut...].filter({ Self.kind($0) == kind }).count { return false }
        if lead[old].parts > tail[at].parts { return false }
        sameKind = true
      } else if old != nil, at != nil {
        return false
      }
    }
    // A name alone may be the person he talks to: "I forgot your book, wait, Ana." After "sorry"
    // nobody can tell, "The keys are with Peter, sorry, Ana.", so his words stay.
    if clause.count == 1, Self.isName(tail[0]), Self.kind(tail[0]) == nil {
      guard refused || cue != "sorry", let last = lead.last, Self.isName(last) else { return false }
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

  /// What he says after the new words, up to the next comma, or nil when the words after the cue
  /// are more than something put in the place of the run. "The beach, actually the water felt warm":
  /// a new thing and then neither the end, a comma nor a small word is a sentence of its own.
  private func after(_ cut: Int) -> ArraySlice<Word>? {
    let gone = lead[cut...].map(\.plain), last = lead[lead.count - 1]
    if clause.enumerated().contains(where: { at, word in
      let object = at > 0 && Self.places.contains(clause[at - 1].plain) && ["it", "you"].contains(word.plain)
      return Self.finite.contains(word.plain) || word.plain.hasSuffix("n't") || (Self.subjects.contains(word.plain) && !object)
    }) { return nil }

    var at = 0
    let placed = Self.places.contains(clause[0].plain)
    if placed { at += 1 }
    if at < clause.count, Self.articles.contains(clause[at].plain) { at += 1 }
    guard at < clause.count else { return nil }

    if let kind = Self.kind(clause[at]) {
      while at < clause.count, Self.kind(clause[at]) != nil { at += 1 }
      if at < clause.count, Self.dayparts.contains(clause[at].plain) {
        at += 1
      } else if kind == .number, at < clause.count, !Self.joins(clause[at]), !Self.loose.contains(clause[at].plain) {
        guard counts(clause[at], for: cut, ends: at == clause.count - 1) else { return nil }
        at += 1
      }
      let rest = clause[at...]
      // "Two of us", "six of the chairs": only where he counted so before.
      if let next = rest.first, next.plain == "of", !gone.contains("of"), rest.count < 2 || Self.kind(rest[at + 1]) != .month { return nil }
      // "Forty tickets yesterday", "six percent this year": when it was, after what he corrects.
      if refused, let next = rest.first, Self.kind(next) == .day || ["this", "next", "last"].contains(next.plain), Self.closes(rest) { return rest }
      return rest.isEmpty || Self.joins(rest[at]) || (kind == .number && Self.loose.contains(rest[at].plain)) ? (Self.closes(rest) ? rest : nil) : nil
    }

    var end = at
    while end < clause.count, end == at || !(Self.joins(clause[end]) || (strong && Self.articles.contains(clause[end].plain))) { end += 1 }
    let own = clause[at..<end]
    // More than one word is a thing with its name, the noun he said before, or stands after a
    // place or a cue that says by itself that he corrects.
    if own.count > 1, !own.allSatisfy(Self.isName), own.last?.plain != last.plain || own.count > gone.count {
      // "The soup, no, actually the bread tastes better" is a sentence of its own.
      guard placed || (strong && !["actually", "sorry", "wait", "rather"].contains(cue)), own.count <= 3, !own.dropFirst().contains(where: { Self.isVerb($0.plain) }) else { return nil }
    }
    let rest = clause[end...]
    var group = 0
    for (place, word) in zip(rest.indices, rest) {
      group = Self.joins(word) || Self.articles.contains(word.plain) ? 0 : group + 1
      // "To come at ten" is no new statement, "from work quit" is.
      if Self.isVerb(word.plain), place > rest.startIndex, rest[place - 1].plain != "to" { return nil }
      if group > 1, word.plain.hasSuffix("s") { return nil }
    }
    return rest
  }

  /// Whether a number with this word after it can stand in for the old one: "240, sorry, 420
  /// euros" can, "at six, sorry, five minutes late" and "at three, wait, two people" cannot.
  private func counts(_ noun: Word, for cut: Int, ends: Bool) -> Bool {
    let old = lead[cut...], last = lead[lead.count - 1]
    if old.contains(where: { $0.plain == noun.plain }) { return true }
    let before = lead.count > 1 ? lead[lead.count - 2] : last
    let alone = Self.kind(last) == .number
    if alone, Self.clock.contains(before.plain) { return false }
    guard Self.spans.contains(noun.plain) || Self.people.contains(noun.plain) else { return true }
    // "For thirty, I meant forty minutes", but not "in 2010, actually 14 years".
    return alone && ends && ["for", "in"].contains(before.plain) && !(last.text.count == 4 && last.text.allSatisfy(\.isNumber))
  }

  /// Nothing, or small words with one word each after them: "in the evening", "a month".
  private static func closes(_ rest: ArraySlice<Word>) -> Bool {
    var group = 0
    for word in rest {
      group = joins(word) || articles.contains(word.plain) ? 0 : group + 1
      if group > 1 || isVerb(word.plain) { return false }
    }
    return true
  }

  /// Said with one of these he nearly always corrects himself.
  private var strong: Bool { refused || ["or rather", "i meant", "make that"].contains(cue) }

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
    "eighteen", "nineteen", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand", "million", "dozen",
    "noon", "midnight"
  ]
  /// Words that say nothing about what is replaced.
  private static let small: Set<String> = ["the", "a", "an", "on", "at", "in", "for", "by", "from", "to", "of", "with", "under", "and", "or", "it", "this", "that", "my", "your", "our", "is", "are", "was"]
  private static let articles: Set<String> = ["the", "a", "an", "my", "your", "our", "his", "her", "their", "this", "that", "these", "those", "both", "all", "some", "any", "every", "each"]
  private static let loose: Set<String> = ["a", "an", "any", "some", "every", "each", "all", "both"]
  private static let places: Set<String> = ["past", "towards", "without", "on", "at", "in", "for", "by", "from", "to", "of", "with", "under", "until", "after", "before", "into", "over", "near", "around", "between", "through", "about", "as", "behind", "beside", "above", "below", "during", "since"]
  /// What one is told to do next, beside the verbs a direction opens with.
  private static let doing: Set<String> = ["stir", "listen", "look", "open", "close", "press", "push", "pull", "turn", "take", "go", "come", "relax", "stop", "start", "bring", "let", "hold", "read", "sit", "stand", "breathe"]
  private static let subjects: Set<String> = [
    "i", "we", "you", "he", "she", "they", "it", "i'll", "we'll", "you'll", "he'll", "she'll", "they'll", "i'm", "we're", "you're", "they're", "he's",
    "she's", "it's", "i've", "we've", "i'd", "we'd", "there", "there's", "let's"
  ]
  private static let finite: Set<String> = ["is", "are", "was", "were", "will", "has", "had", "can", "can't", "could", "would", "should", "don't", "isn't", "wasn't", "works", "please", "no"]

  private static let dayparts: Set<String> = ["morning", "afternoon", "evening", "night", "am", "pm", "a.m", "p.m", "o'clock", "sharp"]
  /// After one of these a bare number is a time or a year.
  private static let clock: Set<String> = ["at", "since", "by", "until", "till", "before", "after", "past", "around"]
  /// A correction inside a sentence reaches back this many words at most, so that a long take
  /// with no full stop stays quick.
  private static let furthest = 15
  private static let answers: Set<String> = ["yes", "no", "yeah", "maybe"]
  private static let agreeing: Set<String> = ["okay", "ok", "fine", "sure", "good", "great", "perfect", "definitely", "exactly", "right"]
  private static let denies: Set<String> = [
    "not", "never", "without", "neither", "nor", "none", "nobody", "nothing", "cannot", "hardly", "barely", "rarely", "doubt", "except", "unless"
  ]
  /// A sentence that opens with one of these is a question.
  private static let asking: Set<String> = [
    "is", "are", "am", "was", "were", "do", "does", "did", "can", "could", "will", "would", "should", "shall", "has", "have", "had", "may", "might",
    "isn't", "aren't", "wasn't", "doesn't", "don't", "didn't", "can't", "won't", "who", "what", "when", "where", "which", "why", "how"
  ]
  private static let openers: Set<String> = ["so", "and", "but", "hey", "okay", "ok", "well", "oh", "or", "then", "now"]
  /// "He thinks it's two. No, three.": he says that somebody else is wrong.
  private static let reporting: Set<String> = [
    "whether", "if", "asked", "asks", "ask", "wonder", "wonders", "wondered", "said", "says", "say", "told", "wrote", "claims", "claimed",
    "think", "thinks", "thought", "believe", "believes", "believed", "guess", "guessed",
    "insist", "insists", "insisted", "heard", "hear", "reckon", "reckons", "suggested", "suggests", "according", "sure"
  ]
  private static let people: Set<String> = ["people", "persons", "guests", "kids", "children", "friends", "men", "women", "adults", "others"]
  private static let pointing: Set<String> = ["it", "them", "him"]
  /// Verbs that tell something new when they come after the new words. A list can never hold them
  /// all, so it only stands behind the rule that a new thing has to end the thought.
  private static let telling: Set<String> = [
    "broke", "got", "went", "came", "left", "felt", "fell", "made", "took", "gave", "said", "told", "found", "lost", "kept", "ran", "rang", "sat", "stood",
    "began", "met", "paid", "sold", "sent", "spent", "won", "quit", "died", "hit", "shut", "slept", "woke", "wrote", "read", "knew", "thought", "brought",
    "bought", "caught", "did", "does", "do", "have", "need", "needs", "want", "wants", "helps", "looks", "sounds", "seems", "feels", "smells", "gets",
    "goes", "comes", "takes", "makes", "says", "means", "suits", "fits", "opens", "closes", "starts", "ends", "leaves", "stays", "costs", "might", "must"
  ]

  private static func isVerb(_ plain: String) -> Bool {
    telling.contains(plain) || finite.contains(plain) || (plain.count > 4 && plain.hasSuffix("ed") && !plain.hasSuffix("eed"))
  }

  /// A small word that goes on with the sentence after a noun, a day or a number.
  private static func joins(_ word: Word) -> Bool {
    places.contains(word.plain) || ["and", "or", "per", "every", "each"].contains(word.plain)
  }

  private static func kind(_ word: Word) -> Kind? {
    if days.contains(word.plain) { return .day }
    if months.contains(word.plain), isName(word) { return .month }
    if word.text.first?.isNumber == true { return .number }
    let parts = word.plain.split { $0.isWhitespace || $0 == "-" }.map(String.init)
    let counted = parts.contains(where: numbers.contains) && parts.allSatisfy { isPart($0) || ["a", "and", "point"].contains($0) }
    return counted ? .number : nil
  }

  private static func isPart(_ plain: String) -> Bool {
    plain == "one" || plain.first?.isNumber == true || plain.split(separator: "-").allSatisfy { numbers.contains(String($0)) || $0 == "one" }
  }

  private static func isName(_ word: Word) -> Bool { word.text.first?.isUppercase == true }

  private static func isWordCharacter(_ character: Character) -> Bool { character.isLetter || character.isNumber }

  /// The words, each with its place. "4:30", "9.50" and "I'll" are one word.
  private static func words(in text: String, _ range: Range<String.Index>) -> [Word] {
    let pieces: [Word] = text[range].split { $0.isWhitespace || ",!?;…\"“”()".contains($0) }.compactMap { piece in
      guard let low = piece.firstIndex(where: isWordCharacter), let high = piece.lastIndex(where: isWordCharacter) else { return nil }
      return Word(text: String(piece[low...high]), range: low..<piece.index(after: high))
    }
    var words = [Word]()
    for word in pieces {
      if let last = words.last, together(last, word, in: text) {
        let whole = last.range.lowerBound..<word.range.upperBound
        words[words.count - 1] = Word(text: String(text[whole]), range: whole)
      } else {
        words.append(word)
      }
    }
    return words
  }

  /// "1,200", "twenty five", "two hundred and ten" and "9 30" are one number. A cut in the middle
  /// of one would leave an amount he never said.
  private static func together(_ left: Word, _ right: Word, in text: String) -> Bool {
    let gap = text[left.range.upperBound..<right.range.lowerBound]
    if gap == "," { return left.text.last?.isNumber == true && right.text.first?.isNumber == true }
    guard gap.allSatisfy(\.isWhitespace) else { return false }
    let end = left.plain.split(whereSeparator: \.isWhitespace).last.map(String.init) ?? "", next = right.plain
    if ["hundred", "thousand", "million", "dozen"].contains(next), end == "a" { return true }
    if ["and", "point"].contains(next) { return kind(left) == .number && (next == "point" || ["hundred", "thousand"].contains(end)) }
    if ["and", "point"].contains(end), left.parts > 1 { return isPart(next) }
    return isPart(end) && isPart(next)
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
