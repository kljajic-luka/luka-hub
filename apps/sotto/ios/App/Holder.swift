import AVFoundation
import Observation
import SottoCore
import UIKit

/// Holds the microphone behind the other apps and records when the keyboard asks (ADR 0086).
/// `PhoneDesk` decides everything. This does what it says.
@MainActor @Observable
final class Holder {
  static let shared = Holder()

  private(set) var isHolding = false
  private(set) var isTaking = false
  /// When the microphone closes if no take comes.
  private(set) var closesAt: Date?
  private(set) var ended: PhoneHold.End?
  private(set) var microphoneDidNotOpen = false
  private(set) var allowed = AVAudioApplication.shared.recordPermission
  /// Counts up when a take was saved, so the list reads it.
  private(set) var saved = 0

  var minutes: Int {
    didSet {
      Place.settings.set(minutes, forKey: Self.minutesKey)
      desk.setMinutes(minutes)
      show()
    }
  }

  private static let minutesKey = "holdMinutes"
  @ObservationIgnored private var desk: PhoneDesk
  @ObservationIgnored private let microphone = Microphone()
  @ObservationIgnored private var hearing = false
  @ObservationIgnored private var timer: Timer?
  @ObservationIgnored private var told: TimeInterval = 0
  @ObservationIgnored private var started: TimeInterval = 0

  private init() {
    let minutes = PhoneHold.minutes(Place.settings.object(forKey: Self.minutesKey) as? Int)
    self.minutes = minutes
    desk = PhoneDesk(minutes: minutes)
    microphone.onHeard = { [weak self] anything, hearing, at in
      MainActor.assumeIsolated { self?.heard(anything, hearing, at) }
    }
    _ = Wire.takeAsks()
    Signal.listen(.ask) { MainActor.assumeIsolated { Holder.shared.readAsks() } }
    watchDevice()
    tell()
  }

  // MARK: The hold

  /// Opens the microphone at once. Asks for the permission when nobody has yet.
  func open() {
    Task {
      if allowed == .undetermined { _ = await AVAudioApplication.requestRecordPermission() }
      refresh()
      guard allowed == .granted else { return tell() }
      if !microphone.isAlive {
        do {
          try microphone.open()
        } catch {
          microphoneDidNotOpen = true
          return tell()
        }
      }
      microphoneDidNotOpen = false
      apply(desk.opened(at: Place.now))
    }
  }

  func close() { apply(desk.closed(.byHand, at: Place.now)) }

  /// The permission can change in Settings while the app is away.
  func refresh() {
    allowed = AVAudioApplication.shared.recordPermission
    tell()
  }

  private func readAsks() {
    for ask in Wire.takeAsks() { apply(desk.asked(ask, at: Place.now)) }
  }

  private func heard(_ anything: Bool, _ hearing: Bool, _ at: TimeInterval) {
    self.hearing = hearing
    desk.heard(anything: anything, hearing: hearing, at: at)
  }

  private func tick() {
    // A signal can be lost. The file is still there.
    readAsks()
    let now = Place.now
    apply(desk.tick(at: now, keyboardSeen: Gauge.keyboard.read()?.at, hearing: hearing))
    if desk.hold.isOpen, now - told >= 1 { tell() }
  }

  private func apply(_ effects: [PhoneDesk.Effect]) {
    for effect in effects {
      switch effect {
      case .keep(let start):
        hearing = false
        started = start
        microphone.begin(from: start)
      case .save(let take, let how, let mode, let stop):
        let elapsed = stop - started
        let tail = how == .normal && desk.hold.isOpen ? KeptAudio.tail : 0
        microphone.end(at: stop + tail) { [weak self] samples in
          MainActor.assumeIsolated { self?.save(samples, take: take, how: how, mode: mode, elapsed: elapsed, stop: stop) }
        }
      case .throwAway: microphone.throwAway()
      case .closeMicrophone: microphone.close()
      case .tell: tell()
      }
    }
    show()
  }

  /// On disk first, and only then the keyboard hears of it.
  private func save(_ samples: [Float], take: String, how: PhoneDesk.How, mode: TakeMode, elapsed: TimeInterval, stop: TimeInterval) {
    let audio = Int((Place.now - stop) * 1000)
    var how = how
    if how == .normal, MicrophoneSound.isMissing(samples, after: elapsed) { how = .noSound }
    if how == .normal, samples.count <= Wav.sampleRate / 4 { how = .silent }
    var id: String?
    if let store = Place.takes, var record = try? store.save(samples: samples, mode: mode) {
      id = record.id
      let outcome: TakeOutcome? =
        switch how {
        case .cancelled: .cancelled
        case .silent: .silent
        case .noSound: .noSound
        case .normal, .full: nil
        }
      if let outcome { record.outcome = outcome }
      record.times = TakeTimes(audio: audio, saved: Int((Place.now - stop) * 1000))
      try? store.update(record)
    }
    saved += 1
    apply(desk.saved(take: take, how: how, record: id, at: Place.now))
  }

  private func tell() {
    told = Place.now
    Wire.tell(desk.status(at: told, microphoneAllowed: allowed != .denied))
    Signal.post(.status)
  }

  /// What the screen shows, and how often the clock runs.
  private func show() {
    let now = Place.now
    isHolding = desk.hold.isOpen
    ended = desk.hold.ended
    closesAt = desk.hold.closesAt.map { Date().addingTimeInterval($0 - now) }
    let interval = desk.lookEvery
    isTaking = desk.isTaking
    guard timer?.timeInterval != interval else { return }
    timer?.invalidate()
    timer = interval.map { Timer.scheduledTimer(withTimeInterval: $0, repeats: true) { _ in MainActor.assumeIsolated { Holder.shared.tick() } } }
  }

  // MARK: Calls and headphones

  private func watchDevice() {
    let center = NotificationCenter.default
    center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { note in
      let began = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue
      MainActor.assumeIsolated { if began { Holder.shared.lose(.taken) } }
    }
    center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { Holder.shared.lose(.lost) }
    }
    center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { note in
      let engine = note.object
      MainActor.assumeIsolated { if Holder.shared.microphone.owns(engine) { Holder.shared.deviceChanged() } }
    }
  }

  private func lose(_ why: PhoneHold.End) { apply(desk.closed(why, at: Place.now)) }

  /// Headphones came or went, and iOS stopped the engine. The same take goes on in the new one.
  private func deviceChanged() {
    switch desk.microphoneChanged(alive: microphone.isAlive) {
    case .none: break
    case .giveUp: lose(.lost)
    case .reopen:
      if (try? microphone.open()) != nil { return }
      // A device that is still switching often answers a moment later.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in self?.deviceChanged() }
    }
  }
}
