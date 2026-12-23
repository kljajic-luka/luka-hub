import XCTest

@testable import SottoCore

final class AgentLaunchTests: XCTestCase {
  func testTheArgumentsAreTheseAndNoOthers() {
    XCTAssertEqual(
      AgentLaunch.startArguments(name: "sotto-fix-test-0k3"),
      ["--bg", "--name", "sotto-fix-test-0k3", "--worktree", "sotto-fix-test-0k3", "--permission-mode", "auto"])
    XCTAssertEqual(AgentLaunch.listArguments, ["agents", "--json", "--all"])
    XCTAssertEqual(AgentLaunch.signInArguments, ["auth", "status"])
  }

  func testPermissionsAreNeverSwitchedOff() {
    // ADR 0085 decision 6. Planted: any of these words in the arguments has to fail here.
    let all = (AgentLaunch.startArguments(name: "sotto-abc") ?? []) + AgentLaunch.listArguments + AgentLaunch.signInArguments
    for word in ["bypassPermissions", "--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "dontAsk", "--allowedTools", "--add-dir"] {
      XCTAssertFalse(all.contains(word), word)
    }
    XCTAssertEqual(AgentLaunch.permissionMode, "auto")
    XCTAssertEqual(all.filter { $0 == "--permission-mode" }.count, 1)
  }

  func testANameThatCouldBeAFlagOrAPathStartsNothing() {
    for name in ["--dangerously-skip-permissions", "-x", "a b", "../up", "name/with", "UPPER", "ab", "", "x;rm", String(repeating: "a", count: 81)] {
      XCTAssertNil(AgentLaunch.startArguments(name: name), name)
    }
    XCTAssertNotNil(AgentLaunch.startArguments(name: "abc"))
  }

  func testTheEnvironmentIsAnAllowList() {
    let base = [
      "HOME": "/Users/someone", "USER": "someone", "LANG": "en_US.UTF-8", "SSH_AUTH_SOCK": "/tmp/agent.sock", "PATH": "/evil/bin",
      "ANTHROPIC_API_KEY": "made-up", "CLAUDE_CODE_USE_BEDROCK": "1", "HTTPS_PROXY": "proxy.invalid", "GIT_CONFIG_COUNT": "1", "CLAUDE_CONFIG_DIR": "/elsewhere",
    ]
    let env = AgentLaunch.environment(from: base, configFolder: "/Users/someone/.claude-x", path: "/opt/tools/bin:/usr/bin")
    XCTAssertEqual(env, ["HOME": "/Users/someone", "USER": "someone", "LANG": "en_US.UTF-8", "SSH_AUTH_SOCK": "/tmp/agent.sock", "PATH": "/opt/tools/bin:/usr/bin", "CLAUDE_CONFIG_DIR": "/Users/someone/.claude-x"])
  }

  func testTheIDComesFromTheStartLine() {
    let printed = "backgrounded · da889c3b · sotto-fix-test-0k3\n  claude agents             list sessions\n  claude attach da889c3b    open in this terminal\n"
    XCTAssertEqual(AgentLaunch.startedID(in: printed), "da889c3b")
    XCTAssertNil(AgentLaunch.startedID(in: ""))
    XCTAssertNil(AgentLaunch.startedID(in: "backgrounded · not-an-id · name"))
    XCTAssertNil(AgentLaunch.startedID(in: "claude attach da889c3b"))
  }

  func testWhyAStartFailed() {
    XCTAssertEqual(AgentLaunch.startFailure(errors: "Workspace not trusted. Run `claude` in /a/b once and accept the trust prompt, then retry."), .notTrusted)
    XCTAssertEqual(AgentLaunch.startFailure(errors: "Not logged in · Please run /login"), .notSignedIn)
    XCTAssertEqual(AgentLaunch.startFailure(errors: "something new"), .unclear)
    XCTAssertEqual(AgentLaunch.startFailure(errors: ""), .unclear)
  }

