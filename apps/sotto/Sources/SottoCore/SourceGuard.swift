import Foundation

/// What is left of a block after its links were checked.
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
  public static func check(_ text: String, seen: [String], own: String = "") -> GuardedSources {
    var allowed = Set(seen.compactMap(key))
    for address in addresses(in: own) { if let key = key(address) { allowed.insert(key) } }

    var kept: Set<String> = []
    var removed: Set<String> = []
    var lines: [String] = []
    for line in text.components(separatedBy: "\n") {
      let found = addresses(in: line)
      if found.isEmpty {
        lines.append(line)
        continue
      }
      let bad = found.filter { address in key(address).map { !allowed.contains($0) } ?? true }
      for address in found {
        guard let key = key(address) else { continue }
        if allowed.contains(key) { kept.insert(key) } else { removed.insert(key) }
      }
      removed.formUnion(found.filter { key($0) == nil })
      if bad.isEmpty {
        lines.append(line)
        continue
      }
      // A line that only names a source goes as a whole when its address goes: a title with
      // no address under it would still read as a source.
      if isSourceLine(line), bad.count == found.count { continue }
      lines.append(strip(bad, from: line))
    }
    return GuardedSources(text: tidy(lines), sources: kept.count, removed: removed.count)
  }

  // MARK: - Addresses

  private static let pattern = try! NSRegularExpression(pattern: #"(?:https?://|www\.)[^\s<>"'`\]\(\)]+(?:\([^\s<>"'`\(\)]*\)[^\s<>"'`\]\(\)]*)*"#, options: [.caseInsensitive])

  /// Every web address written in `text`, as written, without the punctuation that ends a
  /// sentence after it.
  static func addresses(in text: String) -> [String] {
    let whole = NSRange(text.startIndex..., in: text)
    return pattern.matches(in: text, range: whole).compactMap { match in
      guard let range = Range(match.range, in: text) else { return nil }
      var address = String(text[range])
      while let last = address.last, ".,;:!?…*_".contains(last) { address.removeLast() }
      return address.isEmpty ? nil : address
    }
  }

  /// What two spellings of one page have in common: the host without "www." and in lower
  /// case, the path without a closing slash, and the query. The scheme and the fragment say
  /// nothing about which page it is. Nil when the address has no host.
  static func key(_ address: String) -> String? {
    var rest = address.trimmingCharacters(in: .whitespacesAndNewlines)
    if let scheme = rest.range(of: "://") { rest = String(rest[scheme.upperBound...]) }
    if let fragment = rest.firstIndex(of: "#") { rest = String(rest[..<fragment]) }
    let hostEnd = rest.firstIndex(where: { $0 == "/" || $0 == "?" }) ?? rest.endIndex
    var host = rest[..<hostEnd].lowercased()
    // "user:password@host" is not a page anybody was shown. Nothing with an "@" in the host passes.
    guard !host.contains("@") else { return nil }
    if host.hasPrefix("www.") { host.removeFirst(4) }
    if let port = host.firstIndex(of: ":") { host = String(host[..<port]) }
    guard host.contains("."), host.unicodeScalars.allSatisfy({ $0.isASCII }) else { return nil }
    var path = String(rest[hostEnd...])
    var query = ""
    if let mark = path.firstIndex(of: "?") {
      query = String(path[mark...])
      path = String(path[..<mark])
    }
    while path.hasSuffix("/") { path.removeLast() }
    if query == "?" { query = "" }
    return host + path + query
  }

  // MARK: - Taking a link out

  private static func isSourceLine(_ line: String) -> Bool {
    let start = line.trimmingCharacters(in: .whitespaces).lowercased()
    if start.hasPrefix("source:") || start.hasPrefix("sources:") { return true }
    // "- Title · address", "1. Title: address", "* [Title](address)".
    return start.hasPrefix("- ") || start.hasPrefix("* ") || start.hasPrefix("• ") || start.range(of: #"^\d+[.)] "#, options: .regularExpression) != nil
  }

  private static func strip(_ bad: [String], from line: String) -> String {
    var out = line
    for address in bad {
      // "[title](address)" keeps its title. The address goes.
      let escaped = NSRegularExpression.escapedPattern(for: address)
      if let link = try? NSRegularExpression(pattern: #"\[([^\]]*)\]\(\s*"# + escaped + #"[^)]*\)"#) {
        out = link.stringByReplacingMatches(in: out, range: NSRange(out.startIndex..., in: out), withTemplate: "$1")
      }
      out = out.replacingOccurrences(of: "<\(address)>", with: "")
      out = out.replacingOccurrences(of: address, with: "")
    }
    // What a removed address leaves behind: empty brackets, a dangling separator, double spaces.
    for (pattern, with) in [(#"\(\s*\)|\[\s*\]|<\s*>"#, ""), (#"\s+([.,;:!?])"#, "$1"), (#"[ \t]{2,}"#, " "), (#"\s*[·|:–-]\s*$"#, "")] {
      out = out.replacingOccurrences(of: pattern, with: with, options: .regularExpression)
    }
    return out.trimmingCharacters(in: .whitespaces) == "" ? "" : out
  }

  /// A "Sources:" heading with nothing left under it goes too, and so do the blank lines a
  /// removed line leaves at the end.
  private static func tidy(_ lines: [String]) -> String {
    var out: [String] = []
    for (index, line) in lines.enumerated() {
      let name = line.trimmingCharacters(in: .whitespaces).lowercased()
      if name == "sources:" || name == "source:" || name == "**sources:**" || name == "**sources**" {
        let rest = lines[(index + 1)...].first { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        if rest == nil { continue }
      }
      if line.isEmpty, out.last?.isEmpty == true { continue }
      out.append(line)
    }
    return out.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
