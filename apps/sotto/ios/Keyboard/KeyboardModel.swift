import SottoCore
import SottoModels
import SwiftUI
import UIKit

/// The keyboard around `PhoneRow`: touches, the shared files, the models and the text field.
/// The row decides, this does what it says.
@MainActor
final class KeyboardModel: ObservableObject {
  @Published private(set) var face: PhoneFace = .needsApp
  @Published private(set) var line: PhoneLine?
  /// How loud it was, oldest first, for the bars in the pill. These are the real values.
  @Published private(set) var levels = [Double](repeating: 0, count: KeyboardModel.bars)
  @Published private(set) var showsSwitchKey = false
  @Published private(set) var returnTitle: String?
  @Published private(set) var returnEnabled = true
  /// A result landed and can be taken back.
  @Published private(set) var canUndo = false
  /// The Ask button, and whether the take that runs is its own.
  @Published private(set) var askKey: PhoneRow.AskKey = .hidden
  /// Active protocol v2 action card, read-only answer, or unsupported notice.
  @Published private(set) var activeCard: PhoneCardState?

  nonisolated static let bars = 13

  weak var owner: UIInputViewController?
  var onHeight: ((CGFloat) -> Void)?

  private var row = PhoneRow()
  private var showing = 0
  private var isVisible = false
  private var timer: Timer?
  private var lastLook: TimeInterval = 0
  private let touch = UIImpactFeedbackGenerator(style: .light)
  /// One for the whole process. Every showing is a new `KeyboardModel`.
  private nonisolated static let speech = Speech()
  private static let model = OneModel(
    open: {
      guard let folder = Place.model, (try? await speech.load(from: folder)) != nil else { return false }
      FirstLoad.done()
      return true
    },
    close: { await speech.unload() })
  /// The keyboard that came into view last.
  private static weak var latest: KeyboardModel?

  /// When the take that is being written down ended, for the record's times.
  private var released: TimeInterval = 0
  /// Open only while a take with a direction is with the Mac.
  private var mac: MacLine?
  /// Last height reported to the view controller, so card growth and collapse always update it.
  private var lastHeight: CGFloat = 0

  private var proxy: (any UITextDocumentProxy)? { owner?.textDocumentProxy }

  // MARK: In view and out

  func appear(fullAccess: Bool, switchKey: Bool) {
    showing += 1
    isVisible = true
    Self.latest = self
    showsSwitchKey = switchKey
    row.fullAccess = fullAccess
    row.modelThere = Place.model.map(Speech.isComplete(at:)) ?? false
    row.hasAddress = Place.hub != nil
    if fullAccess {
      Place.write(KeyboardSeen(at: Date()), to: KeyboardSeen.file)
      Signal.post(.keyboard)
      Signal.listen(.status) { [weak self] in MainActor.assumeIsolated { self?.look() } }
      if FirstLoad.isDue, row.modelThere { load() }
    }
    look()
    fieldChanged()
    setTimer()
  }

  func disappear() {
    guard isVisible else { return }
    isVisible = false
    run(row.hidden(at: Place.now))
    timer?.invalidate()
    timer = nil
  }

  func fieldChanged() {
    returnTitle = PhoneReturn.title(proxy?.returnKeyType?.rawValue ?? 0)
    returnEnabled = proxy?.enablesReturnKeyAutomatically == true ? proxy?.hasText == true : true
    if row.run != nil { run(row.sees(spot, at: Place.now)) }
  }

  /// iOS is about to end the keyboard. The words matter more than a quick next take.
  func memoryIsShort() {
    // One that is on its way out is warned too, while he may be talking to the next.
    guard !(Self.latest ?? self).row.needsModel else { return }
    Self.model.unload()
    show()
  }

  /// Where the words would go now. Nil when the keyboard is out of view.
  private var spot: PhoneSpot? {
    guard isVisible, let proxy else { return nil }
    // Asked for by name: the property promises a value, and iOS sometimes has none.
    let field = (proxy as? NSObject)?.value(forKey: "documentIdentifier") as? UUID
    return PhoneSpot(
      field: field?.uuidString, showing: showing, hasSelection: proxy.selectedText?.isEmpty == false,
      before: proxy.documentContextBeforeInput ?? "", selected: proxy.selectedText ?? "", after: proxy.documentContextAfterInput ?? "")
  }
  private var here: PhoneSpot { spot ?? PhoneSpot(field: nil, showing: -1) }

  // MARK: The pill and the Ask button

