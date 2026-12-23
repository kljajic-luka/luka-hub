import Foundation

/// Which checks a direction needs. A tighter take is meant to be shorter and a translation
/// changes every word, so neither of those is a loss there.
public struct GuardOptions: Equatable, Sendable {
  /// Report a rewrite that is far shorter than the original.
  public var checkShortened: Bool
  /// Report a lost "not", "never", "without" and the like, in English and Serbian. Off means
  /// the words changed language, so `RewriteGuard.check` then only reports: an original
  /// sentence put back would stand in the wrong language.
  public var checkNegations: Bool
  /// The rewrite regroups the original's own sentences and may say a repeated point once
  /// (the hub's Restructure). A negation then counts as lost only when a sentence that carried
  /// it has no sentence left that still says it before the same words, not when the word
  /// appears fewer times. Off in every direction below: it expects the original's wording, so
  /// a rewrite that also rewords would be reported too often.
  public var mergesRepeats: Bool

  public init(checkShortened: Bool, checkNegations: Bool, mergesRepeats: Bool = false) {
    self.checkShortened = checkShortened
    self.checkNegations = checkNegations
    self.mergesRepeats = mergesRepeats
  }

  /// A plain rewrite: every check.
  public static let rewrite = GuardOptions(checkShortened: true, checkNegations: true)
  /// "Make this tighter": shorter is the point, so length is not checked.
  public static let tighten = GuardOptions(checkShortened: false, checkNegations: true)
  /// A translation: the words change language, so only what is written the same in every
  /// language is checked. Numbers, links, paths and code must still survive.
  public static let translate = GuardOptions(checkShortened: false, checkNegations: false)
}

public enum GuardLossKind: String, Equatable, Sendable {
  /// Text between backticks.
  case code
  case link
  case number
  /// A file path or a file name.
  case path
  /// A decision record id such as "ADR 0061". "ADR-61" names the same record.
  case id
  case negation
  /// The rewrite is under 0.6 of the original's length.
  case shortened
}

/// One thing the original had and the rewrite does not.
public struct GuardLoss: Equatable, Sendable {
  public let kind: GuardLossKind
  /// The literal or the negation word as the original wrote it. A number comes without the
  /// letters glued to it: "15" for "15th". Empty for `shortened`.
  public let what: String

  public init(kind: GuardLossKind, what: String) {
    self.kind = kind
    self.what = what
  }
}

public struct GuardResult: Equatable, Sendable {
  /// The rewrite after repairs. Equal to the rewrite when nothing was put back.
  public let text: String
  /// What is still missing after repairs. Empty means the text is safe to land.
  public let losses: [GuardLoss]
  /// How many original sentences were put back in place of the rewrite's.
  public let restoredSentences: Int

  public init(text: String, losses: [GuardLoss], restoredSentences: Int) {
    self.text = text
    self.losses = losses
    self.restoredSentences = restoredSentences
  }
}

/// The check a rewrite passes before it may land. It runs in code, with no second model call:
/// a model asked to tighten a text can drop a "not" or turn 15 into 50, and a rule that reads
/// both texts catches that every time.
///
/// It started as the hub's Tidy up guard (`apps/server/src/tidy/guard.ts` and the literal
/// checks in `apps/server/src/promptTidy.ts`) and keeps its thresholds. Dictated prose is
/// mostly dates, times and small counts, so the number and negation rules are stricter here:
/// - A number is watched with letters glued to it ("15th", "7pm") and as a single digit, and
///   it is counted each time it is said. A number inside a link, a path, an id or a code span
///   belongs to that literal and is not read as a number, in either text.
/// - The number in front of a list item ("2. Stop the server") numbers it and is not read.
/// - "1,500" and "1500" are one number. "1,5" and "15" are not.
/// - A "not" that left one sentence is a loss even when another sentence gained one.
/// - "Ne mislim" and an answering "No." are negations. Serbian in Cyrillic is read too.
/// - `check` puts a lost sentence back itself, where the hub shows a chip and waits for a tap.
/// There is no project to look a path up in, so a path the rewrite made up is not reported.
public enum RewriteGuard {
  /// Below this share of the original's length the text was shortened a lot.
  public static let lengthFloor = 0.6
  /// The floor only means something on a text long enough to have filler to lose.
  public static let lengthFloorMinCharacters = 120
  /// A rewrite sentence stands for an original one when they share this share of their words.
  public static let twinFloor = 0.5

  /// Every literal the guard watches in a text, in the order it looks for them: code spans,
  /// links, numbers, paths, ids. A literal found twice is listed once, under its first kind.
  public static func literals(in text: String) -> [GuardLoss] {
    var out = spans(in: text)
    func add(_ kind: GuardLossKind, _ what: String) {
      if !out.contains(where: { $0.what == what }) { out.append(GuardLoss(kind: kind, what: what)) }
    }
    for piece in pieces(in: text) {
      for found in numbers(in: piece.text, numbered: piece.numbered) { add(.number, found.number.what) }
    }
    for path in paths(in: text) { add(.path, path) }
    for id in ids(in: text) { add(.id, id.label) }
    return out
  }

