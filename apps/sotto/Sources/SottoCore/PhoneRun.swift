import Foundation

func sameUnits(_ one: String, _ other: String) -> Bool { one.utf16.elementsEqual(other.utf16) }
private func ends(_ text: String, with end: String) -> Bool { text.utf16.reversed().starts(with: end.utf16.reversed()) }

extension PhoneSpot {
  /// Whether iOS shows all of a selection. Of a longer one it shows the first and the last
  /// sentence, at most 250 units of each, with two spaces between them, and nothing else says
  /// that the middle is missing (measured on iOS 27).
  public static func isWhole(_ selected: String) -> Bool {
    !selected.trimmingCharacters(in: .whitespacesAndNewlines).contains("  ") && selected.utf16.count < 400
  }

  /// Everything iOS tells about the place is what it was. Compared in UTF-16 units: Swift calls two
  /// spellings of "é" equal, and a delete would not.
  public func isSame(as other: PhoneSpot?) -> Bool {
    guard let other, showing == other.showing, field == other.field, hasSelection == other.hasSelection else { return false }
    // A selection iOS does not show is one nobody knows.
    guard !hasSelection || !selected.isEmpty else { return false }
    return sameUnits(before, other.before) && sameUnits(selected, other.selected) && sameUnits(after, other.after)
  }
}

/// Changes the text before the cursor: deletes a known end of it, then types. The field is in
/// another process, so each step waits until the change is seen. When it is not what it has to
/// be, everything stops where it is and nothing is put right by a guess.
public struct PhoneWriting: Equatable, Sendable {
  public static let patience: TimeInterval = 1
  /// How many plain letters go at once. What is made of several code points goes alone: some
  /// fields take such a character apart.
  static let atOnce = 200

  public enum Step: Equatable, Sendable {
    case delete(Int)
    case type(String)
    case wait
    /// - Parameter exact: what stands before the cursor ends with exactly what was typed.
    case done(exact: Bool)
    case unsure
  }

  public let typed: String
  private let start: PhoneSpot
  /// What is shown in front of the part that goes.
  private let head: String
  private var left: [Character]
  private var hasTyped = false
  private var asked: (at: TimeInterval, seen: PhoneSpot)?

  /// Nil when the text before the cursor does not end with `delete`.
  public init?(at spot: PhoneSpot, delete: String, type: String) {
    let going = Array(delete)
    let head = String(spot.before.dropLast(going.count))
    guard sameUnits(head + delete, spot.before), going.isEmpty || !spot.hasSelection else { return nil }
    start = spot
    self.head = head
    left = going
    typed = type
  }

  public static func == (one: PhoneWriting, other: PhoneWriting) -> Bool {
    one.typed == other.typed && one.start == other.start && one.left == other.left && one.hasTyped == other.hasTyped && one.asked?.at == other.asked?.at
  }

  /// The next thing to do, given what the field shows now.
  public mutating func next(_ spot: PhoneSpot?, at now: TimeInterval) -> Step {
    guard let spot, spot.showing == start.showing, spot.field == start.field else { return .unsure }
    if let asked {
      guard arrived(spot, since: asked.seen) else {
        if now - asked.at < Self.patience { return .wait }
        // Typed, and the field shows something new that is not it: curly quotes, or only the end.
        return hasTyped && !sameUnits(spot.before, asked.seen.before) ? .done(exact: false) : .unsure
      }
      self.asked = nil
    }
    if !left.isEmpty {
      let count = batch()
      left.removeLast(count)
      asked = (now, spot)
      return .delete(count)
    }
    if !hasTyped {
      hasTyped = true
      if typed.isEmpty { return .done(exact: true) }
      asked = (now, spot)
      return .type(typed)
    }
    return .done(exact: true)
  }

  /// "Ends as expected" is not enough: "ha ha ha" does so before anything was deleted. The text
  /// has to have changed too.
  private mutating func arrived(_ spot: PhoneSpot, since seen: PhoneSpot) -> Bool {
    guard !spot.hasSelection, sameUnits(spot.after, start.after), !sameUnits(spot.before, seen.before) || seen.hasSelection else { return false }
    if hasTyped { return ends(spot.before, with: typed) }
    let expected = head + String(left)
    return ends(spot.before, with: expected)
  }

