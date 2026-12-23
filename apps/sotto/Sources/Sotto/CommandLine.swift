import AVFoundation
import Foundation
import SottoCore
import SottoModels

/// `Sotto --transcribe a.wav b.wav`: the shipping model and settings from the command line,
/// for the bake-off (`ops/sotto-bakeoff.mjs`) and for checking a build without the key.
///
/// With `--serve` it reads one path per line and answers one JSON line each, model held open,
/// which is how the key uses it. Words go to stdout only, never to a log.
///
/// `--words a,b` replaces the words the model is nudged towards, and `--words ""` switches the
/// nudge off, so the bake-off can measure a take with and without it.
///
/// `--split` reads one JSON line per text, `{"text": ..., "spellings": [...]}`, and answers how
/// many directions the app's own rule finds in it. The hearing test counts with this, so what it
/// measures is the code the key runs. No speech model is loaded and only a count goes out.
///
/// `--takeback` reads the same kind of line and answers what lands once the words he took back
/// are gone, with the built-in model and the wait the key has. `ops/sotto/spoken.mjs` scores
/// spoken lines with it.
enum CommandLineMode {
  static func takeBack() async -> Int32 {
    TakeBackModel.warm()
    // As in the app, where the first take comes long after the start.
    try? await Task.sleep(for: .seconds(4))
    while let line = readLine() {
      guard let fields = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any], let text = fields["text"] as? String else {
        answer(["error": "expected a JSON line with a text"])
        continue
      }
      let spellings = fields["spellings"] as? [String] ?? []
      let asked = TakeBack.wakes(text, spellings: spellings)
      let start = ProcessInfo.processInfo.systemUptime
      let landed = await TakeBackModel.edit(text, spellings: spellings)
      answer(["landed": landed, "asked": asked, "ms": Int((ProcessInfo.processInfo.systemUptime - start) * 1000)])
      // Two takes never come in the same instant: the next session gets ready in between.
      if asked { try? await Task.sleep(for: .milliseconds(400)) }
    }
    return 0
  }

  static func split() -> Int32 {
    while let line = readLine() {
      guard let fields = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any], let text = fields["text"] as? String else {
        answer(["error": "expected a JSON line with a text"])
        continue
      }
      let spellings = fields["spellings"] as? [String] ?? []
      answer(["directions": Directions.split(text, spellings: spellings).directions.count])
    }
    return 0
  }

  static func samples(at path: String) throws -> [Float] {
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
    let format = file.processingFormat
    guard format.sampleRate == Double(Wav.sampleRate), format.channelCount == 1 else {
      throw NSError(domain: "sotto", code: 2, userInfo: [NSLocalizedDescriptionKey: "expected 16 kHz mono audio: \(path)"])
    }
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(file.length)) else { return [] }
    try file.read(into: buffer)
    guard let channel = buffer.floatChannelData?[0] else { return [] }
    return Array(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
  }

  static func answer(_ fields: [String: Any]) {
    let data = (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data + Data("\n".utf8))
  }

  static func read(_ path: String, with speech: Speech) async {
    do {
      let audio = try samples(at: path)
      let started = Date()
      let text = try await speech.transcribe(audio)
      answer(["path": path, "text": text, "ms": Int(Date().timeIntervalSince(started) * 1000), "seconds": Double(audio.count) / Double(Wav.sampleRate)])
    } catch {
      answer(["path": path, "error": error.localizedDescription])
    }
  }

  static func run(_ arguments: [String]) async -> Int32 {
    var words = Speech.defaultWords
    if let flag = arguments.firstIndex(of: "--words") {
      let list = flag + 1 < arguments.count ? arguments[flag + 1] : ""
      words = list.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }
    let speech = Speech(words: words)
    let started = Date()
    do {
      try await speech.load()
    } catch {
      answer(["error": "The speech model did not load: \(error.localizedDescription)"])
      return 1
    }
    answer(["ready": true, "model": Speech.modelName, "words": words.count, "loadMs": Int(Date().timeIntervalSince(started) * 1000), "pid": Int(ProcessInfo.processInfo.processIdentifier)])
    if arguments.contains("--serve") {
      while let line = readLine() {
        let path = line.trimmingCharacters(in: .whitespacesAndNewlines)
        if path.isEmpty { continue }
        await read(path, with: speech)
      }
    } else {
      var skip = false
      for path in arguments {
        // The value after `--words` is a word list, not a recording.
        if skip { skip = false; continue }
        if path == "--words" { skip = true; continue }
        if !path.hasPrefix("--") { await read(path, with: speech) }
      }
    }
    return 0
  }
}

