import Foundation
import Observation
import SottoCore
import SottoModels

/// Writes down the takes the keyboard could not: it went away before their words were there.
/// Their words are shown in the app. Nothing is typed anywhere.
@MainActor @Observable
final class Reader {
  private(set) var reading: Set<String> = []
  /// The speech model loads. The first time after an install takes some seconds.
  private(set) var gettingReady = false
  private(set) var takes: [TakeRecord] = []

  @ObservationIgnored private var work: Task<Void, Never>?

  func refresh() { takes = Place.takes?.recent(limit: 50).filter(Self.worthShowing) ?? [] }

  /// The seven days are over for some, and others are only a slip of the finger.
  private static func worthShowing(_ take: TakeRecord) -> Bool {
    guard take.numbersOnly != true else { return false }
    return take.text != nil || PhoneLeftOver.canBeRead(take)
  }

  /// When the app is opened. Not while it holds the microphone: the model is large in an app, and
  /// a small app is less likely to be ended by iOS (measured, ADR 0086).
  func readLeftOvers() {
    _ = Place.takes?.prune()
    refresh()
    guard !Holder.shared.isHolding else { return }
    read(takes.filter { PhoneLeftOver.isOne($0, at: Date()) }.map(\.id))
  }

  /// He asked for this one. The microphone closes for it.
  func read(_ id: String) {
    if Holder.shared.isHolding { Holder.shared.close() }
    read([id])
  }

  private func read(_ ids: [String]) {
    let ids = ids.filter { !reading.contains($0) }
    guard !ids.isEmpty, let store = Place.takes, let model = Place.model else { return }
    reading.formUnion(ids)
    let before = work
    work = Task {
      await before?.value
      gettingReady = true
      let speech = Speech()
      let ready = (try? await speech.load(from: model)) != nil
      gettingReady = false
      for id in ids {
        if ready { await TakeWriter.write(id, in: store, with: speech, outcome: .nowhereToType) }
        reading.remove(id)
        refresh()
      }
      await speech.unload()
    }
  }
}
