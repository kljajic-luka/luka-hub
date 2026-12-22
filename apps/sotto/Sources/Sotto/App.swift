import AVFoundation
import ApplicationServices
import Carbon.HIToolbox
import Cocoa
import SottoCore

/// Sotto: hold Left Control and talk, release, and the words land at the cursor (ADR 0083, slice 02).
///
/// A plain take never leaves this Mac. There is no network call anywhere on this path: the
/// only download is the speech model, once, the first time the app starts.
final class SottoApp: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private let keyTap = KeyTap()
  private let recorder = Recorder()
  private let speech = Speech()
  private let cue = CuePanel()
  private let store: TakeStore
  private var statusItem: NSStatusItem?

  private var gesture = KeyGesture()
  private var envelope = InputEnvelope()
  private var mode: TakeMode = .held
  private var takeStarted: TimeInterval = 0
  private var lastSpeech: TimeInterval?
  private var revealed = false
  private var revealTimer: Timer?
  private var cueTimer: Timer?
  private var permissionTimer: Timer?
  /// Takes are written down one at a time, in the order they were spoken.
  private var writing: Task<Void, Never>?

  private enum ModelState: Equatable {
    case loading
    case ready
    case failed(String)
  }
  private var model: ModelState = .loading
  private var microphoneAllowed = false
  private var recorderProblem: String?

  override init() {
    let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    store = TakeStore(folder: support.appendingPathComponent("Sotto/takes", isDirectory: true))
    super.init()
  }

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  // MARK: Start

  func applicationDidFinishLaunching(_ notification: Notification) {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    item.button?.image = NSImage(systemSymbolName: "waveform", accessibilityDescription: "Sotto")
    item.button?.setAccessibilityLabel("Sotto")
    let menu = NSMenu()
    menu.delegate = self
    item.menu = menu
    statusItem = item

    store.prune()
    keyTap.onEvent = { [weak self] event in self?.handle(event) ?? false }
    recorder.onLoudness = { [weak self] loudness in self?.heard(loudness) }
    recorder.onFailure = { [weak self] message in self?.recorderFailed(message) }

    AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
      DispatchQueue.main.async { self?.microphoneAllowed = granted }
    }
    startKeyWhenAllowed(prompt: true)
    loadModel()
  }

  private func loadModel() {
    model = .loading
    Task { [weak self] in
      guard let self else { return }
      do {
        try await self.speech.load()
        await MainActor.run { self.model = .ready }
      } catch {
        let message = error.localizedDescription
        await MainActor.run { self.model = .failed(message) }
      }
    }
  }

  /// The key needs Accessibility, to see the key and to land text. Ask once, then wait for the switch.
  private func startKeyWhenAllowed(prompt: Bool) {
    let options = ["AXTrustedCheckOptionPrompt": prompt] as CFDictionary
    if AXIsProcessTrustedWithOptions(options), keyTap.start() {
      permissionTimer?.invalidate()
      permissionTimer = nil
      return
    }
    guard permissionTimer == nil else { return }
    permissionTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
      self?.startKeyWhenAllowed(prompt: false)
    }
  }

  // MARK: The key

  /// Returns true when the event (Esc during a take) should not reach the app in front.
  private func handle(_ event: GestureEvent) -> Bool {
    let wasShowing = revealed
    let effects = gesture.handle(event, at: now)
    apply(effects)
    return event == .escape && wasShowing && effects.contains(.cancel)
  }

  private func apply(_ effects: [GestureEffect]) {
    for effect in effects {
      switch effect {
      case .startCapture:
        mode = .held
        takeStarted = now
        lastSpeech = nil
        revealed = false
        recorderProblem = nil
        envelope = InputEnvelope()
        recorder.begin()
        scheduleReveal()
      case .discard:
        stopTimers()
        recorder.discard()
        if revealed { cue.hide() }
        revealed = false
      case .reveal:
        revealed = true
        let focus = Inserter.focus()
        cue.aim(at: focus.caret, on: focus.screen)
        refreshCue()
        Task { [speech] in await speech.warm() }
        cueTimer?.invalidate()
        cueTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.refreshCue() }
      case .lock:
        mode = .handsFree
        refreshCue()
      case .finish(let mode):
        finishTake(mode: mode, outcome: nil)
      case .cancel:
        finishTake(mode: mode, outcome: .cancelled)
      }
    }
  }

  /// Shows the cue once the key has been down long enough. A timer that fires a hair early tries again.
  private func scheduleReveal() {
    revealTimer?.invalidate()
    guard let deadline = gesture.nextDeadline else { return }
    revealTimer = Timer.scheduledTimer(withTimeInterval: max(0.001, deadline - now), repeats: false) { [weak self] _ in
      guard let self else { return }
      self.apply(self.gesture.tick(at: self.now))
      self.scheduleReveal()
    }
  }

  private func stopTimers() {
    revealTimer?.invalidate()
    revealTimer = nil
    cueTimer?.invalidate()
    cueTimer = nil
  }

  private func heard(_ loudness: Float) {
    guard gesture.isRecording else { return }
    envelope.feed(rms: loudness)
    if envelope.hearing { lastSpeech = now - takeStarted }
  }

  private func recorderFailed(_ message: String) {
    recorderProblem = message
    guard gesture.isRecording else { return }
    gesture.reset()
    stopTimers()
    revealed = false
    cue.show(.problem(microphoneAllowed ? "The microphone did not start" : "Sotto needs the microphone"), for: 2.5)
  }

  /// Ten times a second while the cue shows: the time rules of a take.
  private func refreshCue() {
    guard gesture.isRecording, revealed else { return }
    switch TakeClock.verdict(elapsed: now - takeStarted, mode: mode, lastSpeech: lastSpeech, hearing: envelope.hearing) {
    case .show(let take):
      cue.show(.listening(take))
    case .endSilently:
      // An accidental tap: nothing was said. End it and land nothing.
      gesture.reset()
      finishTake(mode: mode, outcome: .silent)
    case .endAtLimit:
      gesture.reset()
      finishTake(mode: mode, outcome: nil)
    }
  }

  // MARK: A take

  /// - Parameter outcome: set when the take must not land (cancelled, silent). Nil writes it down and lands it.
  private func finishTake(mode: TakeMode, outcome: TakeOutcome?) {
    stopTimers()
    let released = now
    let wasRevealed = revealed
    revealed = false
    if outcome == .cancelled { cue.show(.cancelled, for: 0.7) } else if outcome == .silent { cue.hide() }

    recorder.end { [weak self] samples in
      guard let self else { return }
      let previous = self.writing
      self.writing = Task { @MainActor [weak self] in
        await previous?.value
        await self?.write(samples: samples, mode: mode, forced: outcome, released: released, wasRevealed: wasRevealed)
      }
    }
  }

  @MainActor
  private func write(samples: [Float], mode: TakeMode, forced: TakeOutcome?, released: TimeInterval, wasRevealed: Bool) async {
    // Saved before anything else happens to it (ADR 0083 boundaries).
    var record: TakeRecord?
    do {
      record = try store.save(samples: samples, mode: mode)
    } catch {
      cue.show(.problem("The take could not be saved"), for: 2.5)
    }
    func close(_ outcome: TakeOutcome, _ change: (inout TakeRecord) -> Void = { _ in }) {
      guard var done = record else { return }
      done.outcome = outcome
      done.speechModel = Speech.modelName
      change(&done)
      try? store.update(done)
      record = done
    }

    if let forced {
      close(forced)
      return
    }
    // The model decides what was said, not the loudness meter: a quiet voice still lands.
    guard samples.count > Wav.sampleRate / 4 else {
      close(.silent)
      if wasRevealed { cue.hide() }
      return
    }

    // A wait shows only when it is long enough to be noticed.
    let waiting = DispatchWorkItem { [weak self] in self?.cue.show(.working) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: waiting)
    defer { waiting.cancel() }

    let text: String
    do {
      if await !speech.isReady { try await speech.load() }
      text = try await speech.transcribe(samples)
    } catch {
      waiting.cancel()
      let message = error.localizedDescription
      close(.failed) { $0.error = message }
      cue.show(.problem("That take was not written down. It is kept."), for: 3)
      return
    }
    waiting.cancel()

    let focus = Inserter.focus()
    let landing = Landing.text(text, after: focus.before)
    guard !landing.isEmpty else {
      close(.silent)
      cue.hide()
      return
    }
    cue.aim(at: focus.caret, on: focus.screen)
    if let method = Inserter.insert(landing, into: focus) {
      let landMs = Int((now - released) * 1000)
      close(.landed) {
        $0.text = landing
        $0.words = Landing.wordCount(landing)
        $0.landMs = landMs
        $0.insertedBy = method.rawValue
        $0.app = focus.appName
      }
      cue.show(.inserted, for: 1.6)
      NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: "Inserted. On this Mac.", .priority: NSAccessibilityPriorityLevel.medium.rawValue])
    } else {
      close(.nowhereToType) {
        $0.text = landing
        $0.words = Landing.wordCount(landing)
        $0.app = focus.appName
      }
      cue.show(.problem("Nowhere to type. Copy it from the Sotto menu."), for: 3.5)
    }
  }

  // MARK: The menu

  func menuNeedsUpdate(_ menu: NSMenu) {
    menu.removeAllItems()
    func line(_ title: String) {
      let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      item.isEnabled = false
      menu.addItem(item)
    }
    func action(_ title: String, _ selector: Selector, _ represented: Any? = nil) {
      let item = NSMenuItem(title: title, action: selector, keyEquivalent: "")
      item.target = self
      item.representedObject = represented
      menu.addItem(item)
    }

    let trusted = AXIsProcessTrusted()
    let microphone = AVCaptureDevice.authorizationStatus(for: .audio)
    if !trusted {
      line("Sotto needs Accessibility to see the key and to type")
      action("Open Accessibility settings", #selector(openAccessibility))
    } else if microphone == .denied || microphone == .restricted {
      line("Sotto needs the microphone")
      action("Open Microphone settings", #selector(openMicrophone))
    } else if !keyTap.isRunning {
      line("Starting the key")
    } else {
      switch model {
      case .loading: line("Getting the speech model ready (about 600 MB the first time)")
      case .failed(let message):
        line("The speech model did not load: \(message)")
        action("Try again", #selector(retryModel))
      case .ready: line("Ready. Hold Left Control to talk, tap it for hands-free.")
      }
    }
    if let recorderProblem { line("Microphone: \(recorderProblem)") }
    if IsSecureEventInputEnabled() {
      // A password field, or Terminal's Secure Keyboard Entry: macOS hides every key from other apps.
      line("The key is paused: secure input is on in the app in front")
    }
    if NSWorkspace.shared.runningApplications.contains(where: { $0.bundleIdentifier == "com.pais.handy" }) {
      menu.addItem(.separator())
      line("Handy is running and may use the same key")
      action("Quit Handy", #selector(quitHandy))
    }

    let recent = store.recent(limit: 8).filter { $0.text?.isEmpty == false }
    if !recent.isEmpty {
      menu.addItem(.separator())
      line("Recent takes (click to copy)")
      for take in recent.prefix(5) {
        let text = take.text ?? ""
        let short = text.count > 56 ? String(text.prefix(56)) + "…" : text
        action(take.outcome == .nowhereToType ? "\(short)  (not typed)" : short, #selector(copyTake(_:)), text)
      }
    }

    let today = store.recent(limit: 500).filter { Calendar.current.isDateInToday($0.createdAt) && $0.outcome == .landed }
    menu.addItem(.separator())
    if !today.isEmpty {
      let times = today.compactMap(\.landMs).sorted()
      let median = times.isEmpty ? "" : ", median \(String(format: "%.2f", Double(times[times.count / 2]) / 1000)) s to land"
      line("\(today.count) take\(today.count == 1 ? "" : "s") today, all on this Mac\(median)")
    }
    action("Quit Sotto", #selector(quit))
  }

  @objc private func openAccessibility() {
    NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
  }

  @objc private func openMicrophone() {
    NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")!)
  }

  @objc private func retryModel() { loadModel() }

  @objc private func quitHandy() {
    NSWorkspace.shared.runningApplications.filter { $0.bundleIdentifier == "com.pais.handy" }.forEach { $0.terminate() }
  }

  @objc private func copyTake(_ sender: NSMenuItem) {
    if let text = sender.representedObject as? String { Inserter.copy(text) }
  }

  @objc private func quit() { NSApp.terminate(nil) }
}
