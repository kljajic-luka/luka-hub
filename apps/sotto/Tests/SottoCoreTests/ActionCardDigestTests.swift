import Foundation
import XCTest

@testable import SottoCore

final class ActionCardDigestTests: XCTestCase {
  // MARK: - FIPS 180-4 SHA-256 test vectors

  func testSHA256MatchesNISTVectors() {
    XCTAssertEqual(
      ActionCardDigest.sha256Hex(Data()),
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    )
    XCTAssertEqual(
      ActionCardDigest.sha256Hex(Data("abc".utf8)),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    )
    XCTAssertEqual(
      ActionCardDigest.sha256Hex(Data("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq".utf8)),
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    )
    // Two-block vector (112 bytes).
    XCTAssertEqual(
      ActionCardDigest.sha256Hex(Data("abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu".utf8)),
      "cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1"
    )
    // Block boundary lengths (55, 56, 63, 64, 65 bytes of 'a').
    XCTAssertEqual(
      ActionCardDigest.sha256Hex(Data(repeating: 0x61, count: 55)),
      "9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318"
    )
    XCTAssertEqual(
      ActionCardDigest.sha256Hex(Data(repeating: 0x61, count: 56)),
      "b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a"
    )
    XCTAssertEqual(
      ActionCardDigest.sha256Hex(Data(repeating: 0x61, count: 64)),
      "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb"
    )
  }

  // MARK: - Canonical card digest invariants

  private func sampleMailCard() -> RemoteCardPayload {
    RemoteCardPayload(
      cardId: 1,
      kind: .send,
      title: "Send this mail?",
      verb: "Send",
      readingMs: 2000,
      expiresInMs: 120_000,
      lines: [
        RemoteCardLine(label: "From", value: "me@example.net · Gmail", amber: false),
        RemoteCardLine(label: "To", value: "pat@example.com", amber: false),
        RemoteCardLine(label: "Subject", value: "Friday", amber: false),
      ],
      body: "Friday works for me.",
      notes: ["Gmail adds your signature."],
      session: nil
    )
  }

  private func sampleAgentCard() -> RemoteCardPayload {
    RemoteCardPayload(
      cardId: 2,
      kind: .agent,
      title: "Start a Claude session?",
      verb: "Start",
      readingMs: 700,
      expiresInMs: 120_000,
      lines: [
        RemoteCardLine(label: "Session", value: "sotto-fix-test-001", amber: false),
        RemoteCardLine(label: "Folder", value: "demo-repo (you picked it)", amber: false),
      ],
      body: "Fix the failing test.",
      notes: [],
      session: RemoteCardSession(
        name: "sotto-fix-test-001",
        prompt: "Fix the failing test.",
        folder: "/Users/someone/projects/demo-repo",
        folderName: "demo-repo",
        folderSource: "picked",
        choices: [RemoteFolderChoice(name: "demo-repo", path: "/Users/someone/projects/demo-repo")]
      )
    )
  }

  func testDigestIsDeterministicAndValidHex() {
    let card = sampleMailCard()
    let digest = ActionCardDigest.compute(for: card)
    XCTAssertTrue(ActionCardDigest.isHexDigest(digest))
    XCTAssertEqual(digest, ActionCardDigest.compute(for: card))
    XCTAssertTrue(ActionCardDigest.matches(digest, for: card))
    // Uppercase or wrong length is rejected.
    XCTAssertFalse(ActionCardDigest.matches(digest.uppercased(), for: card))
    XCTAssertFalse(ActionCardDigest.matches(String(digest.dropLast()), for: card))
    XCTAssertFalse(ActionCardDigest.matches(digest + "0", for: card))
  }

