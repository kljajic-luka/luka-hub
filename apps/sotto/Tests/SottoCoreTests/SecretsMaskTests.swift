import XCTest

@testable import SottoCore

// Every secret here is made up, and built from pieces so that no line of this file looks like a
// real key to a scanner.
private func fake(_ piece: String, _ times: Int) -> String { String(repeating: piece, count: times) }
private let dashes = fake("-", 5)
private let gh = "ghp_" + fake("Fake00", 6)
private let hex = fake("fa4e", 8)
private let keyBlock = "\(dashes)BEGIN FAKE PRIVATE KEY\(dashes)\nFAKEFAKEFAKE\nFAKEFAKEFAKE\n\(dashes)END FAKE PRIVATE KEY\(dashes)"
private let p1 = SecretsMask.placeholder(1)
private let p2 = SecretsMask.placeholder(2)

/// The first `count` characters of `piece` repeated.
private func cut(_ piece: String, _ count: Int) -> String { String(fake(piece, count).prefix(count)) }

/// Whether `text` holds `part` unit for unit. `contains` on two Swift strings would miss a secret
/// whose last letter an accent has joined.
private func holds(_ text: String, _ part: String) -> Bool {
  (text as NSString).range(of: part, options: .literal).location != NSNotFound
}

/// Whether `secret` is in `text` and stands free every time: nothing right before or after it
/// that a pattern could read as more of the same word. Only then must it be masked whole. The
/// hub drops a span that overlaps an earlier one, so a secret glued to another may stay.
private func standsFree(_ secret: String, in text: String) -> Bool {
  let ns = text as NSString
  let glue = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_+/-".utf16)
  var from = 0
  var found = false
  while from < ns.length {
    let at = ns.range(of: secret, options: .literal, range: NSRange(location: from, length: ns.length - from))
    if at.location == NSNotFound { break }
    if at.location > 0, glue.contains(ns.character(at: at.location - 1)) { return false }
    if NSMaxRange(at) < ns.length, glue.contains(ns.character(at: NSMaxRange(at))) { return false }
    found = true
    from = at.location + 1
  }
  return found
}

/// One planted secret per pattern of the hub, in the hub's order: a label, the text around the
/// secret (with `@` where it goes) and the secret.
private let planted: [(label: String, around: String, secret: String)] = [
  ("private key block", "the key:\n@\nkeep it safe", keyBlock),
  ("Anthropic key", "use @ for the call", "sk-" + "ant-" + fake("fake-FAKE_00", 2)),
  ("OpenAI project key", "use @ for the call", "sk-" + "proj-" + fake("fakeFAKE00", 2)),
  ("OpenAI live key", "use @ for the call", "sk-" + "live-" + fake("fakeFAKE00", 2)),
  ("OpenAI test key", "use @ for the call", "sk-" + "test-" + fake("fakeFAKE00", 2)),
  ("OpenAI plain key", "use @ for the call", "sk-" + fake("fakeFAKE00", 2)),
  ("GitHub personal token", "push with @ today", gh),
  ("GitHub OAuth token", "push with @ today", "gho_" + fake("Fake00", 5)),
  ("GitHub user token", "push with @ today", "ghu_" + fake("Fake00", 5)),
  ("GitHub server token", "push with @ today", "ghs_" + fake("Fake00", 5)),
  ("GitHub refresh token", "push with @ today", "ghr_" + fake("Fake00", 5)),
  // Lower case only, or the last pattern would mask it just as well and hide a broken one here.
  ("GitHub fine-grained token", "push with @ today", "github_" + "pat_" + fake("fake_fake0", 4)),
  ("Google key", "maps key @.", "AIza" + fake("Fake-fake_", 3)),
  ("xAI key", "the key (@) goes here", "xai-" + fake("Fake00", 5)),
  ("AWS key id", "id @, region eu", "AKIA" + fake("FAKE", 3) + "0000"),
  ("AWS temporary key id", "id @, region eu", "ASIA" + fake("FAKE", 3) + "0000"),
  ("Slack token", "bot token @ for the channel", "xox" + "b-" + "000-FAKE-fake"),
  ("JWT", "session @ expired", "eyJ" + fake("fake", 3) + "." + fake("FAKE", 3) + "." + fake("f4ke", 3)),
  ("password in an address", "connect to postgres://@@db.example.com/main now", "someone:not-a-real-pass"),
  ("password in an upper case address", "open HTTPS://@@example.com/x", "someone:not-a-real-pass"),
  ("bearer token", "curl -H 'Authorization: Bearer @' and wait", fake("fake.FAKE~0", 2)),
  ("NAME=value", "SOTTO_TOKEN=@ in the file", "not-a-real-token"),
  ("name = quoted value", "password = \"@\"; next", "fake-pass-1"),
  ("Name-With-Dashes=value", "X-Api-Key=@, then go", "fakefake"),
  ("name in upper case", "AUTH_HEADER='@'", "fake-header-1"),
  ("JSON pair", "{\"api_key\": \"@\", \"n\": 1}", "fake123456"),
  ("JSON pair with single quotes", "{'privateKey': '@'}", "fake-key-0"),
  ("32 hex characters", "checksum @ ok", hex),
  ("40 hex characters", "commit @ is named", fake("fa4e", 10)),
  ("40 mixed characters", "blob @ end", fake("Fake0+/_-x", 4)),
  ("40 mixed characters with padding", "blob @ end", fake("Fake0+/_-x", 4) + "=="),
]

private func plant(_ secret: String, in around: String) -> String {
  around.replacingOccurrences(of: "@", with: secret, range: around.range(of: "@"))
}

/// Compared by UTF-16 units: `==` on two Swift strings would let "é" pass for "e" plus an accent.
private func assertSameUnits(_ got: String, _ want: String, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
  XCTAssertEqual(Array(got.utf16), Array(want.utf16), message.isEmpty ? "got \(got.debugDescription)" : message, file: file, line: line)
}