  func testOnlyTheClaudeLoginStartsASession() {
    XCTAssertNil(AgentLaunch.signInProblem(status: #"{"loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty"}"#))
    XCTAssertEqual(AgentLaunch.signInProblem(status: #"{"loggedIn": true, "authMethod": "api_key"}"#), .paidKey)
    XCTAssertEqual(AgentLaunch.signInProblem(status: #"{"loggedIn": true}"#), .paidKey)
    XCTAssertEqual(AgentLaunch.signInProblem(status: #"{"loggedIn": false, "authMethod": "none"}"#), .notSignedIn)
    XCTAssertEqual(AgentLaunch.signInProblem(status: "not json"), .unclear)
    XCTAssertEqual(AgentLaunch.signInProblem(status: ""), .unclear)
  }

  func testTheListKeepsBackgroundSessionsAndTheirStates() {
    let printed = """
      [
        {"pid": 1, "cwd": "/a", "kind": "interactive", "sessionId": "x", "name": "My own session", "status": "idle"},
        {"pid": 2, "id": "da889c3b", "kind": "background", "name": "sotto-a", "status": "waiting", "waitingFor": "permission prompt", "state": "blocked"},
        {"pid": 3, "id": "5d727d85", "kind": "background", "name": "sotto-b", "status": "idle", "state": "blocked"},
        {"pid": 4, "id": "cf904445", "kind": "background", "name": "sotto-c", "status": "busy", "state": "working"},
        {"pid": 5, "id": "3d010448", "kind": "background", "name": "sotto-d", "status": "idle", "state": "done"},
        {"pid": 6, "id": "aaaa1111", "kind": "background", "name": "sotto-e", "status": "idle", "state": "stopped"},
        {"pid": 7, "id": "bbbb2222", "kind": "background", "name": "sotto-f", "state": "failed"},
        {"pid": 8, "id": "cccc3333", "kind": "background", "name": "sotto-g", "state": "something-new"},
        {"pid": 9, "id": "not an id", "kind": "background", "name": "sotto-h", "state": "working"}
      ]
      """
    let sessions = AgentLaunch.sessions(in: printed)
    XCTAssertEqual(sessions?.map(\.id), ["da889c3b", "5d727d85", "cf904445", "3d010448", "aaaa1111", "bbbb2222", "cccc3333"])
    // A word Sotto does not know reads as "needs you", never as done.
    XCTAssertEqual(sessions?.map(\.state), [.needsYou, .needsYou, .working, .done, .stopped, .stopped, .needsYou])
    XCTAssertEqual(AgentLaunch.sessions(in: "[]"), [])
    XCTAssertNil(AgentLaunch.sessions(in: "error: something"))
  }

  func testTheSearchPathIsTakenFromBetweenItsMarks() {
    let mark = AgentLaunch.pathMark
    XCTAssertEqual(AgentLaunch.searchPath(in: "Welcome back!\n\(mark)/opt/tools/bin:/usr/bin:relative:/usr/bin:/bin\(mark)"), "/opt/tools/bin:/usr/bin:/bin")
    XCTAssertNil(AgentLaunch.searchPath(in: "\(mark)\(mark)"))
    XCTAssertNil(AgentLaunch.searchPath(in: "/usr/bin:/bin"))
    XCTAssertNil(AgentLaunch.searchPath(in: "\(mark)relative:also"))
    XCTAssertEqual(AgentLaunch.shellArguments, ["-l", "-i", "-c", AgentLaunch.pathCommand])
    XCTAssertEqual(AgentLaunch.fallbackPath(home: "/Users/someone"), "/Users/someone/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")
  }

  func testTheScriptThatOpensASessionQuotesEverything() {
    XCTAssertEqual(
      AgentLaunch.attachScript(binary: "/Users/some one/.local/bin/claude", configFolder: "/Users/some one/it's here", id: "da889c3b"),
      "#!/bin/zsh\nexport CLAUDE_CONFIG_DIR='/Users/some one/it'\\''s here'\nexec '/Users/some one/.local/bin/claude' attach da889c3b\n")
    XCTAssertNil(AgentLaunch.attachScript(binary: "/bin/claude", configFolder: "/c", id: "da889c3b; rm -rf ~"))
    XCTAssertNil(AgentLaunch.attachScript(binary: "/bin/claude", configFolder: "/c", id: "$(whoami)"))
    XCTAssertNil(AgentLaunch.attachScript(binary: "claude", configFolder: "/c", id: "da889c3b"))
    XCTAssertEqual(AgentLaunch.terminalArguments(script: "/a/open.command"), ["-a", "Terminal", "/a/open.command"])
  }
}