  func testSingleCharacterChangeInAnyFieldChangesDigest() {
    let base = sampleMailCard()
    let baseDigest = ActionCardDigest.compute(for: base)

    let mailMutations: [(String, RemoteCardPayload)] = [
      ("cardId", RemoteCardPayload(cardId: 2, kind: base.kind, title: base.title, verb: base.verb, readingMs: base.readingMs, lines: base.lines, body: base.body, notes: base.notes)),
      ("kind", RemoteCardPayload(cardId: base.cardId, kind: .draft, title: base.title, verb: base.verb, readingMs: base.readingMs, lines: base.lines, body: base.body, notes: base.notes)),
      ("title", RemoteCardPayload(cardId: base.cardId, kind: base.kind, title: "Send this mail!", verb: base.verb, readingMs: base.readingMs, lines: base.lines, body: base.body, notes: base.notes)),
      ("verb", RemoteCardPayload(cardId: base.cardId, kind: base.kind, title: base.title, verb: "send", readingMs: base.readingMs, lines: base.lines, body: base.body, notes: base.notes)),
      ("lineLabel", RemoteCardPayload(cardId: base.cardId, kind: base.kind, title: base.title, verb: base.verb, readingMs: base.readingMs, lines: [
        base.lines[0], RemoteCardLine(label: "Cc", value: base.lines[1].value, amber: false), base.lines[2],
      ], body: base.body, notes: base.notes)),
      ("lineValue", RemoteCardPayload(cardId: base.cardId, kind: base.kind, title: base.title, verb: base.verb, readingMs: base.readingMs, lines: [
        base.lines[0], RemoteCardLine(label: "To", value: "pet@example.com", amber: false), base.lines[2],
      ], body: base.body, notes: base.notes)),
      ("lineAmber", RemoteCardPayload(cardId: base.cardId, kind: base.kind, title: base.title, verb: base.verb, readingMs: base.readingMs, lines: [
        base.lines[0], RemoteCardLine(label: "To", value: base.lines[1].value, amber: true), base.lines[2],
      ], body: base.body, notes: base.notes)),
      ("body", RemoteCardPayload(cardId: base.cardId, kind: base.kind, title: base.title, verb: base.verb, readingMs: base.readingMs, lines: base.lines, body: "Friday worms for me.", notes: base.notes)),
      ("notes", RemoteCardPayload(cardId: base.cardId, kind: base.kind, title: base.title, verb: base.verb, readingMs: base.readingMs, lines: base.lines, body: base.body, notes: ["Gmail adds your signature!"])),
    ]
    for (name, mutated) in mailMutations {
      XCTAssertNotEqual(ActionCardDigest.compute(for: mutated), baseDigest, "mutation \(name) must change digest")
      XCTAssertFalse(ActionCardDigest.matches(baseDigest, for: mutated), "mutation \(name) must not match")
    }

    let agent = sampleAgentCard()
    let agentDigest = ActionCardDigest.compute(for: agent)
    let session = agent.session!
    let agentMutations: [(String, RemoteCardSession)] = [
      ("sessionName", RemoteCardSession(name: "sotto-fix-test-002", prompt: session.prompt, folder: session.folder, folderName: session.folderName, folderSource: session.folderSource, choices: session.choices)),
      ("sessionPrompt", RemoteCardSession(name: session.name, prompt: "Fix the failing tests.", folder: session.folder, folderName: session.folderName, folderSource: session.folderSource, choices: session.choices)),
      ("sessionFolder", RemoteCardSession(name: session.name, prompt: session.prompt, folder: "/Users/someone/projects/demo-rep0", folderName: session.folderName, folderSource: session.folderSource, choices: session.choices)),
      ("sessionFolderName", RemoteCardSession(name: session.name, prompt: session.prompt, folder: session.folder, folderName: "demo-rep0", folderSource: session.folderSource, choices: session.choices)),
      ("sessionFolderSource", RemoteCardSession(name: session.name, prompt: session.prompt, folder: session.folder, folderName: session.folderName, folderSource: "spoken", choices: session.choices)),
    ]
    for (name, mutatedSession) in agentMutations {
      let mutated = RemoteCardPayload(cardId: agent.cardId, kind: agent.kind, title: agent.title, verb: agent.verb, readingMs: agent.readingMs, lines: agent.lines, body: agent.body, notes: agent.notes, session: mutatedSession)
      XCTAssertNotEqual(ActionCardDigest.compute(for: mutated), agentDigest, "agent mutation \(name) must change digest")
    }
  }

  func testLengthPrefixingPreventsFieldBoundaryCollisions() {
    let first = RemoteCardPayload(
      cardId: 1, kind: .send, title: "AB", verb: "C", readingMs: 2000,
      lines: [RemoteCardLine(label: "To", value: "ab", amber: false)],
      body: "cd", notes: []
    )
    let shiftedTitleVerb = RemoteCardPayload(
      cardId: 1, kind: .send, title: "A", verb: "BC", readingMs: 2000,
      lines: [RemoteCardLine(label: "To", value: "ab", amber: false)],
      body: "cd", notes: []
    )
    let shiftedLine = RemoteCardPayload(
      cardId: 1, kind: .send, title: "AB", verb: "C", readingMs: 2000,
      lines: [RemoteCardLine(label: "Toa", value: "b", amber: false)],
      body: "cd", notes: []
    )
    XCTAssertNotEqual(ActionCardDigest.canonicalBytes(for: first), ActionCardDigest.canonicalBytes(for: shiftedTitleVerb))
    XCTAssertNotEqual(ActionCardDigest.compute(for: first), ActionCardDigest.compute(for: shiftedTitleVerb))
    XCTAssertNotEqual(ActionCardDigest.canonicalBytes(for: first), ActionCardDigest.canonicalBytes(for: shiftedLine))
    XCTAssertNotEqual(ActionCardDigest.compute(for: first), ActionCardDigest.compute(for: shiftedLine))
  }

  func testSottoCoreImportsOnlyFoundation() throws {
    let coreDir = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .appendingPathComponent("Sources/SottoCore")
    let files = try FileManager.default.contentsOfDirectory(at: coreDir, includingPropertiesForKeys: nil)
      .filter { $0.pathExtension == "swift" }
    XCTAssertGreaterThan(files.count, 20)
    let regex = try NSRegularExpression(pattern: #"(?m)^\s*(?:@\w+\s+)*(?:(?:public|internal|package|private|fileprivate)\s+)?import\s+(?:(?:struct|class|enum|protocol|func|var|let|typealias)\s+)?(\w+)"#)
    for file in files {
      let text = try String(contentsOf: file, encoding: .utf8)
      let ns = text as NSString
      let imports = regex.matches(in: text, range: NSRange(location: 0, length: ns.length))
        .map { ns.substring(with: $0.range(at: 1)) }
      XCTAssertEqual(imports.filter { $0 != "Foundation" }, [], "\(file.lastPathComponent) must import only Foundation")
    }
  }
}
