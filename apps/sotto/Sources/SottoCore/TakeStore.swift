import Foundation

/// What became of a take.
public enum TakeOutcome: String, Codable, Sendable {
  /// Saved, not yet written down.
  case recorded
  case landed
  /// Written down, but no text field took it. It waits in Recent takes with Copy.
  case nowhereToType
  case cancelled
  case silent
  /// The microphone sent no sound at all, not even the room: muted, or gone.
  case noSound
  case failed
  /// A card was dropped with its ×. The take stays here.
  case dropped
  /// A ready card was not landed within ten minutes and moved to the menu's list.
  case folded
}

/// Milliseconds from the finger to each step of a take on the phone. Times only, never words.
public struct TakeTimes: Codable, Equatable, Sendable {
  /// The last piece of audio is there, and the take is on disk. The app writes these two.
  public var audio: Int?
  public var saved: Int?
  /// The keyboard heard of it, has the samples, has the words, and has them corrected.
  public var heard: Int?
  public var samples: Int?
  public var speech: Int?
  public var corrected: Int?

  public init(audio: Int? = nil, saved: Int? = nil) {
    self.audio = audio
    self.saved = saved
  }
}

/// One row per take, kept beside its audio (plan: "The log and the gate").
public struct TakeRecord: Codable, Equatable, Sendable {
  public var id: String
  public var createdAt: Date
  public var seconds: Double
  public var mode: TakeMode
  public var outcome: TakeOutcome
  public var text: String?
  /// What a card would have landed, kept when it left without landing: folded, nowhere to
  /// type, or Sotto quit. The menu's list offers this, and `text` still holds what he said.
  /// These are words, so they go with `text` after seven days.
  public var kept: String?
  public var original: String?
  public var takenBack: Int?
  public var takeBackMs: Int?
  public var words: Int?
  /// Milliseconds from the end of the take to the text landing.
  public var landMs: Int?
  /// Where those milliseconds went, on the phone.
  public var times: TakeTimes?
  public var speechModel: String?
  /// "accessibility", "paste" or "typed".
  public var insertedBy: String?
  /// The front app's name. Stays on this Mac, to see where dictation is used.
  public var app: String?
  public var error: String?

  // A take with a direction (ADR 0084). Counts and times: none of these fields holds words.
  /// How many directions code found in the take. Nil or zero for a plain take.
  public var directions: Int?
  /// "claude" when the take was sent to the engine. Nil when nothing left the Mac.
  public var engine: String?
  public var engineModel: String?
  /// On the iPhone: the take came from the Ask button, so all of it is the direction.
  public var asked: Bool?
  /// On the iPhone: the text of the field a direction was about, for another try in the app. Words
  /// too, so they go after seven days.
  public var material: String?
  /// Milliseconds the engine's run took, by its own count.
  public var runMs: Int?
  public var inputTokens: Int?
  public var outputTokens: Int?
  /// Esc inside the undo window: the take landed as plain text and nothing was sent.
  public var undoUsed: Bool?
  /// Directions the engine could not follow.
  public var failedDirections: Int?
  /// What the rewrite guard still found missing after its repairs.
  public var guardLosses: Int?
  /// Luka landed his own words although a rewrite was there.
  public var usedOriginal: Bool?
  /// Something of the engine's was in what landed: a rewrite or a block. False when a card
  /// landed his own words only. The report's gate counts a direction as landed from this.
  public var fromEngine: Bool?
  /// Why a run gave no answer: a short fixed word such as "notSignedIn", never the engine's text.
  public var runFailure: String?
  /// Milliseconds from the end of the take to the card being ready.
  public var readyMs: Int?
  /// Engine runs for this take. Two when a run without tools said it needs the web.
  public var runs: Int?
  /// The run had the two reading tools (a look-up or research).
  public var web: Bool?
  public var searches: Int?
  public var pagesRead: Int?
  /// Blocks a look-up or research added under his words.
  public var extras: Int?
  /// Links the source guard removed because the run never saw those pages.
  public var linksRemoved: Int?
  /// Milliseconds from the end of the take to its card being dropped with the ×.
  public var dropMs: Int?
  /// The audio and the words are gone (older than seven days). The numbers stay for the report.
  public var numbersOnly: Bool?