  /// Compares a rewrite with the original and repairs what it can. A lost literal or negation
  /// whose sentence still has a twin in the rewrite gets the original sentence back in the
  /// twin's place. Whatever cannot be repaired that way is reported, so the card can show it
  /// and offer the original.
  public static func check(original: String, rewrite: String, options: GuardOptions = .rewrite) -> GuardResult {
    let source = Source(original)
    // Most sentences are the same from one candidate text to the next: read each once.
    var read: [String: Sentence] = [:]
    var text = rewrite
    var reading = Reading(text, options: options, read: &read)
    var found = findings(source, reading, options: options)
    var restored = 0
    // A translated sentence is never traded for the original one: that is the wrong language.
    // Each repair leaves less missing than before, so the loop ends.
    repairing: while options.checkNegations {
      // Two losses of one sentence ask for the same repair. It is tried once for each text.
      var tried: Set<String> = []
      for finding in found {
        guard let at = finding.at, let twin = finding.twin else { continue }
        // Sentences hold no line break, so this names the pair.
        if !tried.insert(finding.sentence + "\n" + twin).inserted { continue }
        // The twin may also be what another sentence of the original became. That sentence
        // would go with it, and no rule sees plain words go.
        if reading.standsForAnother(at, than: finding.sentence, in: source) { continue }
        // The twin's own place, not the first place its words occur.
        let candidate = (text as NSString).replacingCharacters(in: reading.ranges[at], with: finding.sentence)
        let next = Reading(candidate, options: options, read: &read)
        let after = findings(source, next, options: options)
        // A repair counts only when it leaves less missing and nothing new missing.
        // A repair refused now is tried again after another one: what stood in its way may be back.
        guard improves(after, on: found) else { continue }
        text = candidate
        reading = next
        found = after
        restored += 1
        continue repairing
      }
      break
    }
    return GuardResult(text: text, losses: found.map(\.loss), restoredSentences: restored)
  }

  // MARK: - Findings

  /// A loss with what a repair needs. The hub shows these as chips with a Restore tap.
  struct Finding: Equatable {
    let loss: GuardLoss
    /// The negation family, nil for a literal or `shortened`.
    let family: String?
    /// How many are missing. Above 1 only for a negation or a number said more than once.
    let missing: Int
    /// The original sentence to put back. Empty when no sentence carries the loss.
    let sentence: String
    /// The rewrite sentence it became. Nil when none is close enough, or when the closest
    /// one did not lose anything and putting the sentence back there would change nothing.
    let twin: String?
    /// Which of the rewrite's sentences the twin is, counted from 0.
    let at: Int?
  }

  /// What a rewrite lost, before any repair.
  static func findings(original: String, rewrite: String, options: GuardOptions = .rewrite) -> [Finding] {
    var read: [String: Sentence] = [:]
    return findings(Source(original), Reading(rewrite, options: options, read: &read), options: options)
  }

  /// A number as written and as compared.
  struct Number: Equatable {
    /// Without the letters glued to it: "15" for "15th".
    let what: String
    /// "1500" for "1,500", "12.5" for "12,5". A percent sign stays on the end.
    let key: String
  }

  /// The original, read once. A repair loop compares many candidate texts with it.
  private struct Source {
    let text: String
    let sentences: [Sentence]
    /// Code spans and links.
    let spans: [GuardLoss]
    /// Each different number, in the order said.
    let numbers: [Number]
    /// How often each number is said, by key.
    let need: [String: Int]
    /// The sentences that say each number, by key.
    let holders: [String: [Sentence]]
    let paths: [String]
    let ids: [(label: String, number: Int)]
    let negations: [(family: String, words: [String])]

    init(_ text: String) {
      self.text = text
      sentences = RewriteGuard.pieces(in: text).map { Sentence($0) }
      spans = RewriteGuard.spans(in: text)
      var numbers: [Number] = []
      var need: [String: Int] = [:]
      var holders: [String: [Sentence]] = [:]
      for sentence in sentences {
        for number in sentence.numbers {
          if need[number.key] == nil { numbers.append(number) }
          need[number.key, default: 0] += 1
        }
        for key in sentence.counts.keys { holders[key, default: []].append(sentence) }
      }
      self.numbers = numbers
      self.need = need
      self.holders = holders
      paths = RewriteGuard.paths(in: text)
      ids = RewriteGuard.ids(in: text)
      negations = RewriteGuard.negations(in: text)
    }
  }

  private struct Sentence {
    let text: String
    let lower: String
    let words: Set<String>
    /// Negation words by family, as written.
    let negations: [String: [String]]
    /// The numbers in the order said.
    let numbers: [Number]
    /// How often each number stands here, by key.
    let counts: [String: Int]
    /// Small numbers written as words ("three", "tri"), by the key of the digit.
    let spelled: [String: Int]
    /// Decision record numbers.
    let ids: [Int]

    init(_ text: String, numbered: Bool = false) {
      self.text = text
      lower = text.lowercased()
      let list = RewriteGuard.strings(RewriteGuard.wordRun, in: RewriteGuard.plainQuotes(text).lowercased())
      words = Set(list)
      negations = Dictionary(uniqueKeysWithValues: RewriteGuard.negations(in: text).map { ($0.family, $0.words) })
      numbers = RewriteGuard.numbers(in: text, numbered: numbered).map(\.number)
      counts = numbers.reduce(into: [:]) { $0[$1.key, default: 0] += 1 }
      spelled = list.reduce(into: [:]) { if let key = RewriteGuard.numberWords[$1] { $0[key, default: 0] += 1 } }
      ids = RewriteGuard.ids(in: text).map(\.number)
    }

    init(_ piece: Piece) {
      self.init(piece.text, numbered: piece.numbered)
    }

    func count(_ family: String) -> Int { negations[family]?.count ?? 0 }

    /// How often a number stands here. A digit also counts as its word, and a plain number
    /// also with a percent sign after it.
    func held(_ key: String) -> Int {
      if key.hasSuffix("%") { return counts[key] ?? 0 }
      return (counts[key] ?? 0) + (spelled[key] ?? 0) + (counts[key + "%"] ?? 0)
    }

    /// Whether this sentence holds a number more often than another one does.
    func holdsMore(than other: Sentence) -> Bool {
      counts.contains { $0.value > (other.counts[$0.key] ?? 0) }
    }

