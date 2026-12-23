import Foundation

/// A text with every secret swapped for a placeholder, and the list that puts them back.
public struct MaskedText: Equatable, Sendable {
  /// The text that may go to an engine.
  public let text: String
  /// What each placeholder stands for, in order of first appearance: `secrets[n - 1]` belongs to
  /// placeholder `n`. This list never leaves this Mac.
  public let secrets: [String]

  public init(text: String, secrets: [String]) {
    self.text = text
    self.secrets = secrets
  }
}

/// The hub's secret masking (ADR 0061, `apps/server/src/tidy/mask.ts`), for text that goes to an
/// engine. A secret-shaped string is swapped for a placeholder before the call and put back
/// after it, so the engine never sees the value and cannot garble it either.
///
/// The patterns, their order and the rule that the first one to match a span wins are the
/// hub's. Change them in both places.
///
/// One rule is Sotto's own: a text the pattern engine gives up on is hidden from that point on,
/// as one secret. What no pattern has read does not leave this Mac.
public enum SecretsMask {
  static let tag = "SOTTO_SECRET"

  /// The placeholder for secret `n`, counted from 1.
  public static func placeholder(_ n: Int) -> String {
    "__\(tag)_\(n)__"
  }

  // MARK: Patterns

  /// One pattern. Not private, so that a test can plant a pattern the engine gives up on.
  struct Shape {
    let regex: NSRegularExpression
    /// Which capture group holds the value. 0 is the whole match.
    let group: Int
    /// The shortest value that counts, in UTF-16 units. The hub counts an emoji as two, and
    /// the pattern here cannot, so the pattern asks for less and this decides.
    let minUnits: Int
  }

  // The hub's patterns run in JavaScript, where \w, \d and \b know only ASCII and \s has its own
  // list. Foundation's would also count š or a Cyrillic letter as part of a word, and a secret
  // right after one would slip through. So each class is spelled out here.
  private static let word = "A-Za-z0-9_"
  private static let space = #"\t\n\x0B\f\r\p{Z}\x{FEFF}"#
  private static let wordStart = "(?<![\(word)])"
  private static let wordEnd = "(?![\(word)])"
  private static let wordEdge = "(?:(?<![\(word)])(?=[\(word)])|(?<=[\(word)])(?![\(word)]))"

  /// A word in any letter case, ASCII only. The case-insensitive flag would also let a Kelvin
  /// sign stand for a "k", which the hub does not.
  private static func anyCase(_ word: String) -> String {
    word.map { "[\($0.uppercased())\($0)]" }.joined()
  }

  /// `count` or more of a character class. Written as exactly `count` and then any number: for
  /// a counted "or more" the engine keeps one step per character, runs out on a run of a few
  /// hundred thousand, and then reports no match in the whole text.
  private static func atLeast(_ count: Int, _ characters: String) -> String {
    "\(characters){\(count)}\(characters)*"
  }

  /// Names that say the value next to them is a secret.
  private static let secretName: String = {
    let joint = #"[_\-]?"#
    let names = [
      anyCase("password"), anyCase("passwd"), anyCase("secret"), anyCase("token"),
      anyCase("api") + joint + anyCase("key"), anyCase("access") + joint + anyCase("key"),
      anyCase("private") + joint + anyCase("key"), anyCase("auth") + joint + anyCase("header"),
    ]
    return "(?:" + names.joined(separator: "|") + ")"
  }()

