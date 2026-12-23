import AVFoundation
import Foundation
import SottoCore

/// The microphone of the phone, open for as long as the hold lasts. What it hears goes to
/// `KeptAudio`, which throws away everything outside a take as it arrives.
final class Microphone: @unchecked Sendable {
  /// Whether anything at all was heard in a piece, whether it sounds like a voice, and when.
  /// Called on the main queue, and only while a take runs.
  var onHeard: ((_ anything: Bool, _ hearing: Bool, _ at: TimeInterval) -> Void)?

  private var engine: AVAudioEngine?
  private var converter: AVAudioConverter?
  private let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(Wav.sampleRate), channels: 1, interleaved: false)!

  private let lock = NSLock()
  private var kept = KeptAudio()
  private var envelope = InputEnvelope()
  private var waiting: (([Float]) -> Void)?
  /// The next piece belongs to a new take, and the converter still holds a trace of the last one.
  private var startsFresh = false
  #if targetEnvironment(simulator)
  private var voice: VoiceFile?
  #endif

  var isAlive: Bool { engine?.isRunning ?? false }

  func owns(_ object: Any?) -> Bool { object as? AVAudioEngine === engine && engine != nil }

  /// Opens the microphone, beside whatever else is playing. Headphones keep their good sound:
  /// their own microphone would turn music into a phone call for as long as the hold lasts, and
  /// the phone is in his hand.
  func open() throws {
    close(finishing: false)
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .allowBluetoothA2DP, .defaultToSpeaker])
    // Without this the tick at the start of a take would not be felt while the microphone is open.
    try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)
    try session.setActive(true)
    let engine = AVAudioEngine()
    #if targetEnvironment(simulator)
    if let voice = VoiceFile.fromEnvironment(into: { [weak self] in self?.arrived($0, heardAt: $1) }) {
      self.voice = voice
      try voice.play(on: engine)
      self.engine = engine
      return
    }
    #endif
    var failed: Error?
    let raised = SottoCatch {
      let input = engine.inputNode
      let format = input.inputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else {
        failed = CocoaError(.featureUnsupported)
        return
      }
      // No format of its own: a device can change it in the moment it opens (see the Mac's Recorder).
      input.installTap(onBus: 0, bufferSize: 1600, format: nil) { [weak self] buffer, when in
        let length = Double(buffer.frameLength) / buffer.format.sampleRate
        self?.arrived(buffer, heardAt: when.isHostTimeValid ? AVAudioTime.seconds(forHostTime: when.hostTime) : Place.now - length)
      }
      engine.prepare()
      do { try engine.start() } catch { failed = error }
    }
    if raised != nil || failed != nil {
      _ = SottoCatch { engine.inputNode.removeTap(onBus: 0) }
      throw failed ?? CocoaError(.featureUnsupported)
    }
    self.engine = engine
  }

  /// Closes it for good. The orange dot goes. A take that was ending gives what it has.
  func close() {
    close(finishing: true)
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func close(finishing: Bool) {
    if let engine {
      _ = SottoCatch {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
      }
    }
    engine = nil
    #if targetEnvironment(simulator)
    voice?.stop()
    voice = nil
    #endif
    if finishing { finish() }
  }

  // MARK: A take

  func begin(from start: TimeInterval) {
    lock.lock()
    kept.begin(from: start)
    startsFresh = true
    envelope = InputEnvelope()
    lock.unlock()
    #if targetEnvironment(simulator)
    voice?.speak()
    #endif
  }

  /// Ends the take at this moment and gives its samples when the last piece has arrived.
  /// Main queue in and out.
  func end(at stop: TimeInterval, _ done: @escaping ([Float]) -> Void) {
    lock.lock()
    kept.end(at: stop)
    waiting = done
    lock.unlock()
    // A microphone that sends nothing never sends the last piece either.
    DispatchQueue.main.asyncAfter(deadline: .now() + max(0, stop - Place.now) + 0.4) { [weak self] in self?.finish() }
  }

  func throwAway() {
    lock.lock()
    _ = kept.take()
    waiting = nil
    lock.unlock()
    Gauge.level.write(.init(at: Place.now, level: 0))
  }

  private func finish() {
    lock.lock()
    let done = waiting
    waiting = nil
    let samples = done == nil ? [] : kept.take()
    lock.unlock()
    done?(samples)
  }

  // MARK: What arrives

  /// On the audio thread.
  func arrived(_ buffer: AVAudioPCMBuffer, heardAt start: TimeInterval) {
    lock.lock()
    let keeping = kept.isKeeping
    if keeping, startsFresh { (converter, startsFresh) = (nil, false) }
    lock.unlock()
    // Outside a take the piece ends here. It is not converted, measured or stored.
    guard keeping, let piece = converted(buffer), let channel = piece.floatChannelData?[0] else { return }
    let samples = UnsafeBufferPointer(start: channel, count: Int(piece.frameLength))
    let loudness = InputEnvelope.rms(samples)
    lock.lock()
    let complete = kept.feed(samples, heardAt: start)
    envelope.feed(rms: loudness)
    let (level, hearing) = (envelope.level, envelope.hearing)
    lock.unlock()
    Gauge.level.write(.init(at: Place.now, level: Double(level)))
    DispatchQueue.main.async { [weak self] in
      self?.onHeard?(loudness > MicrophoneSound.anything, hearing, Place.now)
      if complete { self?.finish() }
    }
  }

  private func converted(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    if converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: target) }
    let room = AVAudioFrameCount(Double(buffer.frameLength) * target.sampleRate / buffer.format.sampleRate) + 32
    guard let converter, let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: room) else { return nil }
    var given = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      status.pointee = given ? .noDataNow : .haveData
      defer { given = true }
      return given ? nil : buffer
    }
    return error == nil && out.frameLength > 0 ? out : nil
  }
}