    /// The share of common words, counted against the shorter of the two.
    func share(with other: Sentence) -> Double {
      let (small, large) = words.count <= other.words.count ? (words, other.words) : (other.words, words)
      return Double(small.filter { large.contains($0) }.count) / Double(max(1, small.count))
    }
  }

  /// A rewrite (or a candidate text of the repair loop), read once.
  private final class Reading {
    let text: String
    let lower: String
    /// Every sentence, and where it stands in the text in UTF-16 units.
    let sentences: [Sentence]
    let ranges: [NSRange]
    /// The sentences that may be taken as what an original sentence became, as places in `sentences`.
    private let kept: [Int]
    private let candidates: Candidates
    /// Where each sentence first stands, by its text.
    private let places: [String: Int]
    private var twins: [String: Int?] = [:]
    /// The original sentences each rewrite sentence stands for, by place. Worked out on first use.
    private var owners: [Int: Set<String>]?
    /// How often each number stands in the whole text, by key, and as a word.
    let counts: [String: Int]
    private let spelled: [String: Int]

    init(_ text: String, options: GuardOptions, read: inout [String: Sentence]) {
      self.text = text
      lower = text.lowercased()
      var sentences: [Sentence] = []
      var ranges: [NSRange] = []
      var kept: [Int] = []
      var places: [String: Int] = [:]
      var counts: [String: Int] = [:]
      var spelled: [String: Int] = [:]
      for piece in RewriteGuard.pieces(in: text) {
        let name = (piece.numbered ? "\n" : "") + piece.text
        let sentence = read[name] ?? Sentence(piece)
        read[name] = sentence
        // A heading a regrouped text added ("Streak:") shares its one word with many sentences
        // and would pass for any of them: it is never taken as what a sentence became.
        if !(options.mergesRepeats && RewriteGuard.matches(RewriteGuard.heading, piece.text)) { kept.append(sentences.count) }
        if places[piece.text] == nil { places[piece.text] = sentences.count }
        for (key, count) in sentence.counts { counts[key, default: 0] += count }
        for (key, count) in sentence.spelled { spelled[key, default: 0] += count }
        sentences.append(sentence)
        ranges.append(piece.range)
      }
      self.sentences = sentences
      self.ranges = ranges
      self.kept = kept
      self.places = places
      self.counts = counts
      self.spelled = spelled
      candidates = Candidates(kept.map { sentences[$0] })
    }

    /// Which rewrite sentence an original one became. A sentence kept word for word is its
    /// own twin. Otherwise the closest one, if it is close enough.
    func twinPlace(of sentence: Sentence) -> Int? {
      if let known = twins[sentence.text] { return known }
      let found = places[sentence.text] ?? candidates.closest(to: sentence).map { kept[$0] }
      twins[sentence.text] = .some(found)
      return found
    }

    func twin(of sentence: Sentence) -> Sentence? {
      twinPlace(of: sentence).map { sentences[$0] }
    }

    private func owners(in source: Source) -> [Int: Set<String>] {
      if let owners { return owners }
      var found: [Int: Set<String>] = [:]
      for sentence in source.sentences {
        if let place = twinPlace(of: sentence) { found[place, default: []].insert(sentence.text) }
      }
      owners = found
      return found
    }

    /// Whether a rewrite sentence is what another sentence of the original became.
    func standsForAnother(_ place: Int, than sentence: String, in source: Source) -> Bool {
      owners(in: source)[place]?.contains { $0 != sentence } ?? false
    }

    /// How much of something a sentence's twin holds. A long spoken sentence gets split, so
    /// the other pieces count too: sentences close to the original one that are not what
    /// another sentence became. A "not" added to another sentence's twin is not a piece.
    func held(for sentence: Sentence, twin place: Int, needed: Int, in source: Source, count: (Sentence) -> Int) -> Int {
      var held = count(sentences[place])
      if held >= needed { return held }
      let owners = owners(in: source)
      for other in kept where held < needed && owners[other] == nil {
        let piece = sentences[other]
        if count(piece) > 0, sentence.share(with: piece) >= RewriteGuard.twinFloor { held += count(piece) }
      }
      return held
    }

    /// How often a number stands in the whole text. A digit also counts as its word. A plain
    /// number also counts with a percent sign, as far as no percentage of the original needs it.
    func held(_ key: String, in source: Source) -> Int {
      if key.hasSuffix("%") { return counts[key] ?? 0 }
      let spare = max(0, (counts[key + "%"] ?? 0) - (source.need[key + "%"] ?? 0))
      return (counts[key] ?? 0) + (spelled[key] ?? 0) + spare
    }

    /// Whether the text holds some number more often than the original does.
    func holdsMore(than source: Source) -> Bool {
      counts.contains { $0.value > (source.need[$0.key] ?? 0) }
    }
  }