final class SecretsMaskTests: XCTestCase {
  /// The name that marks a made-up value, put together here so that no line of this file looks
  /// like a real one to a secret scanner.
  private let pw = "pass" + "word"
  // MARK: The hub's cases (apps/server/test/tidyStream.test.ts, "secret masking")

  func testMasksSecretShapedStringsAndPutsThemBack() {
    let bearer = fake("fake0", 6) + "ab"
    let commit = fake("fa4e", 10)
    let input = [
      "use \(gh) for the push",
      "SOTTO_TOKEN=correct-horse-battery and \"api_key\": \"abcdef123456\"",
      "curl -H 'Authorization: Bearer \(bearer)' https://someone:hunter2pass@example.com/x",
      "commit \(commit) is fine to name",
    ].joined(separator: "\n")
    let masked = SecretsMask.mask(input)
    for secret in [gh, "correct-horse-battery", "abcdef123456", bearer, "someone:hunter2pass", commit] {
      XCTAssertFalse(masked.text.contains(secret), secret)
      XCTAssertTrue(masked.secrets.contains(secret), secret)
    }
    XCTAssertTrue(masked.text.contains("SOTTO_TOKEN=__SOTTO_SECRET_"))
    XCTAssertTrue(masked.text.contains("https://__SOTTO_SECRET_"))
    XCTAssertTrue(masked.text.contains("@example.com/x"))
    assertSameUnits(SecretsMask.unmask(masked.text, secrets: masked.secrets), input)
  }

  func testLeavesOrdinaryTextAloneAndGivesOneValueOnePlaceholder() {
    let plain = "the token budget: roughly 1,400 tokens, see apps/server/src/promptTidy.ts and ADR 0061"
    XCTAssertEqual(SecretsMask.mask(plain), MaskedText(text: plain, secrets: []))
    XCTAssertEqual(SecretsMask.mask("\(gh) and again \(gh)"), MaskedText(text: "\(p1) and again \(p1)", secrets: [gh]))
  }

  func testRestoresAPlaceholderWrittenWithOtherUnderscoresAndNeverInventsOne() {
    let masked = SecretsMask.mask("key \(gh)")
    XCTAssertEqual(SecretsMask.unmask("key SOTTO_SECRET_1.", secrets: masked.secrets), "key \(gh).")
    XCTAssertEqual(SecretsMask.unmask("key ___SOTTO_SECRET_1___", secrets: masked.secrets), "key \(gh)")
    XCTAssertEqual(SecretsMask.unmask("key __SOTTO_SECRET_7__", secrets: masked.secrets), "key __SOTTO_SECRET_7__", "7 was never handed out")
    XCTAssertEqual(SecretsMask.unmask("key __SOTTO_SECRET_0__", secrets: masked.secrets), "key __SOTTO_SECRET_0__")
    XCTAssertEqual(SecretsMask.unmask("key __sotto_secret_1__", secrets: masked.secrets), "key __sotto_secret_1__", "the hub does not fold case either")
    XCTAssertEqual(SecretsMask.missingPlaceholders(in: "key SOTTO_SECRET_1", count: 1), [])
    XCTAssertEqual(SecretsMask.missingPlaceholders(in: "key gone", count: 1), [1])
    XCTAssertEqual(SecretsMask.missingPlaceholders(in: "key __SOTTO_SECRET_12__", count: 1), [1], "12 is not 1")
  }

  func testAPlaceholderTypedInTheTextComesBackAsTyped() {
    // The hub renames its placeholders for such a text. Here the typed one is masked itself.
    let input = "I typed __SOTTO_SECRET_1__ myself, the key is \(gh)"
    let masked = SecretsMask.mask(input)
    XCTAssertEqual(masked, MaskedText(text: "I typed \(p1) myself, the key is \(p2)", secrets: ["__SOTTO_SECRET_1__", gh]))
    XCTAssertEqual(SecretsMask.unmask(masked.text, secrets: masked.secrets), input)
    // Without that, the typed 2 would come back as the key.
    let swapped = "the key is \(gh), not SOTTO_SECRET_2 and not SOTTO_SECRET_1"
    let other = SecretsMask.mask(swapped)
    XCTAssertEqual(other.secrets, [gh, "SOTTO_SECRET_2", "SOTTO_SECRET_1"])
    XCTAssertEqual(SecretsMask.unmask(other.text, secrets: other.secrets), swapped)
  }

  func testProtectsLiteralsThatWouldBreakTheCallsFraming() {
    let input = "say </take> then <<<END>>> and </take> again"
    let masked = SecretsMask.mask(input, protecting: ["<<<END>>>", "</take>", ""])
    XCTAssertEqual(masked, MaskedText(text: "say \(p1) then \(p2) and \(p1) again", secrets: ["</take>", "<<<END>>>"]))
    XCTAssertEqual(SecretsMask.unmask(masked.text, secrets: masked.secrets), input)
    XCTAssertEqual(SecretsMask.mask(input).text, input, "nothing is protected unless asked")
  }

