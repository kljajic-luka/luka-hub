import Cocoa
import SottoCore
import SwiftUI

/// `Sotto --render-cards <folder>`: the card in each of its states as a PNG at 2x, to hold
/// against the design frames without a microphone, a key press or an engine. The text is made up.
enum CardPreview {
  private static let words = "Keep focus in the file list when the preview closes. The timeout is 1500 milliseconds."
  private static let take = "\(words) Sotto, make this tighter."
  /// The made-up take of the self-test with `--web`: a look-up with a stable public answer.
  static let webSample = "We should say which Swift version the package needs. Sotto, what is the latest stable Swift version?"
  /// The made-up take of the self-test: wordy on purpose, so a tighter version is visible.
  static let sample = "So what I think we should do is keep the focus in the file list when the preview closes, and the timeout should stay at 1500 milliseconds. Sotto, make this tighter."

  private static func finish() -> EngineFinish {
    EngineFinish(isError: false, text: "", durationMs: 1400, apiDurationMs: 900, turns: 1, usage: EngineUsage(inputTokens: 700, outputTokens: 30, cacheReadTokens: 0, cacheCreationTokens: 0), terminalReason: "completed", apiErrorStatus: nil, permissionDenials: 0)
  }

  private static func answer(_ text: String, _ lines: [String] = ["done"]) -> EngineOutcome {
    .answer("<result>\n\(text)\n</result>\n" + lines.enumerated().map { "<direction n=\"\($0.offset + 1)\">\($0.element)</direction>" }.joined(separator: "\n"), finish())
  }

  /// A deck with one card, sent at second 1.5.
  private static func sent(_ transcript: String = take) -> (CardDeck, Int) {
    var deck = CardDeck()
    _ = deck.open(take: "preview", transcript: transcript, split: Directions.split(transcript), at: 0)
    _ = deck.tick(at: CardDeck.undoWindow)
    return (deck, deck.cards[0].id)
  }