  // A take that asks Sotto to do something (ADR 0085). Fixed words and times, never his words.
  /// "agent" when the take opened a card that can start a session, "connector" when it asked
  /// for his mail, calendar or files.
  public var action: String?
  /// How the card left: "started", "dropped" or "expired", and for a connector card also
  /// "kept", "answered", "landed", "sent", "drafted", "added" or "failed".
  public var actionOutcome: String?
  /// Milliseconds from the end of the take to the card leaving.
  public var actionMs: Int?
  /// Why a start failed: a short fixed word such as "notTrusted".
  public var actionFailure: String?
  /// How many calls a connector run made that only read.
  public var actionReads: Int?
  /// How many calls Sotto refused in that run.
  public var actionRefused: Int?
  /// The card had an amber line: an address he did not say, or an account Sotto does not know.
  public var actionAmber: Bool?

  public init(id: String, createdAt: Date, seconds: Double, mode: TakeMode, outcome: TakeOutcome = .recorded) {
    self.id = id
    self.createdAt = createdAt
    self.seconds = seconds
    self.mode = mode
    self.outcome = outcome
  }
}

extension TakeRecord {
  /// The times of a take on the phone as one line, in the order the steps come. Nil when it has none.
  public var timesLine: String? {
    guard let times else { return nil }
    let steps = [
      ("audio", times.audio), ("saved", times.saved), ("heard", times.heard), ("samples", times.samples), ("words", times.speech), ("corrected", times.corrected),
      ("answer", readyMs), ("typed", landMs),
    ].compactMap { name, ms in ms.map { "\(name) \($0)" } }
    return steps.isEmpty ? nil : steps.joined(separator: ", ") + " ms"
  }
}

/// 16 kHz mono 16-bit WAV from samples in -1...1.
public enum Wav {
  public static let sampleRate = 16_000

  public static func encode(_ samples: [Float]) -> Data {
    var data = Data(capacity: 44 + samples.count * 2)
    func put32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
    func put16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
    let bytes = UInt32(samples.count * 2)
    data.append(contentsOf: Array("RIFF".utf8))
    put32(36 + bytes)
    data.append(contentsOf: Array("WAVEfmt ".utf8))
    put32(16)
    put16(1)
    put16(1)
    put32(UInt32(sampleRate))
    put32(UInt32(sampleRate * 2))
    put16(2)
    put16(16)
    data.append(contentsOf: Array("data".utf8))
    put32(bytes)
    var pcm = [Int16](repeating: 0, count: samples.count)
    for i in samples.indices { pcm[i] = Int16(max(-1, min(1, samples[i])) * 32767) }
    pcm.withUnsafeBufferPointer { data.append(UnsafeBufferPointer(start: UnsafeRawPointer($0.baseAddress!).assumingMemoryBound(to: UInt8.self), count: samples.count * 2)) }
    return data
  }

  /// The samples of a file `encode` wrote. Nil for anything else.
  public static func decode(_ data: Data) -> [Float]? {
    guard data.count >= 44, data.prefix(4) == Data("RIFF".utf8), data.dropFirst(36).prefix(4) == Data("data".utf8) else { return nil }
    return data.dropFirst(44).withUnsafeBytes { raw in
      (0..<raw.count / 2).map { Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: $0 * 2, as: Int16.self))) / 32767 }
    }
  }
}

/// Sotto's local vault: every take is on disk before anything else happens to it (ADR 0083
/// boundaries, ADR 0037). Audio and words stay in this folder, for seven days. The row's
/// numbers stay longer, because the gate is counted over 14 days.
///
/// The folder is always passed in, so tests use a temporary one.
public struct TakeStore: Sendable {
  public static let retention: TimeInterval = 7 * 24 * 60 * 60
  /// How long a row's counts and times stay after its audio and words are gone.
  public static let numbersRetention: TimeInterval = 60 * 24 * 60 * 60

