import Foundation
import SottoCore

/// The folder the app and its keyboard share. Takes, the speech model and the small files the
/// two talk through live here, on this phone only.
enum Place {
  static let group = "group.dev.lukakljajic.sotto"

  /// A keyboard without Full Access has no such folder. It then reads and writes nothing.
  static let root: URL? = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)

  static var models: URL? { folder("models") }
  /// FluidAudio names the folder after the model.
  static var model: URL? { models?.appendingPathComponent("parakeet-ultra", isDirectory: true) }
  static var wire: URL? { folder("wire") }
  static var asks: URL? { folder("wire/asks") }

  static var takes: TakeStore? { folder("takes").map { TakeStore(folder: $0) } }
  static var settings: UserDefaults { UserDefaults(suiteName: group) ?? .standard }

  static let timesKey = "showsTimes"
  static let hubKey = "hub"
  /// The hub's address, as he set it in the app. There is none in the code.
  static var hub: URL? { settings.string(forKey: hubKey).flatMap(PhoneHub.address) }

  /// None of it goes into a backup: a take must not leave the phone that way either, and the
  /// model can be downloaded again.
  private static func folder(_ name: String) -> URL? {
    guard var url = root?.appendingPathComponent(name, isDirectory: true) else { return nil }
    if !FileManager.default.fileExists(atPath: url.path) {
      try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? url.setResourceValues(values)
    }
    return url
  }

  static func write<T: Encodable>(_ value: T, to url: URL?) {
    guard let url, let data = try? JSONEncoder().encode(value) else { return }
    try? data.write(to: url, options: .atomic)
  }

  static func read<T: Decodable>(_ type: T.Type, from url: URL?) -> T? {
    guard let url, let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(type, from: data)
  }

  /// Seconds since the phone started. The app and the keyboard read the same clock, and so do
  /// touches and pieces of audio.
  static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
}

/// What the keyboard last said about itself, for the setup screen. It can only say this with Full Access.
struct KeyboardSeen: Codable {
  var at: Date

  static var file: URL? { Place.wire?.appendingPathComponent("keyboard.json") }
}

/// The asks and the status, as files. The signal says "look", the file says what.
enum Wire {
  private static var statusFile: URL? { Place.wire?.appendingPathComponent("status.json") }

  static func tell(_ status: PhoneStatus) { Place.write(status, to: statusFile) }
  static func status() -> PhoneStatus? { Place.read(PhoneStatus.self, from: statusFile) }

  /// One file each, so a quick start and stop do not overwrite each other.
  static func ask(_ ask: PhoneAsk) {
    let order = String(format: "%013.0f", Place.now * 100_000)
    Place.write(ask, to: Place.asks?.appendingPathComponent("\(order).json"))
    Signal.post(.ask)
  }

  /// Every ask that waits, oldest first. Each is given once.
  static func takeAsks() -> [PhoneAsk] {
    guard let folder = Place.asks, let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) else { return [] }
    return names.filter { $0.hasSuffix(".json") }.sorted().compactMap { name in
      let file = folder.appendingPathComponent(name)
      defer { try? FileManager.default.removeItem(at: file) }
      return Place.read(PhoneAsk.self, from: file)
    }
  }
}

/// A notification between two processes. It carries nothing but its name.
enum Signal: String {
  case ask, status
  /// The keyboard came into view.
  case keyboard

  private var name: CFString { "\(Place.group).\(rawValue)" as CFString }

  static func post(_ signal: Signal) {
    CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(signal.name), nil, nil, true)
  }

  nonisolated(unsafe) private static var handlers: [String: @Sendable () -> Void] = [:]

  /// One listener for each signal in a process: a new one takes the place of the last. Call it on
  /// the main thread. The system calls back once for every time it was told, so it is told once.
  static func listen(_ signal: Signal, _ run: @escaping @Sendable () -> Void) {
    let isKnown = handlers.updateValue(run, forKey: signal.name as String) != nil
    guard !isKnown else { return }
    CFNotificationCenterAddObserver(
      CFNotificationCenterGetDarwinNotifyCenter(), nil,
      { _, _, name, _, _ in
        guard let name = name?.rawValue as String? else { return }
        DispatchQueue.main.async { Signal.handlers[name]?() }
      }, signal.name, nil, .deliverImmediately)
  }
}

/// Two numbers that change many times a second: how loud it is, written by the app, and that the
/// keyboard is still there, written by the keyboard. A few bytes in place, not a new file each time.
final class Gauge {
  struct Loudness {
    var at: Double = 0
    /// 0 to 1, for drawing.
    var level: Double = 0
  }

  static let level = Gauge("level")
  static let keyboard = Gauge("keyboard")

  private let handle: Int32

  private init(_ name: String) {
    let path = Place.wire?.appendingPathComponent("\(name).gauge").path
    handle = path.map { open($0, O_RDWR | O_CREAT, 0o600) } ?? -1
  }

  func write(_ value: Loudness) {
    guard handle >= 0 else { return }
    withUnsafeBytes(of: value) { _ = pwrite(handle, $0.baseAddress, $0.count, 0) }
  }

  func read() -> Loudness? {
    guard handle >= 0 else { return nil }
    var value = Loudness()
    let size = MemoryLayout<Loudness>.size
    return withUnsafeMutableBytes(of: &value) { pread(handle, $0.baseAddress, size, 0) } == size ? value : nil
  }
}
