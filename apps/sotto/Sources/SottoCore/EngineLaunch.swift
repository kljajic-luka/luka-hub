import Foundation

/// What a direction's run may use besides the text it is given.
///
/// There is no case for files, a shell or sending: a run cannot be started with a tool that is
/// not listed here, because the command line is built from this type alone (ADR 0084 decision 6).
public enum EngineTools: String, CaseIterable, Equatable {
  /// Text in, text out. Rewrite, shape and translate.
  case none = ""
  /// Search the web and read pages. Look up and research.
  case web = "WebSearch,WebFetch"

  /// Every tool a run may ever be given. Reading the web, and nothing that touches a file,
  /// runs a command or sends anything (the plan, "Only reading tools").
  public static let allowed: Set<String> = ["WebSearch", "WebFetch"]

  /// The tools of this set, by the CLI's names.
  public var names: [String] { rawValue.split(separator: ",").map(String.init) }

  /// Whether the tools a run reports at its start are within this set. The CLI says what it
  /// really loaded, so a flag that stopped meaning what it meant is caught before the run
  /// does anything.
  public func covers(_ reported: [String]) -> Bool {
    Set(reported).isSubset(of: Set(names))
  }
}

/// The engine settings Luka can change. Nothing here is a secret, and nothing is read from a
/// token file: the CLI signs in by itself from the folder it is pointed at.
public struct EngineSettings: Equatable {
  /// Where the `claude` CLI is. Empty means: look in the usual places.
  public var binary: String
  /// The CLI's own settings folder, which holds its sign-in. Sotto never guesses it: with no
  /// folder chosen, no run starts, so a direction cannot go out on a login nobody picked.
  public var configFolder: String
  public var model: String
  public var effort: String

  public static let defaultModel = "claude-sonnet-5-6"
  public static let defaultEffort = "low"
  public static let efforts = ["low", "medium", "high", "xhigh", "max"]

  public init(binary: String = "", configFolder: String = "", model: String = EngineSettings.defaultModel, effort: String = EngineSettings.defaultEffort) {
    self.binary = binary
    self.configFolder = configFolder
    self.model = model
    self.effort = effort
  }

  /// The settings a run can start with, or why it cannot.
  public func checked() -> Result<EngineSettings, EngineSettingsProblem> {
    var out = self
    out.configFolder = configFolder.trimmingCharacters(in: .whitespacesAndNewlines)
    out.model = model.trimmingCharacters(in: .whitespacesAndNewlines)
    out.effort = effort.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !out.configFolder.isEmpty else { return .failure(.noConfigFolder) }
    guard out.configFolder.hasPrefix("/") else { return .failure(.noConfigFolder) }
    // A value that starts with a dash would be read as a flag of its own.
    guard out.model.range(of: "^[a-z0-9][a-z0-9.\\-\\[\\]]{2,63}$", options: .regularExpression) != nil else { return .failure(.badModel) }
    guard EngineSettings.efforts.contains(out.effort) else { return .failure(.badEffort) }
    return .success(out)
  }
}

public enum EngineSettingsProblem: Error, Equatable {
  case noConfigFolder, badModel, badEffort
}

public enum EngineLaunch {
  /// The only variables the CLI inherits from Sotto. Everything else is left out, so a key, a
  /// token, another provider's switch or a proxy in Sotto's own environment never reaches it.
  public static let inherited = ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE"]

  /// A fixed search path: the CLI must not pick up helpers from a path somebody else set.
  public static let path = "/usr/bin:/bin:/usr/sbin:/sbin"

  /// The child's whole environment. Built from a short allow-list, never by removing names from
  /// what Sotto has: a name nobody thought of cannot slip through.
  public static func environment(from base: [String: String], configFolder: String) -> [String: String] {
    var env: [String: String] = [:]
    for name in inherited {
      if let value = base[name], !value.isEmpty { env[name] = value }
    }
    env["PATH"] = path
    env["CLAUDE_CONFIG_DIR"] = configFolder
    // No telemetry, no error reports, no feedback upload, and no notes kept between runs.
    env["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"] = "1"
    env["DISABLE_FEEDBACK_COMMAND"] = "1"
    env["CLAUDE_CODE_DISABLE_AUTO_MEMORY"] = "1"
    return env
  }

