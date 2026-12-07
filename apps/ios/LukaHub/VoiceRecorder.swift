import ActivityKit
import AVFoundation
import Foundation
import OSLog

private let log = Logger(subsystem: "com.kljajicluka.lukahub", category: "voice")

/// A finished recording kept on the phone until the hub page has copied it (ADR 0022).
struct NativeRecording: Codable {
  var id: String
  var createdAt: Date
  var seconds: Double
  var bytes: Int
  var mimeType: String = "audio/mp4"
}

enum VoiceError: LocalizedError {
  case micDenied
  case busy
  case notRecording
  case notFound
  case failed(String)

  var errorDescription: String? {
    switch self {
    case .micDenied: return "Microphone access is off. Turn it on in Settings → Luka Hub."
    case .busy: return "Already recording"
    case .notRecording: return "Not recording"
    case .notFound: return "Recording not found on the phone"
    case .failed(let message): return message
    }
  }
}

/// Native voice recorder that keeps going while the phone is locked: `.playAndRecord` with AirPods
/// (Bluetooth HFP) input, AAC m4a, `UIBackgroundModes: audio`. Calls/Siri pause it and it resumes
/// afterwards. Files live in Application Support/Recordings until the page deletes them.
@MainActor
final class VoiceRecorder: NSObject, ObservableObject, AVAudioRecorderDelegate {
  static let shared = VoiceRecorder()
  static let maxSeconds: TimeInterval = 30 * 60

  enum State: String { case idle, starting, recording, paused }

  @Published private(set) var state: State = .idle
  @Published private(set) var inputName = "iPhone microphone"

  /// Called on every state change (start, pause, resume, stop, input change), for the web page.
  var onChange: ((_ event: String) -> Void)?

  private var recorder: AVAudioRecorder?
  private var current: NativeRecording?
  private var accumulated: TimeInterval = 0
  private var runningSince: Date?
  private var tick: Timer?
  private var activity: Activity<RecordingActivityAttributes>?

