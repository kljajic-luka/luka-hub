import Foundation

/// The words he takes back (ADR 0085 decision 2). `SoftCue` finds where that may have happened
/// and the model on the device says whether it did. This is the last check on what lands.
public enum TakeBack {
  /// Whether the built-in model is asked at all. A take with no cue goes on with no wait.
  public static func wakes(_ text: String, spellings: [String] = []) -> Bool {
    !SoftCue.found(in: text, spellings: spellings).isEmpty
  }

  static func tokens(_ text: String) -> [String] {
    text.split { $0.isWhitespace || ",.!?;:…".contains($0) }.map(String.init)
  }

  /// The answer when it is his text with words removed: nothing added, changed or moved, every
  /// name of a direction and every direction still there. Anything else: his text as he said it.
  public static func checked(_ answer: String, original: String, spellings: [String] = []) -> String {
    let result = answer.trimmingCharacters(in: .whitespacesAndNewlines)
    let source = tokens(original), kept = tokens(result)
    guard !kept.isEmpty, kept.count < source.count else { return original }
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
    // "Atlas" is a word he can take back too: "We deploy to Atlas, sorry, to Render." Where it
    // starts a direction, the count below holds it.
    let names = Set(Directions.accepted(spellings)).subtracting([Directions.spokenName.lowercased()])
    func mentions(_ line: String) -> [String] {
      line.lowercased().split { !$0.isLetter }.map(String.init).filter(names.contains)
    }
    guard mentions(original) == mentions(result),
      Directions.split(original, spellings: spellings).directions.count == Directions.split(result, spellings: spellings).directions.count
    else { return original }
    return result
  }
}
