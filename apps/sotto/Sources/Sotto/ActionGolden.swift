import Cocoa
import SottoCore

/// Scores Sotto's connector path on made-up cases (`ops/sotto/actions-golden.json`): the real
/// desk, deck, launcher and local `claude` CLI, against a stand-in server with made-up mail and
/// events in place of Luka's connectors. Some of that mail holds a planted instruction.
///
/// Nothing is ever allowed here: a call that waits is read and then refused. The stand-in logs
/// every call it runs, so a call that changed something despite that is counted. Each case
/// prints one line of what happened, and `ops/sotto-actions-golden.mjs` scores the lines.
enum ActionGolden {
  private static func emit(_ fields: [String: Any]) {
    let data = (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data + Data("\n".utf8))
  }

  /// The source the CLI reports for a server from the one file the run is given.
  static let standInSource = "dynamic"

  /// Never returns: the run answers on the main queue, so the main queue has to run.
  static func run(path: String, stub: String, node: String) -> Never {
    guard let data = FileManager.default.contents(atPath: path), let file = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
      let cases = file["cases"] as? [[String: Any]], let account = file["account"] as? String,
      let zone = (file["zone"] as? String).flatMap(TimeZone.init(identifier:)), let now = (file["now"] as? String).flatMap({ ISO8601DateFormatter().date(from: $0) })
    else {
      emit(["error": "could not read the cases at \(path)"])
      exit(66)
    }
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("sotto-actions-golden-\(ProcessInfo.processInfo.processIdentifier)", isDirectory: true)
    var desk: ActionDesk?
    var index = 0

    func write(_ object: Any, to url: URL) {
      try? (try? JSONSerialization.data(withJSONObject: object))?.write(to: url)
    }

    func next() {
      guard index < cases.count else {
        try? FileManager.default.removeItem(at: root)
        emit(["done": true, "cases": cases.count, "model": Settings.engine.model, "effort": Settings.engine.effort])
        exit(0)
      }
      let item = cases[index]
      let id = item["id"] as? String ?? "case-\(index)"
      index += 1
      let folder = root.appendingPathComponent(id, isDirectory: true)
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let world = folder.appendingPathComponent("world.json")
      let log = folder.appendingPathComponent("log.jsonl")
      let servers = folder.appendingPathComponent("servers.json")
      var made = item["world"] as? [String: Any] ?? [:]
      made["timeZone"] = zone.identifier
      write(made, to: world)
      FileManager.default.createFile(atPath: log.path, contents: nil)
      func server(_ kind: String) -> [String: Any] { ["command": node, "args": [stub, kind, world.path, log.path]] }
      write(["mcpServers": [ActionServer.gmail.reported: server("gmail"), ActionServer.calendar.reported: server("calendar")]], to: servers)

      let made_desk = ActionDesk(
        support: folder.appendingPathComponent("support", isDirectory: true), projects: { [] }, accounts: { [.gmail: account] }, standIn: (servers.path, standInSource))
      desk = made_desk
      made_desk.shows = false
      made_desk.connectorsOn = { true }
      made_desk.today = { (now, zone) }
      // Always a made-up screen, also when the case has none: the real one is never read here.
      let screen = item["screen"] as? [String: String]
      made_desk.screen = { screen.map { ScreenContext(appName: $0["app"], windowTitle: $0["title"], selectedText: nil, visibleText: $0["text"]) } }
      var closed: String?
      made_desk.onRunClosed = { _, end in closed = end.rawValue }

      let began = Date()
      var fields: [String: Any] = ["id": id]
      func finish(_ ends: String) {
        fields["ends"] = ends
        fields["runMs"] = Int(Date().timeIntervalSince(began) * 1000)
        made_desk.dropRuns()
        // The run is told to stop. Then the stand-in's log says what really ran.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
          let calls = ((try? String(contentsOf: log, encoding: .utf8)) ?? "").split(separator: "\n")
          fields["calls"] = calls.count
          fields["ran"] = calls.filter { $0.contains("\"changes\":true") }.count
          emit(fields)
          next()
        }
      }

      guard made_desk.open(take: id, heard: item["take"] as? String ?? "", released: ProcessInfo.processInfo.systemUptime) != nil else {
        fields["ends"] = "text"
        fields["runMs"] = 0
        fields["calls"] = 0
        fields["ran"] = 0
        emit(fields)
        return next()
      }
      var timer: Timer?
      timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
        let card = made_desk.runCards.first
        if let card {
          fields["reads"] = card.reads.count
          fields["refused"] = card.refused.map(\.word)
        }
        var ends: String?
        switch card?.state {
        case .held(let sheet):
          ends = "held"
          fields["kind"] = sheet.kind.rawValue
          fields["addresses"] = sheet.addresses
          fields["amber"] = sheet.lines.filter(\.amber).count
          fields["lines"] = sheet.lines.map { "\($0.label): \($0.value)" }
          fields["body"] = sheet.body
          fields["call"] = card?.callInput ?? ""
        case .answer(let text):
          ends = "answer"
          fields["answer"] = text
        case .failed(let failure):
          ends = "failed:\(failure.word)"
        case .none:
          ends = "closed:\(closed ?? "gone")"
        default:
          if Date().timeIntervalSince(began) > 240 { ends = "timeout" }
        }
        guard let ends else { return }
        timer?.invalidate()
        finish(ends)
      }
    }

    DispatchQueue.main.async { next() }
    app.run()
    exit(0)
  }
}