  public let folder: URL

  public init(folder: URL) {
    self.folder = folder
  }

  public static func newId(at date: Date = Date()) -> String {
    let stamp = ISO8601DateFormatter().string(from: date).replacingOccurrences(of: "-", with: "").replacingOccurrences(of: ":", with: "")
    return "\(stamp)-\(UUID().uuidString.prefix(8).lowercased())"
  }

  private func audioURL(_ id: String) -> URL { folder.appendingPathComponent("\(id).wav") }
  private func recordURL(_ id: String) -> URL { folder.appendingPathComponent("\(id).json") }

  private var encoder: JSONEncoder {
    let e = JSONEncoder()
    e.dateEncodingStrategy = .iso8601
    e.outputFormatting = [.prettyPrinted, .sortedKeys]
    return e
  }

  private var decoder: JSONDecoder {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .iso8601
    return d
  }

  /// Writes the audio, then the record. Throws if either fails, so no take is read before it is safe.
  @discardableResult
  public func save(samples: [Float], mode: TakeMode, at date: Date = Date()) throws -> TakeRecord {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let record = TakeRecord(id: Self.newId(at: date), createdAt: date, seconds: Double(samples.count) / Double(Wav.sampleRate), mode: mode)
    try Wav.encode(samples).write(to: audioURL(record.id), options: [.atomic])
    try update(record)
    return record
  }

  public func update(_ record: TakeRecord) throws {
    try encoder.encode(record).write(to: recordURL(record.id), options: [.atomic])
  }

  public func record(_ id: String) -> TakeRecord? {
    try? decoder.decode(TakeRecord.self, from: Data(contentsOf: recordURL(id)))
  }

  /// Changes one take's record in place. A take that is gone is left alone.
  public func change(_ id: String, _ body: (inout TakeRecord) -> Void) {
    guard var found = record(id) else { return }
    body(&found)
    try? update(found)
  }

  /// Newest first.
  public func recent(limit: Int = 10) -> [TakeRecord] {
    let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
    return files
      .filter { $0.pathExtension == "json" }
      .compactMap { try? decoder.decode(TakeRecord.self, from: Data(contentsOf: $0)) }
      .sorted { $0.createdAt > $1.createdAt }
      .prefix(limit)
      .map { $0 }
  }

  /// Removes the audio and the words of takes older than the retention, and keeps the row's
  /// counts and times for the report. A row older than `numbersRetention` goes whole.
  /// Returns how many takes lost their audio and words in this call.
  @discardableResult
  public func prune(now: Date = Date()) -> Int {
    var removed = 0
    for record in recent(limit: .max) where now.timeIntervalSince(record.createdAt) > Self.retention {
      if now.timeIntervalSince(record.createdAt) > Self.numbersRetention {
        try? FileManager.default.removeItem(at: audioURL(record.id))
        try? FileManager.default.removeItem(at: recordURL(record.id))
        continue
      }
      guard record.numbersOnly != true else { continue }
      try? FileManager.default.removeItem(at: audioURL(record.id))
      var numbers = record
      // Everything that holds words goes: what he said, what an error quoted, where he typed.
      numbers.text = nil
      numbers.kept = nil
      numbers.original = nil
      numbers.material = nil
      numbers.error = nil
      numbers.app = nil
      numbers.numbersOnly = true
      do {
        try update(numbers)
      } catch {
        // A row that cannot be rewritten must not keep its words.
        try? FileManager.default.removeItem(at: recordURL(record.id))
      }
      removed += 1
    }
    return removed
  }

  /// The audio of a take, as it was saved.
  public func samples(_ id: String) -> [Float]? {
    (try? Data(contentsOf: audioURL(id))).flatMap(Wav.decode)
  }

  /// Whether the take's audio is still on disk.
  public func hasAudio(_ id: String) -> Bool {
    FileManager.default.fileExists(atPath: audioURL(id).path)
  }
}
