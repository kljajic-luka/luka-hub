import Foundation

/// One thing asked of Sotto inside a take: "make this tighter".
public struct Direction: Equatable {
  /// What was asked, without the name and without the closing full stop.
  public let said: String

  public init(said: String) {
    self.said = said
  }

  /// A look-up or research: the run gets web search and reading. Everything else runs with no
  /// tools at all.
  public var needsWeb: Bool { Directions.needsWeb(said) }

  /// How the block this direction adds is marked where it lands: "Research" or "Look up".
  public var webKind: String { Directions.isResearch(said) ? "Research" : "Look up" }
}

/// A take, split by code into what Luka said and what he asked for.
public struct TakeSplit: Equatable {
  /// His words, with the directions taken out.
  public let text: String
  public let directions: [Direction]
  public var screen: ScreenContext?

  /// A plain take: nothing was asked, so nothing leaves the Mac.
  public var isPlain: Bool { directions.isEmpty }

  public init(text: String, directions: [Direction]) {
    self.text = text
    self.directions = directions
  }
}

/// Finds directions in a take (ADR 0083 decision 5, the plan's "The name").
///
/// A direction is a sentence that starts with the name. The name inside a sentence is text.
/// Code decides this, never the engine: the engine gets the split and cannot move the line.
public enum Directions {
  public static let name = "Sotto"
  /// The name he says (ADR 0088). The app stays Sotto, but the speech model writes that word in
  /// too many ways, and one of them is "So to". An everyday word comes back as itself. "Sotto"
  /// still counts, on every device.
  public static let spokenName = "Atlas"

  /// What a direction opens with when the speech model wrote no comma after the name, which is
  /// what it usually does. Only these make "Sotto ..." a direction: a sentence that merely
  /// starts with the name ("Sotto never presses Return.", "Sotto works well today.") is Luka
  /// talking about Sotto, and sending that to a cloud engine is the worst thing a split can do.
  /// A direction this list misses lands as plain text, where he sees it at once.
  static let asks: Set<String> = [
    "make", "turn", "put", "write", "rewrite", "reword", "rephrase", "fix", "correct", "clean", "tidy", "polish", "shorten", "tighten", "trim", "cut",
    "condense", "summarize", "summarise", "expand", "elaborate", "extend", "translate", "convert", "change", "format", "reformat", "structure",
    "organize", "organise", "list", "number", "bullet", "add", "remove", "delete", "drop", "replace", "swap", "keep", "leave", "compare", "check",
    "verify", "confirm", "research", "search", "look", "find", "google", "cite", "back", "explain", "describe", "define", "draft", "compose",
    "reply", "respond", "answer", "tell", "give", "show", "suggest", "propose", "improve", "simplify", "soften", "sharpen", "say", "use", "try",
    "help", "calculate", "count", "sort", "order", "group", "merge", "split", "join", "capitalize", "quote", "create", "generate", "finish",
    "continue", "complete", "please"
  ]
  /// A direction that opens with one of these asks a question, and a question to Sotto is a
  /// look-up ("Sotto, what does Wispr Flow cost?").
  static let asking: Set<String> = ["what", "what's", "whats", "who", "who's", "whos", "whom", "whose", "when", "where", "where's", "which", "why", "how"]
  /// "Sotto is small" is about Sotto. "Sotto is this too long?" is to Sotto: the word after
  /// one of these has to be the one a question to somebody goes on with.
  static let helping: Set<String> = [
    "is", "isn't", "isnt", "was", "wasn't", "wasnt", "are", "aren't", "arent", "were", "has", "hasn't", "hasnt", "have", "had", "does", "doesn't",
    "doesnt", "do", "did", "didn't", "didnt", "will", "won't", "wont", "would", "should", "shouldn't", "shouldnt", "could", "can", "can't", "cant",
    "cannot", "might", "must", "may", "shall", "needs", "need", "gets", "got"
  ]
  static let addressed: Set<String> = ["you", "this", "that", "it", "i", "we", "these", "those", "there"]
  /// After a written comma, these still read on about Sotto: "Sotto, the app I mean, is small."
  static let aside: Set<String> = ["the", "which", "who", "whose", "as"]

