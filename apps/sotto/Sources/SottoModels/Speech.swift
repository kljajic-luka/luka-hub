import FluidAudio
import Foundation
import SottoCore

/// The speech model, held open the way the key needs it: loaded once, then one take after another.
/// It runs inside this process on the Neural Engine. Audio never leaves the device (ADR 0083
/// decision 4). One implementation for the Mac app and the iPhone keyboard (ADR 0086).
public actor Speech {
  /// The name written into the log for every take.
  public static let modelName = "parakeet-ultra (FluidAudio 0.18.8)"

  /// The same model as a person reads it in the menu.
  public static let displayName = "Parakeet Ultra"

  public enum SpeechError: LocalizedError {
    case notReady
    public var errorDescription: String? { "The speech model is not loaded yet." }
  }

  /// Words the model is nudged towards while it writes a take down (FluidAudio's decode-time
  /// bias: no second model, nothing to download). The name comes first: on Luka's voice the
  /// model never wrote it by itself (the hearing test of 2026-12-22, ADR 0084).
  public static let defaultWords = ["Sotto"]

  private var manager: AsrManager?
  private let words: [String]

  public init(words: [String] = Speech.defaultWords) {
    self.words = words
  }

  public var isReady: Bool { manager != nil }

  #if os(macOS)
  /// Loads the model, fetching it on first use. Then reads one second of silence, so the
  /// first real take does not pay for a cold start.
  ///
  /// Only the Mac has this. On the iPhone the keyboard shares this file, and it must not be
  /// able to start a download, so there the code is not even compiled (ADR 0086).
  public func load() async throws {
    if manager != nil { return }
    try await open(AsrModels.downloadAndLoad(version: .ultra))
  }
  #endif

  /// Loads the model from files that are already there. It never downloads: a missing file is an error.
  public func load(from folder: URL) async throws {
    if manager != nil { return }
    try await open(AsrModels.loadLocal(from: folder, version: .ultra))
  }

  private func open(_ models: AsrModels) async throws {
    let manager = AsrManager(config: .default)
    try await manager.loadModels(models)
    await manager.setCustomVocabulary(words.map { CustomVocabularyTerm(text: $0) })
    var state = TdtDecoderState.make()
    _ = try? await manager.transcribe([Float](repeating: 0, count: Wav.sampleRate), decoderState: &state, language: .english)
    self.manager = manager
  }

  /// Whether every file the model needs is in this folder.
  public static func isComplete(at folder: URL) -> Bool {
    AsrModels.modelsExist(at: folder, version: .ultra)
  }

  /// Gives the memory back. The next take loads the model again.
  public func unload() async {
    await manager?.cleanup()
    manager = nil
  }

  /// Wakes the model while the take is still being spoken. The system lets an idle model go cold,
  /// and the wait would otherwise land at the end of the take.
  public func warm() async {
    guard let manager else { return }
    var state = TdtDecoderState.make()
    _ = try? await manager.transcribe([Float](repeating: 0, count: Wav.sampleRate), decoderState: &state, language: .english)
  }

  /// The words of a take: 16 kHz mono samples in -1...1.
  public func transcribe(_ samples: [Float]) async throws -> String {
    guard let manager else { throw SpeechError.notReady }
    var audio = samples
    // The model wants at least a second of audio. A short word still deserves an answer.
    if audio.count < Wav.sampleRate { audio += [Float](repeating: 0, count: Wav.sampleRate - audio.count) }
    var state = TdtDecoderState.make()
    return try await manager.transcribe(audio, decoderState: &state, language: .english).text
  }
}
