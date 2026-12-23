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

  /// When the take that is being written down ended, for the log.
  private var released: TimeInterval = 0

  private var proxy: (any UITextDocumentProxy)? { owner?.textDocumentProxy }

  // MARK: In view and out

  func appear(fullAccess: Bool, switchKey: Bool) {
    showing += 1
    isVisible = true
    Self.latest = self
    showsSwitchKey = switchKey
    row.fullAccess = fullAccess
    row.modelThere = Place.model.map(Speech.isComplete(at:)) ?? false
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
  }

  /// iOS is about to end the keyboard. The words matter more than a quick next take.
  func memoryIsShort() {
    // One that is on its way out is warned too, while he may be talking to the next.
    guard case .idle = (Self.latest ?? self).row.phase else { return }
    Self.model.unload()
    show()
  }

  /// Where the words would go now. Nil when the keyboard is out of view.
  private var spot: PhoneSpot? {
    guard isVisible, let proxy else { return nil }
    // Asked for by name: the property promises a value, and iOS sometimes has none.
    let field = (proxy as? NSObject)?.value(forKey: "documentIdentifier") as? UUID
    return PhoneSpot(field: field?.uuidString, showing: showing, hasSelection: proxy.selectedText?.isEmpty == false)
  }
  private var here: PhoneSpot { spot ?? PhoneSpot(field: nil, showing: -1) }

  // MARK: The pill

  func press(at time: TimeInterval) { run(row.press(at: time, newTake: UUID().uuidString)) }
  func slide(away: Bool) {
    row.slide(away: away)
    show()
  }
  func lift(at time: TimeInterval) { ended(at: time) { $0.lift(at: time, spot: here) } }
  func touchLost(at time: TimeInterval) { ended(at: time) { $0.touchLost(at: time, spot: here) } }
  func cancel() { run(row.cancel(at: Place.now)) }
  func replace() { run(row.replace(spot: here, at: Place.now)) }
  func activate() {
    let time = Place.now
    ended(at: time) { $0.activate(at: time, spot: here, newTake: UUID().uuidString) }
  }

  private func ended(at time: TimeInterval, _ change: (inout PhoneRow) -> [PhoneRow.Effect]) {
    let effects = change(&row)
    if case .writing = row.phase { released = time }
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
    Task { [weak self] in
      guard let store = Place.takes else { return }
      let text = await Self.model.use { ready in
        self?.show()
        guard ready else {
          store.change(record) { $0.outcome = .failed }
          return nil as String?
        }
        return await TakeWriter.write(record, in: store, with: Self.speech, outcome: .nowhereToType)
      }
      guard let self else { return }
      self.run(self.row.written(text, record: record, at: Place.now, spot: self.spot))
    }
  }

  private func land(_ text: String, record: String) {
    guard let proxy else { return }
    let landing = Landing.text(text, after: proxy.documentContextBeforeInput?.last)
    proxy.insertText(landing)
    let took = Int((Place.now - released) * 1000)
    Place.takes?.change(record) {
      $0.outcome = .landed
      $0.landMs = took
      $0.insertedBy = "keyboard"
    }
    UIAccessibility.post(notification: .announcement, argument: landing)
  }

  // MARK: Looking

  /// The app wrote something, or a second is over.
  private func look() {
    lastLook = Place.now
    guard isVisible, row.fullAccess, let status = Wire.status() else { return show() }
    run(row.heard(status, at: Place.now, spot: spot))
  }

  private func tick() {
    let now = Place.now
    if case .talking = row.phase {
      Gauge.keyboard.write(.init(at: now))
      let loudness = Gauge.level.read()
      levels = levels.dropFirst() + [loudness.map { now - $0.at < 0.5 ? $0.level : 0 } ?? 0]
    }
    if now - lastLook >= row.lookEvery { look() }
    run(row.tick(at: now))
  }

  private func show() {
    row.modelReady = Self.model.isReady
    #if targetEnvironment(simulator)
    if let shown = Shown.now {
      (face, line, levels) = (shown.face, shown.line, shown.levels)
      onHeight?(RowView.height(line: line != nil))
      return
    }
    #endif
    let now = Place.now
    let (newFace, newLine) = (row.face(at: now), row.line(at: now))
    if newFace != face { face = newFace }
    guard newLine != line else { return }
    line = newLine
    onHeight?(RowView.height(line: newLine != nil))
    if let newLine { UIAccessibility.post(notification: .announcement, argument: newLine.text) }
  }

  /// Ten times a second while a take runs, twice a second to see that the app is still there.
  private func setTimer() {
    let interval: TimeInterval = if case .idle = row.phase { 0.5 } else { 0.1 }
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
