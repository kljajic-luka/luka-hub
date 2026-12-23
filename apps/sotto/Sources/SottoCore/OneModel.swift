import Foundation

/// A large model that a process has once, whoever asks for it.
///
/// iOS makes a new keyboard for every showing, keeps them all in one process, and shows the new
/// one before the old one is gone. With a model for each, two could load side by side in the
/// little memory a keyboard has (ADR 0086).
@MainActor
public final class OneModel {
  private let open: @Sendable () async -> Bool
  private let close: @Sendable () async -> Void

  public private(set) var isReady = false
  private var loading: Task<Bool, Never>?
  private var closing: Task<Void, Never>?
  private var uses = 0
  /// Counts up with every load and unload, so a load that is no longer wanted does not say it is ready.
  private var turn = 0

  /// - Parameter open: loads the model and says whether it is there.
  public init(open: @escaping @Sendable () async -> Bool, close: @escaping @Sendable () async -> Void) {
    self.open = open
    self.close = close
  }

  /// Loads the model, or waits for the load that runs. A load that failed is tried again by the next call.
  @discardableResult
  public func load() async -> Bool {
    if let loading { return await loading.value }
    turn += 1
    let task = Task { [closing, open, turn] in
      // Not beside the one that is being given back.
      await closing?.value
      let ready = await open()
      guard turn == self.turn else { return ready }
      isReady = ready
      if !ready { loading = nil }
      return ready
    }
    loading = task
    return await task.value
  }

  /// Loads the model for this work and keeps it until the work is done.
  public func use<Result>(_ work: @MainActor (_ ready: Bool) async -> Result) async -> Result {
    uses += 1
    defer { uses -= 1 }
    return await work(await load())
  }

  /// Gives the memory back, unless something is being read right now.
  public func unload() {
    guard uses == 0, let loading else { return }
    self.loading = nil
    isReady = false
    turn += 1
    let before = closing
    closing = Task { [close] in
      await before?.value
      _ = await loading.value
      await close()
    }
  }
}