  private static func findings(_ source: Source, _ reading: Reading, options: GuardOptions) -> [Finding] {
    var out: [Finding] = []
    func add(_ kind: GuardLossKind, _ what: String, missing: Int = 1, family: String? = nil, sentence: Sentence?, twin: Int?) {
      let twin = sentence == nil ? nil : twin
      out.append(
        Finding(loss: GuardLoss(kind: kind, what: what), family: family, missing: missing, sentence: sentence?.text ?? "", twin: twin.map { reading.sentences[$0].text }, at: twin)
      )
    }
    func named(_ what: String) -> Bool { out.contains { $0.loss.what == what } }

    // Code spans and links: gone when the rewrite does not hold them.
    for span in source.spans where !has(reading.lower, span.what.lowercased()) && !named(span.what) {
      let sentence = source.sentences.first { has($0.lower, span.what.lowercased()) }
      add(span.kind, span.what, sentence: sentence, twin: sentence.flatMap { reading.twinPlace(of: $0) })
    }

    // Numbers, each time they are said.
    var more: Bool?
    for number in source.numbers where !named(number.what) {
      let key = number.key
      let need = source.need[key] ?? 0
      let holders = source.holders[key] ?? []
      // In the whole text. Said twice and kept once is a repeat said once, and no loss. Kept
      // fewer times next to a number that was not there before is one number turned into another.
      var missing = max(0, need - reading.held(key, in: source))
      if missing > 0, missing < need {
        if more == nil { more = reading.holdsMore(than: source) }
        if more == false { missing = 0 }
      }
      // In one sentence: its twin holds the number fewer times and another number more often.
      // That is how two numbers that changed places show, where the whole text still has both.
      var short: [(sentence: Sentence, twin: Int, by: Int)] = []
      for holder in holders {
        guard let place = reading.twinPlace(of: holder), let count = holder.counts[key] else { continue }
        let twin = reading.sentences[place]
        if twin.held(key) >= count || !twin.holdsMore(than: holder) { continue }
        let held = reading.held(for: holder, twin: place, needed: count, in: source) { $0.held(key) }
        if held < count { short.append((holder, place, count - held)) }
      }
      missing = max(missing, short.reduce(0) { $0 + $1.by })
      if missing == 0 { continue }
      if let first = short.first {
        add(.number, number.what, missing: missing, sentence: first.sentence, twin: first.twin)
        continue
      }
      // The sentence to put back is one whose twin lost the number, if there is one.
      let lost = holders.first(where: { holder in reading.twin(of: holder).map { $0.held(key) < (holder.counts[key] ?? 0) } ?? false })
      let sentence = lost ?? holders.first(where: { reading.twinPlace(of: $0) == nil }) ?? holders.first
      add(.number, number.what, missing: missing, sentence: sentence, twin: lost.flatMap { reading.twinPlace(of: $0) })
    }

    // Two numbers of one sentence that changed places. A sentence kept word for word has none.
    for sentence in source.sentences where sentence.counts.count > 1 {
      guard let place = reading.twinPlace(of: sentence), reading.sentences[place].text != sentence.text else { continue }
      for (first, second) in swapped(in: sentence, reading.sentences[place], source: source, reading: reading) {
        for number in [first, second] where !named(number.what) { add(.number, number.what, sentence: sentence, twin: place) }
      }
    }

    var literals: [GuardLoss] = []
    for path in source.paths where !has(reading.lower, path.lowercased()) && !named(path) { literals.append(GuardLoss(kind: .path, what: path)) }
    let idsAfter = Set(reading.sentences.flatMap(\.ids))
    for id in source.ids where !idsAfter.contains(id.number) && !named(id.label) { literals.append(GuardLoss(kind: .id, what: id.label)) }
    for loss in literals {
      // A path inside a lost code span, or an id inside a lost path, is one loss, not two.
      let longer = out.map(\.loss) + literals
      if longer.contains(where: { $0.what.utf16.count > loss.what.utf16.count && has($0.what, loss.what) }) { continue }
      let sentence = source.sentences.first { sentence in
        if loss.kind == .id { return source.ids.contains { $0.label == loss.what && sentence.ids.contains($0.number) } }
        return has(sentence.lower, loss.what.lowercased())
      }
      add(loss.kind, loss.what, sentence: sentence, twin: sentence.flatMap { reading.twinPlace(of: $0) })
    }

    if options.checkNegations {
      for (family, words) in source.negations {
        let holders = source.sentences.filter { $0.count(family) > 0 }
        if options.mergesRepeats {
          // The sentences that lost it: those whose closest rewrite sentence has fewer, and
          // whose negation stands nowhere else before the same words.
          let short = holders.filter { sentence in
            if let twin = reading.twin(of: sentence), twin.count(family) >= sentence.count(family) { return false }
            return !negationsHold(sentence.text, family: family, in: reading.sentences)
          }
          guard let sentence = short.first else { continue }
          add(.negation, sentence.negations[family]?.first ?? words[0], missing: short.count, family: family, sentence: sentence, twin: reading.twinPlace(of: sentence))
          continue
        }
        // In one sentence: its twin, with the other pieces of a split, says it fewer times.
        // Counted apart from the whole text, where a "not" added elsewhere would make up for it.
        var short: [(sentence: Sentence, twin: Int, by: Int)] = []
        for holder in holders {
          guard let place = reading.twinPlace(of: holder) else { continue }
          let count = holder.count(family)
          if reading.sentences[place].count(family) >= count { continue }
          let held = reading.held(for: holder, twin: place, needed: count, in: source) { $0.count(family) }
          if held < count { short.append((holder, place, count - held)) }
        }
        let total = words.count - negationWords(in: reading.text, family: family).count
        let missing = max(total, short.reduce(0) { $0 + $1.by })
        if missing <= 0 { continue }
        let sentence = short.first?.sentence ?? holders.first(where: { reading.twinPlace(of: $0) == nil }) ?? holders.first
        add(.negation, sentence?.negations[family]?.first ?? words[0], missing: missing, family: family, sentence: sentence, twin: short.first?.twin)
      }
    }

    if options.checkShortened {
      // Lengths are UTF-16 units, as in the hub, so one text is measured the same in both.
      let length = trimmed(source.text).utf16.count
      if length >= lengthFloorMinCharacters, Double(trimmed(reading.text).utf16.count) / Double(length) < lengthFloor {
        add(.shortened, "", sentence: nil, twin: nil)
      }
    }
    return out
  }