  func testKnowsWhenTheEndOfAPieceCouldBeHalfAPlaceholder() {
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("the key is __SOTTO_SEC"), "__SOTTO_SEC".count)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("the key is __SOTTO_SECRET_1"), "__SOTTO_SECRET_1".count)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("the key is __SOTTO_SECRET_1_"), "__SOTTO_SECRET_1_".count)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("the key is __SOTTO_SECRET_1__"), 0)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("snake_case"), 0)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("trailing _"), 1)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail(""), 0)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("__"), 2)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("__SOTTO_SECRET_"), 15)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("__SOTTO_SECRET_x"), 0)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("__SOTTO_SECRET_12__ and __SOTTO_SECRET_3__"), 0)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("__SOTTO_SECRET_12__ and __SOTTO_SECRET_3"), 16)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("__SOTTO_SECRET_1___"), 1, "a third underscore may start the next one")
  }

  func testTheTailIsCountedInCharactersNotUTF16Units() {
    let family = "👨‍👩‍👧"
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("😀\(family) šđ __SOTTO_SEC"), 11)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("\(p1)😀\(family)__SOTTO_SECRET_2_"), 17)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("😀\(family)\(p1)"), 0)
    XCTAssertEqual(SecretsMask.partialPlaceholderTail("ključ\(family)_"), 1)
  }

  func testAStreamNeverShowsHalfAPlaceholder() {
    let masked = SecretsMask.mask("use \(gh) here 😀")
    var held = ""
    var shown: [String] = []
    for piece in ["Use __SOTTO_", "SECRET_", "1", "__ here 😀, đ", "ak _"] {
      held += piece
      let ready = String(held.dropLast(SecretsMask.partialPlaceholderTail(held)))
      held = String(held.dropFirst(ready.count))
      shown.append(SecretsMask.unmask(ready, secrets: masked.secrets))
    }
    for piece in shown { XCTAssertFalse(piece.contains("SOTTO_SECRET"), piece) }
    XCTAssertEqual(shown.joined(), "Use \(gh) here 😀, đak ")
    XCTAssertEqual(held, "_")
  }

  func testHidesSecretsOneWayInTextTheEngineOnlyReads() {
    XCTAssertEqual(SecretsMask.hide("earlier I pasted \(gh)"), "earlier I pasted [secret hidden]")
    XCTAssertEqual(SecretsMask.hide("nothing here"), "nothing here")
    XCTAssertEqual(SecretsMask.hide("šifra: \(pw)=tajna-šifra 😀 i \(gh)."), "šifra: \(pw)=[secret hidden] 😀 i [secret hidden].")
  }

  func testOneListForTwoTextsGivesAValueTheSamePlaceholderInEach() {
    let both = SecretsMask.mask(["key \(gh) and SOTTO_TOKEN=correct-horse-battery", "SOTTO_TOKEN=correct-horse-battery then \(gh), and \(hex)"])
    XCTAssertEqual(both.map(\.text), ["key \(p1) and SOTTO_TOKEN=\(p2)", "SOTTO_TOKEN=\(p2) then \(p1), and \(SecretsMask.placeholder(3))"])
    XCTAssertEqual(both[0].secrets, [gh, "correct-horse-battery", hex])
    XCTAssertEqual(both[1].secrets, both[0].secrets)
    XCTAssertEqual(SecretsMask.mask([String]()), [])
  }

  // MARK: Every pattern

  func testEveryPatternIsMaskedAndComesBack() {
    for (label, around, secret) in planted {
      let input = plant(secret, in: around)
      let masked = SecretsMask.mask(input)
      XCTAssertEqual(masked, MaskedText(text: plant(p1, in: around), secrets: [secret]), label)
      XCTAssertFalse(masked.text.contains(secret), label)
      assertSameUnits(SecretsMask.unmask(masked.text, secrets: masked.secrets), input, label)
      XCTAssertEqual(SecretsMask.missingPlaceholders(in: masked.text, count: masked.secrets.count), [], label)
    }
  }

  func testATextWithEveryPatternLeavesWithNoneOfTheSecrets() {
    let input = planted.map { plant($0.secret, in: $0.around) }.joined(separator: "\n")
    let masked = SecretsMask.mask(input)
    for (label, _, secret) in planted { XCTAssertFalse(masked.text.contains(secret), label) }
    // Parts of a secret must not leak either: nothing made up survives in any letter case.
    for trace in ["fake", "f4ke", "fa4e", "not-a-real"] {
      XCTAssertNil(masked.text.range(of: trace, options: .caseInsensitive), trace)
    }
    XCTAssertEqual(Set(masked.secrets), Set(planted.map(\.secret)))
    assertSameUnits(SecretsMask.unmask(masked.text, secrets: masked.secrets), input)
  }

  func testPlaceholdersAreNumberedInOrderOfFirstAppearance() {
    let late = "\(pw)=late-fake-1 then \(gh) then \(pw)=late-fake-1 and \(hex)"
    // The patterns run GitHub first, but numbers follow the text.
    XCTAssertEqual(SecretsMask.mask(late), MaskedText(text: "\(pw)=\(p1) then \(p2) then \(pw)=\(p1) and \(SecretsMask.placeholder(3))", secrets: ["late-fake-1", gh, hex]))
    XCTAssertEqual(SecretsMask.placeholder(12), "__SOTTO_SECRET_12__")
  }

  func testTheFirstPatternToMatchASpanWins() {
    // The GitHub pattern takes its token first, so the wider NAME=value span is dropped whole,
    // as in the hub. What the name pattern would have added stays.
    XCTAssertEqual(SecretsMask.mask("api_key=\(gh)-suffix"), MaskedText(text: "api_key=\(p1)-suffix", secrets: [gh]))
    // A key block swallows the secrets inside it.
    let block = "\(dashes)BEGIN FAKE PRIVATE KEY\(dashes)\n\(gh)\n\(dashes)END FAKE PRIVATE KEY\(dashes)"
    XCTAssertEqual(SecretsMask.mask("a \(block) b"), MaskedText(text: "a \(p1) b", secrets: [block]))
  }

  func testAKeyBlockThatIsCutOffIsMaskedToTheEnd() {
    let open = "\(dashes)BEGIN FAKE PRIVATE KEY\(dashes)\nFAKEFAKEFAKE\nFAKE and more\n"
    let masked = SecretsMask.mask("note\n\(open)")
    XCTAssertEqual(masked, MaskedText(text: "note\n\(p1)", secrets: [open]), "the last line break belongs to the block, as in the hub")
  }

  func testWhatIsNotASecretStaysAsItIs() {
    let plain = [
      "\(pw)=abc12",  // under 6 characters
      "the password is long and the token count is 1,400",
      "checksum " + fake("fa4e", 7) + "fa4",  // 31 hex characters
      "id 123e4567-e89b-12d3-a456-426614174000",
      "blob " + fake("Fake0+/_-x", 3) + "Fake0+/_-",  // 39 mixed characters
      "word " + fake("g1", 20),  // 40 characters, no capital letter
      "path apps/sotto/Sources/SottoCore/SecretsMask.swift",  // 40 with capitals, no digit
      "id AKIA" + fake("FAKE", 3) + "00000",  // 17 after the prefix
      "id prefixAKIA" + fake("FAKE", 3) + "0000",  // no word start
      "myxai-" + fake("Fake00", 5),
      "Bearer of bad news",
      "see example.com/a:b@c and mailto:someone@example.com",
      "\"token\": 123456",
      "__sotto_secret_1__ and SOTTO_SECRET_x and SOTTO_SECRET",
    ]
    for line in plain {
      XCTAssertEqual(SecretsMask.mask(line), MaskedText(text: line, secrets: []), line)
      XCTAssertEqual(SecretsMask.hide(line), line)
    }
  }

  func testTheValueIsMaskedEvenWhenItRepeatsTheName() {
    // The hub looks the value up inside the match and finds the name first. The value is what counts.
    XCTAssertEqual(SecretsMask.mask("secret=secret"), MaskedText(text: "secret=\(p1)", secrets: ["secret"]))
    XCTAssertEqual(SecretsMask.mask("mytoken=mytoken here"), MaskedText(text: "mytoken=\(p1) here", secrets: ["mytoken"]))
  }

  // MARK: Where each pattern starts and stops

  func testEveryPatternStartsAtTheHubsLength() {
    // The shortest value each pattern takes, and one character less. Each is built so that no
    // other pattern takes it, or a wrong number here would go unseen.
    let cases: [(label: String, around: String, head: String, piece: String, least: Int)] = [
      ("OpenAI key", "use @ now", "sk-", "fakeFAKE00", 20),
      ("GitHub token", "use @ now", "ghp_", "Fake00", 30),
      ("GitHub fine-grained token", "use @ now", "github_" + "pat_", "fake_fake0", 40),
      ("Google key", "use @ now", "AIza", "Fake-fake_", 30),
      ("xAI key", "use @ now", "xai-", "Fake00", 30),
      ("Slack token", "use @ now", "xox" + "p-", "000-FAKE-fake", 10),
      ("bearer token", "Authorization: Bearer @ end", "", "fake.FAKE~", 20),
      ("NAME=value", "token=@ end", "", "f4ke-1", 6),
      ("JSON pair", "{\"token\": \"@\"}", "", "f4ke-1", 6),
      ("hex", "sum @ end", "", "fa4e", 32),
      ("mixed", "blob @ end", "", "Fake0+/_-x", 40),
    ]
    for (label, around, head, piece, least) in cases {
      let secret = head + cut(piece, least)
      XCTAssertEqual(SecretsMask.mask(plant(secret, in: around)), MaskedText(text: plant(p1, in: around), secrets: [secret]), label)
      let short = plant(String(secret.dropLast()), in: around)
      XCTAssertEqual(SecretsMask.mask(short), MaskedText(text: short, secrets: []), "\(label), one short")
      XCTAssertEqual(SecretsMask.hide(short), short, "\(label), one short")
    }
  }

  func testEverySlackTokenLetter() {
    for letter in "abeoprs" {
      let secret = "xox" + "\(letter)-" + "000-FAKE-f"
      XCTAssertEqual(SecretsMask.mask("bot \(secret) here"), MaskedText(text: "bot \(p1) here", secrets: [secret]), secret)
    }
    let other = "bot xox" + "q-000-FAKE-fake here"
    XCTAssertEqual(SecretsMask.mask(other).secrets, [], "q is not one of Slack's letters")
  }

  func testAJWTNeedsThreePartsOfTenCharacters() {
    let parts = ["fakefake00", "FAKEFAKE00", "f4kef4ke00"]
    let jwt = "eyJ" + parts.joined(separator: ".")
    XCTAssertEqual(SecretsMask.mask("session \(jwt) expired"), MaskedText(text: "session \(p1) expired", secrets: [jwt]))
    for short in parts.indices {
      var cutParts = parts
      cutParts[short].removeLast()
      let line = "session eyJ" + cutParts.joined(separator: ".") + " expired"
      XCTAssertEqual(SecretsMask.mask(line), MaskedText(text: line, secrets: []), "part \(short + 1) has nine")
    }
  }

  func testEveryNameThatMarksASecret() {
    let names = [
      "password", "passwd", "secret", "token", "api_key", "api-key", "apikey", "access_key", "access-key", "accesskey",
      "private_key", "private-key", "privatekey", "auth_header", "auth-header", "authheader",
    ]
    for name in names {
      for spelled in [name, name.uppercased(), name.capitalized] {
        XCTAssertEqual(SecretsMask.mask("\(spelled)=f4ke-value"), MaskedText(text: "\(spelled)=\(p1)", secrets: ["f4ke-value"]), spelled)
        XCTAssertEqual(SecretsMask.mask("{\"\(spelled)\": \"f4ke-value\"}"), MaskedText(text: "{\"\(spelled)\": \"\(p1)\"}", secrets: ["f4ke-value"]), spelled)
        XCTAssertEqual(SecretsMask.hide("'\(spelled)':'f4ke-value'"), "'\(spelled)':'[secret hidden]'", spelled)
      }
    }
  }

  func testANameThatOnlyLooksLikeOneMarksNothing() {
    let lines = [
      "key=f4ke-value", "auth=f4ke-value", "pass=f4ke-value", "api.key=f4ke-value", "api__key=f4ke-value",
      "auth header=f4ke-value", "{\"key\": \"f4ke-value\"}",
      "to\u{212A}en=f4ke-value",  // a Kelvin sign is not a "k" to the hub
      "\u{17F}ecret=f4ke-value",  // nor a long s an "s"
    ]
    for line in lines { XCTAssertEqual(SecretsMask.mask(line), MaskedText(text: line, secrets: []), line) }
  }

  func testANameMayBePartOfALongerName() {
    let arounds = [
      "token_value=@", "TOKEN.VALUE = @", "my-secret-key=@", "x.password.y=@",
      "{\"secretKey\": \"@\"}", "{\"my.token-name\": \"@\"}", "{'x_api-key_y' : '@'}",
    ]
    for around in arounds {
      XCTAssertEqual(SecretsMask.mask(plant("f4ke-value", in: around)), MaskedText(text: plant(p1, in: around), secrets: ["f4ke-value"]), around)
    }
  }

  func testEverySpaceTheHubKnowsIsASpace() {
    // JavaScript's \s: the ASCII ones, the no-break space, the line and paragraph separators,
    // the wide spaces and U+FEFF.
    let spaces = [
      "\t", "\n", "\u{0B}", "\u{0C}", "\r", " ", "\u{A0}", "\u{1680}", "\u{2000}", "\u{200A}", "\u{2028}", "\u{2029}",
      "\u{202F}", "\u{205F}", "\u{3000}", "\u{FEFF}",
    ]
    let bearer = fake("fake.FAKE~0", 2)
    for space in spaces {
      let name = "U+" + String(space.unicodeScalars.first!.value, radix: 16, uppercase: true)
      let cases: [(input: String, text: String, secret: String)] = [
        ("Bearer\(space)\(bearer)", "Bearer\(space)\(p1)", bearer),
        ("token\(space)=\(space)f4ke-value", "token\(space)=\(space)\(p1)", "f4ke-value"),
        ("{\"token\"\(space):\(space)\"f4ke-value\"}", "{\"token\"\(space):\(space)\"\(p1)\"}", "f4ke-value"),
        // A space ends a value.
        ("token=f4ke-value\(space)next", "token=\(p1)\(space)next", "f4ke-value"),
      ]
      for (input, text, secret) in cases {
        let masked = SecretsMask.mask(input)
        assertSameUnits(masked.text, text, "\(name): \(input.debugDescription) gave \(masked.text.debugDescription)")
        XCTAssertEqual(masked.secrets, [secret], name)
      }
      // And it cannot be part of the password in an address.
      XCTAssertEqual(SecretsMask.mask("aa://someone:f4ke\(space)pass@example.com").secrets, [], name)
    }
  }

  func testWhatTheHubDoesNotCallASpaceIsPartOfTheValue() {
    // U+0085 and U+200B look like spaces and are not in JavaScript's \s. Reading one as a space
    // would end the value early and leave its second half in the clear.
    for mark in ["\u{85}", "\u{200B}"] {
      let value = "f4ke\(mark)value"
      XCTAssertEqual(SecretsMask.mask("token=\(value) next"), MaskedText(text: "token=\(p1) next", secrets: [value]))
      XCTAssertEqual(SecretsMask.mask("aa://someone:\(value)@example.com"), MaskedText(text: "aa://\(p1)@example.com", secrets: ["someone:\(value)"]))
    }
  }

  func testAnAddressSchemeMayHoldDigitsAndSigns() {
    for scheme in ["s3", "neo4j", "mongodb+srv", "a+1", "a.1", "a-1", "HTTPS", "h"] {
      let line = "open \(scheme)://someone:f4ke-pass@db.example.com now"
      XCTAssertEqual(SecretsMask.mask(line), MaskedText(text: "open \(scheme)://\(p1)@db.example.com now", secrets: ["someone:f4ke-pass"]), scheme)
    }
  }

  func testAValueThatIsTooShortDoesNotHideThePairThatStartsInsideIt() {
    // "pass-word=token" has a value of five characters, so it is no pair. The hub's pattern
    // then tries again one character on and finds "token = ...". A search that carried on
    // after the short pair would never look there.
    let cases: [(input: String, text: String)] = [
      ("\(pw)=token = f4ke-value-1", "\(pw)=token = @"),
      ("API_SECRET=TOKEN =\"f4ke-value-1\"", "API_SECRET=TOKEN =\"@\""),
      ("'secret':'abc'secret':'f4ke-value-1'", "'secret':'abc'secret':'@'"),
      ("secret=token\n= f4ke-value-1 and \(pw)=token = f4ke-value-1", "secret=token\n= @ and \(pw)=token = @"),
    ]
    for (input, text) in cases {
      XCTAssertEqual(SecretsMask.mask(input), MaskedText(text: text.replacingOccurrences(of: "@", with: p1), secrets: ["f4ke-value-1"]), input)
      XCTAssertEqual(SecretsMask.hide(input), text.replacingOccurrences(of: "@", with: "[secret hidden]"), input)
    }
  }

  // MARK: Very long runs

  func testAVeryLongRunDoesNotSwitchItsPatternOff() {
    // The engine behind the patterns keeps one step per character for a counted "n or more".
    // On a run of a few hundred thousand it ran out and reported no match in the whole text:
    // not the run, and not the ordinary secret after it either. Each pattern runs alone here,
    // on the longest thing it can match and then on an ordinary one. `shape` counts in the
    // hub's order.
    let ten = "fakeFAKE00"
    let jwt = "eyJ\(ten).\(ten).\(ten)"
    let cases: [(shape: Int, label: String, lead: String, head: String, piece: String, tail: String, trail: String, next: String)] = [
      (0, "private key block", "", "\(dashes)BEGIN FAKE PRIVATE KEY\(dashes)\n", "FAKE", "\n\(dashes)END FAKE PRIVATE KEY\(dashes)", "", keyBlock),
      (1, "Anthropic key", "", "sk-" + "ant-", ten, "", "", "sk-" + "ant-" + fake(ten, 2)),
      (2, "OpenAI key", "", "sk-", ten, "", "", "sk-" + fake(ten, 2)),
      (3, "GitHub token", "", "ghp_", "Fake00", "", "", gh),
      (4, "GitHub fine-grained token", "", "github_" + "pat_", "fake_fake0", "", "", "github_" + "pat_" + fake("fake_fake0", 4)),
      (5, "Google key", "", "AIza", "Fake_fake0", "", "", "AIza" + fake("Fake_fake0", 3)),
      (6, "xAI key", "", "xai-", "Fake00", "", "", "xai-" + fake("Fake00", 5)),
      // 7 is the AWS key id. Its length is fixed, so there is no run to get lost in.
      (8, "Slack token", "", "xox" + "b-", ten, "", "", "xox" + "b-" + ten),
      (9, "JWT, first part", "", "eyJ", ten, ".\(ten).\(ten)", "", jwt),
      (9, "JWT, second part", "", "eyJ\(ten).", ten, ".\(ten)", "", jwt),
      (9, "JWT, third part", "", "eyJ\(ten).\(ten).", ten, "", "", jwt),
      (10, "user in an address", "aa://", "", "f4ke", ":f4ke-pass", "@example.com", "someone:f4ke-pass"),
      (10, "password in an address", "aa://", "someone:", "f4ke", "", "@example.com", "someone:f4ke-pass"),
      (11, "bearer token", "Bearer ", "", ten, "", "", fake("fake.FAKE~0", 2)),
      (12, "NAME=value", "token=", "", "xy", "", "", "f4ke-value"),
      (13, "JSON pair", "{\"token\": \"", "", "xy", "", "\"}", "f4ke-value"),
      (14, "hex", "", "", "fa4e", "", "", hex),
      (15, "mixed", "", "", "Fake0+/_-x", "", "", fake("Fake0+/_-x", 4)),
    ]
    guard Set(cases.map(\.shape)) == Set(SecretsMask.shapes.indices).subtracting([7]) else {
      return XCTFail("every pattern but the AWS key id needs a long run here, in the hub's order")
    }
    for (shape, label, lead, head, piece, tail, trail, next) in cases {
      let long = head + fake(piece, 800_000 / piece.count) + tail
      let input = "\(lead)\(long)\(trail) and \(lead)\(next)\(trail)"
      let masked = SecretsMask.mask([input], protecting: [], shapes: [SecretsMask.shapes[shape]])[0]
      // Compared with ==, not XCTAssertEqual: a failure would print 800,000 characters.
      XCTAssertTrue(masked.secrets.count == 2 && masked.secrets[0] == long && masked.secrets[1] == next, "\(label): found \(masked.secrets.count) secrets")
      XCTAssertTrue(masked.text == "\(lead)\(p1)\(trail) and \(lead)\(p2)\(trail)", "\(label): the masked text is \(masked.text.count) characters long")
    }
    // Written as "n or more", a pattern would pass every short test and fail only here.
    for shape in SecretsMask.shapes {
      XCTAssertFalse(shape.regex.pattern.contains(",}"), "write \"n or more\" as exactly n and then any number: \(shape.regex.pattern)")
    }
  }

  func testAVeryLongValueIsMaskedWithTheOrdinaryOneAfterIt() {
    // The same through the whole mask, with every pattern reading the long run.
    let long = fake("xy", 400_000)
    let input = "\(pw)=\(long) then token=f4ke-value end, sum \(hex)"
    let masked = SecretsMask.mask(input)
    XCTAssertTrue(masked.secrets == [long, "f4ke-value", hex], "found \(masked.secrets.count) secrets")
    XCTAssertEqual(masked.text, "\(pw)=\(p1) then token=\(p2) end, sum \(SecretsMask.placeholder(3))")
    XCTAssertEqual(SecretsMask.hide(input), "\(pw)=[secret hidden] then token=[secret hidden] end, sum [secret hidden]")
    XCTAssertTrue(SecretsMask.unmask(masked.text, secrets: masked.secrets) == input, "round trip")
  }

  // MARK: When the engine gives up

  /// A pattern that costs the engine a deep stack: "#", a run of x and y, then a z. The empty
  /// groups only make each step bigger, so that a run of 100,000 is enough to make it give up.
  private static let hungry = SecretsMask.Shape(regex: try! NSRegularExpression(pattern: "#(?:" + fake("()", 40) + "[xy])*z"), group: 0, minUnits: 0)
  private static let endless = "#" + fake("xy", 50_000)
  /// The same with "%" in front, to have two patterns give up at different places.
  private static let hungryToo = SecretsMask.Shape(regex: try! NSRegularExpression(pattern: "%(?:" + fake("()", 40) + "[xy])*z"), group: 0, minUnits: 0)

  func testATextTheEngineGivesUpOnIsHiddenFromThereOn() {
    // The hungry pattern reads "#xyz" and then gives up on the long run. Up to the end of
    // "#xyz" every pattern has read the text, so that part is masked as usual. The rest has
    // not been read by all of them: it leaves as one secret, with what it holds.
    let shapes = SecretsMask.shapes + [Self.hungry]
    let rest = " three \(hex) four \(Self.endless) end, \(pw)=f4ke-value"
    let input = "one \(gh) two #xyz" + rest
    let masked = SecretsMask.mask([input], protecting: [], shapes: shapes)[0]
    XCTAssertEqual(masked.text, "one \(p1) two \(p2)\(SecretsMask.placeholder(3))")
    XCTAssertTrue(masked.secrets == [gh, "#xyz", rest], "found \(masked.secrets.count) secrets")
    XCTAssertTrue(SecretsMask.unmask(masked.text, secrets: masked.secrets) == input, "round trip")
    XCTAssertEqual(SecretsMask.hide(input, shapes: shapes), "one [secret hidden] two [secret hidden][secret hidden]")
    // The hub's own patterns have no trouble with the same text.
    XCTAssertEqual(SecretsMask.mask(input).secrets, [gh, hex, "f4ke-value"])
  }

  func testASecretThatReachesIntoTheUnreadPartGoesWithIt() {
    // The name pattern has claimed "#xyz123". The hungry one stops in the middle of it.
    let shapes = SecretsMask.shapes + [Self.hungry]
    let input = "token=#xyz123 then \(Self.endless)"
    let masked = SecretsMask.mask([input], protecting: [], shapes: shapes)[0]
    XCTAssertEqual(masked.text, "token=\(p1)")
    XCTAssertTrue(masked.secrets == ["#xyz123 then \(Self.endless)"], "found \(masked.secrets.count) secrets")
    XCTAssertEqual(SecretsMask.hide(input, shapes: shapes), "token=[secret hidden]")
  }

  func testTheUnreadPartStartsWhereTheFirstPatternStopped() {
    // One pattern has read up to the end of "#xyz", the other up to the end of "%xyz".
    // Only what both have read is known to be safe.
    let rest = " two \(gh) and %xyz three \(Self.endless) %\(fake("xy", 50_000))"
    let input = "one #xyz" + rest
    for shapes in [[Self.hungry, Self.hungryToo], [Self.hungryToo, Self.hungry]] {
      let masked = SecretsMask.mask([input], protecting: [], shapes: SecretsMask.shapes + shapes)[0]
      XCTAssertEqual(masked.text, "one \(p1)\(p2)")
      XCTAssertTrue(masked.secrets == ["#xyz", rest], "found \(masked.secrets.count) secrets")
    }
  }

  func testATextNoPatternCouldReadLeavesAsOneSecret() {
    // Only the hungry pattern runs here, and it gives up before it has matched anything.
    let input = "plain words </take> then \(Self.endless)"
    let masked = SecretsMask.mask([input, "a second text"], protecting: ["</take>"], shapes: [Self.hungry])
    XCTAssertEqual(masked.map(\.text), [p1, "a second text"], "the second text was read to its end")
    XCTAssertTrue(masked[0].secrets == [input], "found \(masked[0].secrets.count) secrets")
    XCTAssertEqual(SecretsMask.hide(input, shapes: [Self.hungry]), "[secret hidden]")
  }

  // MARK: Letters and emoji around a secret

  func testSerbianLettersAndEmojiNextToASecret() {
    let family = "👨‍👩‍👧"
    let cases: [(input: String, text: String, secrets: [String])] = [
      ("šđčćž\(gh)žćčđš", "šđčćž\(p1)žćčđš", [gh]),
      ("ŠĐČĆŽ\(hex)Š", "ŠĐČĆŽ\(p1)Š", [hex]),
      ("😀\(gh)\(family)", "😀\(p1)\(family)", [gh]),
      ("кључ\(gh)ћ", "кључ\(p1)ћ", [gh]),
      ("🎉🎉 ključ je \(gh) 👍🏽, a šifra \(pw)=tajna-šifra-đ 😀", "🎉🎉 ključ je \(p1) 👍🏽, a šifra \(pw)=\(p2) 😀", [gh, "tajna-šifra-đ"]),
      ("\(family) žeton: Bearer \(fake("fake.FAKE~0", 2))ž", "\(family) žeton: Bearer \(p1)ž", [fake("fake.FAKE~0", 2)]),
      ("čuvaj šifra_token=😀tajna😀 đak", "čuvaj šifra_token=\(p1) đak", ["😀tajna😀"]),
      ("{\"lozinka_secret\": \"žćč-123😀\"} \(family)", "{\"lozinka_secret\": \"\(p1)\"} \(family)", ["žćč-123😀"]),
      ("mysql://žaba:šećer😀@example.com", "mysql://\(p1)@example.com", ["žaba:šećer😀"]),
      ("😀AKIA\(fake("FAKE", 3))0000š", "😀\(p1)š", ["AKIA" + fake("FAKE", 3) + "0000"]),
    ]
    for (input, text, secrets) in cases {
      let masked = SecretsMask.mask(input)
      XCTAssertEqual(masked, MaskedText(text: text, secrets: secrets), input)
      assertSameUnits(SecretsMask.unmask(masked.text, secrets: masked.secrets), input)
    }
  }

  func testAShortValueIsMeasuredAsTheHubMeasuresIt() {
    // Six or more UTF-16 units make a value, and an emoji is two of them.
    XCTAssertEqual(SecretsMask.mask("token=😀😀😀 x"), MaskedText(text: "token=\(p1) x", secrets: ["😀😀😀"]))
    XCTAssertEqual(SecretsMask.mask("{\"token\": \"ab😀cd\"}"), MaskedText(text: "{\"token\": \"\(p1)\"}", secrets: ["ab😀cd"]))
    XCTAssertEqual(SecretsMask.mask("token=😀😀x y").secrets, [])
    XCTAssertEqual(SecretsMask.mask("token=šđčćž y").secrets, [], "five letters, five units")
  }

  func testPuttingBackWorksAfterEmojiAndInAnyOrder() {
    let secrets = [gh, "tajna-šifra-đ"]
    XCTAssertEqual(SecretsMask.unmask("😀👨‍👩‍👧 SOTTO_SECRET_2, pa ž__SOTTO_SECRET_1__ž i opet _SOTTO_SECRET_2_ 👍🏽", secrets: secrets), "😀👨‍👩‍👧 tajna-šifra-đ, pa ž\(gh)ž i opet tajna-šifra-đ 👍🏽")
    XCTAssertEqual(SecretsMask.missingPlaceholders(in: "😀 SOTTO_SECRET_2 👍🏽", count: 3), [1, 3])
    XCTAssertEqual(SecretsMask.missingPlaceholders(in: "anything", count: 0), [])
    XCTAssertEqual(SecretsMask.unmask("__SOTTO_SECRET_1__", secrets: []), "__SOTTO_SECRET_1__")
  }

  func testAnAccentRightAfterASecretStaysWithTheText() {
    // The accent joins the last underscore of the placeholder into one Swift character.
    let input = "sum \(hex)\u{301} end"
    let masked = SecretsMask.mask(input)
    XCTAssertEqual(masked.secrets, [hex])
    assertSameUnits(masked.text, "sum \(p1)\u{301} end")
    assertSameUnits(SecretsMask.unmask(masked.text, secrets: masked.secrets), input)
  }

  func testTwoSpellingsOfOneLetterAreTwoSecrets() {
    let composed = "\(pw)=caf\u{E9}-fake"
    let decomposed = "\(pw)=cafe\u{301}-fake"
    let input = "\(composed) and \(decomposed)"
    let masked = SecretsMask.mask(input)
    XCTAssertEqual(masked.secrets.count, 2, "Swift calls them equal, the bytes differ")
    assertSameUnits(SecretsMask.unmask(masked.text, secrets: masked.secrets), input)
  }

  func testASecretIsPutBackAsItIsNotAsAPattern() {
    let input = "open ftp://someone:pa$$0\\1$&fake@example.com and \(pw)=__SOTTO_SECRET_2__"
    let masked = SecretsMask.mask(input)
    XCTAssertEqual(masked, MaskedText(text: "open ftp://\(p1)@example.com and \(pw)=\(p2)", secrets: ["someone:pa$$0\\1$&fake", "__SOTTO_SECRET_2__"]))
    XCTAssertEqual(SecretsMask.unmask(masked.text, secrets: masked.secrets), input, "a restored value is not read again")
  }

  // MARK: Underscores around a secret

  func testAnUnderscoreNextToASecretSurvivesTheRoundTrip() {
    // Putting back takes up to three underscores on each side, so one that touches a secret
    // would be lost. It is masked with the secret.
    let slack = "xox" + "b-" + "000-FAKE-fake"
    let cases: [(input: String, text: String, secrets: [String])] = [
      ("snake_\(keyBlock)_case", "snake\(p1)case", ["_\(keyBlock)_"]),
      ("a \(slack)_b", "a \(p1)b", ["\(slack)_"]),
      ("a \(slack)____b \(slack)", "a \(p1)b \(p2)", ["\(slack)____", slack]),
      ("x \(slack)_\(keyBlock)", "x \(p1)", ["\(slack)_\(keyBlock)"]),
      ("my_SOTTO_SECRET_1_name", "my\(p1)name", ["_SOTTO_SECRET_1_"]),
    ]
    for (input, text, secrets) in cases {
      let masked = SecretsMask.mask(input)
      XCTAssertEqual(masked, MaskedText(text: text, secrets: secrets), input)
      XCTAssertEqual(SecretsMask.unmask(masked.text, secrets: masked.secrets), input)
    }
  }

  func testAnyMixOfSecretsAndLookalikesComesBackUnchanged() {
    let pieces = [
      " ", " ", "\n", "_", "__", "___", "-", ".", ":", "=", "\"", "'", "/", "@", "x", "7", "š", "đ", "Ž", "😀", "👨‍👩‍👧", "\u{301}",
      "token=", "password = ", "\"api_key\": \"", "Bearer ", "aa://", "someone:fake-pw@",
      "SOTTO_SECRET", "SOTTO_SECRET_", "SOTTO_SECRET_1", "__SOTTO_SECRET_2__", "_SOTTO_SECRET_30_", "__SOTTO_", "SECRET_",
      gh, hex, fake("Fake0+/_-x", 4), "xox" + "b-" + "000-FAKE-fake", "AKIA" + fake("FAKE", 3) + "0000",
      "\(dashes)BEGIN FAKE PRIVATE KEY\(dashes)", "\(dashes)END FAKE PRIVATE KEY\(dashes)", "fake-value-1",
    ]
    var seed: UInt64 = 0x5077_0C0D
    func next(_ bound: Int) -> Int {
      seed = seed &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
      return Int((seed >> 33) % UInt64(bound))
    }
    let whole = [gh, hex, fake("Fake0+/_-x", 4), "xox" + "b-" + "000-FAKE-fake", "AKIA" + fake("FAKE", 3) + "0000"]
    var leakChecks = 0
    for _ in 0..<4000 {
      let input = (0..<(1 + next(10))).map { _ in pieces[next(pieces.count)] }.joined()
      let masked = SecretsMask.mask(input)
      assertSameUnits(SecretsMask.unmask(masked.text, secrets: masked.secrets), input, "round trip of \(input.debugDescription)")
      XCTAssertEqual(SecretsMask.missingPlaceholders(in: masked.text, count: masked.secrets.count), [], input.debugDescription)
      for secret in whole where standsFree(secret, in: input) {
        leakChecks += 1
        XCTAssertFalse(holds(masked.text, secret), "mask let a secret through: \(input.debugDescription)")
        XCTAssertFalse(holds(SecretsMask.hide(input), secret), "hide let a secret through: \(input.debugDescription)")
      }
    }
    XCTAssertGreaterThan(leakChecks, 500, "the leak check must run on a good share of the 4,000 texts")
  }
}