  /// Whether the words after the name ask Sotto for something. `spoken` says a comma or colon
  /// was written after the name, which the speech model does only when it heard a pause.
  /// `question` says the sentence ends with a question mark: "Atlas has that feature already." is
  /// about Atlas, "Atlas is this too long?" is to it.
  static func asksForSomething(_ words: [String], spoken: Bool, question: Bool) -> Bool {
    guard let first = words.first else { return false }
    let second = words.count > 1 ? words[1] : ""
    if helping.contains(first) { return addressed.contains(second) && (spoken || question || second == "you") }
    if spoken { return !aside.contains(first) }
    if asking.contains(first) { return true }
    // "Sotto research needs a fix.", "Sotto check is failing.": the word is a noun here.
    return asks.contains(first) && !helping.contains(second)
  }

  /// "Sotto, check the notes" said without a pause comes back as "Sotto checked the notes" (the
  /// hearing test of 2026-12-23: five of ten directions). So the past form of an ask, right after
  /// the name, is the ask. Luka's choice, with its cost: a sentence that really tells what Sotto
  /// did ("Sotto checked the notes") opens a card too, and Esc in the undo window keeps it here.
  /// The other form ("Sotto checks", "Sotto uses") stays text: the model does not write it for
  /// an ask, and it is how one talks about Sotto.
  static func plainForm(_ word: String) -> String? {
    guard word.hasSuffix("ed") else { return nil }
    let stem = String(word.dropLast(2))
    var forms = [stem, stem + "e"]
    if stem.hasSuffix("i") { forms.append(stem.dropLast() + "y") }
    if let last = stem.last, stem.dropLast().last == last { forms.append(String(stem.dropLast())) }
    return forms.first(where: asks.contains)
  }

  /// The mascot. A speech model that writes the name this way cannot tell the two apart, so
  /// no file can make it a spelling of the name.
  static let mascot = "soot"

  /// How many single-letter changes turn one word into the other.
  static func distance(_ a: String, _ b: String) -> Int {
    let a = Array(a), b = Array(b)
    var row = Array(0...b.count)
    for i in 0..<a.count {
      var previous = row[0]
      row[0] = i + 1
      for j in 0..<b.count {
        let keep = row[j + 1]
        row[j + 1] = min(row[j + 1] + 1, row[j] + 1, previous + (a[i] == b[j] ? 0 : 1))
        previous = keep
      }
    }
    return row[b.count]
  }

  /// Verbs that ask for the web: with one of these, the direction is a look-up or research.
  static let webVerbs: Set<String> = ["research", "search", "google", "lookup", "cite"]
  /// Words that point at the web, but also name ordinary things ("the latest build", "open
  /// source"). They count only when the ask does not shape the text.
  static let webWords: Set<String> = ["source", "sources", "citation", "citations", "online", "latest", "newest"]
  /// "Web" and "internet" alone name teams and lists ("the web team", "add Web3"), so they
  /// count only in a phrase that goes there.
  static let webPhrases = [
    "look up", "look it up", "look this up", "look that up", "look into", "find out", "check what", "check what's", "check whats", "check if",
    "check whether", "check how", "check when", "check who", "fact check", "back this up", "back it up", "back that up", "on the web",
    "from the web", "the web for", "the web says", "check the web", "on the internet", "from the internet", "the internet for", "check the internet"
  ]
  /// An ask that begins with one of these changes his text. What it names along the way ("for
  /// the web team", "like the latest notes", "say we'll look into it") is the subject, not an
  /// ask to go and look.
  static let shaping: Set<String> = [
    "make", "turn", "put", "write", "rewrite", "reword", "rephrase", "fix", "correct", "clean", "tidy", "polish", "shorten", "tighten", "trim", "cut",
    "condense", "summarize", "summarise", "expand", "elaborate", "extend", "translate", "convert", "change", "format", "reformat", "structure",
    "organize", "organise", "list", "number", "bullet", "remove", "delete", "drop", "replace", "swap", "keep", "leave", "say", "bring", "draft", "compose",
    "improve", "simplify", "soften", "sharpen", "capitalize", "sort", "order", "group", "merge", "split", "join", "finish", "continue", "complete",
    "mention", "tell", "reply", "respond", "use", "quote"
  ]
  /// These change his text too, by putting something into it. What goes in may have to be
  /// found first ("add sources", "add the current price"), so they do not rule the web out.
  static let adding: Set<String> = ["add", "include", "insert", "append"]
  /// "A prompt for Codex to research the crash" is a text to write. The agent does the research.
  static let promptPhrases = ["a prompt", "prompt for", "prompt to"]
  /// Words a direction may open with before it gets to its verb.
  static let openers: Set<String> = ["please", "can", "could", "would", "will", "you", "just", "now", "also", "kindly", "go", "let's", "lets"]
  /// After a question word these make a suggestion about the text, not a question to answer:
  /// "how about a list", "what if this was shorter", "why not make it tighter".
  static let suggesting: Set<String> = ["about", "if", "not", "don't", "dont"]
  /// After a question word these talk about his own text: "where I said Friday make it Monday".
  static let ownText: Set<String> = ["i", "we", "i've", "ive", "i'm", "im"]
  /// Words between two asks: "make this tighter and look up the price".
  static let joiners: Set<String> = ["and", "then", "plus", "also"]