  /// Whether a repair helped: fewer things missing, and nothing missing that was not before.
  private static func improves(_ next: [Finding], on found: [Finding]) -> Bool {
    for finding in next {
      // A negation is the same finding as long as it is the same family. The word may differ.
      let before = found.first { old in
        old.loss.kind == finding.loss.kind && old.family == finding.family && (finding.family != nil || old.loss.what == finding.loss.what)
      }
      guard let before, finding.missing <= before.missing else { return false }
    }
    let weight = { (list: [Finding]) in list.reduce(0) { $0 + $1.missing } }
    return weight(next) < weight(found)
  }

  // MARK: - Literals

  private static let codeSpan = regex(#"`[^`\n]{1,80}`"#)
  private static let linkToken = regex(#"(?<![A-Za-z0-9_])https?://[^\s)>\]]+"#, caseInsensitive: true)
  private static let anyAddress = regex(#"(?<![A-Za-z0-9_])[a-z]+://\S+"#, caseInsensitive: true)
  private static let trailingLinkMarks = regex(#"[.,;:]+\z"#)
  private static let trailingPathMarks = regex(#"[.,;:)]+\z"#)
  private static let fraction = regex(#"\A[0-9]+(?:[./][0-9]+)*\z"#)
  private static let fileExtensions = "ts|tsx|js|jsx|mjs|cjs|json|md|mdx|css|scss|html|sql|sqlite|swift|py|sh|ya?ml|toml|txt|env|lock|plist"
  private static let pathToken = regex(
    #"(?<![A-Za-z0-9_@/.:-])(?:\.{0,2}/)?(?:[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/)+[A-Za-z0-9_.-]*[A-Za-z0-9_-]"#
      + #"|(?<![A-Za-z0-9_@/.:-])[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:"# + fileExtensions + #")(?![A-Za-z0-9_])"#,
    caseInsensitive: true
  )
  private static let recordId = regex(#"(?<![A-Za-z0-9_])ADR[- ]?0*([0-9]{1,4})(?![A-Za-z0-9_])"#, caseInsensitive: true)

  /// Code spans and links that must survive the rewrite.
  private static func spans(in text: String) -> [GuardLoss] {
    var out: [GuardLoss] = []
    func add(_ kind: GuardLossKind, _ what: String) {
      if !what.isEmpty, !out.contains(where: { $0.what == what }) { out.append(GuardLoss(kind: kind, what: what)) }
    }
    for span in strings(codeSpan, in: text) {
      let inner = (span as NSString).substring(with: NSRange(location: 1, length: (span as NSString).length - 2))
      add(.code, trimmed(inner))
    }
    for address in strings(linkToken, in: text) { add(.link, replacing(trailingLinkMarks, in: address, with: "")) }
    return out
  }

  /// Path-like and file-name-like tokens in a text, without links.
  static func paths(in text: String) -> [String] {
    var out: [String] = []
    for found in strings(pathToken, in: replacing(anyAddress, in: text, with: " ")) {
      if let token = path(found), !out.contains(token) { out.append(token) }
    }
    return out
  }

  /// A path-like token as a path, or nil when it is none.
  private static func path(_ found: String) -> String? {
    let token = replacing(trailingPathMarks, in: found, with: "")
    // "and/or", "1/2" and "type/slug" are not files: a path needs a dot or two slashes.
    if !token.contains("."), token.filter({ $0 == "/" }).count < 2 { return nil }
    return matches(fraction, token) ? nil : token
  }

  private static func ids(in text: String) -> [(label: String, number: Int)] {
    var out: [(label: String, number: Int)] = []
    let whole = text as NSString
    for match in results(recordId, in: text) {
      guard let number = Int(whole.substring(with: match.range(at: 1))) else { continue }
      if !out.contains(where: { $0.number == number }) { out.append((whole.substring(with: match.range), number)) }
    }
    return out
  }

  // MARK: - Numbers

  /// Digits with their own dots, commas and colons. Letters may follow ("15th", "7pm",
  /// "20k") and may not come before: "h264" and "v2" are names, not amounts.
  private static let numberToken = regex(#"(?<![\p{L}\p{N}_.])(?<![0-9][,:])[0-9]+(?:[.,:][0-9]+)*%?"#)
  /// "1." or "2)" in front of a sentence, as it may number a list item.
  private static let listMarker = regex(#"\A([0-9]{1,2})[.)](?=[\s\x0B\uFEFF])"#)
  private static let anyDigit = regex("[0-9]")
  /// Groups of three digits after a comma, or after a dot the way Serbian writes thousands.
  private static let commaGroups = regex(#"\A([1-9][0-9]{0,2}(?:,[0-9]{3})+)(?:\.([0-9]+))?\z"#)
  private static let dotGroups = regex(#"\A([1-9][0-9]{0,2}(?:\.[0-9]{3})+)(?:,([0-9]+))?\z"#)
  private static let oneDecimalMark = regex(#"\A([0-9]+)[.,]([0-9]+)\z"#)
  private static let lettersOnly = regex(#"\A[\p{L}']+\z"#)

  /// Small numbers as words. A rewrite may spell a digit out ("3 rooms" as "three rooms"),
  /// and that keeps the number. Words of the original are not read as numbers.
  private static let numberWords: [String: String] = {
    let spelled: [(String, [String])] = [
      ("0", ["zero", "nula"]), ("1", ["one", "first", "jedan", "jedna", "jedno"]), ("2", ["two", "second", "dva", "dve", "dvije"]),
      ("3", ["three", "third", "tri"]), ("4", ["four", "fourth", "četiri", "cetiri"]), ("5", ["five", "fifth", "pet"]),
      ("6", ["six", "sixth", "šest", "sest"]), ("7", ["seven", "seventh", "sedam"]), ("8", ["eight", "eighth", "osam"]),
      ("9", ["nine", "ninth", "devet"]), ("10", ["ten", "tenth", "deset"]), ("11", ["eleven", "eleventh", "jedanaest"]),
      ("12", ["twelve", "twelfth", "dvanaest"]),
    ]
    var out: [String: String] = [:]
    for (key, words) in spelled {
      for word in words { out[word] = key }
    }
    return out
  }()

  /// A sentence without what is watched as another kind of literal: code spans, links, paths
  /// and ids. A number inside one of those is part of it. Both texts are read this way.
  private static func withoutOtherLiterals(_ text: String) -> String {
    let plain = replacing(anyAddress, in: replacing(codeSpan, in: text, with: " "), with: " ")
    let whole = plain as NSString
    var out = ""
    var start = 0
    for match in results(pathToken, in: plain) where path(whole.substring(with: match.range)) != nil {
      out += whole.substring(with: NSRange(location: start, length: match.range.location - start)) + " "
      start = match.range.location + match.range.length
    }
    return replacing(recordId, in: out + whole.substring(from: start), with: " ")
  }

  /// How many words on each side of a number count as standing next to it.
  private static let nearWords = 2

  /// The numbers of a sentence in the order said, with the words next to each.
  private static func numbers(in sentence: String, numbered: Bool) -> [(number: Number, near: Set<String>)] {
    if !matches(anyDigit, sentence) { return [] }
    let said = numbered ? replacing(listMarker, in: sentence, with: " ") : sentence
    let text = withoutOtherLiterals(plainQuotes(said).lowercased())
    let whole = text as NSString
    let found = results(numberToken, in: text).map(\.range)
    let words = results(wordRun, in: text).map(\.range).filter { matches(lettersOnly, whole.substring(with: $0)) }
    return found.map { range in
      let token = whole.substring(with: range)
      let before = words.filter { $0.location + $0.length <= range.location }.suffix(nearWords)
      let after = words.filter { $0.location >= range.location + range.length }.prefix(nearWords)
      return (Number(what: token, key: numberKey(token)), Set((before + after).map { whole.substring(with: $0) }))
    }
  }

  /// A number as it is compared. "1,500" and "1500" are one number, and so are "12,5" and
  /// "12.5": a mark before exactly three digits groups thousands, any other single mark is a
  /// decimal mark. So "1,5" is not "15" and "15,00" is not "1500". Times, dates and versions
  /// ("17:30", "15.5.2027") are compared as written.
  static func numberKey(_ token: String) -> String {
    let percent = token.hasSuffix("%") ? "%" : ""
    let body = percent.isEmpty ? token : String(token.dropLast())
    let whole = body as NSString
    for groups in [commaGroups, dotGroups] {
      guard let match = groups.firstMatch(in: body, range: NSRange(location: 0, length: whole.length)) else { continue }
      let units = whole.substring(with: match.range(at: 1)).filter(\.isNumber)
      let decimals = match.range(at: 2).location == NSNotFound ? "" : "." + whole.substring(with: match.range(at: 2))
      return units + decimals + percent
    }
    if let match = oneDecimalMark.firstMatch(in: body, range: NSRange(location: 0, length: whole.length)) {
      return whole.substring(with: match.range(at: 1)) + "." + whole.substring(with: match.range(at: 2)) + percent
    }
    return body + percent
  }

  /// Pairs of numbers that changed places between a sentence and its twin. A number has words
  /// that stand next to it and not next to the other ("deposit" for 200, "rent" for 950). When
  /// those words now stand next to the other number and no longer next to their own, the
  /// numbers were swapped. A sentence turned around with its words ("the rent is 950 and the
  /// deposit is 200") is not, and neither is one that lost a word between the numbers.
  private static func swapped(in sentence: Sentence, _ twin: Sentence, source: Source, reading: Reading) -> [(Number, Number)] {
    func once(_ list: [(number: Number, near: Set<String>)], _ counts: (String) -> Int) -> [(number: Number, near: Set<String>)] {
      list.filter { counts($0.number.key) == 1 }
    }
    // Only numbers said once in each text: there is no telling two 15s apart.
    let before = once(numbers(in: sentence.text, numbered: false)) { source.need[$0] ?? 0 }
    if before.count < 2 { return [] }
    let after = Dictionary(once(numbers(in: twin.text, numbered: false)) { reading.counts[$0] ?? 0 }.map { ($0.number.key, $0.near) }, uniquingKeysWith: { first, _ in first })
    var out: [(Number, Number)] = []
    for (index, first) in before.enumerated() {
      for second in before[(index + 1)...] {
        guard let nearFirst = after[first.number.key], let nearSecond = after[second.number.key] else { continue }
        // With no word of its own a number has nothing to be told apart by.
        func moved(_ own: Set<String>, from: Set<String>, to: Set<String>) -> Bool {
          !own.isEmpty && own.isSubset(of: to) && own.isDisjoint(with: from)
        }
        let firstMoved = moved(first.near.subtracting(second.near), from: nearFirst, to: nearSecond)
        if firstMoved || moved(second.near.subtracting(first.near), from: nearSecond, to: nearFirst) { out.append((first.number, second.number)) }
      }
    }
    return out
  }

  // MARK: - Sentences

  private static let lineBreaks = regex(#"\n+"#)
  private static let afterSentenceEnd = regex(#"(?<=[.!?…])[\s\x0B\uFEFF]+"#)
  /// "e.g." and a list number ("2.") end with a full stop and do not end a sentence.
  private static let abbreviation = regex(#"(?:(?<![A-Za-z0-9_])(?:e\.g|i\.e|etc|vs|approx|np[rR]?|tj|itd|sl)\.|(?:^|[\s\x0B\uFEFF])[0-9]{1,2}\.)\z"#)
  /// A short line ending in a colon.
  private static let heading = regex(#"\A(?:#+\s*)?(?:\S+\s+){0,3}\S+:\z"#)

  /// A sentence or line of a text and where it stands.
  private struct Piece {
    /// Without the whitespace around it. Parts joined over an abbreviation have one space between them.
    let text: String
    /// In UTF-16 units of the whole text.
    let range: NSRange
    /// It starts with the number of a list item ("2. Then stop."), which is not a number said.
    var numbered = false
  }

  /// Sentences and lines of a text, in order, without the whitespace between them.
  static func sentences(in text: String) -> [String] {
    pieces(in: text).map(\.text)
  }

  /// The number in front of a sentence, if it has one.
  private static func listNumber(_ sentence: String) -> Int? {
    guard let match = listMarker.firstMatch(in: sentence, range: NSRange(location: 0, length: (sentence as NSString).length)) else { return nil }
    return Int((sentence as NSString).substring(with: match.range(at: 1)))
  }

  private static func pieces(in text: String) -> [Piece] {
    let whole = text as NSString
    let inked = CharacterSet.whitespacesAndNewlines.inverted
    var out: [Piece] = []
    for line in parts(of: text, in: NSRange(location: 0, length: whole.length), by: lineBreaks) {
      var current = ""
      var start = line.location
      func close(at end: Int) {
        let sentence = trimmed(current)
        current = ""
        if sentence.isEmpty { return }
        let raw = whole.substring(with: NSRange(location: start, length: end - start)) as NSString
        let from = raw.rangeOfCharacter(from: inked)
        let to = raw.rangeOfCharacter(from: inked, options: .backwards)
        out.append(Piece(text: sentence, range: NSRange(location: start + from.location, length: to.location + to.length - from.location)))
      }
      for part in parts(of: text, in: line, by: afterSentenceEnd) {
        let piece = whole.substring(with: part)
        if current.isEmpty { start = part.location }
        current = current.isEmpty ? piece : current + " " + piece
        if matches(abbreviation, current) { continue }
        close(at: part.location + part.length)
      }
      close(at: line.location + line.length)
    }
    // The numbers in front of sentences number a list when they count like one: each is 1 or
    // one more than the one before. "15. marta" on its own is a date, and a number said.
    var last = 0
    let counted = out.compactMap { listNumber($0.text) }.allSatisfy { number in
      defer { last = number }
      return number == 1 || number == last + 1
    }
    if counted {
      for index in out.indices where listNumber(out[index].text) != nil { out[index].numbered = true }
    }
    return out
  }

  private static let wordRun = regex(#"[\p{L}\p{N}_']+"#)
  private static let digitsOnly = regex(#"\A[0-9]+\z"#)

  /// The rewrite sentence that shares the most words with an original one, if it shares enough.
  static func closestSentence(_ sentence: String, _ candidates: [String]) -> String? {
    Candidates(candidates.map { Sentence($0) }).closest(to: Sentence(sentence)).map { candidates[$0] }
  }

  /// The rewrite's sentences, with a list of which sentences hold each word. A long take has
  /// hundreds of sentences, and comparing every pair word by word is what made it slow.
  private struct Candidates {
    let sentences: [Sentence]
    private var holders: [String: [Int]] = [:]

    init(_ sentences: [Sentence]) {
      self.sentences = sentences
      for (index, sentence) in sentences.enumerated() {
        for word in sentence.words { holders[word, default: []].append(index) }
      }
    }

    /// The place of the first sentence with the highest share of common words, counted
    /// against the shorter of the two. Nil under the twin floor. Of two equally close ones the
    /// one with more common words that are not numbers wins: a changed number must not send a
    /// sentence to the twin of its neighbour.
    func closest(to sentence: Sentence) -> Int? {
      if sentence.words.isEmpty { return nil }
      var shared = [Int](repeating: 0, count: sentences.count)
      var spoken = [Int](repeating: 0, count: sentences.count)
      for word in sentence.words {
        let isWord = !RewriteGuard.matches(RewriteGuard.digitsOnly, word)
        for index in holders[word] ?? [] {
          shared[index] += 1
          if isWord { spoken[index] += 1 }
        }
      }
      var best: Int?
      var bestScore = 0.0
      for (index, count) in shared.enumerated() where count > 0 {
        let score = Double(count) / Double(max(1, min(sentence.words.count, sentences[index].words.count)))
        if score > bestScore || (score == bestScore && spoken[index] > spoken[best ?? index]) {
          bestScore = score
          best = index
        }
      }
      return bestScore >= twinFloor ? best : nil
    }
  }

  // MARK: - Negations

  private static let wordCharacter = #"[\p{L}\p{N}_]"#

  /// A whole word, not a piece of one: "not" but never the start of "notable".
  private static func word(_ alternatives: String) -> String {
    "(?<!\(wordCharacter)|')(?:\(alternatives))(?!\(wordCharacter)|['’]\(wordCharacter))"
  }

  /// "No" and "ne" on their own. "No, wait" and "ne, ne" are how a spoken correction starts,
  /// not a negation of the request, so one before a comma or a full stop does not count,
  /// and neither does "no actually" or "no wait," with the speaker stopping after it. "Ne
  /// mislim da" and "there is no wait at the clinic" go on, and count. So does an answer:
  /// a "No." right after a question mark.
  private static func interjection(_ alternatives: String) -> String {
    let gap = #"[\s\x0B\uFEFF]*"#
    let stop = #"(?:[,.!?;:…-]|\z)"#
    let always = "(?:actually|sorry|i mean|no|ne|не)(?!\(wordCharacter))"
    let whenLast = "(?:wait|čekaj|cekaj|чекај|mislim|мислим)\(gap)\(stop)"
    let correction = "(?!\(gap)(?:\(stop)|\(always)|\(whenLast)))"
    return word(alternatives) + correction + #"|(?<=\?[\s\x0B\uFEFF]{1,3})"# + word(alternatives)
  }

  /// Negation words by family. Forms that mean the same count together, so "do not" becoming
  /// "don't" is not a loss, and neither is Serbian going from Cyrillic to Latin.
  private static let families: [(id: String, pattern: NSRegularExpression)] = [
    ("not", word(#"not|cannot|\p{L}+n['’]t|(?:do|does|did|ca|wo|is|are|was|were|should|could|would|have|has|had|must)nt"#)),
    ("never", word("never")),
    ("no", interjection("no") + "|" + word("nobody|none|nothing|neither")),
    ("without", word("without")),
    ("unless", word("unless")),
    ("avoid", word("avoid(?:s|ed|ing)?")),
    ("stop", word("stop(?:s|ped|ping)?")),
    ("ne", interjection("ne|не")),
    (
      "nije",
      word(
        "nije|nisam|nisi|nismo|niste|nisu|ne[ćc]u|ne[ćc]e[šs]?|ne[ćc]emo|ne[ćc]ete|nemam|nema[šs]?|nemamo|nemate|nemaju"
          + "|није|нисам|ниси|нисмо|нисте|нису|нећу|нећеш?|нећемо|нећете|немам|немаш?|немамо|немате|немају"
      )
    ),
    ("nikad", word("nikada?|никада?")),
    ("nemoj", word("nemoj(?:te|mo)?|немој(?:те|мо)?")),
    ("bez", word("bez|без")),
  ].map { ($0.0, regex($0.1, caseInsensitive: true)) }

  private static let curlyQuotes = regex("[‘’ʼ]")
  /// "don't, don't log it" is one negation said twice in a row: a stutter, not two requests.
  private static let stutter = regex(
    "(?<!\(wordCharacter)|')(\(wordCharacter)+(?:'\(wordCharacter)+)?)(?:[\\s\\x0B\\uFEFF,…-]+\\1(?!\(wordCharacter)|'))+",
    caseInsensitive: true
  )
  private static let longWord = regex(#"[\p{L}\p{N}_']{3,}"#)

  private static func plainQuotes(_ text: String) -> String {
    replacing(curlyQuotes, in: text, with: "'")
  }

  private static func withoutStutter(_ text: String) -> String {
    replacing(stutter, in: plainQuotes(text), with: "$1")
  }

  /// The negation words of each family found in a text, as written, in family order.
  static func negations(in text: String) -> [(family: String, words: [String])] {
    let said = withoutStutter(text)
    var out: [(family: String, words: [String])] = []
    for family in families {
      let words = strings(family.pattern, in: said)
      if !words.isEmpty { out.append((family.id, words)) }
    }
    return out
  }

  private static func negationWords(in text: String, family: String) -> [String] {
    guard let pattern = families.first(where: { $0.id == family })?.pattern else { return [] }
    return strings(pattern, in: withoutStutter(text))
  }

  /// Every negation of a sentence still stands before the same words somewhere in the rewrite.
  /// A long spoken sentence gets split, and a short piece can then pass for the whole. The
  /// piece that carries the "without" is the one that counts.
  private static func negationsHold(_ sentence: String, family: String, in candidates: [Sentence]) -> Bool {
    guard let pattern = families.first(where: { $0.id == family })?.pattern else { return true }
    let said = withoutStutter(sentence)
    let whole = said as NSString
    let carriers = candidates.filter { $0.count(family) > 0 }
    return results(pattern, in: said).allSatisfy { match in
      let rest = strings(longWord, in: whole.substring(from: match.range.location + match.range.length).lowercased())
      var governed: [String] = []
      for word in rest where governed.count < 4 && !governed.contains(word) { governed.append(word) }
      return governed.count >= 2
        && carriers.contains { carrier in Double(governed.filter { carrier.words.contains($0) }.count) / Double(governed.count) >= 0.75 }
    }
  }

  // MARK: - Text helpers

  /// The patterns are fixed text, so one that does not compile is a typo the first test finds.
  private static func regex(_ pattern: String, caseInsensitive: Bool = false) -> NSRegularExpression {
    try! NSRegularExpression(pattern: pattern, options: caseInsensitive ? [.caseInsensitive] : [])
  }

  private static func results(_ pattern: NSRegularExpression, in text: String) -> [NSTextCheckingResult] {
    pattern.matches(in: text, range: NSRange(location: 0, length: (text as NSString).length))
  }

  private static func strings(_ pattern: NSRegularExpression, in text: String) -> [String] {
    let whole = text as NSString
    return results(pattern, in: text).map { whole.substring(with: $0.range) }
  }

  private static func matches(_ pattern: NSRegularExpression, _ text: String) -> Bool {
    pattern.firstMatch(in: text, range: NSRange(location: 0, length: (text as NSString).length)) != nil
  }

  private static func replacing(_ pattern: NSRegularExpression, in text: String, with template: String) -> String {
    pattern.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: (text as NSString).length), withTemplate: template)
  }

  /// The parts of a stretch of text between the matches of a pattern, as ranges.
  private static func parts(of text: String, in range: NSRange, by pattern: NSRegularExpression) -> [NSRange] {
    var out: [NSRange] = []
    var start = range.location
    for match in pattern.matches(in: text, range: range) where match.range.length > 0 {
      out.append(NSRange(location: start, length: match.range.location - start))
      start = match.range.location + match.range.length
    }
    out.append(NSRange(location: start, length: range.location + range.length - start))
    return out
  }

  /// Whether one text holds another, unit for unit. Nothing is folded: "é" typed as one
  /// character and as two are different texts here, as they are in the hub.
  private static func has(_ text: String, _ part: String) -> Bool {
    part.isEmpty || (text as NSString).range(of: part, options: .literal).location != NSNotFound
  }

  private static func trimmed(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