  func press(at time: TimeInterval, asks: Bool) { run(row.press(at: time, asks: asks, newTake: UUID().uuidString)) }
  func slide(away: Bool) {
    row.slide(away: away)
    show()
  }
  func lift(at time: TimeInterval) { ended(at: time) { $0.lift(at: time, spot: here) } }
  func touchLost(at time: TimeInterval) { ended(at: time) { $0.touchLost(at: time, spot: here) } }
  func cancel() { run(row.cancel(at: Place.now)) }
  func replace() { run(row.replace(spot: here, at: Place.now)) }
  func keepWords() { run(row.keepWords(spot: here, at: Place.now)) }
  func putIn() { run(row.putIn(spot: here, at: Place.now)) }
  func undo() { run(row.undo(spot: here, at: Place.now)) }
  func pickFolder(_ path: String) { run(row.pickFolder(path, at: Place.now)) }
  func confirmHold(for card: PhoneActionCard) { run(row.confirmHold(digest: card.digest(), at: Place.now)) }
  func cancelCard() { run(row.cancelCard(at: Place.now)) }
  func expireCard() { run(row.expireCard(at: Place.now)) }
  func insertAnswer() { run(row.insertAnswer(at: Place.now)) }
  func copyAnswer(_ text: String) { UIPasteboard.general.string = text }
  func dismissCard() { run(row.dismissCard(at: Place.now)) }
  func activate(asks: Bool) {
    let time = Place.now
    ended(at: time) { $0.activate(at: time, spot: here, asks: asks, newTake: UUID().uuidString) }
  }

  private func ended(at time: TimeInterval, _ change: (inout PhoneRow) -> [PhoneRow.Effect]) {
    let wasTalking = row.isTalking
    let effects = change(&row)
    if wasTalking, !row.isTalking { released = time }
    run(effects)
  }

  // MARK: The other keys

  func switchKeyboard(from view: UIView, with event: UIEvent) {
    owner?.handleInputModeList(from: view, with: event)
  }

  /// - Returns: how long until the next one, while the key stays down.
  func delete(held: TimeInterval) -> TimeInterval {
    guard let proxy else { return PhoneDelete.every }
    let step = PhoneDelete.step(held: held, before: proxy.documentContextBeforeInput)
    for _ in 0..<step.characters { proxy.deleteBackward() }
    return step.next
  }

  /// Only his finger on the return key comes here.
  func pressReturn() { proxy?.insertText("\n") }

  // MARK: Doing what the row says

  private func run(_ effects: [PhoneRow.Effect]) {
    for effect in effects {
      switch effect {
      case .ask(let ask):
        if ask.kind == .start { Gauge.keyboard.write(.init(at: Place.now)) }
        Wire.ask(ask)
      case .warm:
        levels = levels.map { _ in 0 }
        touch.prepare()
        load()
        TakeBackModel.warm()
      case .tick: touch.impactOccurred()
      case .read(let record): read(record)
      case .land(let record, let text): land(text, record: record)
      case .keep: break  // The words are in the take's record already, and the app shows them.
      case .send(let record, let body): send(body, record: record)
      case .answerCard(let record, let takeId, let answer): answerCard(answer, takeId: takeId, record: record)
      case .close:
        mac?.close()
        mac = nil
      case .delete(let count): for _ in 0..<count { proxy?.deleteBackward() }
      case .type(let landing): put(landing)
      case .note(let record, let note): write(note, record: record)
      }
    }
    show()
    setTimer()
  }

  /// Loads the model, or wakes one that is there. While he talks, so nothing waits at the end.
  private func load() {
    if Self.model.isReady {
      Task { await Self.speech.warm() }
      return
    }
    Task { [weak self] in
      await Self.model.load()
      self?.show()
    }
  }

  private func read(_ record: String) {
    let released = released
    Task { [weak self] in
      guard let store = Place.takes else { return }
      let text = await Self.model.use { ready in
        self?.show()
        guard ready else {
          store.change(record) { $0.outcome = .failed }
          return nil as String?
        }
        return await TakeWriter.write(record, in: store, with: Self.speech, outcome: .nowhereToType, released: released)
      }
      guard let self else { return }
      self.run(self.row.written(text, record: record, at: Place.now, spot: self.spot))
    }
  }

  /// The undo window is over: this take, and only this one, goes to his Mac.
  private func send(_ body: Data, record: String) {
    guard let hub = Place.hub else { return }
    mac?.close()
    mac = MacLine(body, to: hub) { [weak self] heard in
      guard let self else { return }
      self.run(self.row.answered(heard, record: record, at: Place.now, spot: self.spot))
    }
  }

