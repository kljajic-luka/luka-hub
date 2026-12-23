import Foundation

/// A folder a session may be started in. Luka picks each one in Sotto's menu.
public struct AgentProject: Equatable, Codable, Sendable {
  public let path: String

  public init(path: String) {
    self.path = path
  }

  /// The folder's own name: "luka-ai-hub".
  public var name: String { (path as NSString).lastPathComponent }

  /// The name in words: "luka-ai-hub" is luka, ai, hub and "MaliRitam" is mali, ritam.
  var words: [String] { AgentProjects.words(of: name) }
}

/// How the folder of a task was found.
public enum FolderMatch: Equatable {
  /// He named it: "in the hub".
  case spoken(AgentProject)
  /// He named none, and the window in front belongs to one.
  case window(AgentProject)
  /// None, or more than one. The card asks: Sotto never guesses a folder.
  case unclear
}

/// Matches a task to one of the folders Luka picked (the kickoff: "Never guess a folder").
public enum AgentProjects {
  /// "In the hub", "on the hub": the word after one of these names a place.
  static let placing: Set<String> = ["in", "on", "inside", "into"]
  /// "The hub repo": the word before one of these names a place.
  static let placeWords: Set<String> = ["repo", "repository", "project", "folder", "app", "codebase", "checkout"]
  static let skipped: Set<String> = ["the", "my", "our", "this"]

  /// Lowercase words of a name or a sentence. A capital inside a word starts a new one.
  static func words(of text: String) -> [String] {
    var out: [String] = []
    var current = ""
    var previousLower = false
    for character in text {
      guard character.isLetter || character.isNumber else {
        if !current.isEmpty { out.append(current) }
        current = ""
        previousLower = false
        continue
      }
      if character.isUppercase, previousLower, !current.isEmpty {
        out.append(current)
        current = ""
      }
      current += character.lowercased()
      previousLower = character.isLowercase
    }
    if !current.isEmpty { out.append(current) }
    return out
  }

  /// Whether `words` holds `part` as a run of neighbours.
  static func holds(_ words: [String], run part: [String]) -> Bool {
    guard !part.isEmpty, words.count >= part.count else { return false }
    return (0...(words.count - part.count)).contains { Array(words[$0..<($0 + part.count)]) == part }
  }

  /// Whether the text names the project in full: every word of its name in a row, or the
  /// name written as one word or as two ("Mali Ritam" for MaliRitam).
  static func namesInFull(_ words: [String], _ project: AgentProject) -> Bool {
    let name = project.words
    // A name of one word ("notes") is a word he may say about anything. It has to be said
    // as a place.
    guard name.count > 1 else { return false }
    if holds(words, run: name) { return true }
    let squeezed = name.joined()
    guard squeezed.count >= 3 else { return false }
    if words.contains(squeezed) { return true }
    return zip(words, words.dropFirst()).contains { $0 + $1 == squeezed }
  }

  /// Whether the text names the project by a word only it has, said as a place: "in the hub",
  /// "the hub repo". "Fix the hub's test" does not count: the word alone may be about anything.
  static func namesAsPlace(_ words: [String], _ project: AgentProject, among projects: [AgentProject]) -> Bool {
    let others = Set(projects.filter { $0 != project }.flatMap(\.words))
    let own = project.words.filter { $0.count >= 3 && !others.contains($0) }
    for (index, word) in words.enumerated() where own.contains(word) {
      if index + 1 < words.count, placeWords.contains(words[index + 1]) { return true }
      var before = index - 1
      while before >= 0, skipped.contains(words[before]) { before -= 1 }
      if before >= 0, placing.contains(words[before]) { return true }
    }
    return false
  }

  /// `rest` is what else he said in the take: a folder named there counts, and one that
  /// differs from the task's makes it unclear.
  public static func match(task: String, rest: String = "", windowTitle: String?, projects: [AgentProject]) -> FolderMatch {
    let spoken = projects.filter { project in
      [task, rest].contains { text in
        let said = words(of: text)
        return namesInFull(said, project) || namesAsPlace(said, project, among: projects)
      }
    }
    if spoken.count == 1 { return .spoken(spoken[0]) }
    // Two were named: asking is the only honest answer, whatever the window says.
    if spoken.count > 1 { return .unclear }
    guard let windowTitle else { return .unclear }
    // A window's title is the folder's name as it is written, so one word is enough there.
    let title = words(of: windowTitle)
    let shown = projects.filter { holds(title, run: $0.words) || namesInFull(title, $0) }
    return shown.count == 1 ? .window(shown[0]) : .unclear
  }

  /// The path with the home folder as a tilde, for the card.
  public static func short(_ path: String, home: String) -> String {
    path == home ? "~" : path.hasPrefix(home + "/") ? "~" + path.dropFirst(home.count) : path
  }
}