  private static func words(of said: String) -> [String] {
    said.lowercased().replacingOccurrences(of: "’", with: "'").split(whereSeparator: { !$0.isLetter && $0 != "'" }).map(String.init)
  }

  private static func holds(_ words: [String], anyOf phrases: [String]) -> Bool {
    let spaced = " " + words.joined(separator: " ") + " "
    return phrases.contains { spaced.contains(" \($0) ") }
  }

  /// The asks of one direction. "Make this tighter and look up the price" asks twice, and so
  /// does "fix this, cite sources". A part with no verb of its own belongs to the ask before
  /// it: "rewrite this for the design and web teams" asks once.
  static func asks(in said: String) -> [[String]] {
    var out: [[String]] = []
    for piece in said.split(whereSeparator: { $0 == "," || $0 == ";" }) {
      for part in words(of: String(piece)).split(whereSeparator: joiners.contains) {
        let words = Array(part.drop(while: openers.contains))
        guard let first = words.first else { continue }
        let spaced = words.joined(separator: " ") + " "
        let opens = asks.contains(first) || asking.contains(first) || webVerbs.contains(first) || webPhrases.contains { spaced.hasPrefix($0 + " ") }
        if out.isEmpty || opens { out.append(words) } else { out[out.count - 1] += words }
      }
    }
    return out
  }

  /// Whether one ask changes his text: it begins with a shaping verb, or it asks for a prompt.
  /// "Tell me" asks Sotto for something; "tell them" is a sentence to write.
  private static func shapes(_ ask: [String]) -> Bool {
    guard let first = ask.first else { return false }
    if first == "tell", ask.count > 1, ask[1] == "me" { return false }
    return shaping.contains(first) || (!asking.contains(first) && holds(ask, anyOf: promptPhrases))
  }

  /// Whether a direction changes his text in at least one of its asks, by shaping it or by
  /// putting something into it. The deck keeps the text of such a direction whatever else
  /// came back for it.
  public static func shapes(_ said: String) -> Bool {
    asks(in: said).contains { shapes($0) || adding.contains($0[0]) }
  }

  /// Whether a direction needs the web, from its own words. Code decides this, not the engine,
  /// because it decides which tools the run is started with. A direction this rule misses
  /// still works: the engine says it needs the web and the deck runs the take once more.
  public static func needsWeb(_ said: String) -> Bool {
    for ask in asks(in: said) {
      // A prompt is a text to write, and so is everything that follows inside it.
      if !asking.contains(ask[0]), holds(ask, anyOf: promptPhrases) { return false }
      if asksForTheWeb(ask) { return true }
    }
    return false
  }

  private static func asksForTheWeb(_ ask: [String]) -> Bool {
    var words = ask
    guard let first = words.first else { return false }
    if asking.contains(first) {
      let next = words.count > 1 ? words[1] : ""
      if ownText.contains(next) { return false }
      guard suggesting.contains(next) else { return true }
      words = Array(words.dropFirst(2).drop(while: openers.contains))
    }
    guard !words.isEmpty, !shapes(words) else { return false }
    if holds(words, anyOf: webPhrases) { return true }
    return !webVerbs.isDisjoint(with: words) || !webWords.isDisjoint(with: words)
  }

  static func isResearch(_ said: String) -> Bool {
    let words = words(of: said)
    return words.contains("research") || words.contains("sources") || holds(words, anyOf: ["back this", "back it up", "back that up"])
  }

  /// The spellings code accepts for the name: both names themselves and the one-word spellings the
  /// hearing test measured on this Mac. A spelling of two words is dropped, so "so to" can
  /// never be accepted, whatever a settings file says. So is the mascot's name, and so is any
  /// word that is not a near miss of the name: a file that lists "also" or "the" changes nothing.
  public static func accepted(_ measured: [String] = []) -> [String] {
    var out: [String] = []
    for spelling in [spokenName, name] + measured {
      let word = spelling.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      guard word.count >= 3, word.unicodeScalars.allSatisfy({ $0.value >= 97 && $0.value <= 122 }), !out.contains(word) else { continue }
      // Only "Sotto" has near misses. One letter away from "Atlas" stands "alas".
      guard word == spokenName.lowercased() || (word != mascot && distance(word, name.lowercased()) <= 2) else { continue }
      out.append(word)
    }
    return out
  }

