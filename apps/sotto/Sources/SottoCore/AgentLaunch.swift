import Foundation

/// Why a session did not start, or why a card cannot start one.
public enum ActionFailure: Error, Equatable {
  /// No folder was ever picked in the menu.
  case noProjects
  case noProfile
  case noCLI
  /// The profile is signed in with something other than the Claude login.
  case paidKey
  case notSignedIn
  /// Claude Code has never been opened in this folder, so it does not trust it yet.
  case notTrusted
  /// The folder is gone.
  case noFolder
  /// The CLI answered something Sotto does not know. Nothing is assumed to have started.
  case unclear

  public var title: String {
    switch self {
    case .noProjects: return "Add a project in Sotto's menu"
    case .noProfile: return "Choose a Claude profile"
    case .noCLI: return "Claude Code was not found"
    case .paidKey: return "This Claude profile uses an API key"
    case .notSignedIn: return "Claude is not signed in"
    case .notTrusted: return "Open this folder in Claude once"
    case .noFolder: return "The folder is not there"
    case .unclear: return "Sotto cannot tell whether it started"
    }
  }

  /// One more line under the title, where there is something Luka can do.
  public var hint: String? {
    switch self {
    case .noProjects: return "Settings, Projects for Claude, Add a project."
    case .noProfile: return "In Sotto's menu, at the bottom."
    case .notTrusted: return "Run claude in it in a terminal and accept the folder. Then press again."
    case .paidKey: return "Sotto starts sessions on the Claude login only."
    case .unclear: return "Look in Sotto's menu. A second press checks first and never starts it twice."
    case .noCLI, .notSignedIn, .noFolder: return nil
    }
  }

  /// A fixed word for the log. Never the CLI's own text.
  public var word: String {
    switch self {
    case .noProjects: return "noProjects"
    case .noProfile: return "noProfile"
    case .noCLI: return "noCLI"
    case .paidKey: return "paidKey"
    case .notSignedIn: return "notSignedIn"
    case .notTrusted: return "notTrusted"
    case .noFolder: return "noFolder"
    case .unclear: return "unclear"
    }
  }
}

/// How a session stands, as the menu shows it.
public enum AgentState: String, Codable, Equatable, Sendable {
  case working
  /// It waits for him: a permission prompt, a question, or a turn that ended asking.
  case needsYou
  case done
  /// Stopped or failed. Its conversation is kept by the CLI.
  case stopped

  public var label: String {
    switch self {
    case .working: return "Working"
    case .needsYou: return "Needs you"
    case .done: return "Done"
    case .stopped: return "Stopped"
    }
  }
}

/// One background session, as `claude agents --json` lists it.
public struct AgentSession: Equatable, Sendable {
  public let id: String
  public let name: String
  public let state: AgentState
}

/// How Sotto starts and follows a background Claude Code session (ADR 0085 decisions 5 and 6).
///
/// Everything the CLI is told is built here, from fixed words and three values that are
/// checked first: a session name, a settings folder and a project folder. The task itself is
/// not an argument. It goes in on standard input, so it never shows in a process list.
/// Checked against CLI 2.1.340.
public enum AgentLaunch {
  /// The narrowest mode in which a session nobody watches can still finish: it has to run the
  /// project's checks, commit and push a branch. "manual" and "acceptEdits" stop at the first
  /// command and wait, and "dontAsk" refuses every command no rule names. In "auto" each
  /// action is judged before it runs, and what is refused shows as "Needs you".
  public static let permissionMode = "auto"

  /// What the session inherits from Sotto besides its search path: the short list of a
  /// rewrite, and the agent that holds his SSH keys, which a push may need.
  public static let inherited = EngineLaunch.inherited + ["SSH_AUTH_SOCK"]

  /// The session's whole environment: an allow-list, never Sotto's own with names removed.
  /// `path` is his login shell's search path, because the project's checks and hooks need
  /// the tools he installed (the spike: with the short path every hook failed).
  public static func environment(from base: [String: String], configFolder: String, path: String) -> [String: String] {
    var env: [String: String] = [:]
    for name in inherited {
      if let value = base[name], !value.isEmpty { env[name] = value }
    }
    env["PATH"] = path
    env["CLAUDE_CONFIG_DIR"] = configFolder
    return env
  }

  /// Lowercase letters, digits and dashes: safe as a folder, a branch and an argument.
  public static func isName(_ name: String) -> Bool {
    name.range(of: "^[a-z0-9][a-z0-9-]{2,79}$", options: .regularExpression) != nil
  }

  /// The id the CLI gives a background session.
  public static func isID(_ id: String) -> Bool {
    id.range(of: "^[0-9a-f]{8}$", options: .regularExpression) != nil
  }

  /// Starts one session in the background, in a worktree of its own. No other flag exists
  /// here: no model, no tool list, and no way to switch the permission checks off.
  public static func startArguments(name: String) -> [String]? {
    guard isName(name) else { return nil }
    return ["--bg", "--name", name, "--worktree", name, "--permission-mode", permissionMode]
  }