  /// Each state: its file name, the deck, the clock, and whether a take is being recorded.
  private static func states() -> [(String, CardDeck, TimeInterval, Bool)] {
    var out: [(String, CardDeck, TimeInterval, Bool)] = []

    var heard = CardDeck()
    let two = "\(words) Sotto, make this tighter. Sotto, put it in Serbian."
    _ = heard.open(take: "preview", transcript: two, split: Directions.split(two), at: 0)
    out.append(("09-heard", heard, 0.5, false))

    var (working, id) = sent()
    working.engine(.textDelta("Keep"), card: id)
    out.append(("10-working", working, CardDeck.undoWindow + 12, false))

    var (ready, readyID) = sent()
    _ = ready.finished(card: readyID, answer("Keep file list focus when the preview closes. Timeout: 1500 ms."), at: 3)
    out.append(("12-ready", ready, 4, false))

    var (lost, lostID) = sent()
    _ = lost.finished(card: lostID, answer("Keep file list focus when the preview closes. Timeout: 150 ms."), at: 3)
    out.append(("12-ready-loss", lost, 4, false))

    var (part, partID) = sent("\(words) Sotto, make this tighter. Sotto, check what a ticket costs.")
    _ = part.finished(card: partID, answer("Keep file list focus when the preview closes. Timeout: 1500 ms.", ["done", "failed: needs the web"]), at: 3)
    out.append(("15-direction-failed", part, 4, false))

    var (failed, failedID) = sent()
    _ = failed.finished(card: failedID, .failed(.notSignedIn, nil), at: 3)
    out.append(("15-not-signed-in", failed, 4, false))

    // Landed by itself, the small card he sees, and the same one opened. A waiting card under it
    // does not say that the key is its own.
    func landed(open: Bool, waiting: Bool = false) -> CardDeck {
      let place = LandingSpot(target: InsertionTarget(process: 1, field: 1, location: 0, length: 0), count: 0, around: "", canSelect: true)
      let quiet = HandTimes(key: -100, click: -100, modifier: -100)
      var (deck, id) = sent()
      if waiting { _ = deck.open(take: "preview-2", transcript: take, split: Directions.split(take), at: 1) }
      _ = deck.tick(at: 3)
      deck.mark(card: id, endedOn: place, releasedAt: 0)
      let text = "Keep file list focus when the preview closes. Timeout: 1500 ms."
      _ = deck.finished(card: id, answer(text), at: 3)
      _ = deck.stayed(card: id, on: place, hands: quiet)
      _ = deck.landedByItself(card: id, undo: LandedText(process: 1, field: 1, start: 0, text: text, count: text.utf16.count, original: words, wasSelected: false), at: 3)
      if open { deck.toggleOpen(card: id) }
      if waiting, let second = deck.cards.last { _ = deck.finished(card: second.id, answer(text), at: 4) }
      return deck
    }
    out.append(("13-landed", landed(open: false), 5, false))
    out.append(("13-landed-open", landed(open: true), 5, false))
    out.append(("13-landed-and-one-waiting", landed(open: false, waiting: true), 5, false))

    // A mail waits on an action card and has the key: Undo is there, and only a click does it.
    var taken = landed(open: false)
    taken.keyTaken = true
    out.append(("13-landed-key-taken", taken, 5, false))

    var (nowhere, nowhereID) = sent()
    _ = nowhere.finished(card: nowhereID, answer("Keep file list focus when the preview closes. Timeout: 1500 ms."), at: 3)
    _ = nowhere.nowhereToType(card: nowhereID)
    out.append(("15-nowhere", nowhere, 4, false))

    // Put together here, so no line of the app's source holds a whole web address.
    let scheme = "https" + ":" + "/" + "/"
    let page = scheme + "example.com/pricing"
    func researched(open: Bool, extraSource: String = "") -> CardDeck {
      let said = "We should price it like the others. Sotto, what does a Pro plan cost?"
      var (deck, id) = sent(said)
      deck.engine(.toolCalled(id: "t1", name: "WebSearch", query: "q", url: nil), card: id)
      deck.engine(.searchReturned(id: "t1", hits: [SearchHit(title: "Pricing", url: page)]), card: id)
      _ = deck.finished(card: id, .answer("<extra n=\"1\" title=\"Pro plan pricing\">\nPro costs 15 dollars a month, or 12 billed yearly.\nSource: Pricing · \(page)\(extraSource)\n</extra>\n<direction n=\"1\">done</direction>", finish()), at: 9)
      if open { deck.toggleExtra(card: id, direction: 1) }
      return deck
    }
    var (searching, searchingID) = sent("We should price it like the others. Sotto, make this tighter. Sotto, what does a Pro plan cost?")
    searching.engine(.toolCalled(id: "t1", name: "WebSearch", query: "q", url: nil), card: searchingID)
    searching.engine(.toolCalled(id: "t2", name: "WebFetch", query: nil, url: page), card: searchingID)
    searching.engine(.toolCalled(id: "t3", name: "WebFetch", query: nil, url: page + "/teams"), card: searchingID)
    searching.toggleOpen(card: searchingID)
    searching.toggleOpen(card: searchingID)
    out.append(("10-reading", searching, CardDeck.undoWindow + 14, false))
    out.append(("12-ready-extra-folded", researched(open: false), 10, false))
    out.append(("12-ready-extra-open", researched(open: true), 10, false))
    out.append(("12-ready-links-removed", researched(open: true, extraSource: "\nSource: A review · " + scheme + "made-up.example/review"), 10, false))

    var stack = CardDeck()
    for index in 0..<3 {
      _ = stack.open(take: "preview-\(index)", transcript: take, split: Directions.split(take), at: 0)
    }
    _ = stack.tick(at: CardDeck.undoWindow)
    let ids = stack.cards.map(\.id)
    _ = stack.finished(card: ids[1], answer("Keep file list focus when the preview closes. Timeout: 1500 ms."), at: 3)
    _ = stack.finished(card: ids[2], answer("Keep file list focus when the preview closes. Timeout: 1500 ms."), at: 3)
    _ = stack.tick(at: CardDeck.undoWindow + 12)
    stack.appChanged()
    out.append(("11-three-small", stack, CardDeck.undoWindow + 12, true))
    return out
  }

  static func render(to folder: String) -> Int32 {
    _ = NSApplication.shared
    let out = URL(fileURLWithPath: folder, isDirectory: true)
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let all = states()
    for (name, deck, now, recording) in all {
      // The card is dark in both appearances of macOS. The landed ones are also drawn on a
      // light desktop, to see that the small line stands out there.
      for light in name.hasPrefix("13-") ? [false, true] : [false] {
        let model = CardStackModel()
        model.cards = deck.visible
        model.now = now
        model.keyCard = deck.keyCard
        model.recording = recording
        let host = NSHostingView(rootView: CardStackView(model: model).padding(8).background(Color(white: light ? 0.95 : 0.09)))
        host.appearance = NSAppearance(named: light ? .aqua : .darkAqua)
        let size = host.fittingSize
        host.frame = CGRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return 1 }
        rep.size = size
        host.cacheDisplay(in: host.bounds, to: rep)
        guard let png = rep.representation(using: .png, properties: [:]) else { return 1 }
        try? png.write(to: out.appendingPathComponent("\(name)\(light ? "-light" : "").png"))
      }
    }
    print("Wrote \(all.count) cards to \(out.path)")
    return 0
  }
}
