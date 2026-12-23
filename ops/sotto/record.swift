// Reads Sotto's sheet aloud into 16 kHz mono WAV files, one per line (ADR 0083, slice 01).
//
// The hub's vault keeps takes as WebM, which macOS cannot decode without extra tools, and the
// key will record from the Mac's microphone as PCM. So the bake-off records the same way:
// every model hears what Sotto will give it. Audio stays in the folder named on the command line.
//
// Built and started by `node ops/sotto-bakeoff.mjs record`. Usage:
//   sotto-record <sheet.json> <outDir> [--only id,id] [--redo]

import AVFoundation
import Foundation

struct Line: Decodable {
  let id: String
  let title: String
  let text: String
}

let targetRate = 16_000.0

/// The microphone stays open between lines, so a take starts with its first word.
final class Recorder {
  private let engine = AVAudioEngine()
  private let lock = NSLock()
  private var samples: [Int16] = []
  private var recording = false
  private var converter: AVAudioConverter?
  private let outFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: targetRate, channels: 1, interleaved: false)!

  func start() throws {
    let input = engine.inputNode
    // The device's own format says whether a microphone is there. The node's output format
    // does not: with no microphone it still reports a default, and a tap then stops the
    // recorder with an error Swift cannot catch.
    let device = input.inputFormat(forBus: 0)
    guard device.sampleRate > 0, device.channelCount > 0 else {
      throw NSError(domain: "sotto", code: 1, userInfo: [NSLocalizedDescriptionKey: "This Mac sees no microphone right now. Connect or switch on the one you use, then run this again."])
    }
    // No format of our own on the tap: a device that changes its format as it opens (a headset
    // switching to its microphone) would stop the recorder with an error Swift cannot catch.
    input.installTap(onBus: 0, bufferSize: 2048, format: nil) { [weak self] buffer, _ in
      self?.take(buffer)
    }
    engine.prepare()
    try engine.start()
  }

  /// The converter for the format this piece of audio came in. Only the audio thread calls it.
  private func converter(for format: AVAudioFormat) -> AVAudioConverter? {
    if let converter, converter.inputFormat == format { return converter }
    converter = AVAudioConverter(from: format, to: outFormat)
    return converter
  }

  private func take(_ buffer: AVAudioPCMBuffer) {
    lock.lock()
    let on = recording
    lock.unlock()
    guard on, let converter = converter(for: buffer.format) else { return }
    let ratio = targetRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 16
    guard let out = AVAudioPCMBuffer(pcmFormat: outFormat, frameCapacity: capacity) else { return }
    var given = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if given {
        status.pointee = .noDataNow
        return nil
      }
      given = true
      status.pointee = .haveData
      return buffer
    }
    guard error == nil, let channel = out.floatChannelData?[0] else { return }
    var chunk = [Int16](repeating: 0, count: Int(out.frameLength))
    for i in 0..<Int(out.frameLength) {
      chunk[i] = Int16(max(-1, min(1, channel[i])) * 32767)
    }
    lock.lock()
    samples.append(contentsOf: chunk)
    lock.unlock()
  }

  func begin() {
    lock.lock()
    samples.removeAll(keepingCapacity: true)
    recording = true
    lock.unlock()
  }

  /// Waits a moment before closing, so the last word is whole.
  func end() -> [Int16] {
    Thread.sleep(forTimeInterval: 0.25)
    lock.lock()
    recording = false
    let out = samples
    lock.unlock()
    return out
  }

  func stop() {
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
  }
}

func wav(_ samples: [Int16]) -> Data {
  var data = Data()
  func put32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
  func put16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
  let bytes = UInt32(samples.count * 2)
  data.append(contentsOf: Array("RIFF".utf8))
  put32(36 + bytes)
  data.append(contentsOf: Array("WAVEfmt ".utf8))
  put32(16)
  put16(1)
  put16(1)
  put32(UInt32(targetRate))
  put32(UInt32(targetRate) * 2)
  put16(2)
  put16(16)
  data.append(contentsOf: Array("data".utf8))
  put32(bytes)
  samples.withUnsafeBufferPointer { pointer in
    pointer.withMemoryRebound(to: UInt8.self) { data.append(contentsOf: $0) }
  }
  return data
}

