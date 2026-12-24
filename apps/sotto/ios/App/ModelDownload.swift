import FluidAudio
import Foundation
import Observation
import SottoModels
import UIKit

/// Fetches the speech model, once, after a tap on "Download". Beside the line to his
/// Mac (`MacLine`) this is the only network use of Sotto on the phone, and it happens inside
/// FluidAudio. The file belongs to the app alone: the keyboard is built without it, so nothing on
/// a take's path can reach it.
@MainActor @Observable
final class ModelDownload {
  enum State: Equatable {
    case missing
    case loading(Double)
    case failed
    case ready
  }

  /// Said on the button before anything is fetched. Measured from the files on the Mac.
  static let size = "630 MB"

  private(set) var state: State = .missing

  init() { check() }

  func check() {
    if case .loading = state { return }
    if let model = Place.model, Speech.isComplete(at: model) { state = .ready } else if state == .ready { state = .missing }
  }

  func start() {
    guard state != .ready, let folder = Place.models else { return }
    if case .loading = state { return }
    state = .loading(0)
    UIApplication.shared.isIdleTimerDisabled = true
    Task {
      defer { UIApplication.shared.isIdleTimerDisabled = false }
      do {
        // FluidAudio counts the fetching as the first half of its work. The other half would be
        // loading, which the keyboard does. An interrupted download goes on where it stopped.
        try await ModelHub.download(.parakeetUltra, to: folder) { progress in
          let share = min(1, progress.fractionCompleted * 2)
          Task { @MainActor in
            if case .loading(let before) = self.state { self.state = .loading(max(before, share)) }
          }
        }
        state = .missing
        check()
        if state != .ready { state = .failed }
      } catch {
        state = .failed
      }
    }
  }
}