/// `Sotto --remote`: one take from the iPhone, run without the menu bar app (ADR 0086 decision 8).
///
/// The hub starts it. It says it is ready, reads the take as one line, and answers in lines until
/// the last one, all in the form `RemoteProtocol` describes. The deck, the prompt, the guards, the
/// launch and Luka's own engine settings are the app's: this only connects them to a pipe. It
/// takes no other argument, writes nothing to a file and nothing to a log.
enum RemoteMode {
  /// A take follows at once. Whoever sends none is not the hub.
  private static let patience: TimeInterval = 10
  // Held here: this never returns, so nothing else keeps them alive.
  private static let client = EngineClient(workFolder: Settings.support.appendingPathComponent("engine", isDirectory: true))
  private static let actions = RemoteActionDriver(support: Settings.support)
  private static var watches: [DispatchSourceProtocol] = []
  private static var remote: RemoteRun?
  private static var receivedTake = false
  private static var activeVersion = RemoteProtocol.version
  private static var started = Date()
  private static var limit: TimeInterval = 0

  /// Never returns: the engine answers on the main queue, so the main queue has to run.
  static func run() -> Never {
    watchForTheEnd()
    client.onEvent = { card, event in
      if let line = remote?.engine(event, card: card) { say(line, version: activeVersion) }
    }
    client.onDone = { card, outcome in
      switch remote?.finished(card: card, outcome, seconds: Date().timeIntervalSince(started), limit: limit) {
      case .start(let ticket): start(ticket)
      case .say(let line): say(line, version: activeVersion)
      case nil: leave(1)
      }
    }
    client.onStartFailed = { card, failure in
      if let line = remote?.startFailed(card: card, failure) { say(line, version: activeVersion) }
    }
    actions.say = { line, version in say(line, version: version) }
    say(.ready, version: RemoteProtocol.version)
    DispatchQueue.global(qos: .userInitiated).async {
      var reader = RemoteLineReader(limit: RemoteProtocol.lineBytes)
      var sawTake = false
      while true {
        let events = reader.feed(FileHandle.standardInput.availableData)
        for event in events {
          if !sawTake {
            switch event {
            case .tooLong:
              sawTake = true
              DispatchQueue.main.async { take(.failure(.tooLong), version: RemoteProtocol.version) }
              return
            case .line(let line):
              sawTake = true
              reader.limit = RemoteProtocol.answerBytes
              let version = RemoteTake.responseVersion(for: line)
              let parsed = RemoteTake.read(line)
              DispatchQueue.main.async { take(parsed, version: version) }
            case .closed:
              sawTake = true
              DispatchQueue.main.async { take(.failure(.unreadable), version: RemoteProtocol.version) }
              return
            }
          } else {
            switch event {
            case .tooLong:
              DispatchQueue.main.async { actions.badAnswer(.tooLong) }
              return
            case .line(let line):
              let parsed = RemoteAnswer.read(line)
              DispatchQueue.main.async {
                switch parsed {
                case .success(let answer): actions.answer(answer)
                case .failure(let refusal): actions.badAnswer(refusal)
                }
              }
            case .closed:
              DispatchQueue.main.async { actions.stdinClosed() }
              return
            }
          }
        }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + patience) { if !receivedTake { leave(1) } }
    dispatchMain()
  }

  private static func take(_ read: Result<RemoteTake, RemoteRefusal>, version: Int) {
    receivedTake = true
    activeVersion = version
    switch read {
    case .failure(let refusal): say(.refused(refusal), version: activeVersion)
    case .success(let take):
      activeVersion = take.version
      switch take.kind {
      case .rewrite:
        guard let (run, ticket) = RemoteRun.open(take) else { return say(.refused(.noDirection), version: activeVersion) }
        remote = run
        start(ticket)
      case .connector(let ask):
        actions.openConnector(ask)
      case .agent(let ask):
        actions.openAgent(ask)
      }
    }
  }

  private static func start(_ ticket: RunTicket) {
    started = Date()
    limit = EngineClient.limit(for: ticket.tools)
    // A start that failed answers through `onStartFailed`.
    if client.start(ticket, settings: Settings.engine) { say(.step(.sent), version: activeVersion) }
  }

  private static func say(_ line: RemoteLine, version: Int) {
    do { try FileHandle.standardOutput.write(contentsOf: line.data(version: version)) } catch { leave(1) }
    // The answer is out. A CLI that is slow to go gets one more second and is then ended, before
    // this process is: afterwards nobody would be there to do it. The hub waits three.
    if line.isLast { leave(0, patience: 1) }
  }

  /// The phone went away, the hub's time limit passed, or the hub itself is gone: the CLI must
  /// not go on for nobody. It has a process group of its own, so it does not end with this one.
  private static func watchForTheEnd() {
    let parent = getppid()
    if parent <= 1 { leave(1) }
    let gone = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: .main)
    watches = [gone] + [SIGTERM, SIGINT, SIGHUP].map { number in
      signal(number, SIG_IGN)
      return DispatchSource.makeSignalSource(signal: number, queue: .main)
    }
    for watch in watches {
      watch.setEventHandler { leave(1) }
      watch.resume()
    }
  }

  private static func leave(_ status: Int32, patience: TimeInterval = 0.2) -> Never {
    actions.stopAll()
    client.stopAll(patience: patience)
    exit(status)
  }
}
