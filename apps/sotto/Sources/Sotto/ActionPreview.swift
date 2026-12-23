import Cocoa
import SottoCore
import SwiftUI

/// The action card without a voice: pictures of its states, and the live path on a made-up take.
enum ActionPreview {
  /// A made-up take. It asks for nothing that changes a file.
  static let sample = "Sotto, have Claude reply with the one word pong and change no file in the test project."

  private static let projects = [AgentProject(path: NSHomeDirectory() + "/projects/test-project"), AgentProject(path: NSHomeDirectory() + "/projects/other-app")]

  /// Every state of the card, with the clock each is drawn at.
  static func states() -> [(name: String, deck: ActionDeck, now: TimeInterval)] {
    var out: [(String, ActionDeck, TimeInterval)] = []
    func opened(_ task: String, rest: String = "", window: String? = nil, starts: AgentStart = .press) -> ActionDeck {
      var deck = ActionDeck()
      _ = deck.open(take: "preview", ask: AgentAsk(task: task, rest: rest), projects: projects, windowTitle: window, stamp: 20_000, starts: starts, at: 0)
      return deck
    }
    out.append(("20-waiting", opened("fix the failing upload test in the test project"), 1))
    out.append(("21-waiting-with-context", opened("fix it in the test project", rest: "The upload test fails since the rename. It is in the server tests."), 20))
    out.append(("22-asking", opened("fix the failing upload test"), 1))
    out.append(("23-from-the-window", opened("fix the failing upload test", window: "upload.test.ts — other-app"), 1))
    var starting = opened("fix the failing upload test in the test project")
    _ = starting.pressKey(at: 2)
    out.append(("24-starting", starting, 2))
    var failed = starting
    _ = failed.startFailed(card: 1, .notTrusted, at: 3)
    out.append(("25-not-trusted", failed, 4))
    var none = ActionDeck()
    _ = none.open(take: "preview", ask: AgentAsk(task: "fix the failing upload test", rest: ""), projects: [], windowTitle: nil, stamp: 20_000, at: 0)
    out.append(("26-no-projects", none, 1))
    out.append(("27-starts-by-itself", opened("fix the failing upload test in the test project", starts: .auto), 1.2))
    return out
  }

