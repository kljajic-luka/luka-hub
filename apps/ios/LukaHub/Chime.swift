import AVFoundation
import UIKit

/// Short start/stop chimes for the AirPods (ADR 0022: "start and stop chime"), plus a haptic.
/// The tones are synthesized, so there are no sound files to ship; AVAudioPlayer plays them on the
/// active route (AirPods when connected), which system sounds do not reliably do while recording.
@MainActor
enum Chime {
  private static var player: AVAudioPlayer?

  /// Rising two-note chime. The recorder is already running while it plays, so no words are lost.
  static func start() async {
    if HubSettings.hapticsEnabled {
      UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    }
    await play(notes: [660, 990])
  }

  /// Falling two-note chime.
  static func stop() async {
    if HubSettings.hapticsEnabled {
      UINotificationFeedbackGenerator().notificationOccurred(.success)
    }
    await play(notes: [990, 660])
  }

  private static func play(notes: [Double]) async {
    guard let data = wav(notes: notes), let p = try? AVAudioPlayer(data: data) else { return }
    p.volume = 0.6
    player = p
    p.play()
    try? await Task.sleep(nanoseconds: UInt64(p.duration * 1_000_000_000) + 50_000_000)
    player = nil
  }

  /// 16-bit mono PCM WAV with each note ~120 ms, soft attack and decay.
  private static func wav(notes: [Double]) -> Data? {
    let rate = 44_100.0
    let noteSeconds = 0.12
    let gapSeconds = 0.03
    var samples: [Int16] = []
    for (i, freq) in notes.enumerated() {
      let n = Int(rate * noteSeconds)
      for k in 0..<n {
        let t = Double(k) / rate
        let attack = min(1, t / 0.01)
        let decay = exp(-t * 18)
        let v = sin(2 * .pi * freq * t) * attack * decay * 0.5
        samples.append(Int16(max(-1, min(1, v)) * Double(Int16.max)))
      }
      if i < notes.count - 1 {
        samples.append(contentsOf: repeatElement(0, count: Int(rate * gapSeconds)))
      }
    }
    var data = Data()
    func put<T: FixedWidthInteger>(_ v: T) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
    let byteCount = UInt32(samples.count * 2)
    data.append(contentsOf: Array("RIFF".utf8)); put(UInt32(36) + byteCount)
    data.append(contentsOf: Array("WAVE".utf8))
    data.append(contentsOf: Array("fmt ".utf8)); put(UInt32(16)); put(UInt16(1)); put(UInt16(1))
    put(UInt32(rate)); put(UInt32(rate) * 2); put(UInt16(2)); put(UInt16(16))
    data.append(contentsOf: Array("data".utf8)); put(byteCount)
    for s in samples { put(s) }
    return data
  }
}
