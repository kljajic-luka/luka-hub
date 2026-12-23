import Foundation

/// The delete key held down: one character, then more, then whole words, as on Apple's keyboard.
public enum PhoneDelete {
  public static let waits: TimeInterval = 0.45
  public static let every: TimeInterval = 0.1
  public static let wordsAfter: TimeInterval = 2.4
  /// Words go slower than characters, so he can still stop in time.
  public static let everyWord: TimeInterval = 0.22

  /// How many characters go, and how long until the next.
  public static func step(held: TimeInterval, before: String?) -> (characters: Int, next: TimeInterval) {
    if held <= 0 { return (1, waits) }
    guard held >= wordsAfter, let before, !before.isEmpty else { return (1, every) }
    return (lastWord(before), everyWord)
  }

  /// The last word and the spaces after it. A line break is never taken together with a word.
  static func lastWord(_ text: String) -> Int {
    if text.last?.isNewline == true { return 1 }
    let spaces = text.reversed().prefix { $0.isWhitespace && !$0.isNewline }.count
    let word = text.dropLast(spaces).reversed().prefix { !$0.isWhitespace }.count
    return max(1, spaces + word)
  }
}

/// What the return key says. The field asks for it. The numbers are UIKit's `UIReturnKeyType`.
public enum PhoneReturn {
  /// Nil: the plain return sign.
  public static func title(_ type: Int) -> String? {
    switch type {
    case 1: "go"
    case 2, 6, 8: "search"
    case 3: "join"
    case 4: "next"
    case 5: "route"
    case 7: "send"
    case 9: "done"
    case 10: "call"
    case 11: "continue"
    default: nil
    }
  }
}

/// Which takes the app reads when it is opened: the keyboard went away before their words were there.
public enum PhoneLeftOver {
  /// The keyboard may still be at it. Its first load after an install takes about 12 seconds.
  public static let after: TimeInterval = 60

  public static func isOne(_ take: TakeRecord, at now: Date) -> Bool {
    take.outcome == .recorded && take.text == nil && now.timeIntervalSince(take.createdAt) >= after
  }

  /// A take with audio and no words can be read when he asks for it: a cancelled one, or one that failed.
  public static func canBeRead(_ take: TakeRecord) -> Bool {
    take.text == nil && take.numbersOnly != true && [.recorded, .cancelled, .failed].contains(take.outcome)
  }
}
