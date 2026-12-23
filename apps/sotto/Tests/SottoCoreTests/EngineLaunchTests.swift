import XCTest

@testable import SottoCore

final class EngineLaunchTests: XCTestCase {
  private let planted: [String: String] = [
    "HOME": "/Users/someone",
    "USER": "someone",
    "TMPDIR": "/tmp/x/",
    "PATH": "/planted/bin:/usr/bin",
    "ANTHROPIC_API_KEY": "planted-key",
    "ANTHROPIC_AUTH_TOKEN": "planted-token",
    "ANTHROPIC_BASE_URL": "planted-host",
    "anthropic_api_key": "planted-lowercase",
    "CLAUDE_CODE_OAUTH_TOKEN": "planted-oauth",
    "CLAUDE_CODE_USE_BEDROCK": "1",
    "CLAUDE_CODE_USE_VERTEX": "1",
    "CLAUDE_CONFIG_DIR": "/planted/other-profile",
    "PERSONAL_ANTHROPIC_API_KEY": "planted-personal",
    "AWS_SECRET_ACCESS_KEY": "planted-aws",
    "AWS_BEARER_TOKEN_BEDROCK": "planted-bedrock",
    "GOOGLE_APPLICATION_CREDENTIALS": "/planted/creds.json",
    "OPENAI_API_KEY": "planted-openai",
    "GEMINI_API_KEY": "planted-gemini",
    "XAI_API_KEY": "planted-xai",
    "HTTPS_PROXY": "planted-proxy",
    "NODE_OPTIONS": "--require /planted.js",
    "DYLD_INSERT_LIBRARIES": "/planted.dylib"
  ]

  func testNoKeyTokenOrProviderSwitchReachesTheCLI() {
    let env = EngineLaunch.environment(from: planted, configFolder: "/chosen/profile")
    for (name, value) in env {
      XCTAssertFalse(value.contains("planted"), "\(name) carried a planted value")
    }
    for name in planted.keys where !EngineLaunch.inherited.contains(name) && name != "PATH" && name != "CLAUDE_CONFIG_DIR" {
      XCTAssertNil(env[name], "\(name) must not be inherited")
    }
    XCTAssertNil(env["ANTHROPIC_API_KEY"])
    XCTAssertNil(env["ANTHROPIC_AUTH_TOKEN"])
    XCTAssertNil(env["CLAUDE_CODE_OAUTH_TOKEN"])
  }

  func testTheEnvironmentIsAnAllowListNotARemoval() {
    // A name nobody thought of: it must not get through either.
    var base = planted
    base["SOME_FUTURE_PROVIDER_TOKEN"] = "planted-future"
    let env = EngineLaunch.environment(from: base, configFolder: "/chosen/profile")
    let allowed = Set(EngineLaunch.inherited + ["PATH", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "DISABLE_FEEDBACK_COMMAND", "CLAUDE_CODE_DISABLE_AUTO_MEMORY"])
    XCTAssertTrue(Set(env.keys).isSubset(of: allowed), "unexpected: \(Set(env.keys).subtracting(allowed))")
    XCTAssertFalse(EngineLaunch.inherited.contains { $0.uppercased().contains("ANTHROPIC") || $0.uppercased().contains("CLAUDE") || $0.uppercased().contains("KEY") || $0.uppercased().contains("TOKEN") })
  }

  func testTheChosenFolderAndAFixedPathWin() {
    let env = EngineLaunch.environment(from: planted, configFolder: "/chosen/profile")
    XCTAssertEqual(env["CLAUDE_CONFIG_DIR"], "/chosen/profile")
    XCTAssertEqual(env["PATH"], "/usr/bin:/bin:/usr/sbin:/sbin")
    XCTAssertEqual(env["HOME"], "/Users/someone")
    XCTAssertEqual(env["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"], "1")
    XCTAssertEqual(env["CLAUDE_CODE_DISABLE_AUTO_MEMORY"], "1")
    XCTAssertEqual(env["DISABLE_FEEDBACK_COMMAND"], "1")
  }

