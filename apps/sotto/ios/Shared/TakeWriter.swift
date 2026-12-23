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
  @discardableResult
  static func write(_ id: String, in store: TakeStore, with speech: Speech, outcome: TakeOutcome) async -> String? {
    guard let samples = store.samples(id), let original = try? await speech.transcribe(samples) else {
      store.change(id) {
        $0.outcome = .failed
        $0.speechModel = Speech.modelName
      }
      return nil
    }
    let began = Place.now
    let text = await TakeBackModel.edit(original, spellings: [])
    let tookBackMs = Int((Place.now - began) * 1000)
    let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    store.change(id) {
      $0.outcome = empty ? .silent : outcome
      $0.speechModel = Speech.modelName
      $0.text = empty ? nil : text
      $0.words = Landing.wordCount(text)
      guard text != original else { return }
      $0.original = original
      $0.takenBack = 1
      $0.takeBackMs = tookBackMs
    }
    return text
  }
}
