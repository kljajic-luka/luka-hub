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
/// (Bluetooth HFP) input, AAC m4a, `UIBackgroundModes: audio`. Interruptions (calls/Siri) cleanly
/// finalize the current `.part` segment and start a fresh segment on resume, stitched via
/// `AVMutableComposition` on stop so multi-minute notes survive calls and route switches intact.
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
  private var segmentURLs: [URL] = []
  private var segmentIndex = 0
  private var accumulated: TimeInterval = 0
  private var runningSince: Date?
  private var tick: Timer?
  private var activity: Activity<RecordingActivityAttributes>?
  private var isStopping = false
  /// Closes the audio session a while after the last note (see `keepWarm`).
  private var coolDown: Task<Void, Never>?
  /// How long the session stays open after a finger-down or a finished note.
  static let warmSeconds: Double = 60

  private override init() {
    super.init()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(onInterruption(_:)),
                       name: AVAudioSession.interruptionNotification, object: nil)
    center.addObserver(self, selector: #selector(onRouteChange(_:)),
                       name: AVAudioSession.routeChangeNotification, object: nil)
    StopRecordingIntent.handler = { await VoiceRecorder.shared.stopFromLockScreen() }
  }

  // MARK: - Files & Validation

  static var folder: URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    let dir = base.appendingPathComponent("Recordings", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  static func isValidId(_ id: String) -> Bool {
    guard !id.isEmpty, id.count <= 80 else { return false }
    return id.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil
  }

  static func audioURL(_ id: String) -> URL {
    let clean = isValidId(id) ? id : "invalid"
    return folder.appendingPathComponent("\(clean).m4a").standardizedFileURL
  }

  private static func segmentURL(_ id: String, index: Int) -> URL {
    folder.appendingPathComponent("\(id).part-\(index).m4a").standardizedFileURL
  }

  private static func metaURL(_ id: String) -> URL {
    let clean = isValidId(id) ? id : "invalid"
    return folder.appendingPathComponent("\(clean).json").standardizedFileURL
  }

  private static func fileSize(_ url: URL) -> Int {
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path) else { return 0 }
    return (attrs[.size] as? NSNumber)?.intValue ?? 0
  }

  var elapsed: TimeInterval {
    accumulated + (runningSince.map { Date().timeIntervalSince($0) } ?? 0)
  }

  var currentId: String? { current?.id }

  /// Finished non-empty recordings still on the phone (not active, not temp `.part-` segments), oldest first.
  func pending() -> [NativeRecording] {
    let files = (try? FileManager.default.contentsOfDirectory(at: Self.folder, includingPropertiesForKeys: nil)) ?? []
    return files
      .filter { $0.pathExtension == "m4a" && !$0.lastPathComponent.contains(".part-") }
      .map { $0.deletingPathExtension().lastPathComponent }
      .filter { Self.isValidId($0) && $0 != current?.id }
      .compactMap { recording(id: $0) }
      .filter { $0.bytes > 0 }
      .sorted { $0.createdAt < $1.createdAt }
  }

  func recording(id: String) -> NativeRecording? {
    guard Self.isValidId(id) else { return nil }
    let audio = Self.audioURL(id)
    guard audio.deletingLastPathComponent() == Self.folder.standardizedFileURL,
          let attrs = try? FileManager.default.attributesOfItem(atPath: audio.path) else { return nil }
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
    guard Self.isValidId(id), id != current?.id else { throw VoiceError.notFound }
    let audio = Self.audioURL(id)
    guard audio.deletingLastPathComponent() == Self.folder.standardizedFileURL,
          let handle = try? FileHandle(forReadingFrom: audio) else {
      throw VoiceError.notFound
    }
    defer { try? handle.close() }
    try handle.seek(toOffset: UInt64(max(0, offset)))
    return try handle.read(upToCount: max(0, length)) ?? Data()
  }

  func delete(id: String) {
    guard Self.isValidId(id), id != current?.id else { return }
    let audio = Self.audioURL(id)
    guard audio.deletingLastPathComponent() == Self.folder.standardizedFileURL else { return }
    try? FileManager.default.removeItem(at: audio)
    try? FileManager.default.removeItem(at: Self.metaURL(id))
  }

  // MARK: - Warm session

  /// Opens the audio session when the finger lands on the mic button, so a Bluetooth headset is
  /// already switching to its call profile (1-2 s on AirPods) before the tap ends. Never asks for
  /// permission: the first ever tap does that in `start`.
  func prepare() {
    guard state == .idle, !isStopping, AVAudioApplication.shared.recordPermission == .granted else { return }
    do {
      try activateSession()
      keepWarm()
    } catch {
      log.error("Could not prepare the audio session: \(error.localizedDescription, privacy: .public)")
    }
  }

  private func activateSession() throws {
    let session = AVAudioSession.sharedInstance()
    if session.category != .playAndRecord || !session.categoryOptions.contains(.allowBluetoothHFP) {
      try session.setCategory(.playAndRecord, mode: .default,
                              options: [.allowBluetoothHFP, .defaultToSpeaker])
    }
    try session.setActive(true)
    updateInputName()
  }

  /// Keeps the session (and the headset's mic route) open for the next note, then lets other
  /// audio resume. The cost: AirPods play in call quality, and music stays paused, for that minute.
  private func keepWarm() {
    coolDown?.cancel()
    coolDown = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(Self.warmSeconds * 1_000_000_000))
      guard !Task.isCancelled, let self, self.state == .idle, !self.isStopping else { return }
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  // MARK: - Recording

  func start() async throws -> NativeRecording {
    guard state == .idle, !isStopping else { throw VoiceError.busy }
    state = .starting
    let id = Self.newId()
    let part0 = Self.segmentURL(id, index: 0)
    do {
      guard await AVAudioApplication.requestRecordPermission() else { throw VoiceError.micDenied }
      coolDown?.cancel()
      coolDown = nil
      try activateSession()

      // Record first, chime alongside: waiting for the chime (~0.3 s) lost the first words.
      let rec = try makeRecorder(url: part0)
      guard rec.record() else { throw VoiceError.failed("The recorder did not start") }
      Task { await Chime.start() }
      recorder = rec
      segmentURLs = [part0]
      segmentIndex = 1
      current = NativeRecording(id: id, createdAt: Date(), seconds: 0, bytes: 0)
      accumulated = 0
      runningSince = Date()
      state = .recording
      startTicking()
      startActivity()
      onChange?("started")
      return current!
    } catch {
      try? FileManager.default.removeItem(at: part0)
      recorder = nil
      segmentURLs = []
      segmentIndex = 0
      current = nil
      runningSince = nil
      accumulated = 0
      state = .idle
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      throw error
    }
  }

  @discardableResult
  func stop(reason: String = "stopped") async throws -> NativeRecording {
    guard !isStopping else { throw VoiceError.busy }
    guard (state == .recording || state == .paused), var rec = current else {
      throw VoiceError.notRecording
    }
    isStopping = true
    defer { isStopping = false }

    let seconds = elapsed
    recorder?.stop()
    recorder = nil
    let parts = segmentURLs
    segmentURLs = []
    segmentIndex = 0
    current = nil
    runningSince = nil
    accumulated = 0
    tick?.invalidate()
    tick = nil
    state = .idle

    let finalURL = Self.audioURL(rec.id)
    let validParts = parts.filter { Self.fileSize($0) > 0 }
    await Self.stitchSegments(validParts, to: finalURL)
    for part in parts {
      try? FileManager.default.removeItem(at: part)
    }

    rec.seconds = seconds
    rec.bytes = Self.fileSize(finalURL)
    if rec.bytes > 0, let data = try? JSONEncoder().encode(rec) {
      try? data.write(to: Self.metaURL(rec.id))
    }
    await endActivity()
    await Chime.stop()
    keepWarm()
    onChange?(reason)
    return rec
  }

  /// Stop button on the Live Activity.
  func stopFromLockScreen() async {
    _ = try? await stop(reason: "stopped-remotely")
  }

  private static func stitchSegments(_ parts: [URL], to dest: URL) async {
    guard !parts.isEmpty else { return }
    try? FileManager.default.removeItem(at: dest)
    if parts.count == 1 {
      try? FileManager.default.moveItem(at: parts[0], to: dest)
      return
    }

    let composition = AVMutableComposition()
    guard let compTrack = composition.addMutableTrack(
      withMediaType: .audio,
      preferredTrackID: kCMPersistentTrackID_Invalid
    ) else {
      try? FileManager.default.moveItem(at: parts[0], to: dest)
      return
    }

    var cursor = CMTime.zero
    for url in parts {
      let asset = AVURLAsset(url: url)
      guard let tracks = try? await asset.loadTracks(withMediaType: .audio),
            let track = tracks.first,
            let duration = try? await asset.load(.duration),
            duration.isValid && duration > .zero else { continue }
      do {
        try compTrack.insertTimeRange(CMTimeRange(start: .zero, duration: duration), of: track, at: cursor)
        cursor = CMTimeAdd(cursor, duration)
      } catch {
        log.error("Failed appending segment \(url.lastPathComponent, privacy: .public): \(error.localizedDescription, privacy: .public)")
      }
    }

    guard cursor > .zero,
          let exporter = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetAppleM4A) else {
      if let largest = parts.max(by: { fileSize($0) < fileSize($1) }) {
        try? FileManager.default.moveItem(at: largest, to: dest)
      }
      return
    }
    exporter.outputURL = dest
    exporter.outputFileType = .m4a
    await withCheckedContinuation { cont in
      exporter.exportAsynchronously { cont.resume() }
    }
    if exporter.status != .completed || fileSize(dest) == 0 {
      log.error("Stitch export failed (\(exporter.error?.localizedDescription ?? "unknown", privacy: .public)); keeping largest segment")
      try? FileManager.default.removeItem(at: dest)
      if let largest = parts.max(by: { fileSize($0) < fileSize($1) }) {
        try? FileManager.default.moveItem(at: largest, to: dest)
      }
    }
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
    recorder?.stop()
    recorder = nil
    if let since = runningSince { accumulated += Date().timeIntervalSince(since) }
    runningSince = nil
    state = .paused
    updateActivity()
    onChange?("paused")
  }

  private func resume() {
    guard state == .paused, let recId = current?.id else { return }
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setActive(true)
    } catch {
      log.error("Session reactivate failed on resume: \(error.localizedDescription, privacy: .public)")
      return
    }
    updateInputName()
    let partURL = Self.segmentURL(recId, index: segmentIndex)
    do {
      let nextRec = try makeRecorder(url: partURL)
      guard nextRec.record() else {
        try? FileManager.default.removeItem(at: partURL)
        return
      }
      segmentURLs.append(partURL)
      segmentIndex += 1
      recorder = nextRec
      runningSince = Date()
      state = .recording
      updateActivity()
      onChange?("resumed")
    } catch {
      try? FileManager.default.removeItem(at: partURL)
      log.error("Segment resume failed: \(error.localizedDescription, privacy: .public)")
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
      if before != self.inputName {
        self.updateActivity()
        self.onChange?("input")
      }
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
      limitSeconds: Self.maxSeconds,
      inputName: inputName
    )
  }

  private func activityStaleDate() -> Date {
    Date().addingTimeInterval(max(60, Self.maxSeconds - elapsed + 60))
  }

  private func startActivity() {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      log.info("Live Activities are off for Luka Hub")
      return
    }
    let content = ActivityContent(state: contentState(), staleDate: activityStaleDate())
    do {
      activity = try Activity.request(attributes: RecordingActivityAttributes(inputName: inputName), content: content)
    } catch {
      log.error("Live Activity failed: \(error.localizedDescription, privacy: .public)")
    }
  }

  private func updateActivity() {
    guard let activity else { return }
    let content = ActivityContent(state: contentState(), staleDate: activityStaleDate())
    Task { await activity.update(content) }
  }

  private func endActivity() async {
    guard let activity else { return }
    self.activity = nil
    await activity.end(nil, dismissalPolicy: .immediate)
  }
}