  /// The first one goes alone: it shows whether a delete does what it should, and a selection iOS
  /// did not show goes with it instead of with many.
  private func batch() -> Int {
    guard asked == nil, left.count < total else { return 1 }
    let plain = left.reversed().prefix(Self.atOnce).prefix { $0.unicodeScalars.count == 1 }.count
    return max(1, plain)
  }
  private var total: Int { start.before.count - head.count }
}

/// What the take's record keeps of a direction, for the app's list.
public enum PhoneNote: Equatable, Sendable {
  /// It came from the Ask button: all of it is the direction.
  case askButton
  case asked(directions: Int, material: String?)
  /// Keep: his words, and nothing was sent.
  case kept
  case sent
  case failed(PhoneFault)
  case result(String)
  /// A protocol v2 mail, calendar or Claude action finished on the Mac.
  case acted(String)
  /// The Mac had nothing to change.
  case unchanged
  /// The field is about to lose `was`. Both texts are in the record before the first delete, so
  /// wherever it stops, neither is gone.
  case changing(result: String, was: String)
  /// The result was typed. Both texts stay in the record.
  case typed
  /// And the field was seen to keep it.
  case landed
  case undone
  /// Nobody can say what stands in the field now. Take and result wait in the app.
  case unsure

  public func write(into take: inout TakeRecord) {
    switch self {
    case .askButton: take.asked = true
    case .asked(let directions, let material):
      take.directions = directions
      take.material = material
    case .kept:
      take.undoUsed = true
      take.material = nil
    case .sent:
      take.engine = "claude"
      // True until something else is written. When iOS ends the keyboard, nothing else is.
      take.runFailure = PhoneFault.lost.rawValue
    case .failed(let fault): take.runFailure = fault.rawValue
    case .result(let text):
      take.kept = text
      take.runFailure = nil
    case .acted(let summary):
      take.kept = summary
      take.runFailure = nil
      take.material = nil
    case .unchanged:
      take.runFailure = nil
      take.material = nil
    case .changing(let result, let was):
      take.kept = result
      take.material = was.contains { !$0.isWhitespace } ? was : nil
    case .typed:
      take.outcome = .landed
      take.insertedBy = "keyboard"
      take.fromEngine = true
      take.runFailure = nil
    case .landed:
      take.kept = nil
      take.material = nil
    case .undone:
      take.usedOriginal = true
      take.kept = nil
      take.material = nil
    case .unsure: take.outcome = .nowhereToType
    }
  }

  /// "Try again" in the app: the Mac gave no result, and it could the next time.
  /// Never retries mail, calendar or Claude actions from the app list.
  public static func canTryAgain(_ take: TakeRecord) -> Bool {
    guard take.text != nil, take.kept == nil,
      take.runFailure.flatMap(PhoneFault.init(rawValue:))?.canTryAgain == true
    else { return false }
    if case .success(let request) = PhoneRequest.again(take), request.isAction { return false }
    return true
  }

  /// The text of the field as it was, for the app's list: beside a result that is not known to
  /// stand there. It may be the only place that still has it.
  public static func textBefore(_ take: TakeRecord) -> String? { take.kept == nil ? nil : take.material }

  /// It was typed, and nobody saw that it stayed.
  public static func needsALook(_ take: TakeRecord) -> Bool { take.outcome == .landed && take.fromEngine == true && take.kept != nil }
}

/// One take with a direction in the keyboard (ADR 0086, slice 14), from "Sotto heard" to Undo.
///
/// Nothing leaves before the undo window is over. One take lands once: after the last line, his
/// own words, the × or a timeout, nothing the Mac says changes anything. Nothing is sent twice.
public struct PhoneRun: Equatable, Sendable {
  public static let undoWindow = CardDeck.undoWindow

  /// A result in the field, and what Undo puts in its place.
  public struct Landed: Equatable, Sendable {
    let typed: String
    let original: String
  }

