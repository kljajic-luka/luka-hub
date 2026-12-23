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
  /// The microphone went away in the middle of a take and did not come back. What was heard
  /// until then is still here: end the take. Called on the main queue.
  var onLost: (() -> Void)?

  private let queue = DispatchQueue(label: "sotto.recorder")
  private let lock = NSLock()
  private var engine = AVAudioEngine()
  private var converter: AVAudioConverter?
  private var running = false
  /// What a stopped or changed device means for the take. Only the recorder's queue touches it.
  private var life = MicrophoneLife()
  /// The device changed under a running take: close it when the take is over.
  private var stale = false
  private var capturing = false
  private var samples: [Float] = []
  private var coolDown: DispatchWorkItem?
  private var warmUntil = Date.distantPast
  private let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(Wav.sampleRate), channels: 1, interleaved: false)!

  init() {
    // Another microphone was plugged in or chosen, or a headset switched to its microphone.
    NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: nil) { [weak self] note in
      let changed = note.object as? AVAudioEngine
      self?.queue.async {
        // An engine that was already replaced has nothing to say.
        guard let self, self.running, changed === self.engine else { return }
        self.follow(self.life.changed(capturing: self.isCapturing, alive: self.engine.isRunning))
      }
    }
  }

  private var isCapturing: Bool {
    lock.lock()
    defer { lock.unlock() }
    return capturing
  }

  /// Does what the rule said. The samples of the take stay: a reopened microphone goes on with it.
  private func follow(_ step: MicrophoneLife.Step) {
    switch step {
    case .none: break
    case .close: stopEngine()
    case .closeAfterTake: stale = true
    case .reopen:
      closeEngine()
      do {
        try startEngine()
      } catch {
        queue.asyncAfter(deadline: .now() + 0.15) { [self] in
          guard isCapturing, !running else { return }
          follow(life.reopenFailed())
        }
      }
    case .giveUp:
      closeEngine()
      DispatchQueue.main.async { [weak self] in self?.onLost?() }
    }
  }

  /// Key down. Opens the microphone if it is closed and starts keeping audio.
  func begin() {
    lock.lock()
    samples.removeAll(keepingCapacity: true)
    capturing = true
    lock.unlock()
    queue.async { [self] in
      // An engine macOS stopped by itself is not open, whatever this class believes.
      guard life.begin(open: running, alive: engine.isRunning) == .reopen else { return }
      closeEngine()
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

  /// The microphone sent nothing. Close it, so the next take opens it fresh.
  func close() {
    queue.async { [self] in stopEngine() }
  }

  private func stopCapturing(keepWarm: Bool = true) -> [Float] {
    lock.lock()
    capturing = false
    let taken = samples
    samples.removeAll(keepingCapacity: true)
    lock.unlock()
    if stale { stopEngine() }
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
    guard !busy else { return }
    closeEngine()
  }

  private func closeEngine() {
    stale = false
    guard running else { return }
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
