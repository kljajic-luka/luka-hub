import AVFoundation
import ApplicationServices
import Carbon.HIToolbox
import Cocoa
import SottoCore
import SottoModels

/// Sotto: hold the key (Left Control unless changed) and talk, release, and the words land at the cursor (ADR 0083, slice 02).
///
/// A plain take never leaves this Mac. There is no network call anywhere on this path: the
/// only download is the speech model, once, the first time the app starts.
///
/// A take with a direction ("Sotto, make this tighter") opens a card instead of landing
/// (ADR 0084, slice 03). Its text is sent to the local `claude` CLI only after the undo window,
/// and only through a ticket the deck makes: `startRun` is the one place a run can begin.
final class SottoApp: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private let keyTap = KeyTap()
  private let recorder = Recorder()
  private let speech = Speech()
  private let cue = CuePanel()
  private let cards = CardPanel()
  private let notice = NoticePanel()
  private let settingsMenu = SettingsMenu()
  /// The only way out of this Mac for a take's text, and only with a ticket.
  private let claude: EngineClient
  /// What Sotto does beyond typing. Nothing there starts without Shift plus the key.
  private let actions: ActionDesk
  private let store: TakeStore
  private var statusItem: NSStatusItem?

  private var gesture = KeyGesture()
  private var envelope = InputEnvelope()
  private var mode: TakeMode = .held
  private var takeStarted: TimeInterval = 0
  private var lastSpeech: TimeInterval?
  /// The microphone has sent something in this take, the room included.
  private var soundArrived = false
  /// The cue is showing for a take. The cards give their mascot to the cue for that long.
  private var revealed = false {
    didSet { if revealed != oldValue { cards.model.recording = revealed } }
  }
  private var revealTimer: Timer?
  private var cueTimer: Timer?
  private var permissionTimer: Timer?
  /// Takes are written down one at a time, in the order they were spoken.
  private var writing: Task<Void, Never>?

  private var deck = CardDeck()
  private var deckTimer: Timer?
  private var faceTimer: Timer?
  /// When each card's take ended, to log how long it took to be ready and to land.
  private var lastPrune = Date.distantPast
  private var cardReleased: [Int: TimeInterval] = [:]
  /// Where the cursor was when the last takes ended: numbers only, no text. A card takes its own.
  private var takeEnds: [TakeEnd] = []
  /// The field each card's take ended in.
  private var cardFields: [Int: AXUIElement] = [:]
  /// Where the text is being written, as last asked: the cards stay off it.
  private var cardCaret: CGRect?
  private var cardScreen: NSScreen?

  private struct TakeEnd {
    let released: TimeInterval
    let spot: LandingSpot?
    let field: AXUIElement?
  }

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
    claude = EngineClient(workFolder: support.appendingPathComponent("Sotto/engine", isDirectory: true))
    actions = ActionDesk(support: support.appendingPathComponent("Sotto", isDirectory: true))
    super.init()
  }

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  // MARK: Start

  func applicationDidFinishLaunching(_ notification: Notification) {
    TakeBackModel.warm()
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    item.button?.image = NSImage(systemSymbolName: "waveform", accessibilityDescription: "Sotto")
    item.button?.setAccessibilityLabel("Sotto")
    let menu = NSMenu()
    menu.delegate = self
    item.menu = menu
    statusItem = item

    pruneIfDue()
    keyTap.key = Settings.key
    settingsMenu.onKey = { [weak self] key in self?.keyTap.key = key }
    keyTap.onEvent = { [weak self] event in self?.handle(event) ?? false }
    recorder.onLoudness = { [weak self] loudness in self?.heard(loudness) }
    recorder.onFailure = { [weak self] message in self?.recorderFailed(message) }
    recorder.onLost = { [weak self] in self?.recorderLost() }
    startCards()
    if let flag = CommandLine.arguments.firstIndex(of: "--try-card"), flag + 1 < CommandLine.arguments.count {
      // A self-test: no microphone, no key and no speech model, so nothing asks for a permission.
      tryCard(into: CommandLine.arguments[flag + 1])
      return
    }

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
    if event == .escape {
      // Inside a card's undo window Esc keeps that take on this Mac. It is Sotto's key then,
      // and the app in front does not get it.
      let kept = deck.escape(at: now)
      if !kept.isEmpty {
        run(kept)
        return true
      }
    }
    let wasShowing = revealed
    let wasRecording = gesture.isRecording
    let effects = gesture.handle(event, at: now)
    apply(effects)
    // An action card that still has Esc is dropped by it, and nothing was started. It comes
    // after the undo window above, which keeps a take on this Mac, and after the gesture,
    // so Esc also takes back a Shift plus key that is still held.
    if event == .escape, !wasRecording, actions.escape() { return true }
    return event == .escape && wasShowing && effects.contains(.cancel)
  }

  private func apply(_ effects: [GestureEffect]) {
    for effect in effects {
      switch effect {
      case .startCapture:
        mode = .held
        takeStarted = now
        lastSpeech = nil
        soundArrived = false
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
        // macOS puts the built-in model away after some quiet minutes. Waking it now, while he talks,
        // keeps a correction inside its deadline.
        TakeBackModel.warm()
        cueTimer?.invalidate()
        cueTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.refreshCue() }
      case .lock:
        mode = .handsFree
        refreshCue()
      case .finish(let mode):
        finishTake(mode: mode, outcome: nil)
      case .cancel:
        finishTake(mode: mode, outcome: .cancelled)
      case .landCard:
        // With a card in view that starts something, the press is about that card.
        if !actions.pressKey() { run(deck.landKey()) }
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
    if loudness > MicrophoneSound.anything { soundArrived = true }
    envelope.feed(rms: loudness)
    if envelope.hearing { lastSpeech = now - takeStarted }
  }

  private func recorderFailed(_ message: String) {
    recorderProblem = message
    guard gesture.isRecording else { return }
    gesture.reset()
    stopTimers()
    revealed = false
    problem(microphoneAllowed ? "The microphone did not start" : "Sotto needs the microphone", for: 2.5)
  }

  /// The microphone went away in the middle of a take. What was said until then still lands.
  private func recorderLost() {
    recorderProblem = "It went away during a take"
    guard gesture.isRecording else { return }
    gesture.reset()
    finishTake(mode: mode, outcome: nil)
  }

  private func problem(_ message: String, for duration: TimeInterval) {
    cue.show(.problem(message), for: duration)
    Chime.problem.play()
  }

  /// Ten times a second while the cue shows: the time rules of a take.
  private func refreshCue() {
    guard gesture.isRecording, revealed else { return }
    switch TakeClock.verdict(elapsed: now - takeStarted, mode: mode, lastSpeech: lastSpeech, hearing: envelope.hearing, soundArrived: soundArrived) {
    case .show(let take):
      cue.show(.listening(take))
    case .endSilently:
      // An accidental tap: nothing was said. End it and land nothing.
      gesture.reset()
      finishTake(mode: mode, outcome: .silent)
    case .endNoSound:
      gesture.reset()
      finishTake(mode: mode, outcome: nil)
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
    let elapsed = released - takeStarted
    let wasRevealed = revealed
    revealed = false
    if outcome == .cancelled { cue.show(.cancelled, for: 0.7) } else if outcome == .silent { cue.hide() }

    recorder.end { [weak self] samples in
      guard let self else { return }
      let previous = self.writing
      self.writing = Task { @MainActor [weak self] in
        await previous?.value
        await self?.write(samples: samples, mode: mode, forced: outcome, released: released, elapsed: elapsed, wasRevealed: wasRevealed)
      }
    }
    // The recorder runs on for a short tail, so asking where the cursor is costs no time.
    if outcome == nil { noteTheEnd(released) }
  }

  @MainActor
  private func write(samples: [Float], mode: TakeMode, forced: TakeOutcome?, released: TimeInterval, elapsed: TimeInterval, wasRevealed: Bool) async {
    pruneIfDue()
    // Saved before anything else happens to it (ADR 0083 boundaries).
    var record: TakeRecord?
    do {
      record = try store.save(samples: samples, mode: mode)
    } catch {
      problem("The take could not be saved", for: 2.5)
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
    // Not a quiet take: a muted or dead microphone. Saying nothing here loses his words twice.
    if MicrophoneSound.isMissing(samples, after: elapsed) {
      close(.noSound)
      recorder.close()
      recorderProblem = "It sent no sound on the last take"
      problem("No sound from the microphone. Is it muted?", for: 3.5)
      announce("No sound from the microphone.")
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

    let original: String
    do {
      if await !speech.isReady { try await speech.load() }
      original = try await speech.transcribe(samples)
    } catch {
      waiting.cancel()
      let message = error.localizedDescription
      close(.failed) { $0.error = message }
      problem("That take was not written down. It is kept.", for: 3)
      return
    }
    let began = now
    let text = await TakeBackModel.edit(original, spellings: Settings.nameSpellings)
    if text != original {
      record?.original = original
      record?.takenBack = 1
      record?.takeBackMs = Int((now - began) * 1000)
    }
    waiting.cancel()

    // Code decides whether anything was asked. A plain take goes on below and stays on this Mac.
    var split = Directions.split(text, spellings: Settings.nameSpellings)
    if let id = record?.id, let kind = actions.open(take: id, heard: text, released: released) { return close(.recorded) { ($0.text, $0.action) = (text, kind) } }
    if !split.isPlain, let id = record?.id {
      split.screen = await ScreenReader.read()
      close(.recorded) {
        $0.text = text
        $0.words = Landing.wordCount(split.text)
        $0.directions = split.directions.count
      }
      cue.hide()
      openCard(take: id, transcript: text, split: split, released: released)
      return
    }

    let focus = Inserter.focus()
    let landing = Landing.text(text, after: focus.before)
    guard !landing.isEmpty else {
      close(.silent)
      cue.hide()
      return
    }
    if let target = focus.insertionTarget, target.needsConfirmation, focus.facts.takesText {
      close(.recorded) {
        $0.text = text
        $0.words = Landing.wordCount(text)
      }
      cue.hide()
      guard let id = record?.id else { return }
      aimCards()
      let effects = deck.confirmInsertion(take: id, text: text, target: target, at: now)
      if let card = deck.cards.last, card.take == id { cardReleased[card.id] = released }
      run(effects)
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
      Chime.landed.play()
      NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: "Inserted. On this Mac.", .priority: NSAccessibilityPriorityLevel.medium.rawValue])
    } else {
      close(.nowhereToType) {
        $0.text = landing
        $0.words = Landing.wordCount(landing)
        $0.app = focus.appName
      }
      problem("Nowhere to type. Copy it from the Sotto menu.", for: 3.5)
    }
  }

  // MARK: Cards

  private func startCards() {
    actions.store = store
    actions.notice = { [weak self] text in self?.notice.show(text, on: self?.cardScreen) }
    actions.announce = { [weak self] text in self?.announce(text) }
    actions.hideCue = { [weak self] in self?.cue.hide() }
    actions.cardsFrame = { [weak self] in self?.cards.isVisible == true ? self?.cards.frame : nil }
    actions.keyChanged = { [weak self] taken in
      guard let self, self.deck.keyTaken != taken else { return }
      self.deck.keyTaken = taken
      self.syncCards()
    }
    claude.onEvent = { [weak self] card, event in
      guard let self else { return }
      self.deck.engine(event, card: card)
      self.syncCards()
    }
    claude.onDone = { [weak self] card, outcome in
      guard let self else { return }
      self.run(self.deck.finished(card: card, outcome, at: self.now))
    }
    claude.onStartFailed = { [weak self] card, failure in
      guard let self else { return }
      self.run(self.deck.startFailed(card: card, failure, at: self.now))
    }
    cards.model.keepLocal = { [weak self] card in
      guard let self else { return }
      self.run(self.deck.keepLocal(card: card))
    }
    cards.model.drop = { [weak self] card in
      guard let self else { return }
      self.run(self.deck.drop(card: card))
    }
    cards.model.toggleOpen = { [weak self] card in
      self?.deck.toggleOpen(card: card)
      self?.syncCards()
    }
    cards.model.toggleExtra = { [weak self] card, direction in
      self?.deck.toggleExtra(card: card, direction: direction)
      self?.syncCards()
    }
    cards.model.toggleOriginal = { [weak self] card in
      self?.deck.toggleOriginal(card: card)
      self?.syncCards()
    }
    cards.model.insert = { [weak self] card in
      guard let self, let found = self.deck.card(card), found.canLand else { return }
      self.land(card: card, text: found.landingText)
    }
    cards.model.undo = { [weak self] card in
      guard let self else { return }
      self.run(self.deck.pressUndo(card: card))
    }
    cards.model.copy = { [weak self] card in
      guard let self, let found = self.deck.card(card) else { return }
      Inserter.copy(found.landingText)
      self.cards.model.copied = card
      self.announce("Copied")
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.3) { [weak self] in
        if self?.cards.model.copied == card { self?.cards.model.copied = nil }
      }
    }
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] _ in
      guard let self, !self.deck.cards.isEmpty else { return }
      // He moved on: the cards get small and follow to the display he works on.
      self.deck.appChanged()
      self.aimCards()
      self.syncCards()
    }
  }

  private func openCard(take: String, transcript: String, split: TakeSplit, released: TimeInterval) {
    // Where the card goes is asked first. The answer can take a moment when the app in front
    // is busy, and the undo window must not run while there is no card to see.
    aimCards()
    let effects = deck.open(take: take, transcript: transcript, split: split, at: now)
    if let card = deck.cards.last, card.take == take {
      cardReleased[card.id] = released
      let end = takeEnds.first { $0.released == released }
      takeEnds.removeAll { $0.released <= released }
      markPlace(of: card.id, end: end, tries: 12)
    }
    run(effects)
  }

  /// The key came up: where the cursor is now is where the take ended. This runs for every
  /// take, so it reads numbers and no text.
  private func noteTheEnd(_ released: TimeInterval) {
    let focus = Inserter.focus()
    takeEnds.append(TakeEnd(released: released, spot: Inserter.spot(of: focus), field: focus.element))
    if takeEnds.count > 8 { takeEnds.removeFirst() }
  }

  /// Gives a card the place its take ended on, if nothing moved since.
  private func markPlace(of card: Int, end: TakeEnd?, tries: Int) {
    guard let end else { return }
    let focus = Inserter.focus()
    let spot = Inserter.spot(of: focus, around: true, like: end.field)
    let place = Landing.placeOfTake(atRelease: end.spot, releasedAt: end.released, atCard: spot, hands: Inserter.hands(at: now))
    deck.mark(card: card, endedOn: place, releasedAt: end.released)
    cardFields[card] = focus.element
    // A Chromium app shows its fields two seconds after it was first asked (measured). It is
    // asked again for three seconds, while the run works and no other take came after.
    guard place == nil, tries > 0, end.spot?.knowsTheCursor == false else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
      guard let self, let state = self.deck.card(card)?.state, state == .heard || state == .working, !self.gesture.isRecording, self.takeEnds.isEmpty else { return }
      self.markPlace(of: card, end: end, tries: tries - 1)
    }
  }

  /// Asks once where the text is being written. The answer is kept until the app in front changes.
  /// `Sotto --try-card <folder> [--web]`: the live card path on a made-up take, to check a
  /// build or a new Claude profile without speaking. One card opens, waits out its undo window,
  /// runs and gets ready. With `--web` the take asks a question, so the run searches and reads.
  /// With `--land <mode>` the result goes into the test's own field (see `LandingTry`).
  /// The folder gets a picture of the card at each step and a line of state per picture
  /// (counts and states, no text). Without `--land` nothing is typed anywhere. The app quits
  /// when it is done.
  private func tryCard(into folder: String) {
    let out = URL(fileURLWithPath: folder, isDirectory: true)
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let web = CommandLine.arguments.contains("--web")
    let sample = web ? CardPreview.webSample : CardPreview.sample
    var lines: [String] = []
    var index = 0
    var lastState = ""
    func note() {
      let card = deck.cards.first
      let face = card.map { CardFace($0, at: now) }
      lines.append("\(index) state=\(card?.state.rawValue ?? "none") title=\(face?.title ?? "") visible=\(cards.isVisible) size=\(Int(cards.frame.width))x\(Int(cards.frame.height)) runMs=\(card?.runMs ?? 0) runs=\(card?.runs ?? 0) searches=\(card?.searches ?? 0) pages=\(card?.pages ?? 0) blocks=\(card?.extras.count ?? 0) sources=\(card?.extras.map(\.sources).reduce(0, +) ?? 0) linksRemoved=\(card?.linksRemoved ?? 0) failed=\(card?.failedDirections ?? 0) failure=\(card?.failure?.title ?? "")")
      try? cards.snapshot()?.write(to: out.appendingPathComponent("try-\(index).png"))
      try? lines.joined(separator: "\n").write(to: out.appendingPathComponent("try.txt"), atomically: true, encoding: .utf8)
      index += 1
    }
    if let landing = LandingTry(arguments: CommandLine.arguments) { return tryLanding(landing, sample, note: note) { lines.append($0) } }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [self] in
      let began = now
      openTried(sample, screen: nil, released: now)
      // A picture whenever the title changes, and one of the open block at the end.
      Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [self] timer in
        let card = deck.cards.first
        let title = card.map { CardFace($0, at: now).title.components(separatedBy: " · ")[0] } ?? "none"
        if title != lastState {
          lastState = title
          note()
        }
        let settled = card.map { $0.state == .ready || $0.state == .failed } ?? true
        guard settled || now - began > 320 else { return }
        timer.invalidate()
        if let card, let extra = card.extras.first {
          deck.toggleExtra(card: card.id, direction: extra.direction)
          syncCards()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
          note()
          NSApp.terminate(nil)
        }
      }
    }
  }

  private func openTried(_ sample: String, screen: ScreenContext?, released: TimeInterval) {
    var split = Directions.split(sample)
    split.screen = screen
    openCard(take: "try-card", transcript: sample, split: split, released: released)
  }

  /// The same with `--land <mode>`: the result lands in the test's own field in front, by
  /// itself or not as the mode says, and the key's own path then takes it back.
  private func tryLanding(_ landing: LandingTry, _ sample: String, note: @escaping () -> Void, line: @escaping (String) -> Void) {
    func after(_ seconds: TimeInterval, _ step: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: step) }
    func end(_ said: String) {
      line(said)
      note()
      NSApp.terminate(nil)
    }
    func begin() {
      if landing.mode != .cold { noteTheEnd(now) }
      guard let released = takeEnds.last?.released else { return end("refused: no end of the take") }
      openTried(sample, screen: landing.screen(), released: released)
      line("mode=\(landing.mode.rawValue) placeKnownAtTheCard=\(deck.cards.first?.ended != nil)")
      note()
      if landing.mode == .cold {
        // The card is open before the page showed its field. Still only the test's own field.
        after(2.5) { [self] in
          guard !landing.take(), let id = deck.cards.first?.id else { return }
          line(landing.refusal())
          run(deck.drop(card: id))
        }
      }
      if landing.mode == .moved { after(CardDeck.undoWindow + 0.3) { landing.moveAway() } }
      var card = deck.cards.first
      Timer.scheduledTimer(withTimeInterval: 0.02, repeats: true) { [self] timer in
        guard let current = deck.cards.first, now - released < 120 else {
          timer.invalidate()
          return end("stopped: no result")
        }
        card = current
        guard current.state != .heard, current.state != .working, !current.moving else { return }
        timer.invalidate()
        let byItself = current.state == .landed
        line("state=\(current.state.rawValue) placeKnown=\(current.ended != nil) undoOffered=\(current.undo != nil) \(landing.check(current, landed: byItself, undone: false))")
        note()
        guard landing.mode != .silent else { return end("done") }
        after(1) { [self] in
          guard landing.isInFront() else { return end("stopped: another field is in front") }
          apply([.landCard])
          after(1.5) {
            line("afterTheKey cards=\(self.deck.cards.count) \(landing.check(card, landed: !byItself, undone: byItself))")
            end("done")
          }
        }
      }
    }
    // A page needs a moment to show its field the first time.
    var woke = now
    func find(_ tries: Int) {
      if landing.take() {
        line("theFieldShowedAfter=\(Int((now - woke) * 1000)) ms")
        return after(0.3, begin)
      }
      guard tries > 0 else { return end(landing.refusal()) }
      after(0.1) { find(tries - 1) }
    }
    after(0.5) { [self] in
      if landing.mode == .cold { noteTheEnd(now) }
      landing.wake()
      woke = now
      after(0.1) { if landing.mode == .cold { begin() } else { find(60) } }
    }
  }

  /// Words leave after seven days also when Sotto stays open for weeks: the folder is
  /// cleared at launch and then once a day, before a take is saved.
  private func pruneIfDue() {
    guard Date().timeIntervalSince(lastPrune) > 24 * 3600 else { return }
    lastPrune = Date()
    store.prune()
  }

  private func aimCards() {
    let focus = Inserter.focus()
    cardCaret = focus.caret
    cardScreen = focus.screen
  }

  /// Does what the deck decided. Every change to the cards ends here.
  private func run(_ effects: [DeckEffect]) {
    for effect in effects {
      switch effect {
      case .start(let ticket):
        // Written when the text is handed over, not when the run ends: a card dropped half way
        // has still left the Mac, and the log has to say so.
        if startRun(ticket), let take = deck.card(ticket.card)?.take {
          let model = Settings.engine.model
          let web = ticket.tools == .web
          store.change(take) {
            $0.engine = "claude"
            $0.engineModel = model
            // Counted here for the same reason: a run that is dropped or cut off used the
            // window too, and a run that never started is not a run.
            $0.runs = ($0.runs ?? 0) + 1
            $0.web = ($0.web ?? false) || web
          }
        }
      case .stop(let card):
        claude.stop(card: card)
      case .land(let card, let text):
        land(card: card, text: text)
      case .landIfStill(let card):
        landIfStill(card)
      case .undo(let card, let landed):
        undo(card, landed)
      case .landPlain(let card):
        landPlain(card)
      case .settled(let card):
        logRun(card)
      case .closed(let card, let end):
        let sinceRelease = cardReleased[card.id].map { Int((now - $0) * 1000) }
        cardReleased[card.id] = nil
        cardFields[card.id] = nil
        switch end {
        case .dropped:
          // How soon it was dropped is how the report tells a false trigger from a change of mind.
          // A card that found nowhere to type stays a take he tried to land: the × closes it
          // and is no change of mind about the take.
          if card.state != .nowhere {
            store.change(card.take) {
              $0.outcome = .dropped
              $0.dropMs = sinceRelease
            }
          }
          if card.state == .working { logCut(card) }
        case .folded:
          // The list keeps what the card would have landed, so a rewrite nobody landed in ten
          // minutes is still there to copy. What he said stays in the row beside it.
          let kept = card.keptText
          store.change(card.take) {
            $0.outcome = .folded
            if !kept.isEmpty { $0.kept = kept }
          }
        case .landed, .undone, .keptLocal: break
        }
      case .announce(let text):
        announce(text)
      case .notice(let text):
        notice.show(text, on: cardScreen)
      }
    }
    syncCards()
  }

  /// The one place a run can begin. It needs a ticket, and only the deck makes tickets.
  /// True when a process was started and the text written to it.
  @discardableResult
  private func startRun(_ ticket: RunTicket) -> Bool {
    claude.start(ticket, settings: Settings.engine)
  }

  private func announce(_ text: String) {
    NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested, userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.medium.rawValue])
  }

  /// The run's numbers for the log: counts and times, never words.
  private func logRun(_ card: Card) {
    let ready = cardReleased[card.id].map { Int((now - $0) * 1000) }
    let since = card.sentAt.map { Int((now - $0) * 1000) }
    let neverRan = card.failure == .noProfile || card.failure == .noCLI || card.failure == .badSetting
    store.change(card.take) {
      // A run with no result line (stopped, timed out) has no count of its own: the time
      // since the text was sent stands in. A run that never started has no time at all.
      // When a second run could not start, the first run's own count is the whole of it.
      $0.runMs = card.finish != nil || neverRan ? card.runMs : ($0.runs ?? 0) > 0 ? since : nil
      $0.inputTokens = card.inputTokens
      $0.outputTokens = card.outputTokens
      $0.searches = card.searches
      $0.pagesRead = card.pages
      $0.extras = card.extras.count
      $0.linksRemoved = card.linksRemoved
      $0.failedDirections = card.failedDirections
      $0.guardLosses = card.lostCount
      // Only a card that got ready has a time to ready.
      $0.readyMs = card.state == .ready ? ready : nil
      switch card.failure {
      case .engine(let failure)?: $0.runFailure = Self.word(for: failure)
      // These two runs did start and got the text before Sotto stopped them.
      case .wrongTools?: $0.runFailure = "wrongTools"
      case .paidKey?: $0.runFailure = "paidKey"
      // A first run may have ended before the one that could not start.
      case .noProfile?, .noCLI?, .badSetting?: $0.runFailure = ($0.runs ?? 0) == 0 ? "notStarted" : "secondNotStarted"
      case nil: break
      }
    }
  }

  /// The numbers of a run that was cut off: a card dropped while it worked, or Sotto quit.
  /// No result line came, so the time is the time since the text was sent, and the tokens are
  /// those of a first run that had ended.
  private func logCut(_ card: Card) {
    let since = card.sentAt.map { Int((now - $0) * 1000) }
    store.change(card.take) {
      guard ($0.runs ?? 0) > 0 else { return }
      $0.runMs = since
      $0.inputTokens = card.inputTokens
      $0.outputTokens = card.outputTokens
      $0.searches = card.searches
      $0.pagesRead = card.pages
    }
  }

  private static func word(for failure: EngineFailure) -> String {
    switch failure {
    case .notSignedIn: return "notSignedIn"
    case .rateLimited: return "rateLimited"
    case .api: return "api"
    case .stoppedEarly: return "stoppedEarly"
    case .emptyAnswer: return "emptyAnswer"
    case .toolDenied: return "toolDenied"
    }
  }

  /// A clean result is ready: it lands with no press when the cursor is where the take ended.
  /// This is the only way there without the key, and the deck decides it from these facts.
  private func landIfStill(_ id: Int) {
    guard let card = deck.card(id) else { return }
    let focus = Inserter.focus()
    let same = card.screen.map { ScreenReader.matches($0, focus: focus) } ?? true
    let spot = same && cardFields[id] != nil ? Inserter.spot(of: focus, around: true, like: cardFields[id]) : nil
    run(deck.stayed(card: id, on: spot, hands: Inserter.hands(at: now)))
  }

  /// Shift plus the key, the button on the card, or `landIfStill`.
  private func land(card id: Int, text: String) {
    guard let card = deck.card(id) else { return }
    let focus = Inserter.focus()
    if let target = card.confirmation, target != focus.insertionTarget {
      run(deck.nowhereToType(card: id))
      return
    }
    if let screen = card.screen, !ScreenReader.matches(screen, focus: focus) {
      run(deck.nowhereToType(card: id))
      return
    }
    let landing = card.screen?.selectedText == nil ? Landing.text(text, after: focus.before) : text
    let before = card.moving ? Inserter.spot(of: focus, around: true) : nil
    guard !landing.isEmpty, let method = Inserter.insert(landing, into: focus) else {
      // The row says so like a plain take's does, and keeps what would have landed: the card
      // never folds from here, so the list is where the result outlives a quit.
      let kept = card.keptText
      store.change(card.take) {
        $0.app = focus.appName
        $0.outcome = .nowhereToType
        if !kept.isEmpty { $0.kept = kept }
      }
      run(deck.nowhereToType(card: id))
      return
    }
    let landMs = cardReleased[id].map { Int((now - $0) * 1000) }
    guard card.moving else {
      sayLanded(card, landing, by: method, landMs: landMs, focus: focus)
      announce(card.landsFromEngine ? "Inserted. From Claude." : "Inserted. On this Mac.")
      run(deck.landed(card: id))
      return
    }
    // It landed with no press. The field is read back first: the card says "Landed" only for
    // text that is there, and Undo knows exactly what to replace.
    let selected = card.screen?.selectedText
    guard let before, let field = focus.element else {
      sayLanded(card, landing, by: method, landMs: landMs, focus: focus)
      run(deck.landedByItself(card: id, undo: nil, at: now))
      return
    }
    Inserter.confirm(landing, from: before, in: field, original: selected ?? Landing.text(card.text, after: focus.before), wasSelected: selected != nil) { [weak self] took in
      guard let self else { return }
      var undo: LandedText?
      if case .landed(let found) = took { undo = found }
      if took == .nothing { return self.run(self.deck.didNotLand(card: id)) }
      self.sayLanded(card, landing, by: method, landMs: landMs, focus: focus)
      self.run(self.deck.landedByItself(card: id, undo: undo, at: self.now))
    }
  }

  /// A card's text is in the field: its row, the cue and the sound.
  private func sayLanded(_ card: Card, _ landing: String, by method: InsertMethod, landMs: Int?, focus: FocusTarget) {
    let fromEngine = card.landsFromEngine
    store.change(card.take) {
      $0.outcome = .landed
      $0.text = landing
      $0.kept = nil
      $0.words = Landing.wordCount(landing)
      $0.landMs = landMs
      $0.insertedBy = method.rawValue
      $0.app = focus.appName
      $0.usedOriginal = card.hasRewrite && card.useOriginal
      $0.fromEngine = fromEngine
    }
    // He is talking again: the cue shows that take, and a sound would be in its recording.
    guard !gesture.isRecording else { return }
    cue.aim(at: focus.caret, on: focus.screen)
    cue.show(fromEngine ? .insertedFrom("Claude") : .inserted, for: 1.6)
    Chime.landed.play()
  }

  /// Shift plus the key on a card that landed by itself: what was there comes back. The row
  /// keeps the result, so it can still be copied from Recent takes.
  private func undo(_ id: Int, _ landed: LandedText) {
    guard let card = deck.card(id), let field = cardFields[id] else { return run(deck.undoRefused(card: id, .changed)) }
    Inserter.putBack(landed, in: field) { [weak self] verdict in
      guard let self else { return }
      guard verdict == .putBack else { return self.run(self.deck.undoRefused(card: id, verdict)) }
      self.store.change(card.take) {
        $0.text = landed.wasSelected ? card.transcript : landed.original
        $0.kept = landed.text
        $0.usedOriginal = true
        $0.fromEngine = false
      }
      self.run(self.deck.undone(card: id))
    }
  }

  /// Esc in the undo window: the whole take lands as a plain take and nothing was sent.
  private func landPlain(_ card: Card) {
    let focus = Inserter.focus()
    if focus.insertionTarget?.needsConfirmation == true || card.screen?.selectedText != nil {
      store.change(card.take) {
        $0.outcome = .nowhereToType
        $0.undoUsed = true
      }
      announce("Selection kept. Dictation is in Recent takes.")
      return
    }
    let landing = Landing.text(card.transcript, after: focus.before)
    if !landing.isEmpty, let method = Inserter.insert(landing, into: focus) {
      let landMs = cardReleased[card.id].map { Int((now - $0) * 1000) }
      store.change(card.take) {
        $0.outcome = .landed
        $0.text = landing
        $0.words = Landing.wordCount(landing)
        $0.landMs = landMs
        $0.insertedBy = method.rawValue
        $0.app = focus.appName
        $0.undoUsed = true
      }
      cue.aim(at: focus.caret, on: focus.screen)
      cue.show(.inserted, for: 1.6)
      Chime.landed.play()
      announce("Inserted. On this Mac.")
    } else {
      store.change(card.take) {
        $0.outcome = .nowhereToType
        $0.app = focus.appName
        $0.undoUsed = true
      }
      problem("Nowhere to type. Copy it from the Sotto menu.", for: 3.5)
    }
  }

  /// Puts the deck on screen and sets the clocks it needs: one for the next rule that falls
  /// due, one for what moves on a card (the undo bar, the elapsed time).
  private func syncCards() {
    let shown = deck.visible
    cards.show(shown, keyCard: deck.keyCard, now: now, recording: gesture.isRecording && revealed, caret: cardCaret, screen: cardScreen)
    statusItem?.button?.title = deck.waiting.isEmpty ? "" : " \(deck.waiting.count)"

    deckTimer?.invalidate()
    deckTimer = nil
    if let deadline = deck.nextDeadline() {
      deckTimer = Timer.scheduledTimer(withTimeInterval: max(0.005, deadline - now), repeats: false) { [weak self] _ in
        guard let self else { return }
        self.run(self.deck.tick(at: self.now))
      }
    }
    let pace: TimeInterval? = shown.contains { $0.state == .heard } ? 1.0 / 30 : shown.contains { $0.state == .working } ? 0.25 : nil
    if pace != faceTimer?.timeInterval {
      faceTimer?.invalidate()
      faceTimer = pace.map { pace in
        Timer.scheduledTimer(withTimeInterval: pace, repeats: true) { [weak self] _ in
          guard let self else { return }
          self.cards.refresh(now: self.now)
        }
      }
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
      case .ready: line("Ready. Hold \(Settings.key.label) to talk, tap it for hands-free.")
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

    if !deck.cards.isEmpty {
      menu.addItem(.separator())
      line("Cards")
      for card in deck.cards {
        let words = card.text.isEmpty ? (card.directions.first?.said ?? "") : card.text
        let short = words.count > 44 ? String(words.prefix(44)) + "…" : words
        action("\(CardFace(card, at: now).title): \(short)", #selector(showCard(_:)), card.id)
      }
    }

    let recent = store.recent(limit: 8).filter { ($0.kept ?? $0.text)?.isEmpty == false }
    if !recent.isEmpty {
      menu.addItem(.separator())
      line("Recent takes (click to copy)")
      for take in recent.prefix(5) {
        // What a card kept for him comes before what he said: it is what he was waiting for.
        let text = take.kept ?? take.text ?? ""
        let short = text.count > 56 ? String(text.prefix(56)) + "…" : text
        action(take.outcome == .nowhereToType ? "\(short)  (not typed)" : short, #selector(copyTake(_:)), text)
        if let original = take.original { action("    Copy original", #selector(copyTake(_:)), original) }
      }
    }

    let all = store.recent(limit: 500).filter { Calendar.current.isDateInToday($0.createdAt) }
    let today = all.filter { $0.outcome == .landed && $0.engine == nil }
    let sent = all.filter { $0.engine != nil }.count
    menu.addItem(.separator())
    if !today.isEmpty || sent > 0 {
      let times = today.compactMap(\.landMs).sorted()
      let median = times.isEmpty ? "" : ", median \(String(format: "%.2f", Double(times[times.count / 2]) / 1000)) s to land"
      line("Today: \(today.count) on this Mac\(median)\(sent > 0 ? " · \(sent) sent to Claude" : "")")
    }
    actions.addMenu(to: menu)
    menu.addItem(.separator())
    settingsMenu.add(to: menu)
    menu.addItem(.separator())
    let profile = Settings.engine.configFolder
    line(profile.isEmpty ? "Directions are off: no Claude profile chosen" : "Directions use Claude (\((profile as NSString).lastPathComponent))")
    action(profile.isEmpty ? "Choose Claude profile…" : "Change Claude profile…", #selector(chooseProfile))
    action("Quit Sotto", #selector(quit))
  }

  func menuDidClose(_ menu: NSMenu) { actions.menuClosed() }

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

  @objc private func showCard(_ sender: NSMenuItem) {
    guard let card = sender.representedObject as? Int else { return }
    deck.show(card: card)
    syncCards()
  }

  /// Luka points Sotto at the settings folder of the Claude CLI he wants directions to use.
  /// Sotto keeps the path and never opens what is inside.
  @objc private func chooseProfile() {
    let panel = NSOpenPanel()
    panel.canChooseDirectories = true
    panel.canChooseFiles = false
    panel.showsHiddenFiles = true
    panel.directoryURL = URL(fileURLWithPath: NSHomeDirectory())
    panel.message = "Choose the settings folder of the Claude CLI that Sotto's directions should use."
    panel.prompt = "Use this profile"
    NSApp.activate(ignoringOtherApps: true)
    guard panel.runModal() == .OK, let folder = panel.url else { return }
    var settings = Settings.engine
    settings.configFolder = folder.path
    Settings.engine = settings
  }

  func applicationWillTerminate(_ notification: Notification) {
    // Quitting loses no result and no number: a card with something of the engine's goes to
    // the list as a folded one does, and a run that is cut off is logged as far as it got.
    for card in deck.cards {
      if card.landsFromEngine {
        let kept = card.keptText
        store.change(card.take) {
          // A card that found nowhere to type keeps saying so.
          if card.state == .ready { $0.outcome = .folded }
          $0.kept = kept
        }
      } else if card.state == .working {
        logCut(card)
      }
    }
    claude.stopAll()
  }

  @objc private func quit() { NSApp.terminate(nil) }
}