  public enum Stage: Equatable, Sendable {
    /// Keep is on the row.
    case heard(since: TimeInterval)
    case working(PhoneCall)
    /// Protocol v2 action card waiting for folder selection, hold-to-confirm, or cancel.
    case card(PhoneActionCard, shownAt: TimeInterval, pendingFolder: String?, decided: Bool, call: PhoneCall)
    /// Protocol v2 read-only answer (calendar, mail or files). Lands only on tap.
    case actionAnswer(PhoneActionAnswer)
    /// Protocol v2 unsupported request such as "answer this" (`needsScreen`).
    case actionUnsupported(PhoneActionUnsupported)
    /// It waits for his press.
    case ready(String, why: PhoneLine)
    /// Without a `Landed` there is no Undo after it.
    case landing(PhoneWriting, Landed?)
    /// Undo is on the row for as long as the place is this one, when there is a `Landed`.
    case landed(Landed?, at: PhoneSpot)
    case undoing(PhoneWriting)
    case over
  }

  public let record: String
  public let words: String
  /// It came from the Ask button. Then his words are never typed: there is no Keep, and what does
  /// not work leaves the field as it is.
  public let asks: Bool
  public private(set) var stage: Stage
  /// A line about something that is over, for the row to say once.
  public private(set) var said: PhoneLine?
  /// What was typed last, until the field has kept it for a while. iOS shows a keyboard its own
  /// text at once, and what the app made of it only later (measured on iOS 27: a field with a
  /// limit first shows all of it).
  private var settling: Settling?
  private struct Settling: Equatable {
    let typed: String
    let since: TimeInterval
    /// What is true then.
    let note: PhoneNote
  }
  let request: PhoneRequest
  /// The place at the end of the take.
  let spoken: PhoneSpot

  public init(record: String, words: String, request: PhoneRequest, spoken: PhoneSpot, asks: Bool = false, at now: TimeInterval) {
    self.record = record
    self.words = words
    self.asks = asks
    self.request = request
    self.spoken = spoken
    stage = .heard(since: now)
  }

  mutating func takeLine() -> PhoneLine? {
    defer { said = nil }
    return said
  }

  // MARK: What the row shows

  public var face: PhoneFace? {
    switch stage {
    case .heard: asks ? .asked : .keep
    case .working, .landing, .undoing: .working
    case .card, .actionAnswer, .actionUnsupported: .card
    case .ready: .putIn
    case .landed, .over: nil
    }
  }

  public var line: PhoneLine? {
    switch stage {
    case .heard: asks ? .asks(request.asked.joined(separator: ". ")) : .heard
    case .working(let call): call.step.map { .step($0) } ?? .sending
    case .card, .actionAnswer, .actionUnsupported: nil
    case .ready(_, let why): why
    case .landing: .landing
    case .undoing: .undoing
    case .landed, .over: nil
    }
  }

  /// Active interactive card state for `PhoneActionCardView`, or nil when showing the slim row.
  public var activeCard: PhoneCardState? {
    switch stage {
    case .card(let card, let shownAt, let pendingFolder, let decided, _):
      .action(card, shownAt: shownAt, pendingFolder: pendingFolder, isSending: decided)
    case .actionAnswer(let answer):
      .answer(answer)
    case .actionUnsupported(let unsupported):
      .unsupported(unsupported)
    case .heard, .working, .ready, .landing, .landed, .undoing, .over:
      nil
    }
  }

  /// Active hub take identifier for protocol v2 answers, once received from `event: take`.
  public var takeId: String? {
    switch stage {
    case .working(let call), .card(_, _, _, _, let call): call.takeId
    default: nil
    }
  }

  public var canUndo: Bool { if case .landed(.some, _) = stage { true } else { false } }
  /// The field is being changed, step by step.
  public var isWriting: Bool {
    switch stage {
    case .landing, .undoing: true
    default: false
    }
  }

  // MARK: His hand

  /// Keep holds for as long as nothing was sent. The row lands his words.
  mutating func keep() -> Bool {
    guard case .heard = stage, !asks else { return false }
    stage = .over
    return true
  }