  public static func split(_ transcript: String, spellings: [String] = [name]) -> TakeSplit {
    let names = Set(accepted(spellings))
    var text = ""
    var directions: [Direction] = []
    for piece in sentences(transcript) {
      if let said = direction(in: piece.sentence, names: names) {
        directions.append(Direction(said: said))
        continue
      }
      if !text.isEmpty { text += piece.afterBreak ? "\n" : " " }
      text += piece.sentence
    }
    return TakeSplit(text: text, directions: directions)
  }

  /// A text's sentences. A line break ends one too, since the speech model puts one between
  /// segments. `afterBreak` says the sentence started a new line.
  static func sentences(_ text: String) -> [(sentence: String, afterBreak: Bool)] {
    var out: [(String, Bool)] = []
    var current = ""
    var afterBreak = false
    var pendingBreak = false
    var endsSentence = false
    func close() {
      let trimmed = current.trimmingCharacters(in: .whitespaces)
      if !trimmed.isEmpty {
        out.append((trimmed, afterBreak))
        afterBreak = pendingBreak
        pendingBreak = false
      }
      current = ""
    }
    for character in text {
      if character.isNewline {
        if current.trimmingCharacters(in: .whitespaces).isEmpty {
          if out.isEmpty { continue }
          afterBreak = true
        } else {
          pendingBreak = true
          close()
        }
        endsSentence = false
        continue
      }
      if character.isWhitespace, endsSentence {
        // "vs. Sotto", "e.g. Sotto", "5 p.m. Sotto": the full stop belongs to the word.
        if endsWithAbbreviation(current) {
          current.append(character)
        } else {
          close()
        }
        endsSentence = false
        continue
      }
      current.append(character)
      if character == "." || character == "!" || character == "?" || character == "…" {
        endsSentence = true
      } else if !character.isWhitespace, !"\"'”’)]".contains(character) {
        // A closing quote or bracket after the full stop is still the end: He said "stop."
        endsSentence = false
      }
    }
    close()
    return out
  }

  static let abbreviations: Set<String> = ["e.g", "i.e", "etc", "vs", "approx", "mr", "mrs", "ms", "dr", "st", "no", "a.m", "p.m", "u.s", "u.k", "inc", "ltd", "fig", "cf", "ca", "jr", "sr", "prof"]

  private static func endsWithAbbreviation(_ current: String) -> Bool {
    guard current.hasSuffix("."), !current.hasSuffix("..") else { return false }
    let word = current.dropLast().split(whereSeparator: { $0.isWhitespace }).last.map { $0.lowercased() } ?? ""
    return abbreviations.contains(word.trimmingCharacters(in: CharacterSet(charactersIn: "(\"'“‘")))
  }

  /// What the sentence asks for when it starts with the name, or nil when it is text.
  static func direction(in sentence: String, names: Set<String>) -> String? {
    let start = sentence.drop { !$0.isLetter && !$0.isNumber }
    let word = start.prefix { $0.isLetter }
    guard names.contains(word.lowercased()) else { return nil }
    var rest = start.dropFirst(word.count)
    // "Sotto's card", "Sotto-like", "Sotto2": a longer word that only begins with the name.
    guard let next = rest.first, next == "," || next == ":" || next.isWhitespace else { return nil }
    let spoken = next == "," || next == ":"
    rest = rest.drop { $0 == "," || $0 == ":" || $0.isWhitespace }
    var words = rest.split(whereSeparator: { $0.isWhitespace }).prefix(2).map {
      $0.lowercased().replacingOccurrences(of: "’", with: "'").trimmingCharacters(in: CharacterSet(charactersIn: ",.!?;:\"“”"))
    }
    if let heard = words.first, let plain = plainForm(heard) {
      // What goes on is the ask as he said it, so the engine and the web rule read a direction.
      words[0] = plain
      rest = plain + rest.dropFirst(heard.count)
    }
    guard asksForSomething(Array(words), spoken: spoken, question: rest.contains("?")) else { return nil }
    var said = rest.trimmingCharacters(in: .whitespaces)
    while said.hasSuffix(".") { said.removeLast() }
    said = said.trimmingCharacters(in: .whitespaces)
    // The name alone asks for nothing.
    guard said.contains(where: { $0.isLetter || $0.isNumber }) else { return nil }
    return said
  }
}
