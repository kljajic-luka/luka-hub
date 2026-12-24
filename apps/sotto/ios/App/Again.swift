import Observation
import SottoCore

/// "Try again" for a take the Mac gave no result for. It runs once, when he taps it, and the
/// result is shown in the list with Copy. Nothing is typed anywhere.
@MainActor @Observable
final class Again {
  private(set) var running: String?
  /// The Mac's own label for what it does now.
  private(set) var step: String?
  /// Why the last try gave nothing, for the row of its take.
  private(set) var failed: (take: String, why: String)?

  @ObservationIgnored private var line: MacLine?
  @ObservationIgnored private var clock: Task<Void, Never>?

  func start(_ take: TakeRecord, done: @escaping () -> Void) {
    guard running == nil, let store = Place.takes else { return }
    failed = nil
    func end(_ note: PhoneNote) {
      stop()
      if case .failed(let fault) = note { failed = (take.id, fault.text) }
      store.change(take.id) { note.write(into: &$0) }
      done()
    }
    let request: PhoneRequest
    switch PhoneRequest.again(take) {
    case .success(let made): request = made
    case .failure(let fault): return end(.failed(fault))
    }
    guard let hub = Place.hub else { return end(.failed(.noAddress)) }
    var call = PhoneCall(at: Place.now)
    running = take.id
    step = PhoneLine.sending.text
    line = MacLine(request.body, to: hub) { [weak self] heard in
      let last = call.take(heard, at: Place.now)
      self?.step = call.step ?? self?.step
      switch last {
      case nil: break
      case .success(let answer): end(.result(request.result(answer).text))
      case .failure(let fault): end(.failed(fault))
      }
    }
    clock = Task {
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(0.5))
        if !Task.isCancelled, let fault = call.overdue(at: Place.now) { end(.failed(fault)) }
      }
    }
  }

  /// He left the app, or it is over.
  func stop() {
    line?.close()
    line = nil
    clock?.cancel()
    clock = nil
    running = nil
    step = nil
  }
}