  /// The ×: the connection closes and nothing lands. An ask can be stopped before it is sent too.
  mutating func stop() -> [PhoneRow.Effect] {
    switch stage {
    case .heard where asks, .working:
      stage = .over
      said = .fault(.stopped, kept: !asks && !request.isAction)
      return [.close, .note(record: record, .failed(.stopped)), .keep(record: record)]
    case .card:
      return cancelCard()
    case .actionAnswer, .actionUnsupported:
      return dismissCard()
    case .ready:
      stage = .over
      return [.keep(record: record)]
    case .heard, .landing, .landed, .undoing, .over: return []
    }
  }

  /// The keyboard leaves the screen.
  mutating func hidden() -> [PhoneRow.Effect] {
    let current = stage
    stage = .over
    switch current {
    case .heard, .working:
      return [.close, .note(record: record, .failed(.stopped)), .keep(record: record)]
    case .card(let card, _, _, false, let call):
      let sendCancel: [PhoneRow.Effect] = call.takeId.map { [.answerCard(record: record, takeId: $0, .cancel(cardId: card.cardId))] } ?? []
      return sendCancel + [.close, .note(record: record, .failed(.cancelled)), .keep(record: record)]
    case .card(_, _, _, true, _):
      // Hold was already posted: stop waiting without offering a retry.
      return [.close, .note(record: record, .failed(.unclearOutcome)), .keep(record: record)]
    case .actionAnswer, .actionUnsupported, .ready:
      return [.keep(record: record)]
    case .landing, .undoing:
      return [.note(record: record, .unsure), .keep(record: record)]
    case .landed, .over:
      return []
    }
  }

  // MARK: Protocol v2 action card hand

  /// User picked a project folder on an `agentAskFolder` card. Validates against `card.folderChoices`,
  /// ignores duplicate taps while waiting for the Mac, and never enables hold locally.
  mutating func pickFolder(_ path: String) -> [PhoneRow.Effect] {
    guard case .card(let card, let shownAt, nil, false, let call) = stage,
      card.kind == .agentAskFolder,
      card.folderChoices.contains(where: { $0.path == path }),
      let takeId = call.takeId
    else { return [] }
    stage = .card(card, shownAt: shownAt, pendingFolder: path, decided: false, call: call)
    return [.answerCard(record: record, takeId: takeId, .pickFolder(cardId: card.cardId, folder: path))]
  }

  /// Hold-to-confirm completed on the current confirmable card. Single-use latch: any second or
  /// late hold is ignored in code.
  mutating func confirmHold(digest: String) -> [PhoneRow.Effect] {
    guard case .card(let card, let shownAt, _, false, let call) = stage,
      card.canConfirmWithHold,
      ActionCardDigest.isHexDigest(digest),
      let takeId = call.takeId
    else { return [] }
    stage = .card(card, shownAt: shownAt, pendingFolder: nil, decided: true, call: call)
    return [.answerCard(record: record, takeId: takeId, .hold(cardId: card.cardId, digest: digest))]
  }

  /// User cancelled an active card. If hold was already posted, cancel does nothing.
  mutating func cancelCard() -> [PhoneRow.Effect] {
    switch stage {
    case .card(let card, _, _, false, let call):
      stage = .over
      said = .fault(.cancelled, kept: false)
      let sendCancel: [PhoneRow.Effect] = call.takeId.map { [.answerCard(record: record, takeId: $0, .cancel(cardId: card.cardId))] } ?? []
      return sendCancel + [.close, .note(record: record, .failed(.cancelled)), .keep(record: record)]
    case .actionAnswer, .actionUnsupported:
      return dismissCard()
    case .card(_, _, _, true, _), .heard, .working, .ready, .landing, .landed, .undoing, .over:
      return []
    }
  }

  /// Card reached its expiry time without a completed hold.
  mutating func expireCard() -> [PhoneRow.Effect] {
    guard case .card(let card, _, _, false, let call) = stage else { return [] }
    stage = .over
    said = .fault(.expired, kept: false)
    let sendCancel: [PhoneRow.Effect] = call.takeId.map { [.answerCard(record: record, takeId: $0, .cancel(cardId: card.cardId))] } ?? []
    return sendCancel + [.close, .note(record: record, .failed(.expired)), .keep(record: record)]
  }

  /// User tapped Insert on a read-only answer card. Never called automatically.
  mutating func insertAnswer() -> [PhoneRow.Effect] {
    guard case .actionAnswer(let answer) = stage else { return [] }
    stage = .over
    return [.land(record: record, text: answer.text)]
  }