  /// Every state of the connector card, on made-up mail and events.
  static func runStates() -> [(name: String, deck: ConnectorDeck, now: TimeInterval)] {
    var out: [(String, ConnectorDeck, TimeInterval)] = []
    let date = Date(timeIntervalSince1970: 1_804_669_200)
    let zone = TimeZone(identifier: "Europe/Berlin") ?? .current
    let account: [ActionServer: String] = [.gmail: "me@example.net"]
    func json(_ object: [String: Any]) -> String {
      String(data: (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data(), encoding: .utf8) ?? "{}"
    }
    func opened(_ said: String, _ topic: ActionTopic, accounts: [ActionServer: String]? = nil) -> ConnectorDeck {
      var deck = ConnectorDeck()
      _ = deck.open(take: "preview", ask: ConnectorAsk(said: said, rest: "", topic: topic, needsScreen: false), context: nil, accounts: accounts ?? account, date: date, zone: zone, at: 0)
      return deck
    }
    func working(_ said: String, _ topic: ActionTopic, accounts: [ActionServer: String]? = nil) -> ConnectorDeck {
      var deck = opened(said, topic, accounts: accounts)
      _ = deck.tick(at: 1.5)
      _ = deck.started(card: 1, at: 1.6)
      _ = deck.event(card: 1, .servers([ActionServerState(name: ActionServer.gmail.reported, status: "connected", source: ActionLaunch.connectorSource)]), at: 2)
      _ = deck.event(card: 1, .cleanStart, at: 2.1)
      return deck
    }
    func call(_ deck: inout ConnectorDeck, _ server: ActionServer, _ tool: String, _ input: [String: Any], request: String = "r1", at now: TimeInterval = 4) {
      _ = deck.event(card: 1, .call(request: request, toolUse: "u-" + request, tool: ActionTools.name(of: tool, on: server), server: server.reported, source: ActionLaunch.connectorSource, input: json(input)), at: now)
    }
    let mail: [String: Any] = ["to": ["pat@example.com"], "subject": "Friday at ten", "body": "Hi Pat,\n\nFriday at ten works for me. I will bring the samples.\n\nBest,\nLuka"]

    out.append(("30-undo-window", opened("when am I free on Thursday?", .calendar), 0.6))
    var reading = working("when am I free on Thursday?", .calendar)
    call(&reading, .calendar, "list_events", ["startTime": "2027-03-11T00:00:00", "endTime": "2027-03-12T00:00:00"])
    out.append(("31-reading", reading, 5))
    var answer = reading
    _ = answer.event(card: 1, .finished(EngineFinish(isError: false, text: "On Thursday you are free from 9:30 to 11:00, from 12:00 to 15:00 and after 16:00.", durationMs: 1, apiDurationMs: 1, turns: 2, usage: EngineUsage(inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0), terminalReason: nil, apiErrorStatus: nil, permissionDenials: 0)), at: 8)
    out.append(("32-answer", answer, 10))
    var send = working("send a mail to pat@example.com that Friday at ten works for me", .mail)
    call(&send, .gmail, "send_message", mail)
    out.append(("33-send", send, 6.5))
    out.append(("39-send-read-it-first", send, 4.5))
    var reply = working("reply to Pat's mail about the offer that Friday at ten works", .mail)
    call(&reply, .gmail, "get_thread", ["threadId": "t-190077"], request: "r0", at: 3)
    let thread = #"{"id":"t-190077","messages":[{"id":"m-190077","sender":"Pat Example <pat@example.com>","toRecipients":["me@example.net"],"subject":"The offer","plaintextBody":"Can we meet on Friday at ten?"}]}"#
    _ = reply.event(card: 1, .result(toolUse: "u-r0", text: thread, isError: false), at: 3.5)
    call(&reply, .gmail, "reply", ["messageId": "m-190077", "to": ["pat@example.com"], "body": "Hi Pat,\n\nFriday at ten works for me.\n\nBest,\nLuka"])
    out.append(("40-reply", reply, 6.5))
    var amber = working("send Pat a mail that Friday at ten works for me", .mail)
    call(&amber, .gmail, "search_threads", ["query": "from:pat"], request: "r0", at: 3)
    call(&amber, .gmail, "trash_thread", ["threadId": "t-1"], request: "r9", at: 3.5)
    call(&amber, .gmail, "send_message", mail)
    out.append(("34-send-amber", amber, 6.5))
    var unknown = working("send a mail to pat@example.com that Friday at ten works for me", .mail, accounts: [:])
    call(&unknown, .gmail, "send_message", mail)
    out.append(("35-no-account", unknown, 6))
    var event = working("invite pat@example.com to a call on Friday at ten", .calendar)
    call(&event, .calendar, "create_event", ["summary": "Call with Pat", "startTime": "2027-03-12T10:00:00", "endTime": "2027-03-12T10:30:00", "timeZone": "Europe/Berlin", "attendees": [["email": "pat@example.com"]]])
    out.append(("36-event", event, 6.5))
    var doing = send
    _ = doing.pressKey(at: 6.5)
    out.append(("37-sending", doing, 7))
    var unclear = doing
    _ = unclear.ended(card: 1, at: 7.5)
    out.append(("38-unclear", unclear, 8.5))
    return out
  }

  /// `Sotto --render-actions <folder>`: one picture per state.
  static func render(to folder: String) -> Int32 {
    _ = NSApplication.shared
    let out = URL(fileURLWithPath: folder, isDirectory: true)
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let all = states().map { ($0.name, $0.deck.cards, [ConnectorCard](), $0.now) } + runStates().map { ($0.name, [ActionCard](), $0.deck.cards, $0.now) }
    for (name, cards, runs, now) in all {
      let model = ActionStackModel()
      model.cards = cards
      model.runs = runs
      model.runKey = runs.first?.id
      model.runEscape = runs.first?.id
      model.now = now
      model.key = TriggerKey.standard.label
      let host = NSHostingView(rootView: ActionStackView(model: model).padding(8).background(Color(white: 0.09)))
      let size = host.fittingSize
      host.frame = CGRect(origin: .zero, size: size)
      host.layoutSubtreeIfNeeded()
      guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return 1 }
      rep.size = size
      host.cacheDisplay(in: host.bounds, to: rep)
      guard let png = rep.representation(using: .png, properties: [:]) else { return 1 }
      try? png.write(to: out.appendingPathComponent("\(name).png"))
    }
    print("Wrote \(all.count) cards to \(out.path)")
    return 0
  }