  /// The CLI's arguments for one run. The take's text is not among them: it goes in on standard
  /// input, so it never shows in a process list. Checked against CLI 2.1.340.
  /// Why a run must be stopped at its first line, or nil when it may go on. The CLI says there
  /// which tools it really loaded and how it signed in, so this is checked against the truth
  /// and not against the flags.
  public static func refusal(of start: EngineStart, given tools: EngineTools) -> CardFailure? {
    if !tools.covers(start.tools) || start.mcpServers > 0 { return .wrongTools }
    // "none" is what a run on the Claude login reports. Anything else is a key billed by the token.
    if start.apiKeySource != "none" { return .paidKey }
    return nil
  }

  public static func arguments(settings: EngineSettings, systemPrompt: String, tools: EngineTools) -> [String] {
    // With "dontAsk" a tool runs only when it is named here. No other tool is ever named.
    let allowed = tools.names.isEmpty ? [] : ["--allowedTools"] + tools.names
    return [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--model", settings.model,
      "--effort", settings.effort,
      "--system-prompt", systemPrompt,
      "--tools", tools.rawValue
    ] + allowed + [
      // No servers, no project or user settings, no commands, no saved session: the run sees
      // the text it is given and nothing of the Mac.
      "--strict-mcp-config",
      "--no-session-persistence",
      "--permission-mode", "dontAsk",
      "--permission-prompts", "none",
      "--safe-mode",
      "--setting-sources", "",
      "--disable-slash-commands"
    ]
  }

  /// Where the CLI usually is, most likely first.
  public static func binaryCandidates(setting: String, home: String) -> [String] {
    let chosen = setting.trimmingCharacters(in: .whitespacesAndNewlines)
    if chosen.hasPrefix("/") { return [chosen] }
    return ["\(home)/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"]
  }
}

/// Watches the events of one run in order and says when the run must be stopped.
///
/// The first line is where the CLI says which tools it loaded and how it signed in. A run is
/// let work only after that line was read and found right. A CLI that changed its first line,
/// or sent none, is therefore refused and not waved through: what cannot be checked does not
/// land.
public struct RunWatch {
  public let tools: EngineTools
  /// The names the two reading tools go by when the model's own side runs them. They are the
  /// same two tools, so a run that was given them may show them under either name.
  static let served = ["web_search": "WebSearch", "web_fetch": "WebFetch"]
  private var started = false
  /// The calls the run made, by id. What comes back has to answer one of them.
  private var called: Set<String> = []

  public init(tools: EngineTools) {
    self.tools = tools
  }

  /// No first line was read. Nothing such a run wrote is taken as an answer.
  public var unchecked: Bool { !started }

  /// Why the run must be stopped after this event, or nil when it may go on.
  public mutating func refusal(after event: EngineEvent) -> CardFailure? {
    switch event {
    case .started(let start):
      started = true
      return EngineLaunch.refusal(of: start, given: tools)
    case .requesting, .rateLimit:
      // A status line. It says nothing the run did.
      return nil
    case .toolStarted(let id, let name), .toolCalled(let id, let name, _, _):
      // A tool the run was not given, whatever its first line said.
      called.insert(id)
      return started && tools.names.contains(Self.served[name] ?? name) ? nil : .wrongTools
    case .searchReturned(let id, _), .pageRead(let id, _, _, _), .toolFailed(let id):
      // Something came back from a tool. A run without tools has none, and a run with tools
      // gets results only for calls it made.
      return started && called.contains(id) ? nil : .wrongTools
    case .finished(let finish) where finish.isError:
      // A run that failed before it said how it started has done nothing. Its own error is
      // the better thing to show.
      return nil
    case .textDelta, .messageText, .finished:
      return started ? nil : .wrongTools
    }
  }
}