  /// User dismissed a read-only answer or unsupported notice card.
  mutating func dismissCard() -> [PhoneRow.Effect] {
    switch stage {
    case .actionAnswer, .actionUnsupported:
      stage = .over
      return [.keep(record: record)]
    default:
      return []
    }
  }

  /// Posting a protocol v2 answer (`hold` or `pickFolder`) failed over HTTP.
  mutating func answerFailed(_ fault: PhoneFault) -> [PhoneRow.Effect] {
    guard case .card(_, _, _, let decided, _) = stage else { return [] }
    stage = .over
    let finalFault: PhoneFault = decided ? .unclearOutcome : fault
    said = .fault(finalFault, kept: false)
    return [.close, .note(record: record, .failed(finalFault)), .keep(record: record)]
  }

  /// "Put it in": at the cursor, wherever that is now. Nothing is deleted for it.
  mutating func putIn(_ spot: PhoneSpot, at now: TimeInterval) -> [PhoneRow.Effect] {
    guard case .ready(let text, let why) = stage else { return [] }
    if case .selection(let shown) = request.work, sameUnits(spot.selected, shown) {
      // Still the selection he asked to change.
      let (front, _, back) = Self.parts(shown)
      return write(front + text + back, instead: "", original: shown, on: spot, at: now)
    }
    if spot.hasSelection, why != .wouldReplace {
      // This selection was not there or not said before. He is told, and presses again.
      stage = .ready(text, why: .wouldReplace)
      return []
    }
    // What iOS did not show, Undo could not bring back. So then there is none.
    var original = PhoneSpot.isWhole(spot.selected) ? spot.selected : nil
    if case .words(let own) = request.work, !spot.hasSelection { original = Landing.text(own, after: spot.before.last) }
    // The selection goes, and it is not the text the record has.
    let note = spot.hasSelection ? original.map { PhoneRow.Effect.note(record: record, .changing(result: text, was: $0)) } : nil
    return (note.map { [$0] } ?? []) + write(Landing.text(text, after: spot.before.last), instead: "", original: original, on: spot, at: now)
  }

  mutating func undo(_ spot: PhoneSpot, at now: TimeInterval) -> [PhoneRow.Effect] {
    guard case .landed(let landed?, let there) = stage else { return [] }
    guard there.isSame(as: spot), let writing = PhoneWriting(at: spot, delete: landed.typed, type: landed.original) else {
      stage = .over
      said = .notUndone
      return []
    }
    stage = .undoing(writing)
    settling = nil
    return [.note(record: record, .changing(result: landed.typed, was: landed.original))] + look(spot, at: now)
  }

  // MARK: Time and the field

  mutating func tick(_ spot: PhoneSpot?, at now: TimeInterval) -> [PhoneRow.Effect] {
    switch stage {
    case .heard(let since) where now - since >= Self.undoWindow:
      stage = .working(PhoneCall(at: now))
      return [.send(record: record, request.body), .note(record: record, .sent)]
    case .working(let call):
      return call.overdue(at: now).map { fail($0, spot) } ?? []
    case .card(let card, let shownAt, _, let decided, let call):
      if !decided, card.expiresInMs > 0, now - shownAt >= TimeInterval(card.expiresInMs) / 1000.0 {
        return expireCard()
      }
      if let late = call.overdue(at: now) {
        return fail(decided ? .unclearOutcome : late, spot)
      }
      return []
    default: return look(spot, at: now)
    }
  }

