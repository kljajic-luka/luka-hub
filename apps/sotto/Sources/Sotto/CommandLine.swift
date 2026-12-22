import AVFoundation
import Foundation
import SottoCore

/// `Sotto --transcribe a.wav b.wav`: the shipping model and settings from the command line,
/// for the bake-off (`ops/sotto-bakeoff.mjs`) and for checking a build without the key.
///
/// With `--serve` it reads one path per line and answers one JSON line each, model held open,
/// which is how the key uses it. Words go to stdout only, never to a log.
enum CommandLineMode {
  static func samples(at path: String) throws -> [Float] {
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
    let format = file.processingFormat
    guard format.sampleRate == Double(Wav.sampleRate), format.channelCount == 1 else {
      throw NSError(domain: "sotto", code: 2, userInfo: [NSLocalizedDescriptionKey: "expected 16 kHz mono audio: \(path)"])
    }
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(file.length)) else { return [] }
    try file.read(into: buffer)
    guard let channel = buffer.floatChannelData?[0] else { return [] }
    return Array(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
  }

  static func answer(_ fields: [String: Any]) {
    let data = (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data + Data("\n".utf8))
  }

  static func read(_ path: String, with speech: Speech) async {
    do {
      let audio = try samples(at: path)
      let started = Date()
      let text = try await speech.transcribe(audio)
      answer(["path": path, "text": text, "ms": Int(Date().timeIntervalSince(started) * 1000), "seconds": Double(audio.count) / Double(Wav.sampleRate)])
    } catch {
      answer(["path": path, "error": error.localizedDescription])
    }
  }

  static func run(_ arguments: [String]) async -> Int32 {
    let speech = Speech()
    let started = Date()
    do {
      try await speech.load()
    } catch {
      answer(["error": "The speech model did not load: \(error.localizedDescription)"])
      return 1
    }
    answer(["ready": true, "model": Speech.modelName, "loadMs": Int(Date().timeIntervalSince(started) * 1000), "pid": Int(ProcessInfo.processInfo.processIdentifier)])
    if arguments.contains("--serve") {
      while let line = readLine() {
        let path = line.trimmingCharacters(in: .whitespacesAndNewlines)
        if path.isEmpty { continue }
        await read(path, with: speech)
      }
    } else {
      for path in arguments where !path.hasPrefix("--") { await read(path, with: speech) }
    }
    return 0
  }
}