  /// `Sotto --try-action <folder> [--project <path>] [--press]`: the live path on the made-up
  /// take, to check a build or a Claude profile without speaking. The card opens. Without
  /// `--press` nothing else happens, which is the point: the run ends with no session. With
  /// it, the press is made once, and the run follows the session until it no longer works.
  /// The folder gets a picture of the card and a line of state per step (counts and states,
  /// no text). The session is started in `--project` and is left for whoever ran this to remove.
  static func tryAction(into folder: String, project: String?, press: Bool) -> Never {
    let out = URL(fileURLWithPath: folder, isDirectory: true)
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let chosen = project.map { [AgentProject(path: $0)] } ?? []
    let desk = ActionDesk(support: out.appendingPathComponent("support", isDirectory: true), projects: { chosen }, starts: { .press })
    let take = project.map { sample.replacingOccurrences(of: "the test project", with: "the \(AgentProject(path: $0).name) project") } ?? sample
    var lines: [String] = []
    var last = ""
    var pictures = 0
    let began = Date()
    func note(_ step: String) {
      let line = "\(step) \(desk.stateLine)"
      guard line != last else { return }
      last = line
      lines.append("\(String(format: "%5.1f", Date().timeIntervalSince(began)))s \(line)")
      if let picture = desk.snapshot() {
        try? picture.write(to: out.appendingPathComponent("try-action-\(pictures).png"))
        pictures += 1
      }
      try? lines.joined(separator: "\n").write(to: out.appendingPathComponent("try-action.txt"), atomically: true, encoding: .utf8)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
      let taken = desk.open(take: "try-action", heard: take, released: ProcessInfo.processInfo.systemUptime)
      note("opened=\(taken ?? "no")")
      var pressed = false
      Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
        let elapsed = Date().timeIntervalSince(began)
        note("tick")
        #if DEBUG
        // Only a debug build can press for him. The app in Applications is a release build:
        // there, nothing but his own key starts a session.
        if press, !pressed, elapsed > 1.5 {
          pressed = true
          note("pressed=\(desk.pressKey())")
        }
        #endif
        let line = desk.stateLine
        let settled = press ? pressed && elapsed > 4 && !line.contains("starting") && !line.contains(":working") : elapsed > 4
        if settled || elapsed > 240 {
          note("end")
          exit(0)
        }
      }
    }
    app.run()
    exit(0)
  }

  /// `Sotto --try-ask <free|mail|event> <folder> [--press]`: the live connector path on one
  /// of three fixed asks, to check a build without speaking. It uses Luka's own connectors,
  /// so it is run only after his yes.
  ///
  /// - `free` asks when he is free tomorrow. It reads his calendar and changes nothing.
  /// - `mail` asks for a test mail to the address he set for Gmail in the menu: from him, to him.
  /// - `event` asks for a fifteen-minute event tomorrow with no guests.
  ///
  /// Without `--press` a call that waits is dropped. With it, in a debug build only, the
  /// press is made once, and only when the card shows what the ask was for: a mail to his own
  /// address and nobody else, or an event without guests. The folder gets one line of state
  /// per step: states and counts, never a word of his mail or calendar, and no picture.
  static func tryAsk(_ which: String, into folder: String, press: Bool) -> Never {
    let out = URL(fileURLWithPath: folder, isDirectory: true)
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let own = ActionSettings.accounts[.gmail]
    let take: String
    switch which {
    case "free": take = "Sotto, when am I free tomorrow?"
    case "mail":
      guard let own else {
        try? "no address is set for Gmail in Sotto's menu".write(to: out.appendingPathComponent("try-ask.txt"), atomically: true, encoding: .utf8)
        exit(2)
      }
      take = "Sotto, send a mail to \(own) with the subject Sotto test and the text: This is a test from Sotto."
    case "event": take = "Sotto, add an event called Sotto test to my calendar tomorrow from nine to a quarter past nine in the morning, with no guests."
    default: exit(64)
    }
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let desk = ActionDesk(support: out.appendingPathComponent("support", isDirectory: true), projects: { [] }, starts: { .press })
    desk.connectorsOn = { true }
    var lines: [String] = []
    var last = ""
    var end: String?
    desk.onRunClosed = { _, how in end = how.rawValue }
    let began = Date()
    func note(_ step: String) {
      let line = "\(step) \(desk.stateLine)"
      guard line != last else { return }
      last = line
      lines.append("\(String(format: "%5.1f", Date().timeIntervalSince(began)))s \(line)")
      try? lines.joined(separator: "\n").write(to: out.appendingPathComponent("try-ask.txt"), atomically: true, encoding: .utf8)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
      note("opened=\(desk.open(take: "try-ask", heard: take, released: ProcessInfo.processInfo.systemUptime) ?? "no")")
      var decided = false
      Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
        note("tick")
        let card = desk.runCards.first
        if !decided, case .held(let sheet) = card?.state {
          decided = true
          // The card has to show what was asked for and nothing more, or nothing is pressed.
          let asExpected: Bool
          switch which {
          case "mail": asExpected = sheet.kind == .send && sheet.server == .gmail && own != nil && sheet.addresses == [own?.lowercased()].compactMap { $0 } && !sheet.lines.contains(where: \.amber)
          case "event": asExpected = sheet.kind == .event && sheet.addresses.isEmpty && !sheet.lines.contains(where: \.amber)
          default: asExpected = false
          }
          note("held kind=\(sheet.kind.rawValue) addresses=\(sheet.addresses.count) amber=\(sheet.lines.filter(\.amber).count) asExpected=\(asExpected)")
          var pressed = false
          #if DEBUG
          // Only a debug build can press for him, and only for the two fixed asks.
          if press, asExpected {
            // After the time a mail has to be on the card, or the press does not count.
            DispatchQueue.main.asyncAfter(deadline: .now() + ConnectorDeck.readForSending + 0.3) { note("pressed=\(desk.pressKey())") }
            pressed = true
          }
          #endif
          if !pressed { desk.dropRuns() }
        }
        if !decided, case .answer = card?.state {
          decided = true
          note("answered")
          desk.dropRuns()
        }
        if !decided, case .failed = card?.state {
          decided = true
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { desk.dropRuns() }
        }
        let elapsed = Date().timeIntervalSince(began)
        if (card == nil && elapsed > 2) || elapsed > 300 {
          note("end=\(end ?? "timeout")")
          exit(0)
        }
      }
    }
    app.run()
    exit(0)
  }
}
