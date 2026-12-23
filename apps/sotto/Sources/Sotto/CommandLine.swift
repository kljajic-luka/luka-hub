import AVFoundation
import Foundation
import SottoCore
import SottoModels

/// `Sotto --transcribe a.wav b.wav`: the shipping model and settings from the command line,
/// for the bake-off (`ops/sotto-bakeoff.mjs`) and for checking a build without the key.
///
/// With `--serve` it reads one path per line and answers one JSON line each, model held open,
/// which is how the key uses it. Words go to stdout only, never to a log.
///
/// `--words a,b` replaces the words the model is nudged towards, and `--words ""` switches the
/// nudge off, so the bake-off can measure a take with and without it.
///
/// `--split` reads one JSON line per text, `{"text": ..., "spellings": [...]}`, and answers how
/// many directions the app's own rule finds in it. The hearing test counts with this, so what it
/// measures is the code the key runs. No speech model is loaded and only a count goes out.
enum CommandLineMode {
  static func split() -> Int32 {
    while let line = readLine() {
      guard let fields = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any], let text = fields["text"] as? String else {
        answer(["error": "expected a JSON line with a text"])
        continue
      }
      let spellings = fields["spellings"] as? [String] ?? []
      answer(["directions": Directions.split(text, spellings: spellings).directions.count])
    }
    return 0
  }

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
    var words = Speech.defaultWords
    if let flag = arguments.firstIndex(of: "--words") {
      let list = flag + 1 < arguments.count ? arguments[flag + 1] : ""
      words = list.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }
    let speech = Speech(words: words)
    let started = Date()
    do {
      try await speech.load()
    } catch {
      answer(["error": "The speech model did not load: \(error.localizedDescription)"])
      return 1
    }
    answer(["ready": true, "model": Speech.modelName, "words": words.count, "loadMs": Int(Date().timeIntervalSince(started) * 1000), "pid": Int(ProcessInfo.processInfo.processIdentifier)])
    if arguments.contains("--serve") {
      while let line = readLine() {
        let path = line.trimmingCharacters(in: .whitespacesAndNewlines)
        if path.isEmpty { continue }
        await read(path, with: speech)
      }
    } else {
      var skip = false
      for path in arguments {
        // The value after `--words` is a word list, not a recording.
        if skip { skip = false; continue }
        if path == "--words" { skip = true; continue }
        if !path.hasPrefix("--") { await read(path, with: speech) }
      }
    }
    return 0
  }
}