  /// The field changed, or it is time for another look at it.
  mutating func look(_ spot: PhoneSpot?, at now: TimeInterval) -> [PhoneRow.Effect] {
    switch stage {
    case .landed(let landed, let there):
      let stayed = there.isSame(as: spot)
      if stayed, let settling, now - settling.since < PhoneWriting.patience { return [] }
      if !stayed || landed == nil { stage = .over }
      guard let settling else { return [] }
      self.settling = nil
      // He may have typed on already. Then all of it is still there.
      let isThere = stayed || (spot.map { $0.showing == there.showing && $0.field == there.field && ($0.before + $0.after).contains(settling.typed) } ?? false)
      if isThere { return [.note(record: record, settling.note)] }
      said = .unsure
      return []
    case .landing(var writing, let landed):
      let step = writing.next(spot, at: now)
      stage = .landing(writing, landed)
      return carryOut(step) { run in
        guard step == .done(exact: true) else {
          run.stage = .over
          run.said = .unsure
          return [.note(record: run.record, .typed)]
        }
        // iOS often shows only the last sentence and does not say so (measured on iOS 27: not
        // before, not while it is changed). So he hears it each time.
        if case .before = run.request.work, let landed, landed.original.contains(where: { !$0.isWhitespace }) { run.said = .more }
        run.settle(writing.typed, .landed, landed, spot, at: now)
        return [.note(record: run.record, .typed)]
      }
    case .undoing(var writing):
      let step = writing.next(spot, at: now)
      stage = .undoing(writing)
      // After Undo the text has to be what it was. Anything else is not known to be right.
      return carryOut(step == .done(exact: false) ? .unsure : step) { run in
        run.settle(writing.typed, .undone, nil, spot, at: now)
        return []
      }
    case .heard, .working, .card, .actionAnswer, .actionUnsupported, .ready, .over: return []
    }
  }

  private mutating func settle(_ typed: String, _ note: PhoneNote, _ landed: Landed?, _ spot: PhoneSpot?, at now: TimeInterval) {
    settling = Settling(typed: typed, since: now, note: note)
    stage = spot.map { .landed(landed, at: $0) } ?? .over
  }

  private mutating func carryOut(_ step: PhoneWriting.Step, done: (inout PhoneRun) -> [PhoneRow.Effect]) -> [PhoneRow.Effect] {
    switch step {
    case .delete(let count): return [.delete(count)]
    case .type(let text): return [.type(text)]
    case .wait: return []
    case .done: return done(&self)
    case .unsure:
      stage = .over
      said = .unsure
      return [.note(record: record, .unsure), .keep(record: record)]
    }
  }

  // MARK: What the Mac says

  mutating func heard(_ heard: PhoneHeard, _ spot: PhoneSpot?, at now: TimeInterval) -> [PhoneRow.Effect] {
    switch stage {
    case .working(var call):
      let event = call.handle(heard, at: now)
      stage = .working(call)
      return applyEvent(event, call: call, decided: false, spot: spot, at: now)
    case .card(let card, let shownAt, let pendingFolder, let decided, var call):
      let event = call.handle(heard, at: now)
      stage = .card(card, shownAt: shownAt, pendingFolder: pendingFolder, decided: decided, call: call)
      return applyEvent(event, call: call, decided: decided, spot: spot, at: now)
    default:
      return []
    }
  }

  private mutating func applyEvent(_ event: PhoneCall.Event?, call: PhoneCall, decided: Bool, spot: PhoneSpot?, at now: TimeInterval) -> [PhoneRow.Effect] {
    guard let event else { return [] }
    switch event {
    case .card(let card):
      // Once hold has been posted for this take, never present another card.
      guard !decided else { return [] }
      // Without a hub takeId the phone cannot answer hold, cancel, or folder pick.
      guard call.takeId != nil else { return fail(.failed, spot) }
      stage = .card(card, shownAt: now, pendingFolder: nil, decided: false, call: call)
      return []
    case .rewrite(let answer):
      return [.close] + settle(answer, spot, at: now)
    case .actionAnswer(let answer):
      // Read-only calendar, mail or files answer: never auto-lands into the text field.
      stage = .actionAnswer(answer)
      return [.close, .note(record: record, .result(answer.text))]
    case .actionDone(let done):
      stage = .over
      said = .notice(done)
      return [.close, .note(record: record, .acted(done))]
    case .agentStarted(_, let sessionName, let folderName):
      let summary = folderName.isEmpty ? "Claude started: \(sessionName)" : "Claude started in \(folderName): \(sessionName)"
      stage = .over
      said = .notice(summary)
      return [.close, .note(record: record, .acted(summary))]
    case .fault(.needsScreen):
      stage = .actionUnsupported(.needsScreen)
      return [.close, .note(record: record, .failed(.needsScreen)), .keep(record: record)]
    case .fault(let fault):
      return fail(decided && fault == .lost ? .unclearOutcome : fault, spot)
    }
  }

