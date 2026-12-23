import Cocoa
import SottoCore

/// `Sotto --render-cues <folder>`: every state of the cue as a PNG at 2x, to hold against the
/// design frames without a microphone or a key press.
enum CuePreview {
  static let states: [(String, CueContent, Bool)] = [
    ("02-held", .listening(TakeCue(size: .full, hearing: false, locked: false, quiet: false)), true),
    ("02-hearing", .listening(TakeCue(size: .full, hearing: true, locked: false, quiet: false)), true),
    ("03-locked", .listening(TakeCue(size: .full, hearing: true, locked: true, quiet: false)), true),
    ("04-quiet", .listening(TakeCue(size: .full, hearing: false, locked: false, quiet: true)), true),
    ("05-settled", .listening(TakeCue(size: .settled, hearing: true, locked: false, quiet: false)), true),
    ("05-settled-locked", .listening(TakeCue(size: .settled, hearing: true, locked: true, quiet: false)), true),
    ("07-working", .working, true),
    ("08-inserted", .inserted, false),
    ("14-cancelled", .cancelled, true),
    ("15-no-sound", .problem("No sound from the microphone. Is it muted?"), false),
    ("15-nowhere", .problem("Nowhere to type. Copy it from the Sotto menu."), false),
  ]

  static func render(to folder: String) -> Int32 {
    _ = NSApplication.shared
    let out = URL(fileURLWithPath: folder, isDirectory: true)
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    for (name, content, pointer) in states {
      let bubble = CueView.bubbleSize(for: content)
      let size = CGSize(width: bubble.width + 16, height: bubble.height + (pointer ? 7 : 0) + CueView.headroom(for: content) + 16)
      let view = CueView(frame: CGRect(x: 8, y: 8, width: size.width - 16, height: size.height - 16))
      view.content = content
      view.pointerX = pointer ? 46 : nil
      let host = NSView(frame: CGRect(origin: .zero, size: size))
      host.addSubview(view)
      guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return 1 }
      rep.size = size
      host.cacheDisplay(in: host.bounds, to: rep)
      guard let png = rep.representation(using: .png, properties: [:]) else { return 1 }
      try? png.write(to: out.appendingPathComponent("\(name).png"))
    }
    print("Wrote \(states.count) cues to \(out.path)")
    return 0
  }
}
