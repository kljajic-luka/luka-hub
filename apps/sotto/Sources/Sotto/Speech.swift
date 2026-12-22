import FluidAudio
import Foundation
import SottoCore

/// The speech model, held open the way the key needs it: loaded once, then one take after another.
/// It runs inside this app on the Neural Engine. Audio never leaves the Mac (ADR 0083 decision 4).
actor Speech {
  /// The name written into the log for every take.
  static let modelName = "parakeet-ultra (FluidAudio 0.18.8)"

  enum SpeechError: LocalizedError {
    case notReady
    var errorDescription: String? { "The speech model is not loaded yet." }
  }

  private var manager: AsrManager?

  var isReady: Bool { manager != nil }

  /// Loads the model, fetching it on first use. Then reads one second of silence, so the
  /// first real take does not pay for a cold start.
  func load() async throws {
    if manager != nil { return }
    let models = try await AsrModels.downloadAndLoad(version: .ultra)
    let manager = AsrManager(config: .default)
    try await manager.loadModels(models)
    var state = TdtDecoderState.make()
    _ = try? await manager.transcribe([Float](repeating: 0, count: Wav.sampleRate), decoderState: &state, language: .english)
    self.manager = manager
  }

  /// Wakes the model while the take is still being spoken. macOS lets an idle model go cold,
  /// and the wait would otherwise land at the end of the take.
  func warm() async {
    guard let manager else { return }
    var state = TdtDecoderState.make()
    _ = try? await manager.transcribe([Float](repeating: 0, count: Wav.sampleRate), decoderState: &state, language: .english)
  }

  /// The words of a take: 16 kHz mono samples in -1...1.
  func transcribe(_ samples: [Float]) async throws -> String {
    guard let manager else { throw SpeechError.notReady }
    var audio = samples
    // The model wants at least a second of audio. A short word still deserves an answer.
    if audio.count < Wav.sampleRate { audio += [Float](repeating: 0, count: Wav.sampleRate - audio.count) }
    var state = TdtDecoderState.make()
    return try await manager.transcribe(audio, decoderState: &state, language: .english).text
  }
}
