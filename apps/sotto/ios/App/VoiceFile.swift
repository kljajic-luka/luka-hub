#if targetEnvironment(simulator)
import AVFoundation
import Foundation

/// A simulator hears nothing. For its tests a sound file of a synthetic voice stands in for the
/// microphone and goes the same way from there: piece by piece, in real time, through the same
/// rule. This file is not in an app for a phone.
final class VoiceFile {
  private let samples: AVAudioPCMBuffer
  private let deliver: (AVAudioPCMBuffer, TimeInterval) -> Void
  private let quiet = AVAudioPlayerNode()
  private var timer: DispatchSourceTimer?
  private var next: Int
  private let queue = DispatchQueue(label: "sotto.voice")
  private static let piece = 0.1

  static func fromEnvironment(into deliver: @escaping (AVAudioPCMBuffer, TimeInterval) -> Void) -> VoiceFile? {
    guard let path = ProcessInfo.processInfo.environment["SOTTO_VOICE"], let file = try? AVAudioFile(forReading: URL(fileURLWithPath: path)),
      let all = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)), (try? file.read(into: all)) != nil
    else { return nil }
    return VoiceFile(all, deliver)
  }

  private init(_ samples: AVAudioPCMBuffer, _ deliver: @escaping (AVAudioPCMBuffer, TimeInterval) -> Void) {
    self.samples = samples
    self.deliver = deliver
    next = Int(samples.frameLength)
  }

  /// He speaks a moment after the take begins, as a person does. Without that moment the first piece
  /// counts as heard before the press, and the first word is cut. Before and after, the room is quiet.
  func speak() { queue.async { self.next = -Int(self.samples.format.sampleRate * 0.2) } }

  /// Plays silence, so iOS lets the app go on in the background as it does for a real microphone.
  func play(on engine: AVAudioEngine) throws {
    engine.attach(quiet)
    let format = engine.outputNode.outputFormat(forBus: 0)
    engine.connect(quiet, to: engine.mainMixerNode, format: format)
    let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 48_000)!
    silence.frameLength = 48_000
    engine.prepare()
    try engine.start()
    quiet.scheduleBuffer(silence, at: nil, options: .loops)
    quiet.play()
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: Self.piece)
    timer.setEventHandler { [weak self] in self?.send() }
    timer.resume()
    self.timer = timer
  }

  func stop() {
    timer?.cancel()
    timer = nil
  }

  private func send() {
    let rate = samples.format.sampleRate
    let count = Int(rate * Self.piece)
    guard let piece = AVAudioPCMBuffer(pcmFormat: samples.format, frameCapacity: AVAudioFrameCount(count)), let from = samples.floatChannelData?[0], let to = piece.floatChannelData?[0] else { return }
    piece.frameLength = AVAudioFrameCount(count)
    for i in 0..<count {
      to[i] = (0..<Int(samples.frameLength)).contains(next + i) ? from[next + i] : 0.000_1
    }
    next += count
    deliver(piece, ProcessInfo.processInfo.systemUptime - Self.piece)
  }
}
#endif