  private override init() {
    super.init()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(onInterruption(_:)),
                       name: AVAudioSession.interruptionNotification, object: nil)
    center.addObserver(self, selector: #selector(onRouteChange(_:)),
                       name: AVAudioSession.routeChangeNotification, object: nil)
    StopRecordingIntent.handler = { await VoiceRecorder.shared.stopFromLockScreen() }
  }

  // MARK: - Files

  static var folder: URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    let dir = base.appendingPathComponent("Recordings", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  static func audioURL(_ id: String) -> URL { folder.appendingPathComponent("\(id).m4a") }
  private static func metaURL(_ id: String) -> URL { folder.appendingPathComponent("\(id).json") }

  var elapsed: TimeInterval {
    accumulated + (runningSince.map { Date().timeIntervalSince($0) } ?? 0)
  }

  var currentId: String? { current?.id }

  /// Finished recordings still on the phone (not the one being recorded), oldest first.
  func pending() -> [NativeRecording] {
    let files = (try? FileManager.default.contentsOfDirectory(at: Self.folder, includingPropertiesForKeys: nil)) ?? []
    return files
      .filter { $0.pathExtension == "m4a" }
      .map { $0.deletingPathExtension().lastPathComponent }
      .filter { $0 != current?.id }
      .compactMap { recording(id: $0) }
      .sorted { $0.createdAt < $1.createdAt }
  }

  func recording(id: String) -> NativeRecording? {
    let audio = Self.audioURL(id)
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: audio.path) else { return nil }
    let bytes = (attrs[.size] as? NSNumber)?.intValue ?? 0
    if let data = try? Data(contentsOf: Self.metaURL(id)),
       var meta = try? JSONDecoder().decode(NativeRecording.self, from: data) {
      meta.bytes = bytes
      return meta
    }
    // Recorded but the app was killed before stop wrote the metadata: measure the file.
    var seconds = 0.0
    if let file = try? AVAudioFile(forReading: audio), file.fileFormat.sampleRate > 0 {
      seconds = Double(file.length) / file.fileFormat.sampleRate
    }
    let created = (attrs[.creationDate] as? Date) ?? Date()
    return NativeRecording(id: id, createdAt: created, seconds: seconds, bytes: bytes)
  }

  func read(id: String, offset: Int, length: Int) throws -> Data {
    guard id != current?.id, let handle = try? FileHandle(forReadingFrom: Self.audioURL(id)) else {
      throw VoiceError.notFound
    }
    defer { try? handle.close() }
    try handle.seek(toOffset: UInt64(max(0, offset)))
    return try handle.read(upToCount: max(0, length)) ?? Data()
  }

  func delete(id: String) {
    guard id != current?.id else { return }
    try? FileManager.default.removeItem(at: Self.audioURL(id))
    try? FileManager.default.removeItem(at: Self.metaURL(id))
  }

  // MARK: - Recording

  func start() async throws -> NativeRecording {
    guard state == .idle else { throw VoiceError.busy }
    state = .starting
    do {
      guard await AVAudioApplication.requestRecordPermission() else { throw VoiceError.micDenied }
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .default,
                              options: [.allowBluetoothHFP, .defaultToSpeaker])
      try session.setActive(true)
      updateInputName()
      await Chime.start()

      let id = Self.newId()
      let rec = try makeRecorder(url: Self.audioURL(id))
      guard rec.record() else { throw VoiceError.failed("The recorder did not start") }
      recorder = rec
      current = NativeRecording(id: id, createdAt: Date(), seconds: 0, bytes: 0)
      accumulated = 0
      runningSince = Date()
      state = .recording
      startTicking()
      startActivity()
      onChange?("started")
      return current!
    } catch {
      recorder = nil
      current = nil
      state = .idle
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      throw error
    }
  }

  @discardableResult
  func stop(reason: String = "stopped") async throws -> NativeRecording {
    guard var rec = current, let recorder else { throw VoiceError.notRecording }
    let seconds = elapsed
    recorder.stop()
    self.recorder = nil
    current = nil
    runningSince = nil
    accumulated = 0
    tick?.invalidate()
    tick = nil
    state = .idle
    rec.seconds = seconds
    rec.bytes = ((try? FileManager.default.attributesOfItem(atPath: Self.audioURL(rec.id).path))?[.size] as? NSNumber)?.intValue ?? 0
    if let data = try? JSONEncoder().encode(rec) { try? data.write(to: Self.metaURL(rec.id)) }
    await endActivity()
    await Chime.stop()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    onChange?(reason)
    return rec
  }

  /// Stop button on the Live Activity.
  func stopFromLockScreen() async {
    _ = try? await stop(reason: "stopped-remotely")
  }

  private func makeRecorder(url: URL) throws -> AVAudioRecorder {
    // 16 kHz mono AAC is plenty for whisper (it resamples to 16 kHz anyway): ~6 MB per 30 minutes.
    var lastError: Error?
    for rate in [16_000.0, 44_100.0] {
      let settings: [String: Any] = [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVSampleRateKey: rate,
        AVNumberOfChannelsKey: 1,
        AVEncoderBitRateKey: rate < 20_000 ? 32_000 : 64_000,
        AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
      ]
      do {
        let rec = try AVAudioRecorder(url: url, settings: settings)
        rec.delegate = self
        if rec.prepareToRecord() { return rec }
      } catch {
        lastError = error
      }
    }
    throw lastError ?? VoiceError.failed("Could not prepare the recorder")
  }

  private static func newId() -> String {
    let f = DateFormatter()
    f.dateFormat = "yyyyMMdd-HHmmss"
    f.locale = Locale(identifier: "en_US_POSIX")
    return "ios-\(f.string(from: Date()))-\(UUID().uuidString.prefix(6).lowercased())"
  }

  private func startTicking() {
    tick?.invalidate()
    tick = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
      Task { @MainActor in
        let me = VoiceRecorder.shared
        if me.state == .recording, me.elapsed >= VoiceRecorder.maxSeconds {
          _ = try? await me.stop(reason: "limit")
        }
      }
    }
  }

  private func pause() {
    guard state == .recording else { return }
    recorder?.pause()
    if let since = runningSince { accumulated += Date().timeIntervalSince(since) }
    runningSince = nil
    state = .paused
    updateActivity()
    onChange?("paused")
  }

  private func resume() {
    guard state == .paused, let recorder else { return }
    try? AVAudioSession.sharedInstance().setActive(true)
    if recorder.record() {
      runningSince = Date()
      state = .recording
      updateActivity()
      onChange?("resumed")
    }
  }

  private func updateInputName() {
    let input = AVAudioSession.sharedInstance().currentRoute.inputs.first
    inputName = input == nil || input?.portType == .builtInMic ? "iPhone microphone" : input!.portName
  }

  // MARK: - Interruptions (calls, Siri, alarms) and AirPods coming and going

  @objc private nonisolated func onInterruption(_ note: Notification) {
    guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
    Task { @MainActor in
      switch type {
      case .began: self.pause()
      case .ended: self.resume()
      @unknown default: break
      }
    }
  }

  @objc private nonisolated func onRouteChange(_ note: Notification) {
    Task { @MainActor in
      guard self.state == .recording || self.state == .paused else { return }
      let before = self.inputName
      self.updateInputName()
      if before != self.inputName { self.onChange?("input") }
    }
  }

  nonisolated func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
    Task { @MainActor in _ = try? await self.stop(reason: "error") }
  }

  // MARK: - Live Activity

  private func contentState() -> RecordingActivityAttributes.ContentState {
    RecordingActivityAttributes.ContentState(
      timerStart: Date().addingTimeInterval(-elapsed),
      elapsed: elapsed,
      paused: state == .paused,
      limitSeconds: Self.maxSeconds
    )
  }

  private func startActivity() {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      log.info("Live Activities are off for Luka Hub")
      return
    }
    let content = ActivityContent(state: contentState(), staleDate: Date().addingTimeInterval(Self.maxSeconds + 60))
    do {
      activity = try Activity.request(attributes: RecordingActivityAttributes(inputName: inputName), content: content)
    } catch {
      log.error("Live Activity failed: \(error.localizedDescription, privacy: .public)")
    }
  }

  private func updateActivity() {
    guard let activity else { return }
    let content = ActivityContent(state: contentState(), staleDate: nil)
    Task { await activity.update(content) }
  }

  private func endActivity() async {
    guard let activity else { return }
    self.activity = nil
    await activity.end(nil, dismissalPolicy: .immediate)
  }
}