  /// Sends one card decision (hold, cancel, or folder pick) for an active take.
  private func answerCard(_ answer: PhoneCardAnswer, takeId: String, record: String) {
    guard let hub = Place.hub, let body = answer.encoded() else { return run(row.answerFailed(Place.hub == nil ? .noAddress : .failed, record: record, at: Place.now)) }
    Task { [weak self] in
      let fault = await MacLine.answer(body, takeId: takeId, to: hub)
      guard let self, let fault else { return }
      self.run(self.row.answerFailed(fault, record: record, at: Place.now))
    }
  }

  private func write(_ note: PhoneNote, record: String) {
    let took = Int((Place.now - released) * 1000)
    Place.takes?.change(record) {
      note.write(into: &$0)
      if case .result = note { $0.readyMs = took }
      if note == .typed { $0.landMs = took }
    }
  }

  /// Every text that lands goes through here.
  private func put(_ landing: String) {
    proxy?.insertText(landing)
    UIAccessibility.post(notification: .announcement, argument: landing)
  }

  private func land(_ text: String, record: String) {
    guard let proxy else { return }
    put(Landing.text(text, after: proxy.documentContextBeforeInput?.last))
    let took = Int((Place.now - released) * 1000)
    Place.takes?.change(record) {
      $0.outcome = .landed
      $0.landMs = took
      $0.insertedBy = "keyboard"
    }
  }

  // MARK: Looking

  /// The app wrote something, or a second is over.
  private func look() {
    lastLook = Place.now
    guard isVisible, row.fullAccess, let status = Wire.status() else { return show() }
    // The app itself can end a take: a call came, or it was as long as a take can be.
    let now = Place.now
    ended(at: now) { $0.heard(status, at: now, spot: spot) }
  }

  private func tick() {
    let now = Place.now
    if case .talking = row.phase {
      Gauge.keyboard.write(.init(at: now))
      let loudness = Gauge.level.read()
      levels = levels.dropFirst() + [loudness.map { now - $0.at < 0.5 ? $0.level : 0 } ?? 0]
    }
    if now - lastLook >= row.lookEvery { look() }
    // The field is asked only when a take with a direction needs to know.
    run(row.tick(at: now, spot: row.run == nil ? nil : spot))
  }

  private func show() {
    row.modelReady = Self.model.isReady
    #if targetEnvironment(simulator)
    if let shown = Shown.now {
      (face, line, levels, canUndo, askKey, activeCard) = (shown.face, shown.line, shown.levels, shown.canUndo, shown.askKey, shown.activeCard)
      updateHeight(RowView.height(line: line != nil, card: activeCard))
      return
    }
    #endif
    let now = Place.now
    let (newFace, newLine, newCard) = (row.face(at: now), row.line(at: now), row.activeCard)
    if newFace != face { face = newFace }
    if row.canUndo != canUndo { canUndo = row.canUndo }
    if row.askKey(at: now) != askKey { askKey = row.askKey(at: now) }
    let cardChanged = newCard != activeCard
    if cardChanged {
      activeCard = newCard
      if let newCard { announce(newCard) }
    }
    let lineChanged = newLine != line
    if lineChanged {
      line = newLine
      if let newLine { UIAccessibility.post(notification: .announcement, argument: newLine.text) }
    }
    if cardChanged || lineChanged || lastHeight == 0 {
      updateHeight(RowView.height(line: newLine != nil, card: newCard))
    }
  }

  private func updateHeight(_ value: CGFloat) {
    guard value != lastHeight else { return }
    lastHeight = value
    onHeight?(value)
  }

  private func announce(_ card: PhoneCardState) {
    switch card {
    case .action(let action, _, _, false):
      UIAccessibility.post(notification: .announcement, argument: action.title)
    case .answer(let answer):
      UIAccessibility.post(notification: .announcement, argument: "Answer. \(answer.text)")
    case .unsupported(let unsupported):
      UIAccessibility.post(notification: .announcement, argument: unsupported.message)
    case .action(_, _, _, true):
      break
    }
  }

  /// Fifty times a second while the field is being changed, ten times while a take runs, twice a second to see that the app is still there.
  private func setTimer() {
    let interval: TimeInterval = if row.run?.isWriting == true { 0.02 } else if case .idle = row.phase { 0.5 } else { 0.1 }
    guard isVisible, timer?.timeInterval != interval else { return }
    timer?.invalidate()
    timer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.tick() }
    }
  }
}

/// The first load after an install takes about 12 seconds, and Sotto is installed again most
/// nights. So this one starts when the keyboard comes into view, not with the pill.
enum FirstLoad {
  private static let key = "loadedFor"
  /// iOS gives an app a new folder with every install.
  private static var install: String { Bundle.main.bundleURL.path }
  static var isDue: Bool { Place.settings.string(forKey: key) != install }
  static func done() { if isDue { Place.settings.set(install, forKey: key) } }
}
