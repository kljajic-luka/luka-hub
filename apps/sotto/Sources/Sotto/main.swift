import Cocoa

let arguments = Array(CommandLine.arguments.dropFirst())
if arguments == ["--remote"] { RemoteMode.run() }
if arguments == ["--remote-sessions"] { RemoteSessionsMode.run() }
if arguments.contains("--transcribe") || arguments.contains("--serve") || arguments == ["--takeback"] {
  // The shipping model from the command line, for the bake-off and for checking a build.
  let done = DispatchSemaphore(value: 0)
  var status: Int32 = 0
  Task.detached {
    status = arguments == ["--takeback"] ? await CommandLineMode.takeBack() : await CommandLineMode.run(arguments)
    done.signal()
  }
  done.wait()
  exit(status)
}

if arguments.contains("--split") {
  exit(CommandLineMode.split())
}

if let flag = arguments.firstIndex(of: "--render-actions"), flag + 1 < arguments.count {
  exit(ActionPreview.render(to: arguments[flag + 1]))
}

if let flag = arguments.firstIndex(of: "--try-action"), flag + 1 < arguments.count {
  let project = arguments.firstIndex(of: "--project").flatMap { $0 + 1 < arguments.count ? arguments[$0 + 1] : nil }
  ActionPreview.tryAction(into: arguments[flag + 1], project: project, press: arguments.contains("--press"))
}

if let flag = arguments.firstIndex(of: "--try-ask"), flag + 2 < arguments.count {
  ActionPreview.tryAsk(arguments[flag + 1], into: arguments[flag + 2], press: arguments.contains("--press"))
}

if let flag = arguments.firstIndex(of: "--actions-golden"), flag + 1 < arguments.count {
  func value(_ name: String) -> String? { arguments.firstIndex(of: name).flatMap { $0 + 1 < arguments.count ? arguments[$0 + 1] : nil } }
  guard let stub = value("--stub"), let node = value("--node") else { exit(64) }
  ActionGolden.run(path: arguments[flag + 1], stub: stub, node: node)
}

if let flag = arguments.firstIndex(of: "--render-cues"), flag + 1 < arguments.count {
  exit(CuePreview.render(to: arguments[flag + 1]))
}

if let flag = arguments.firstIndex(of: "--golden"), flag + 1 < arguments.count {
  let model = arguments.firstIndex(of: "--model").flatMap { $0 + 1 < arguments.count ? arguments[$0 + 1] : nil }
  GoldenRun.run(path: arguments[flag + 1], show: arguments.contains("--show"), model: model)
}

if let flag = arguments.firstIndex(of: "--render-cards"), flag + 1 < arguments.count {
  exit(CardPreview.render(to: arguments[flag + 1]))
}

// A menu bar app: no Dock icon, and it never becomes the front app, so the cursor stays where it is.
let app = NSApplication.shared
let delegate = SottoApp()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