  public static let listArguments = ["agents", "--json", "--all"]
  public static let signInArguments = ["auth", "status"]

  /// The id in what the CLI prints after a start: "backgrounded · da889c3b · name".
  public static func startedID(in output: String) -> String? {
    for line in output.split(whereSeparator: \.isNewline) {
      let parts = line.split(separator: "·").map { $0.trimmingCharacters(in: .whitespaces) }
      if parts.count >= 2, parts[0] == "backgrounded", isID(parts[1]) { return parts[1] }
    }
    return nil
  }

  /// Why a start that printed no id failed, from the CLI's own message.
  public static func startFailure(errors: String) -> ActionFailure {
    let text = errors.lowercased()
    if text.contains("not trusted") { return .notTrusted }
    if text.contains("not logged in") || text.contains("/login") || text.contains("sign in") { return .notSignedIn }
    return .unclear
  }

  /// Whether the profile is signed in with the Claude login, from `claude auth status`. Only
  /// two fields are read. Anything else means no session starts: nothing is billed by the token.
  public static func signInProblem(status output: String) -> ActionFailure? {
    guard let fields = object(in: output) else { return .unclear }
    guard fields["loggedIn"] as? Bool == true else { return .notSignedIn }
    return fields["authMethod"] as? String == "claude.ai" ? nil : .paidKey
  }

  /// The background sessions in the CLI's list. Interactive sessions have no id and are left out.
  public static func sessions(in output: String) -> [AgentSession]? {
    guard let start = output.firstIndex(of: "["), let end = output.lastIndex(of: "]"), start < end,
      let rows = (try? JSONSerialization.jsonObject(with: Data(output[start...end].utf8))) as? [[String: Any]]
    else { return nil }
    return rows.compactMap { row in
      guard row["kind"] as? String == "background", let id = row["id"] as? String, isID(id) else { return nil }
      return AgentSession(id: id, name: row["name"] as? String ?? id, state: state(row["state"] as? String, status: row["status"] as? String))
    }
  }

  /// The CLI's words for a session, as one of four. A word Sotto does not know reads as
  /// "needs you": he looks, and nothing is called done that may not be.
  static func state(_ state: String?, status: String?) -> AgentState {
    switch state {
    case "working": return .working
    case "done": return .done
    case "stopped", "failed": return .stopped
    case "blocked": return .needsYou
    default: return status == "busy" ? .working : .needsYou
    }
  }

  private static func object(in output: String) -> [String: Any]? {
    guard let start = output.firstIndex(of: "{"), let end = output.lastIndex(of: "}"), start < end else { return nil }
    return (try? JSONSerialization.jsonObject(with: Data(output[start...end].utf8))) as? [String: Any]
  }

  // MARK: The search path

  /// Marks around the path in what the login shell prints, so a greeting in a profile is not read as one.
  public static let pathMark = "__SOTTO_PATH__"
  /// What the login shell is asked to run. It prints the path and nothing else of the environment.
  public static let pathCommand = "printf '%s%s%s' '\(pathMark)' \"$PATH\" '\(pathMark)'"

  /// The search path in what the login shell printed, or nil when it holds none worth using.
  /// Only absolute folders are kept.
  public static func searchPath(in output: String) -> String? {
    let parts = output.components(separatedBy: pathMark)
    guard parts.count >= 3 else { return nil }
    var seen: Set<String> = []
    let folders = parts[1].split(separator: ":").map(String.init).filter { $0.hasPrefix("/") && !$0.contains("\n") && seen.insert($0).inserted }
    return folders.isEmpty ? nil : folders.joined(separator: ":")
  }

  /// How the login shell is asked: as a login shell that reads his own settings, and one command.
  public static let shellArguments = ["-l", "-i", "-c", pathCommand]

  /// When the login shell gave no path: the usual places, so git and the CLI are still found.
  public static func fallbackPath(home: String) -> String {
    "\(home)/.local/bin:/opt/homebrew/bin:/usr/local/bin:" + EngineLaunch.path
  }

  // MARK: Opening one in Terminal

  /// A script that opens a session in the terminal it is run in. Every value is quoted, and
  /// the id is checked first, so nothing a session is called can become a command.
  public static func attachScript(binary: String, configFolder: String, id: String) -> String? {
    guard isID(id), binary.hasPrefix("/"), configFolder.hasPrefix("/") else { return nil }
    func quoted(_ text: String) -> String { "'" + text.replacingOccurrences(of: "'", with: "'\\''") + "'" }
    return "#!/bin/zsh\nexport CLAUDE_CONFIG_DIR=\(quoted(configFolder))\nexec \(quoted(binary)) attach \(id)\n"
  }

  /// The program that opens a file in an app, and how it is told to open a script in Terminal.
  public static let opener = "/usr/bin/open"
  public static func terminalArguments(script: String) -> [String] { ["-a", "Terminal", script] }
}