  func testARunCannotBeGivenAFileShellOrSendingTool() {
    // The command line is built from EngineTools alone, so this list is the whole allow-list.
    XCTAssertEqual(EngineTools.allCases.map(\.rawValue), ["", "WebSearch,WebFetch"])
    XCTAssertEqual(EngineTools.allowed, ["WebSearch", "WebFetch"], "reading the web is all a run may ever do")
    let forbidden = ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "Task", "Agent", "NotebookEdit", "SendMessage", "Skill", "Workflow", "mcp__"]
    for tools in EngineTools.allCases {
      XCTAssertTrue(Set(tools.names).isSubset(of: EngineTools.allowed), "\(tools) names a tool outside the allow-list")
      let args = EngineLaunch.arguments(settings: EngineSettings(configFolder: "/p"), systemPrompt: "prompt", tools: tools)
      let at = args.firstIndex(of: "--tools")!
      XCTAssertEqual(args.filter { $0 == "--tools" }.count, 1)
      XCTAssertEqual(args[at + 1], tools.rawValue)
      // Every word between a tool flag and the next flag is a tool name from the allow-list.
      for flag in ["--tools", "--allowedTools", "--allowed-tools"] {
        guard let start = args.firstIndex(of: flag) else { continue }
        for word in args[(start + 1)...].prefix(while: { !$0.hasPrefix("--") }) {
          for name in word.split(separator: ",") where !name.isEmpty {
            XCTAssertTrue(EngineTools.allowed.contains(String(name)), "\(name) after \(flag)")
          }
        }
      }
      for name in forbidden {
        XCTAssertFalse(args.contains { $0 != "prompt" && $0.contains(name) }, "\(name) in the arguments")
      }
      XCTAssertFalse(args.contains("--dangerously-skip-permissions"))
      XCTAssertFalse(args.contains("--mcp-config"))
      XCTAssertFalse(args.contains("--add-dir"))
    }
  }

  func testAWebRunNamesItsTwoToolsAndARewriteNamesNone() {
    let web = EngineLaunch.arguments(settings: EngineSettings(configFolder: "/p"), systemPrompt: "prompt", tools: .web)
    let at = web.firstIndex(of: "--allowedTools")!
    XCTAssertEqual(Array(web[(at + 1)...(at + 2)]), ["WebSearch", "WebFetch"])
    XCTAssertEqual(web[at + 3], "--strict-mcp-config", "the list of allowed tools ends at the next flag")
    let plain = EngineLaunch.arguments(settings: EngineSettings(configFolder: "/p"), systemPrompt: "prompt", tools: .none)
    XCTAssertFalse(plain.contains("--allowedTools"))
    XCTAssertEqual(plain[plain.firstIndex(of: "--tools")! + 1], "")
  }

  func testTheToolsARunReportsAreCheckedAgainstWhatItWasGiven() {
    XCTAssertTrue(EngineTools.none.covers([]))
    XCTAssertFalse(EngineTools.none.covers(["WebSearch"]), "a rewrite that starts with a tool is stopped")
    XCTAssertTrue(EngineTools.web.covers(["WebFetch", "WebSearch"]))
    XCTAssertTrue(EngineTools.web.covers(["WebSearch"]))
    XCTAssertFalse(EngineTools.web.covers(["WebSearch", "WebFetch", "Bash"]))
    XCTAssertFalse(EngineTools.web.covers(["mcp__files__read"]))
  }

  func testARunIsRefusedAtItsFirstLineForWrongToolsOrAPaidKey() {
    func start(_ tools: [String], servers: Int = 0, key: String = "none") -> EngineStart {
      EngineStart(model: "claude-sonnet-5-6", tools: tools, mcpServers: servers, apiKeySource: key)
    }
    XCTAssertNil(EngineLaunch.refusal(of: start([]), given: .none))
    XCTAssertNil(EngineLaunch.refusal(of: start(["WebFetch", "WebSearch"]), given: .web))
    XCTAssertEqual(EngineLaunch.refusal(of: start(["WebSearch"]), given: .none), .wrongTools)
    XCTAssertEqual(EngineLaunch.refusal(of: start(["WebSearch", "Bash"]), given: .web), .wrongTools)
    XCTAssertEqual(EngineLaunch.refusal(of: start([], servers: 1), given: .none), .wrongTools)
    for key in ["ANTHROPIC_API_KEY", "apiKeyHelper", "user", ""] {
      XCTAssertEqual(EngineLaunch.refusal(of: start([], key: key), given: .none), .paidKey, key)
    }
  }

  func testTheArgumentsShutOutSettingsServersAndSessions() {
    let args = EngineLaunch.arguments(settings: EngineSettings(configFolder: "/p"), systemPrompt: "the prompt", tools: .none)
    XCTAssertEqual(args.first, "-p")
    func value(_ flag: String) -> String? {
      args.firstIndex(of: flag).map { args[$0 + 1] }
    }
    XCTAssertEqual(value("--output-format"), "stream-json")
    XCTAssertEqual(value("--model"), "claude-sonnet-5-6")
    XCTAssertEqual(value("--effort"), "low")
    XCTAssertEqual(value("--system-prompt"), "the prompt")
    XCTAssertEqual(value("--tools"), "")
    XCTAssertEqual(value("--setting-sources"), "")
    XCTAssertEqual(value("--permission-mode"), "dontAsk")
    for flag in ["--strict-mcp-config", "--no-session-persistence", "--safe-mode", "--disable-slash-commands", "--include-partial-messages", "--verbose"] {
      XCTAssertTrue(args.contains(flag), flag)
    }
  }

  func testTheTakesTextIsNeverAnArgument() {
    // The signature takes no text: this pins it, so a later change has to remove the test.
    let args = EngineLaunch.arguments(settings: EngineSettings(configFolder: "/p"), systemPrompt: "prompt", tools: .none)
    XCTAssertEqual(args.count, 23)
  }

  func testNoFolderChosenMeansNoRun() {
    XCTAssertEqual(EngineSettings().checked(), .failure(.noConfigFolder))
    XCTAssertEqual(EngineSettings(configFolder: "   ").checked(), .failure(.noConfigFolder))
    XCTAssertEqual(EngineSettings(configFolder: "relative/folder").checked(), .failure(.noConfigFolder))
    XCTAssertEqual(try? EngineSettings(configFolder: " /chosen/profile \n").checked().get().configFolder, "/chosen/profile")
  }

  func testAModelOrEffortCannotSmuggleAFlag() {
    XCTAssertEqual(EngineSettings(configFolder: "/p", model: "--dangerously-skip-permissions").checked(), .failure(.badModel))
    XCTAssertEqual(EngineSettings(configFolder: "/p", model: "sonnet --tools Bash").checked(), .failure(.badModel))
    XCTAssertEqual(EngineSettings(configFolder: "/p", model: "").checked(), .failure(.badModel))
    XCTAssertEqual(EngineSettings(configFolder: "/p", effort: "--tools").checked(), .failure(.badEffort))
    XCTAssertEqual(try? EngineSettings(configFolder: "/p", model: "claude-haiku-5-5", effort: "HIGH").checked().get().effort, "high")
    XCTAssertEqual(try? EngineSettings(configFolder: "/p", model: "claude-sonnet-5-6[1m]").checked().get().model, "claude-sonnet-5-6[1m]")
  }

  func testAChosenBinaryIsTheOnlyCandidate() {
    XCTAssertEqual(EngineLaunch.binaryCandidates(setting: "/opt/tools/claude", home: "/Users/someone"), ["/opt/tools/claude"])
    XCTAssertEqual(EngineLaunch.binaryCandidates(setting: "", home: "/Users/someone").first, "/Users/someone/.local/bin/claude")
    XCTAssertEqual(EngineLaunch.binaryCandidates(setting: "claude", home: "/Users/someone").count, 3, "a bare name is not searched on a path somebody else set")
  }

  func testARunThatWorksBeforeItsFirstLineWasCheckedIsRefused() {
    let start = EngineStart(model: "m", tools: [], mcpServers: 0, apiKeySource: "none")
    let call = EngineEvent.toolCalled(id: "t", name: "Bash", query: nil, url: nil)
    // In order: the first line, then the work.
    var watch = RunWatch(tools: .none)
    XCTAssertNil(watch.refusal(after: .requesting))
    XCTAssertNil(watch.refusal(after: .started(start)))
    XCTAssertNil(watch.refusal(after: .textDelta("ok")))
    XCTAssertFalse(watch.unchecked)
    // No first line at all: nothing the run writes is taken.
    for work in [EngineEvent.textDelta("hello"), .messageText("hello"), .toolStarted(id: "t", name: "Bash"), call, .finished(EngineFinish(isError: false, text: "hello", durationMs: 1, apiDurationMs: 1, turns: 1, usage: EngineUsage(inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0), terminalReason: nil, apiErrorStatus: nil, permissionDenials: 0))] {
      var blind = RunWatch(tools: .none)
      XCTAssertNil(blind.refusal(after: .requesting), "a status line is not work")
      XCTAssertNil(blind.refusal(after: .rateLimit(utilization: 0.1, resetsAt: nil)))
      XCTAssertEqual(blind.refusal(after: work), .wrongTools, "\(work)")
      XCTAssertTrue(blind.unchecked)
    }
    XCTAssertTrue(RunWatch(tools: .none).unchecked, "a run that never said how it started was never checked")
    // A tool the run was not given, named after a first line that looked right.
    var web = RunWatch(tools: .web)
    XCTAssertNil(web.refusal(after: .started(EngineStart(model: "m", tools: ["WebSearch", "WebFetch"], mcpServers: 0, apiKeySource: "none"))))
    XCTAssertNil(web.refusal(after: .toolStarted(id: "a", name: "WebSearch")))
    XCTAssertNil(web.refusal(after: .toolCalled(id: "b", name: "WebFetch", query: nil, url: "x")))
    XCTAssertEqual(web.refusal(after: call), .wrongTools)
    var none = RunWatch(tools: .none)
    _ = none.refusal(after: .started(start))
    XCTAssertEqual(none.refusal(after: .toolStarted(id: "a", name: "WebSearch")), .wrongTools, "a rewrite has no tool at all")
    // The first line itself still decides as before.
    var paid = RunWatch(tools: .none)
    XCTAssertEqual(paid.refusal(after: .started(EngineStart(model: "m", tools: [], mcpServers: 0, apiKeySource: "ANTHROPIC_API_KEY"))), .paidKey)
  }

  func testAToolResultNobodyCalledForIsRefused() {
    let hits = [SearchHit(title: "t", url: "u")]
    // A rewrite has no tool, so nothing can come back from one.
    for back in [EngineEvent.searchReturned(id: "a", hits: hits), .pageRead(id: "a", url: "u", status: 200, bytes: 10), .toolFailed(id: "a")] {
      var none = RunWatch(tools: .none)
      _ = none.refusal(after: .started(EngineStart(model: "m", tools: [], mcpServers: 0, apiKeySource: "none")))
      XCTAssertEqual(none.refusal(after: back), .wrongTools, "\(back)")
    }
    // A web run: a result has to answer a call the watch saw.
    var web = RunWatch(tools: .web)
    _ = web.refusal(after: .started(EngineStart(model: "m", tools: ["WebSearch", "WebFetch"], mcpServers: 0, apiKeySource: "none")))
    XCTAssertEqual(web.refusal(after: .searchReturned(id: "never-called", hits: hits)), .wrongTools)
    XCTAssertNil(web.refusal(after: .toolStarted(id: "a", name: "WebSearch")))
    XCTAssertNil(web.refusal(after: .searchReturned(id: "a", hits: hits)))
    XCTAssertNil(web.refusal(after: .toolCalled(id: "b", name: "WebFetch", query: nil, url: "u")))
    XCTAssertNil(web.refusal(after: .pageRead(id: "b", url: "u", status: 200, bytes: 10)))
    XCTAssertNil(web.refusal(after: .toolFailed(id: "b")))
  }


  func testTheTwoReadingToolsMayShowUnderTheNamesTheModelsSideUses() {
    var web = RunWatch(tools: .web)
    _ = web.refusal(after: .started(EngineStart(model: "m", tools: ["WebSearch", "WebFetch"], mcpServers: 0, apiKeySource: "none")))
    XCTAssertNil(web.refusal(after: .toolStarted(id: "a", name: "web_search")))
    XCTAssertNil(web.refusal(after: .toolCalled(id: "b", name: "web_fetch", query: nil, url: "u")))
    XCTAssertEqual(web.refusal(after: .toolCalled(id: "c", name: "bash", query: nil, url: nil)), .wrongTools)
    // A run without tools was given neither name.
    var none = RunWatch(tools: .none)
    _ = none.refusal(after: .started(EngineStart(model: "m", tools: [], mcpServers: 0, apiKeySource: "none")))
    XCTAssertEqual(none.refusal(after: .toolStarted(id: "a", name: "web_search")), .wrongTools)
  }
}
