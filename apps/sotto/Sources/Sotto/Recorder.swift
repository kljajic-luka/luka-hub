import AVFoundation
import Foundation
import SottoCore

/// The microphone, as 16 kHz mono samples.
///
/// Recording starts with the key going down, before anything shows, so the first word is kept
/// (ADR 0083 decision 3). The microphone then stays open for a minute after a take, so the next
/// one starts without a gap, and closes by itself.
final class Recorder {
  /// How long the microphone stays open after a take.
  static let warmFor: TimeInterval = 60
  /// Audio reaches the app in pieces of about a tenth of a second. Waiting this long after the
  /// key comes up keeps the last word whole.
  static let tail: TimeInterval = 0.18

  /// The loudness of each piece of audio while a take is recording. Called on the main queue.
  var onLoudness: ((Float) -> Void)?
  /// The microphone failed to open. Called on the main queue.
  var onFailure: ((String) -> Void)?

  private let queue = DispatchQueue(label: "sotto.recorder")
  private let lock = NSLock()
  private var engine = AVAudioEngine()
  private var converter: AVAudioConverter?
  private var running = false
  private var capturing = false
  private var samples: [Float] = []
  private var coolDown: DispatchWorkItem?
  private var warmUntil = Date.distantPast
  private let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(Wav.sampleRate), channels: 1, interleaved: false)!

  init() {
    // Another microphone was plugged in or chosen: open it fresh on the next take.
    NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: nil) { [weak self] _ in
      self?.queue.async { self?.stopEngine() }
    }
  }

  /// Key down. Opens the microphone if it is closed and starts keeping audio.
  func begin() {
    lock.lock()
    samples.removeAll(keepingCapacity: true)
    capturing = true
    lock.unlock()
    queue.async { [self] in
      guard !running else { return }
      do {
        try startEngine()
      } catch {
        lock.lock()
        capturing = false
        lock.unlock()
        let message = error.localizedDescription
        DispatchQueue.main.async { self.onFailure?(message) }
      }
    }
  }

  /// The take is over. Gives its samples once the last piece of audio has arrived.
  func end(_ done: @escaping ([Float]) -> Void) {
    queue.asyncAfter(deadline: .now() + Self.tail) { [self] in
      let taken = stopCapturing()
      DispatchQueue.main.async { done(taken) }
    }
  }

  /// Not a take after all: the key was part of a shortcut. The audio is thrown away, and the
  /// microphone closes at once unless a real take left it open.
  func discard() {
    queue.async { [self] in _ = stopCapturing(keepWarm: false) }
  }

  private func stopCapturing(keepWarm: Bool = true) -> [Float] {
    lock.lock()
    capturing = false
    let taken = samples
    samples.removeAll(keepingCapacity: true)
    lock.unlock()
    if keepWarm {
      let work = DispatchWorkItem { [weak self] in self?.stopEngine() }
      coolDown?.cancel()
      coolDown = work
      warmUntil = Date().addingTimeInterval(Self.warmFor)
      queue.asyncAfter(deadline: .now() + Self.warmFor, execute: work)
    } else if Date() >= warmUntil {
      stopEngine()
    }
    return taken
  }

  private func startEngine() throws {
    engine = AVAudioEngine()
    let input = engine.inputNode
    // The device's own format says whether a microphone is there. The node's output format
    // does not: with no microphone it still reports a default, and a tap then stops the app
    // with an error Swift cannot catch.
    let format = input.inputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      throw NSError(domain: "sotto", code: 1, userInfo: [NSLocalizedDescriptionKey: "No microphone was found."])
    }
    converter = nil
    // The tap names no format of its own. A device can change its format in the moment it opens
    // (a headset switching to its microphone), and a tap asked for the old one stops the app with
    // an error Swift cannot catch. So the tap takes what the device gives, and every piece of
    // audio says which format it is in.
    input.installTap(onBus: 0, bufferSize: 1600, format: nil) { [weak self] buffer, _ in
      self?.take(buffer)
    }
    engine.prepare()
    try engine.start()
    running = true
  }

  private func stopEngine() {
    lock.lock()
    let busy = capturing
    lock.unlock()
    guard running, !busy else { return }
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    running = false
  }

  /// The converter for the format this piece of audio came in. Only the audio thread calls it.
  private func converter(for format: AVAudioFormat) -> AVAudioConverter? {
    if let converter, converter.inputFormat == format { return converter }
    converter = AVAudioConverter(from: format, to: target)
    return converter
  }

  private func take(_ buffer: AVAudioPCMBuffer) {
    lock.lock()
    let on = capturing
    lock.unlock()
    guard on, let converter = converter(for: buffer.format) else { return }
    let ratio = target.sampleRate / buffer.format.sampleRate
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32) else { return }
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
    guard error == nil, out.frameLength > 0, let channel = out.floatChannelData?[0] else { return }
    let piece = UnsafeBufferPointer(start: channel, count: Int(out.frameLength))
    let loudness = InputEnvelope.rms(piece)
    lock.lock()
    samples.append(contentsOf: piece)
    lock.unlock()
    DispatchQueue.main.async { [weak self] in self?.onLoudness?(loudness) }
  }
}