  /// Shapes that are a secret wherever they appear. The first one that matches a span wins.
  static let shapes: [Shape] = {
    func shape(_ pattern: String, group: Int = 0, minUnits: Int = 0) -> Shape {
      // A pattern that does not compile is a mistake in this file. The tests run every one.
      Shape(regex: try! NSRegularExpression(pattern: pattern), group: group, minUnits: minUnits)
    }
    let letterOrDigit = "[A-Za-z0-9]"
    let letterDigitOrDash = #"[A-Za-z0-9\-]"#
    let wordOnly = "[\(word)]"
    let wordOrDash = #"[A-Za-z0-9_\-]"#
    let hexDigit = "[A-Fa-f0-9]"
    let mixed = #"[A-Za-z0-9+/_\-]"#
    let bearer = #"[A-Za-z0-9._~+/=\-]"#
    let value = #"[^\#(space)"',;]"#
    let quoted = #"[^"'\#(space)]"#
    let name = #"[\#(word).\-]*\#(secretName)[\#(word).\-]*"#
    return [
      // A private key block. One that is cut off runs to the end of the text.
      shape(#"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|\z)"#),
      shape(#"\#(wordStart)sk-ant-\#(atLeast(20, wordOrDash))"#),
      shape(#"\#(wordStart)sk-(?:proj-|live-|test-)?\#(atLeast(20, wordOrDash))"#),
      shape(#"\#(wordStart)gh[pousr]_\#(atLeast(30, letterOrDigit))"#),
      shape(#"\#(wordStart)github_pat_\#(atLeast(40, wordOnly))"#),
      shape(#"\#(wordStart)AIza\#(atLeast(30, wordOrDash))"#),
      shape(#"\#(wordStart)xai-\#(atLeast(30, letterOrDigit))"#),
      shape(#"\#(wordStart)(?:AKIA|ASIA)[0-9A-Z]{16}\#(wordEnd)"#),
      shape(#"\#(wordStart)xox[abeoprs]-\#(atLeast(10, letterDigitOrDash))"#),
      shape(#"\#(wordStart)eyJ\#(atLeast(10, wordOrDash))\.\#(atLeast(10, wordOrDash))\.\#(atLeast(10, wordOrDash))"#),
      // The user:password part of an address.
      shape(#"\#(wordStart)[A-Za-z][A-Za-z0-9+.\-]*://([^\#(space)/:@]+:[^\#(space)/@]+)@"#, group: 1),
      shape(#"\#(wordStart)Bearer[\#(space)]+(\#(atLeast(20, bearer)))"#, group: 1),
      // KEY=value, and "key": "value" in JSON, where the name says it is a secret.
      shape(#"\#(wordEdge)\#(name)[\#(space)]*=[\#(space)]*["']?(\#(atLeast(3, value)))"#, group: 1, minUnits: 6),
      shape(#"["']\#(name)["'][\#(space)]*:[\#(space)]*["'](\#(atLeast(3, quoted)))["']"#, group: 1, minUnits: 6),
      // Long random strings: 32 or more hex characters, or 40 or more mixed letters and digits.
      shape(#"\#(wordStart)\#(atLeast(32, hexDigit))\#(wordEnd)"#),
      shape(#"\#(wordEdge)(?=\#(mixed)*[a-z])(?=\#(mixed)*[A-Z])(?=\#(mixed)*[0-9])\#(atLeast(40, mixed))={0,2}"#),
    ]
  }()

  /// A placeholder as an engine may write it back: it sometimes drops or doubles the underscores.
  private static let loose = try! NSRegularExpression(pattern: "_{0,3}\(tag)_([0-9]+)_{0,3}")
  /// The part of a placeholder that survives any underscore form.
  private static let named = try! NSRegularExpression(pattern: "\(tag)_([0-9]+)(?![0-9])")
  /// The same part, as the text itself may contain it before any masking.
  private static let typed = try! NSRegularExpression(pattern: "\(tag)_[0-9]+")

  // MARK: Masking

  /// Masks every secret-shaped string. The same value always gets the same placeholder.
  public static func mask(_ text: String) -> MaskedText {
    mask([text])[0]
  }

  /// Also masks the given literals: text that would break the call's own framing, such as the
  /// closing tag the prompt wraps the take in.
  public static func mask(_ text: String, protecting literals: [String]) -> MaskedText {
    mask([text], protecting: literals)[0]
  }

  /// One list of secrets for several texts, so the same value gets the same placeholder in each
  /// (a take and the direction spoken about it, say). Every result carries the whole list.
  public static func mask(_ texts: [String], protecting literals: [String] = []) -> [MaskedText] {
    mask(texts, protecting: literals, shapes: shapes)
  }

  /// The same with other patterns than the hub's, for the tests.
  static func mask(_ texts: [String], protecting literals: [String], shapes: [Shape]) -> [MaskedText] {
    var table = Table()
    let masked = texts.map { mask($0, into: &table, protecting: literals, shapes: shapes) }
    return masked.map { MaskedText(text: $0, secrets: table.secrets) }
  }

  /// One-way masking for text the engine only reads and never writes back.
  public static func hide(_ text: String) -> String {
    hide(text, shapes: shapes)
  }

  /// The same with other patterns than the hub's, for the tests.
  static func hide(_ text: String, shapes: [Shape]) -> String {
    let ns = text as NSString
    let spans = secretSpans(in: text, protecting: [], shapes: shapes)
    if spans.isEmpty { return text }
    var hidden = ""
    var cursor = 0
    for span in spans {
      hidden += ns.substring(with: NSRange(location: cursor, length: span.location - cursor)) + "[secret hidden]"
      cursor = NSMaxRange(span)
    }
    return hidden + ns.substring(from: cursor)
  }

  /// Secrets in order of first appearance. Keyed by UTF-16 units: Swift calls two spellings of
  /// "é" equal, and putting one back in place of the other would change the text.
  private struct Table {
    var secrets: [String] = []
    private var numbers: [[UInt16]: Int] = [:]

    mutating func number(for value: String) -> Int {
      let key = Array(value.utf16)
      if let known = numbers[key] { return known }
      secrets.append(value)
      numbers[key] = secrets.count
      return secrets.count
    }
  }

  /// The first match at or after `from`, and whether the engine gave up while it looked (it ran
  /// out of stack, say). `matches(in:)` would report that as a text with no match in it.
  private static func firstMatch(of regex: NSRegularExpression, in text: String, from: Int, length: Int) -> (match: NSTextCheckingResult?, gaveUp: Bool) {
    var match: NSTextCheckingResult?
    var gaveUp = false
    // Transparent bounds: the character before `from` still decides where a word starts.
    regex.enumerateMatches(in: text, options: [.reportCompletion, .withTransparentBounds], range: NSRange(location: from, length: length - from)) { result, flags, stop in
      if flags.contains(.internalError) { gaveUp = true }
      if let result {
        match = result
        stop.pointee = true
      }
    }
    return (match, gaveUp)
  }

  /// The spans the hub would mask, in text order and apart from each other. Ranges are UTF-16,
  /// as in the hub.
  private static func secretSpans(in text: String, protecting literals: [String], shapes: [Shape]) -> [NSRange] {
    let ns = text as NSString
    let length = ns.length
    var spans: [NSRange] = []
    /// Where the first pattern that gave up had got to. It has not read the text from there on.
    var unread: Int?
    func claim(_ range: NSRange) {
      guard range.location != NSNotFound, range.length > 0 else { return }
      if spans.contains(where: { NSIntersectionRange($0, range).length > 0 }) { return }
      spans.append(range)
    }
    for shape in shapes {
      var from = 0
      while from < length {
        let found = firstMatch(of: shape.regex, in: text, from: from, length: length)
        if found.gaveUp { unread = min(unread ?? from, from) }
        guard let match = found.match else { break }
        let value = match.range(at: shape.group)
        if value.length >= shape.minUnits {
          claim(value)
          from = max(NSMaxRange(match.range), match.range.location + 1)
        } else {
          // Too short in the hub's count. The hub's own pattern fails at this start and tries
          // the next character, so it still finds a pair that begins inside this one
          // ("password=token = ..."). Carrying on after the match would never look there.
          from = match.range.location + 1
        }
      }
    }
    for literal in literals where !literal.isEmpty {
      var from = 0
      while from < length {
        let found = ns.range(of: literal, options: .literal, range: NSRange(location: from, length: length - from))
        if found.location == NSNotFound { break }
        claim(found)
        from = NSMaxRange(found)
      }
    }
    if let unread {
      // Nothing unread may leave: the rest of the text counts as one secret, together with
      // any span that reaches into it.
      let start = min(unread, spans.filter { NSMaxRange($0) > unread }.map(\.location).min() ?? unread)
      spans.removeAll { NSMaxRange($0) > start }
      spans.append(NSRange(location: start, length: length - start))
    }
    return spans.sorted { $0.location < $1.location }
  }

  private static func mask(_ text: String, into table: inout Table, protecting literals: [String], shapes: [Shape]) -> String {
    let ns = text as NSString
    var spans = secretSpans(in: text, protecting: literals, shapes: shapes)
    // A placeholder name already in the text would be taken for one of ours on the way back.
    // The hub picks a longer name for that text. Here the name is fixed, so the typed one is
    // masked like a secret and comes back as typed.
    spans += typed.matches(in: text, range: NSRange(location: 0, length: ns.length)).map(\.range)
    // Putting back takes up to three underscores on each side of a placeholder. One that
    // belongs to the text ("my_" in front of a key) would go with them, so it joins the secret.
    let underscore = unichar(95)
    spans = spans.map { span in
      var start = span.location
      var end = NSMaxRange(span)
      while start > 0, ns.character(at: start - 1) == underscore { start -= 1 }
      while end < ns.length, ns.character(at: end) == underscore { end += 1 }
      return NSRange(location: start, length: end - start)
    }
    spans.sort { $0.location < $1.location }
    var merged: [NSRange] = []
    for span in spans {
      if let last = merged.last, span.location < NSMaxRange(last) {
        merged[merged.count - 1] = NSUnionRange(last, span)
      } else {
        merged.append(span)
      }
    }
    var masked = ""
    var cursor = 0
    for span in merged {
      let number = table.number(for: ns.substring(with: span))
      masked += ns.substring(with: NSRange(location: cursor, length: span.location - cursor)) + placeholder(number)
      cursor = NSMaxRange(span)
    }
    return masked + ns.substring(from: cursor)
  }

  // MARK: Putting back

  /// Puts the values back. An engine sometimes drops or doubles the underscores around a
  /// placeholder, so those forms are restored too. A number that was never handed out stays.
  public static func unmask(_ text: String, secrets: [String]) -> String {
    if secrets.isEmpty { return text }
    let ns = text as NSString
    var plain = ""
    var cursor = 0
    for match in loose.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
      guard let number = Int(ns.substring(with: match.range(at: 1))), number >= 1, number <= secrets.count else { continue }
      plain += ns.substring(with: NSRange(location: cursor, length: match.range.location - cursor)) + secrets[number - 1]
      cursor = NSMaxRange(match.range)
    }
    return plain + ns.substring(from: cursor)
  }

  /// The numbers from 1 to `count` whose placeholder the text no longer contains, in any
  /// underscore form. An engine that dropped one has dropped a secret from the answer.
  public static func missingPlaceholders(in text: String, count: Int) -> [Int] {
    guard count > 0 else { return [] }
    let ns = text as NSString
    var seen = Set<Int>()
    for match in named.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
      if let number = Int(ns.substring(with: match.range(at: 1))) { seen.insert(number) }
    }
    return (1...count).filter { !seen.contains($0) }
  }

  /// How many characters at the end of `text` could be the start of a placeholder that has not
  /// finished arriving. A stream holds them back, so half a placeholder is never shown.
  /// Counted in Swift characters: `text.dropLast(n)` is safe to show.
  public static func partialPlaceholderTail(_ text: String) -> Int {
    let chars = Array(text)
    let head = Array("__\(tag)_")
    func isDigit(_ character: Character) -> Bool { character.isASCII && character.isNumber }
    // A placeholder that has fully arrived ends in "__", which is not the start of another one.
    var settled = 0
    var at = 0
    while at + head.count < chars.count {
      var end = at + head.count
      if chars[at..<end].elementsEqual(head) {
        while end < chars.count, isDigit(chars[end]) { end += 1 }
        if end > at + head.count, end + 1 < chars.count, chars[end] == "_", chars[end + 1] == "_" {
          settled = end + 2
          at = settled
          continue
        }
      }
      at += 1
    }
    let from = max(settled, chars.count - (head.count + 12))
    for start in from..<chars.count {
      let tail = chars[start...]
      if tail.count <= head.count {
        if head.starts(with: tail) { return tail.count }
      } else if tail.starts(with: head) {
        var digits = tail.dropFirst(head.count)
        if digits.last == "_" { digits = digits.dropLast() }
        if !digits.isEmpty, digits.allSatisfy(isDigit) { return tail.count }
      }
    }
    return 0
  }
}
