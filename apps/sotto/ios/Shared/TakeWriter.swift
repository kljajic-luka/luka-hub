import Foundation
import SottoCore
import SottoModels

/// From a saved take to its words: the speech model, then what he took back. The keyboard and
/// the app do it with the same code, on the phone.
enum TakeWriter {
  /// Writes the words into the take's record and gives them back. Nil when it could not be read.
  ///
  /// - Parameter outcome: what the record says from now on. The keyboard changes it to landed
  ///   only after the words are in the field, so a keyboard that iOS ends in between leaves a
  ///   take with words that wait in the app.
  /// - Parameter released: when the take ended, for the record's times. The app has no such moment.
  @discardableResult
  static func write(_ id: String, in store: TakeStore, with speech: Speech, outcome: TakeOutcome, released: TimeInterval? = nil) async -> String? {
    func since() -> Int? { released.map { Int((Place.now - $0) * 1000) } }
    let heard = since()
    let samples = store.samples(id)
    let read = since()
    guard let samples, let original = try? await speech.transcribe(samples) else {
      store.change(id) {
        $0.outcome = .failed
        $0.speechModel = Speech.modelName
      }
      return nil
    }
    let spoken = since()
    let began = Place.now
    let text = await TakeBackModel.edit(original, spellings: [])
    let tookBackMs = Int((Place.now - began) * 1000)
    let corrected = since()
    let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    store.change(id) {
      $0.outcome = empty ? .silent : outcome
      $0.speechModel = Speech.modelName
      $0.text = empty ? nil : text
      $0.words = Landing.wordCount(text)
      if released != nil {
        var times = $0.times ?? TakeTimes()
        (times.heard, times.samples, times.speech, times.corrected) = (heard, read, spoken, corrected)
        $0.times = times
      }
      guard text != original else { return }
      $0.original = original
      $0.takenBack = 1
      $0.takeBackMs = tookBackMs
    }
    return text
  }
}