func say(_ text: String) {
  FileHandle.standardOutput.write((text + "\n").data(using: .utf8)!)
}

func microphoneAllowed() -> Bool {
  switch AVCaptureDevice.authorizationStatus(for: .audio) {
  case .authorized:
    return true
  case .notDetermined:
    let done = DispatchSemaphore(value: 0)
    var granted = false
    AVCaptureDevice.requestAccess(for: .audio) { ok in
      granted = ok
      done.signal()
    }
    done.wait()
    return granted
  default:
    return false
  }
}

let args = Array(CommandLine.arguments.dropFirst())
guard args.count >= 2 else {
  say("usage: sotto-record <sheet.json> <outDir> [--only id,id] [--redo]")
  exit(64)
}
let outDir = URL(fileURLWithPath: args[1], isDirectory: true)
let redo = args.contains("--redo")
var only: Set<String>?
if let flag = args.firstIndex(of: "--only"), flag + 1 < args.count {
  only = Set(args[flag + 1].split(separator: ",").map(String.init))
}

guard let sheetData = FileManager.default.contents(atPath: args[0]),
  let sheet = try? JSONDecoder().decode([Line].self, from: sheetData)
else {
  say("Could not read the sheet at \(args[0]).")
  exit(66)
}
try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)

guard microphoneAllowed() else {
  say("")
  say("The microphone is not allowed for the app this terminal runs in.")
  say("Open System Settings > Privacy & Security > Microphone, switch that app on, then run this again.")
  exit(77)
}

let wanted = sheet.filter { line in
  if let only, !only.contains(line.id) { return false }
  if redo || only != nil { return true }
  return !FileManager.default.fileExists(atPath: outDir.appendingPathComponent("\(line.id).wav").path)
}
if wanted.isEmpty {
  say("Every line is recorded. Add --redo to read them again.")
  exit(0)
}

let recorder = Recorder()
do {
  try recorder.start()
} catch {
  say("The microphone did not start: \(error.localizedDescription)")
  exit(70)
}

say("")
say("Sotto reading sheet: \(wanted.count) line\(wanted.count == 1 ? "" : "s"). Speak the way you dictate.")
say("Return starts a line, Return again ends it. Type r then Return to read a line again, q to stop.")

var index = 0
var saved = 0
while index < wanted.count {
  let line = wanted[index]
  say("")
  say("[\(index + 1)/\(wanted.count)] \(line.title)")
  say("    \(line.text)")
  FileHandle.standardOutput.write("    Return to start ".data(using: .utf8)!)
  guard let first = readLine() else { break }
  if first.lowercased() == "q" { break }
  recorder.begin()
  FileHandle.standardOutput.write("    ● recording, Return to end ".data(using: .utf8)!)
  let second = readLine()
  let samples = recorder.end()
  if second == nil { break }
  let peak = samples.map { abs(Int($0)) }.max() ?? 0
  let length = Double(samples.count) / targetRate
  if second?.lowercased() == "r" {
    say("    Again.")
    continue
  }
  if length < 0.4 || peak < 330 {
    say("    That was silent or too short (\(String(format: "%.1f", length)) s). Check the input device, then read it again.")
    continue
  }
  do {
    try wav(samples).write(to: outDir.appendingPathComponent("\(line.id).wav"), options: .atomic)
    saved += 1
    say("    Saved, \(String(format: "%.1f", length)) s.")
    index += 1
  } catch {
    say("    Could not save: \(error.localizedDescription)")
    break
  }
}
recorder.stop()
say("")
say("\(saved) of \(wanted.count) saved in \(outDir.path).")
