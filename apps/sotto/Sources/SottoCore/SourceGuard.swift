import Foundation

/// What is left of a block, or of the result itself, after its links were checked.
public struct GuardedSources: Equatable, Sendable {
  public let text: String
  /// Different addresses that stayed.
  public let sources: Int
  /// Addresses that were taken out because the run never saw them.
  public let removed: Int

  public init(text: String, sources: Int, removed: Int) {
    self.text = text
    self.sources = sources
    self.removed = removed
  }
}

/// Sources are real (the plan, "Guards in code"): a link in a result must be a page the run
/// opened or a search result it received. Code removes any other link and counts it, so an
/// address a model wrote from memory never lands in Luka's text looking like a source.
public enum SourceGuard {
  /// - Parameters:
  ///   - seen: the addresses the run saw (`ClaudeStream.seenAddresses`).
  ///   - own: Luka's own words. A link he said himself is his, and stays.
  ///   - prose: false for a block, true for running prose (the result itself, his own words
  ///     rewritten). Prose is his text, so less is taken from it. No line goes as a whole
  ///     unless an address was all it held. A name without "http", "//" or "www." is a word
  ///     he said, not a link. Nothing is tidied: with nothing removed the text comes back as
  ///     it went in.
  public static func check(_ text: String, seen: [String], own: String = "", prose: Bool = false) -> GuardedSources {
    checked(text, seen: seen, own: own, prose: prose).0
  }

