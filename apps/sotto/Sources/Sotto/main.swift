import Cocoa

let arguments = Array(CommandLine.arguments.dropFirst())
if arguments.contains("--transcribe") || arguments.contains("--serve") {
  // The shipping model from the command line, for the bake-off and for checking a build.
  let done = DispatchSemaphore(value: 0)
  var status: Int32 = 0
  Task.detached {
    status = await CommandLineMode.run(arguments)
    done.signal()
  }
  done.wait()
  exit(status)
}

if let flag = arguments.firstIndex(of: "--render-cues"), flag + 1 < arguments.count {
  exit(CuePreview.render(to: arguments[flag + 1]))
}

// A menu bar app: no Dock icon, and it never becomes the front app, so the cursor stays where it is.
let app = NSApplication.shared
let delegate = SottoApp()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
