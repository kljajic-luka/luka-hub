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

  /// `Sotto --render-actions <folder>`: one picture per state.
  static func render(to folder: String) -> Int32 {
    _ = NSApplication.shared
    let out = URL(fileURLWithPath: folder, isDirectory: true)
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let all = states()
    for (name, deck, now) in all {
      let model = ActionStackModel()
      model.cards = deck.cards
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
      note("opened=\(taken)")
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
}