  /// His words as he said them, if he is where he was. Not over a selection, never an ask, and
  /// never a mail/calendar/Claude action: they stay in the app.
  private mutating func fail(_ fault: PhoneFault, _ spot: PhoneSpot?) -> [PhoneRow.Effect] {
    stage = .over
    let lands = !asks && !request.isAction && spoken.isSame(as: spot) && !spoken.hasSelection
    let showKept = !lands && !request.isAction && !Self.selfContainedFaults.contains(fault)
    said = .fault(fault, kept: showKept)
    return [.close, .note(record: record, .failed(fault)), lands ? .land(record: record, text: words) : .keep(record: record)]
  }

  private static let selfContainedFaults: Set<PhoneFault> = [
    .needsScreen, .cancelled, .expired, .connectorsOff, .changed, .unclearOutcome,
    .noProjects, .noConnectors, .notTrusted, .noAccount
  ]

  private mutating func settle(_ answer: PhoneAnswer, _ spot: PhoneSpot?, at now: TimeInterval) -> [PhoneRow.Effect] {
    let (text, isClean) = request.result(answer)
    let stayed = spoken.isSame(as: spot)
    guard answer.changed, text.contains(where: { !$0.isWhitespace }) else {
      guard case .words(let own) = request.work else {
        stage = .over
        said = .unchanged
        return [.note(record: record, .unchanged), .keep(record: record)]
      }
      // His own words of the take still belong in the field.
      guard stayed, !spoken.hasSelection else {
        stage = .ready(own, why: spoken.hasSelection ? .wouldReplace : .moved)
        return [.note(record: record, .result(own))]
      }
      stage = .over
      said = .unchanged
      return [.note(record: record, .unchanged), .land(record: record, text: own)]
    }
    let note = PhoneRow.Effect.note(record: record, .result(text))
    guard isClean, stayed, let spot else {
      stage = .ready(text, why: isClean ? .moved : .check)
      return [note]
    }
    switch request.work {
    case .words(let own):
      guard !spot.hasSelection else {
        stage = .ready(text, why: .wouldReplace)
        return [note]
      }
      return [note] + write(Landing.text(text, after: spot.before.last), instead: "", original: Landing.text(own, after: spot.before.last), on: spot, at: now)
    case .nothing:
      return [note] + write(Landing.text(text, after: spot.before.last), instead: "", original: "", on: spot, at: now)
    case .selection(let shown):
      // The Mac trims what it works on. The spaces around it are his.
      let (front, _, back) = Self.parts(shown)
      return [note] + write(front + text + back, instead: "", original: shown, on: spot, at: now)
    case .before(let shown):
      let (_, core, back) = Self.parts(shown)
      // A look-up comes back as his text with a block below it. Then only the block is typed.
      if text.utf16.starts(with: core.utf16), let rest = String(text.utf16.dropFirst(core.utf16.count)), core.count + rest.count == text.count {
        guard !rest.isEmpty else {
          stage = .over
          said = .unchanged
          return [.note(record: record, .unchanged), .keep(record: record)]
        }
        return [note] + write(rest + back, instead: back, original: back, on: spot, at: now)
      }
      return [note] + write(text + back, instead: core + back, original: core + back, on: spot, at: now)
    }
  }

  static func parts(_ text: String) -> (front: String, core: String, back: String) {
    let front = text.prefix { $0.isWhitespace }
    let rest = text.dropFirst(front.count)
    let back = String(rest.reversed().prefix { $0.isWhitespace }.reversed())
    return (String(front), String(rest.dropLast(back.count)), back)
  }

  private mutating func write(_ text: String, instead old: String, original: String?, on spot: PhoneSpot, at now: TimeInterval) -> [PhoneRow.Effect] {
    guard let writing = PhoneWriting(at: spot, delete: old, type: text) else {
      stage = .ready(text, why: .moved)
      return []
    }
    stage = .landing(writing, original.map { Landed(typed: text, original: $0) })
    return look(spot, at: now)
  }
}