  /// The same, with the addresses that were taken out, each in one spelling. A card that
  /// checks its text and its blocks counts an address once, wherever it stood.
  public static func checked(_ text: String, seen: [String], own: String = "", prose: Bool = false) -> (GuardedSources, taken: Set<String>) {
    // A block may come with Windows line ends. Prose is his text and stays as it is.
    let text = prose ? text : text.replacingOccurrences(of: "\r\n", with: "\n")
    // What he said is his letter for letter, also an address the guard would let nobody
    // else write ("http://localhost:3000"). He dictates, so an address may stand in his
    // words spelled out: "example dot com slash pricing".
    let spoken = own.replacingOccurrences(of: #"\s+dot\s+"#, with: ".", options: [.regularExpression, .caseInsensitive])
      .replacingOccurrences(of: #"\s+slash\s+"#, with: "/", options: [.regularExpression, .caseInsensitive])
    let said = Set((found(in: own, names: .said) + found(in: spoken, names: .said)).map(\.written))
    let allowed = Set((seen + said).compactMap(key))
    // A page's address may be written with its escapes or without them ("%E2%80%93" or the
    // dash itself). That spelling helps to find where the address ends and allows nothing
    // by itself: "%26" written out is another page. The longest first, for `whole`.
    let known = (seen + seen.compactMap(\.removingPercentEncoding) + said).sorted { $0.count > $1.count }
    // The sites the run was on, and the ones he named.
    let sites = Set(allowed.map { String($0.prefix(while: { $0 != "/" && $0 != "?" })) })
    func judged(_ line: String, _ names: Names) -> [(at: Found, key: String?, ok: Bool)] {
      found(in: line, names: names, known: known).compactMap { found in
        var one = found
        var key = key(one.written)
        var ok = (key.map(allowed.contains) ?? false) || said.contains(one.written)
        // A page whose address ends in a full stop, "_" or "!" ("wiki/Apple_Inc.") loses that
        // end when the address is found. Put back, it may be the page the run saw.
        var end = one.range.upperBound
        var longer = one.written
        while !ok, end < line.endIndex, "._!".contains(line[end]), longer.count < one.written.count + 3 {
          longer.append(line[end])
          end = line.index(after: end)
          if let grown = Self.key(longer), allowed.contains(grown) {
            (one, key, ok) = (Found(range: one.range.lowerBound..<end, written: longer, name: one.name), grown, true)
          }
        }
        // "example.com" alone, when the run was on that site, names the site. It is not a
        // link to a page, so it is neither a source nor something to remove. With a path, a
        // query or a fragment it is a page, and the run has to have seen that page.
        if !ok, one.name, let key, sites.contains(key), !one.written.contains(where: "/?#".contains) { return nil }
        return (one, key, ok)
      }
    }

    var kept: Set<String> = []
    var removed: Set<String> = []
    var lines: [String] = []
    // The list under a "Sources" heading: where the heading stands, how many lines came
    // under it, how many stayed, and whether the list is one of bullets.
    var heading: Int?
    var listed = 0
    var stayed = 0
    var bullets = false
    func endList() {
      if let heading, listed > 0, stayed == 0 { lines.remove(at: heading) }
      heading = nil
    }
    for var line in text.components(separatedBy: "\n") {
      // A run of letters with no space that is longer than any address is not searched: the
      // search would take seconds. One that looks like an address goes, the rest stays.
      var held: [Substring] = []
      if line.utf16.count > longestAddress, !line.contains(placeholder) {
        let parts = line.split(separator: " ", omittingEmptySubsequences: false)
        if parts.contains(where: { $0.utf16.count > longestAddress }) {
          line = parts.compactMap { part -> String? in
            guard part.utf16.count > longestAddress else { return String(part) }
            if part.contains("://") || part.lowercased().hasPrefix("www.") {
              removed.insert(String(part.prefix(120)))
              return nil
            }
            held.append(part)
            return String(placeholder)
          }.joined(separator: " ")
        }
      }
      var inList = false
      if !prose, isSourcesHeading(line) {
        endList()
        (heading, listed, stayed) = (lines.count, 0, 0)
      } else if heading != nil {
        let blank = line.trimmingCharacters(in: .whitespaces).isEmpty
        if listed == 0 { bullets = isBullet(line) }
        if blank {
          // Bullets may stand apart. A plain list ends at the first empty line.
          if listed > 0, !bullets { endList() }
        } else if bullets, !isBullet(line) {
          endList()
        } else {
          inList = true
          listed += 1
        }
      }
      // Only a line that is nothing but a source may go as a whole: "Source: title · address",
      // or a line of the list under a "Sources" heading. A title with no address under it
      // would still read as a source. Any other line carries a finding and keeps its words.
      let source = inList || (!prose && startsWithSource(line))
      // On such a line a name of a site is the address, with a path behind it or not.
      let links = judged(line, prose ? .links : source ? .source : .common)
      for link in links {
        if link.ok { kept.insert(link.key ?? link.at.written) } else { removed.insert(link.key ?? link.at.written) }
      }
      let bad = links.filter { !$0.ok }.map(\.at)
      var left: String? = line
      if !bad.isEmpty {
        // A source line names its page last. With a few words more behind the address
        // ("says Pro is 15 dollars") it carries a finding, and only the link goes.
        let behind = links.last.map { line[$0.at.range.upperBound...].split(whereSeparator: { !$0.isLetter && !$0.isNumber }).count } ?? 0
        if source, bad.count == links.count, behind < 4 {
          left = nil
        } else {
          // A line that held nothing but the address, or a bullet and the address, has
          // nothing left to say.
          let cut = strip(bad, from: line)
          let rest = cut.trimmingCharacters(in: .whitespaces)
          let onlyANumber = rest.range(of: #"^\d+[.)]$"#, options: .regularExpression) != nil
          left = rest.contains(where: { $0.isLetter || $0.isNumber }) && !onlyANumber ? cut : nil
        }
      }
      guard var left else { continue }
      for token in held {
        guard let at = left.firstIndex(of: placeholder) else { break }
        left.replaceSubrange(at...at, with: token)
      }
      lines.append(left)
      if inList { stayed += 1 }
    }
    endList()
    return (GuardedSources(text: prose ? lines.joined(separator: "\n") : tidy(lines), sources: kept.count, removed: removed.count), removed)
  }

  // MARK: - Addresses

  /// No address is this long. A longer run of letters without a space is not searched.
  private static let longestAddress = 2_000
  /// Stands in for such a run while its line is searched.
  private static let placeholder: Character = "\u{FFFC}"

  private struct Found {
    let range: Range<String.Index>
    let written: String
    /// A name with no scheme, no "//" and no "www." in front: it may be the name of a site.
    var name = false
  }

  /// Which names without a scheme count as addresses.
  ///
  /// An address with a scheme is always found: "https://", "http:/", "ftp://", any "word://".
  /// So is a host that starts with "www.", "//host/path" and "login@host/path". These are
  /// `links`, and prose stops there.
  ///
  /// A name without any of that ("example.com") is far more often a word than a link: the
  /// name of a product or a site ("socket.io", "Example.net costs 17 dollars"), code
  /// ("java.net", "rect.width/2"), a file. Taking it out would eat the finding. No list of
  /// all endings can be kept offline either. So a bare name is an address only when its
  /// last part is one of `endings`, in lower case, and
  /// - `common` (a line of a block): a path, a query or a fragment follows ("example.com/blog").
  /// - `source` (a "Source:" line, or a line under a "Sources" heading): with or without one.
  /// - `said` (his own words): any dotted name that does not end like a file. What he said
  ///   is his, whatever it ends in.
  ///
  /// What gets through on purpose: a bare name with no path in a finding ("According to
  /// example.net, ..."), and a bare name with a rare ending ("made-up.example/blog"). Neither
  /// is counted as a source. The prompt asks for full addresses, and those are always checked.
  private enum Names { case links, common, source, said }

  private static let endings: Set<String> = ["com", "org", "net", "edu", "gov", "io", "ai", "dev", "co"]
  private static let fileEndings: Set<String> = [
    "app", "css", "csv", "gif", "go", "htm", "html", "jpeg", "jpg", "js", "json", "jsx", "lock", "log", "m4a", "md", "mjs", "mov", "mp3", "mp4",
    "ndjson", "pdf", "plist", "png", "py", "rb", "sh", "sql", "svg", "swift", "toml", "ts", "tsx", "txt", "wav", "xml", "yaml", "yml", "zip",
  ]

  private static let scheme = try! NSRegularExpression(pattern: #"(?:[a-z][a-z0-9+.\-]*://|https?:/+)"#, options: [.caseInsensitive])
  private static let label = #"[\p{L}\p{N}](?:[\p{L}\p{N}_\-]*[\p{L}\p{N}])?"#
  /// 1: "//" in front. 2: a login. 3: the dotted name. A port may follow.
  private static let dotted = try! NSRegularExpression(pattern: #"(?<![\p{L}\p{N}.@/\\\-])(//)?((?:[\p{L}\p{N}._%+\-]+@)?)((?>"# + label + #"(?:\."# + label + #")+))(?::\d+)?(?![\p{L}\p{N}_@])"#)
  private static let hostAhead = try! NSRegularExpression(pattern: #" [\p{L}\p{N}\-]+(?:\.[\p{L}\p{N}\-]+)*\.\p{L}{2,}(?![\p{L}\p{N}\-])"#)

  /// Every web address written in `text`, as written, without the punctuation that ends a
  /// sentence after it.
  static func addresses(in text: String) -> [String] {
    found(in: text, names: .common).map(\.written)
  }

  /// Where the addresses stand in `text`, in order. `known` are addresses that are allowed:
  /// one of them is taken whole where it is written, see `whole`.
  private static func found(in text: String, names: Names, known: [String] = []) -> [Found] {
    let all = NSRange(text.startIndex..., in: text)
    var found: [Found] = []
    var lastEnd = text.startIndex
    for match in scheme.matches(in: text, range: all) {
      guard let range = Range(match.range, in: text) else { continue }
      let name = text[range].prefix(while: { $0 != ":" }).lowercased()
      // "seehttps://": the address starts at "https", not at the word glued to it.
      let web = ["https", "http"].first(where: name.hasSuffix)
      var start = web.map { text.index(range.lowerBound, offsetBy: name.count - $0.count) } ?? range.lowerBound
      // "made-up.example?to=https://example.com": the address in front of the scheme is the
      // address, and the seen one inside it is only part of it. What stands in front counts
      // when it holds a mark an address is made of, and "see" glued to the scheme does not.
      var front = start
      while front > lastEnd, let before = Optional(text[text.index(before: front)]), !before.isWhitespace, !"([<{\"'`|·“‘«".contains(before) {
        front = text.index(before: front)
      }
      if text[front..<start].contains(where: "./?=&#@%".contains) { start = front }
      var from = range.upperBound
      // "https:// example.com/x": one space after the scheme does not make it another thing.
      if web != nil, hostAhead.firstMatch(in: text, options: [.anchored], range: NSRange(from..., in: text)) != nil { from = text.index(after: from) }
      let end = end(of: text, from: from)
      if end > from {
        found.append(Found(range: start..<end, written: String(text[start..<end])))
        lastEnd = end
      }
    }
    for match in dotted.matches(in: text, range: all) {
      guard let range = Range(match.range, in: text), let host = Range(match.range(at: 3), in: text) else { continue }
      let labels = text[host].split(separator: ".").map(String.init)
      let ending = labels[labels.count - 1]
      guard (ending.count > 1 && ending.allSatisfy(\.isLetter)) || ending.lowercased().hasPrefix("xn--") else { continue }
      let rest = text[range.upperBound...]
      // A path, a query or a fragment behind the name, with something in it.
      let tail = rest.first.map("/?#".contains) == true ? end(of: text, from: range.upperBound) : range.upperBound
      let path = tail > range.upperBound && text.index(after: range.upperBound) < tail
      let slashes = match.range(at: 1).location != NSNotFound
      let login = match.range(at: 2).length > 0
      // With a login in front and no path behind, it is a mail address.
      if login, !path, !slashes { continue }
      let known = endings.contains(ending)
      // "//todo.fix" is a comment mark glued to a word. "//example.com" and "//made-up.example/x"
      // are links, and so is a login in front of a path.
      let link = (slashes && (known || path)) || (login && path) || (labels.count > 2 && labels[0].lowercased() == "www")
      var name = false
      if !link {
        let plain = ending == ending.lowercased() && !labels[labels.count - 2].allSatisfy(\.isNumber)
        guard plain else { continue }
        switch names {
        case .links: continue
        case .common: guard known, path else { continue }
        case .source: guard known else { continue }
        case .said: guard known || !fileEndings.contains(ending) else { continue }
        }
        name = !login
      }
      let end = path ? tail : range.upperBound
      found.append(Found(range: range.lowerBound..<end, written: String(text[range.lowerBound..<end]), name: name))
    }
    found.sort { $0.range.lowerBound < $1.range.lowerBound }
    var out: [Found] = []
    // An address inside another ("made-up.example/go?to=https://example.com") is part of the outer one.
    for one in found where out.last.map({ one.range.lowerBound >= $0.range.upperBound }) ?? true {
      out.append(whole(one, in: text, known: known))
    }
    return out
  }

  /// Where an address ends. It cannot hold a space, a quote, an angle bracket, a brace, a
  /// pipe or a dash longer than a hyphen. A bracket belongs to it only when it opens and
  /// closes inside ("wiki/A_(b)"), and so does an apostrophe only when more follows ("Moore's_law").
  /// The punctuation that ends a sentence after it does not.
  private static func end(of text: String, from start: String.Index) -> String.Index {
    var open: [(bracket: Character, at: String.Index)] = []
    var index = start
    scan: while index < text.endIndex {
      let character = text[index]
      if character.isWhitespace || "<>\"`{}|\\^—–…“”‘’«»".contains(character) { break }
      // "one,https://two": a comma right before a new address ends the one before it.
      if character == "," || character == ";", text[text.index(after: index)...].range(of: "https?://", options: [.regularExpression, .caseInsensitive, .anchored]) != nil { break }
      switch character {
      case "(", "[":
        open.append((character, index))
      case ")", "]":
        guard let last = open.last, last.bracket == (character == ")" ? "(" : "[") else { break scan }
        open.removeLast()
      default:
        break
      }
      index = text.index(after: index)
    }
    if let first = open.first { index = first.at }
    while index > start, ".,;:!?*_'".contains(text[text.index(before: index)]) { index = text.index(before: index) }
    return index
  }

  /// A page the run saw can have an address that `end` cuts short: one that ends in "_" or
  /// "!", or holds a quote. Where such an address stands in the text letter for letter, with
  /// nothing after it but closing punctuation, it is that address. This only ever makes an
  /// address longer. Cutting one down to a seen address would let the rest of it stay.
  private static func whole(_ one: Found, in text: String, known: [String]) -> Found {
    // "http", "https" and "www." say nothing about which page it is, so the letters are
    // compared from the name of the site on.
    func site<S: StringProtocol>(_ address: S) -> S.SubSequence {
      var rest = address[...]
      if let scheme = rest.range(of: "https?:/+", options: [.regularExpression, .caseInsensitive, .anchored]) { rest = rest[scheme.upperBound...] }
      if rest.lowercased().hasPrefix("www.") { rest = rest.dropFirst(4) }
      return rest
    }
    let run = site(text[one.range.lowerBound...].prefix(while: { !$0.isWhitespace }))
    let length = site(one.written).count
    for address in known {
      let letters = site(address)
      guard letters.count > length, run.hasPrefix(letters) else { continue }
      let after = run.dropFirst(letters.count)
      if after.allSatisfy(".,;:!?…*_'\")]}>’”»".contains) {
        return Found(range: one.range.lowerBound..<after.startIndex, written: String(text[one.range.lowerBound..<after.startIndex]), name: one.name)
      }
    }
    return one
  }

  /// What two spellings of one page have in common: the host without "www." and in lower
  /// case, the path without a closing slash, and the query with its parts in order. The
  /// scheme (of "http" and "https"), the fragment, a standard port and whether a character
  /// is written as "%27" or as itself say nothing about which page it is. Nil when the
  /// address has no host. Any other scheme is another thing than the page, so its key is the
  /// address itself.
  static func key(_ address: String) -> String? {
    var rest = address.trimmingCharacters(in: .whitespacesAndNewlines)
    // Only what the address starts with is its scheme. A "://" further in is part of the
    // path or the query: "www.made-up.example/go?to=https://example.com" is not example.com.
    if let scheme = rest.range(of: #"[a-z][a-z0-9+.\-]*:/+"#, options: [.regularExpression, .caseInsensitive, .anchored]) {
      let name = rest[..<scheme.upperBound].prefix(while: { $0 != ":" }).lowercased()
      let after = rest[scheme.upperBound...].trimmingCharacters(in: .whitespaces)
      guard name == "http" || name == "https" else { return name + "://" + after }
      rest = after
    } else if rest.hasPrefix("//") {
      rest.removeFirst(2)
    }
    if let fragment = rest.firstIndex(of: "#") { rest = String(rest[..<fragment]) }
    let hostEnd = rest.firstIndex(where: { $0 == "/" || $0 == "?" }) ?? rest.endIndex
    var host = rest[..<hostEnd].lowercased()
    // "user:password@host" is not a page anybody was shown. Nothing with an "@" in the host passes.
    guard !host.contains("@") else { return nil }
    var port = ""
    if let colon = host.lastIndex(of: ":") {
      port = String(host[host.index(after: colon)...])
      host = String(host[..<colon])
      guard port.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
    }
    if host.hasPrefix("www.") { host.removeFirst(4) }
    while host.hasSuffix(".") { host.removeLast() }
    // A host is letters, digits and hyphens between dots. It is compared letter for letter,
    // so a host in another script passes only as the very host the run saw.
    let labels = host.split(separator: ".", omittingEmptySubsequences: false)
    guard labels.count > 1, labels.allSatisfy({ !$0.isEmpty && $0.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" } }) else { return nil }
    // Another port is another server.
    if port != "", port != "80", port != "443" { host += ":" + port }
    var path = String(rest[hostEnd...])
    var query: [String] = []
    if let mark = path.firstIndex(of: "?") {
      query = path[path.index(after: mark)...].replacingOccurrences(of: "&amp;", with: "&").split(separator: "&").map { plain(String($0)) }.sorted()
      path = String(path[..<mark])
    }
    path = plain(path)
    while path.hasSuffix("/") { path.removeLast() }
    return host + path + (query.isEmpty ? "" : "?" + query.joined(separator: "&"))
  }

  /// "%D0%9C" and "М", "%27" and "'", "%2f" and "%2F" are the same in an address. The marks
  /// that give an address its shape ("/", "?", "#", "&", "=", "+", "%") and a space are not
  /// the same written out and escaped, so they stay escaped.
  private static func plain(_ part: String) -> String {
    func hex(_ byte: UInt8) -> UInt8? { UInt8(String(UnicodeScalar(byte)), radix: 16) }
    let bytes = Array(part.utf8)
    var out: [UInt8] = []
    var index = 0
    while index < bytes.count {
      if bytes[index] == UInt8(ascii: "%"), index + 2 < bytes.count, let high = hex(bytes[index + 1]), let low = hex(bytes[index + 2]) {
        let byte = high << 4 | low
        if byte <= 0x20 || byte == 0x7F || "%/?#&=+".utf8.contains(byte) {
          out += Array(String(format: "%%%02X", byte).utf8)
        } else {
          out.append(byte)
        }
        index += 3
      } else {
        out.append(bytes[index])
        index += 1
      }
    }
    return String(bytes: out, encoding: .utf8) ?? part
  }

  // MARK: - Lines that name a source

  private static func isBullet(_ line: String) -> Bool {
    let start = line.trimmingCharacters(in: .whitespaces)
    return start.hasPrefix("- ") || start.hasPrefix("* ") || start.hasPrefix("• ") || start.hasPrefix("+ ") || start.range(of: #"^\d+[.)] "#, options: .regularExpression) != nil
  }

  /// The line without its bullet, its "#" and its bold marks, in lower case.
  private static func bare(_ line: String) -> String {
    var start = line.trimmingCharacters(in: .whitespaces).lowercased()
    if isBullet(start), let space = start.firstIndex(of: " ") { start = String(start[space...]) }
    return start.filter { !"*_#>".contains($0) }.trimmingCharacters(in: .whitespaces)
  }

  /// "Sources:", "**Sources**", "## Sources": a heading with the list under it.
  /// A bullet needs its colon ("- Sources:"): "- Source" is an item of somebody's list. And
  /// the word alone needs its capital: "source" on a line of its own is the end of "open
  /// source", wrapped.
  private static func isSourcesHeading(_ line: String) -> Bool {
    let word = bare(line)
    if word == "source:" || word == "sources:" { return true }
    guard word == "source" || word == "sources", !isBullet(line) else { return false }
    return line.first(where: \.isLetter)?.isUppercase == true
  }

  /// "Source: title · address", the form the prompt asks for.
  private static func startsWithSource(_ line: String) -> Bool {
    let start = bare(line)
    return (start.hasPrefix("source:") || start.hasPrefix("sources:")) && !isSourcesHeading(line)
  }

  // MARK: - Taking a link out

  private static let linkOpen = try! NSRegularExpression(pattern: #"!?\[([^\[\]]*)\]\(\s*<?$"#)
  private static let linkClose = try! NSRegularExpression(pattern: #">?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)"#)
  private static let pairs: [Character: Character] = ["<": ">", "(": ")", "[": "]", "\"": "\"", "'": "'", "`": "`", "*": "*", "_": "_", "“": "”", "‘": "’", "«": "»"]

  /// Takes each address out where it stands, and nowhere else: the same letters at the start
  /// of a longer address that stays are not touched, and neither is the rest of the line.
  private static func strip(_ bad: [Found], from line: String) -> String {
    // "[title](address)" keeps its title. The address goes. A title that is itself an unseen
    // address goes too.
    let links = bad.compactMap { markdownLink(around: $0.range, in: line) }
    var cuts = links.map { link in (range: link.whole, with: bad.contains { link.title.overlaps($0.range) } ? "" : String(line[link.title])) }
    for one in bad where !links.contains(where: { $0.whole.overlaps(one.range) }) {
      // What stands around an address goes with it: "<address>", "(address)", "**address**".
      var range = one.range
      while range.lowerBound > line.startIndex, range.upperBound < line.endIndex, pairs[line[line.index(before: range.lowerBound)]] == line[range.upperBound] {
        range = line.index(before: range.lowerBound)..<line.index(after: range.upperBound)
      }
      cuts.append((range, ""))
    }
    cuts.sort { $0.range.lowerBound < $1.range.lowerBound }
    var out = ""
    var at = line.startIndex
    for cut in cuts where cut.range.lowerBound >= at {
      out += line[at..<cut.range.lowerBound]
      out += cut.with
      at = cut.with.isEmpty ? close(&out, before: line[cut.range.upperBound...]) : cut.range.upperBound
    }
    out += line[at...]
    // "(address, address)" leaves a pair of brackets with nothing in it.
    for empty in ["()", "[]"] where !line.contains(empty) {
      out = out.replacingOccurrences(of: " " + empty, with: "").replacingOccurrences(of: empty, with: "")
    }
    return out
  }

  /// "[title](address)" or "![title](address "name")" around an address.
  private static func markdownLink(around range: Range<String.Index>, in line: String) -> (whole: Range<String.Index>, title: Range<String.Index>)? {
    guard let open = linkOpen.firstMatch(in: line, range: NSRange(line.startIndex..<range.lowerBound, in: line)),
      let close = linkClose.firstMatch(in: line, options: [.anchored], range: NSRange(range.upperBound..., in: line)),
      let from = Range(open.range, in: line), let title = Range(open.range(at: 1), in: line), let to = Range(close.range, in: line)
    else { return nil }
    return (from.lowerBound..<to.upperBound, title)
  }

  /// Closes the gap an address left between `out` and the rest of the line: no space and no
  /// separator before a full stop or a closing bracket, one space between two words, one
  /// separator between two titles, and no separator that leads nowhere at the end. Returns
  /// where the rest goes on.
  private static func close(_ out: inout String, before rest: Substring) -> String.Index {
    func isBlank(_ character: Character) -> Bool { character == " " || character == "\t" }
    func trimEnd() { while out.last.map(isBlank) == true { out.removeLast() } }
    func dropLeadIn() {
      trimEnd()
      while let last = out.last, ",;:·|–—-".contains(last) {
        out.removeLast()
        trimEnd()
      }
    }
    let next = rest.drop(while: isBlank)
    guard let first = next.first else {
      dropLeadIn()
      return rest.endIndex
    }
    if ".!?)]}".contains(first) {
      dropLeadIn()
      return next.startIndex
    }
    if ",;·|".contains(first) {
      // "one, [address], two": the separator in front is enough.
      if out.last(where: { !isBlank($0) }).map(",;:·|([{".contains) ?? true { return next.dropFirst().drop(while: isBlank).startIndex }
      if first == "," || first == ";" { trimEnd() }
      return next.startIndex
    }
    let gap = out.last.map { isBlank($0) || "([{".contains($0) } ?? true
    return gap ? next.startIndex : rest.startIndex
  }

  /// A "Sources:" heading with nothing left under it goes too, and so do the blank lines a
  /// removed line leaves at the end.
  private static func tidy(_ lines: [String]) -> String {
    var out: [String] = []
    for (index, line) in lines.enumerated() {
      if isSourcesHeading(line), !lines[(index + 1)...].contains(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }) { continue }
      if line.isEmpty, out.last?.isEmpty == true { continue }
      out.append(line)
    }
    return out.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
