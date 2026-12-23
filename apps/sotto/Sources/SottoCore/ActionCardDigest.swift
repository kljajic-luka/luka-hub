import Foundation

/// The kind of interactive card shown on the iPhone in protocol v2.
public enum RemoteCardKind: String, Codable, Equatable, Sendable {
  case send
  case draft
  case event
  case agent
  case agentAskFolder
}

/// One labelled line of a remote action card (mirrors `SheetLine`).
public struct RemoteCardLine: Codable, Equatable, Sendable {
  public let label: String
  public let value: String
  public let amber: Bool

  public init(label: String, value: String, amber: Bool = false) {
    self.label = label
    self.value = value
    self.amber = amber
  }
}

/// One project folder choice offered when an agent task has no clear folder match.
public struct RemoteFolderChoice: Codable, Equatable, Sendable {
  public let name: String
  public let path: String

  public init(name: String, path: String) {
    self.name = name
    self.path = path
  }
}

/// Claude session details carried on an `"agent"` or `"agentAskFolder"` card.
public struct RemoteCardSession: Codable, Equatable, Sendable {
  public let name: String
  public let prompt: String
  public let folder: String?
  public let folderName: String?
  public let folderSource: String?
  public let choices: [RemoteFolderChoice]

  public init(
    name: String,
    prompt: String,
    folder: String? = nil,
    folderName: String? = nil,
    folderSource: String? = nil,
    choices: [RemoteFolderChoice] = []
  ) {
    self.name = name
    self.prompt = prompt
    self.folder = folder
    self.folderName = folderName
    self.folderSource = folderSource
    self.choices = choices
  }
}

/// The complete rendered payload of a protocol v2 action card.
///
/// Both the Mac (from the stored `ActionCall`/`ActionSheet` or `ActionCard`) and the iPhone (from
/// the exact strings drawn on screen) build this value and hash it with `ActionCardDigest.compute`.
/// Any single-character difference anywhere in the card produces a different digest and causes the
/// Mac to refuse the call with `changed`.
public struct RemoteCardPayload: Codable, Equatable, Sendable {
  public let cardId: Int
  public let kind: RemoteCardKind
  public let title: String
  public let verb: String
  public let readingMs: Int
  public let expiresInMs: Int
  public let lines: [RemoteCardLine]
  public let body: String
  public let notes: [String]
  public let session: RemoteCardSession?

  public init(
    cardId: Int,
    kind: RemoteCardKind,
    title: String,
    verb: String,
    readingMs: Int,
    expiresInMs: Int = RemoteProtocol.cardExpiresMs,
    lines: [RemoteCardLine],
    body: String,
    notes: [String] = [],
    session: RemoteCardSession? = nil
  ) {
    self.cardId = cardId
    self.kind = kind
    self.title = title
    self.verb = verb
    self.readingMs = readingMs
    self.expiresInMs = expiresInMs
    self.lines = lines
    self.body = body
    self.notes = notes
    self.session = session
  }
}

/// Pure-Foundation canonical length-prefixed SHA-256 digest for protocol v2 action cards.
///
/// `SottoCore` imports only `Foundation` so the Mac and iPhone compile the exact same rules with
/// zero extra frameworks. The digest covers every rendered field with big-endian length prefixes
/// so field boundaries can never collide.
public enum ActionCardDigest {
  public static let domain = "sotto-card-v2\n"

  /// Canonical length-prefixed byte representation of every rendered field on the card.
  public static func canonicalBytes(for card: RemoteCardPayload) -> Data {
    var out = Data(domain.utf8)

    func appendInt(_ value: Int) {
      var be = Int64(value).bigEndian
      withUnsafeBytes(of: &be) { out.append(contentsOf: $0) }
    }

    func appendBool(_ value: Bool) {
      out.append(value ? 1 : 0)
    }

    func appendString(_ value: String) {
      let utf8 = Array(value.utf8)
      var length = UInt32(utf8.count).bigEndian
      withUnsafeBytes(of: &length) { out.append(contentsOf: $0) }
      out.append(contentsOf: utf8)
    }

    appendInt(card.cardId)
    appendString(card.kind.rawValue)
    appendString(card.title)
    appendString(card.verb)
    appendInt(card.lines.count)
    for line in card.lines {
      appendString(line.label)
      appendString(line.value)
      appendBool(line.amber)
    }
    appendString(card.body)
    appendInt(card.notes.count)
    for note in card.notes {
      appendString(note)
    }
    if let session = card.session {
      appendBool(true)
      appendString(session.name)
      appendString(session.prompt)
      appendString(session.folder ?? "")
      appendString(session.folderName ?? "")
      appendString(session.folderSource ?? "")
    } else {
      appendBool(false)
    }
    return out
  }

  /// 64-character lowercase hexadecimal SHA-256 digest of the canonical card payload.
  public static func compute(for card: RemoteCardPayload) -> String {
    sha256Hex(canonicalBytes(for: card))
  }

  /// Constant-time comparison against the card's computed digest.
  public static func matches(_ digest: String, for card: RemoteCardPayload) -> Bool {
    guard isHexDigest(digest) else { return false }
    let expected = Array(compute(for: card).utf8)
    let actual = Array(digest.utf8)
    guard expected.count == actual.count else { return false }
    var diff: UInt8 = 0
    for index in expected.indices {
      diff |= expected[index] ^ actual[index]
    }
    return diff == 0
  }

  /// True when `value` is exactly 64 lowercase hexadecimal characters.
  public static func isHexDigest(_ value: String) -> Bool {
    let bytes = Array(value.utf8)
    guard bytes.count == 64 else { return false }
    for byte in bytes {
      let isDigit = byte >= 0x30 && byte <= 0x39
      let isLowerHex = byte >= 0x61 && byte <= 0x66
      if !isDigit && !isLowerHex { return false }
    }
    return true
  }

  /// Lowercase hex SHA-256 of arbitrary bytes (pure Swift FIPS 180-4).
  public static func sha256Hex(_ data: Data) -> String {
    let hex: [UInt8] = Array("0123456789abcdef".utf8)
    let digest = sha256(data)
    var out: [UInt8] = []
    out.reserveCapacity(64)
    for byte in digest {
      out.append(hex[Int(byte >> 4)])
      out.append(hex[Int(byte & 0x0F)])
    }
    return String(decoding: out, as: UTF8.self)
  }

  /// Raw 32-byte SHA-256 digest (pure Swift FIPS 180-4, zero external framework dependencies).
  public static func sha256(_ data: Data) -> [UInt8] {
    var h0: UInt32 = 0x6a09e667
    var h1: UInt32 = 0xbb67ae85
    var h2: UInt32 = 0x3c6ef372
    var h3: UInt32 = 0xa54ff53a
    var h4: UInt32 = 0x510e527f
    var h5: UInt32 = 0x9b05688c
    var h6: UInt32 = 0x1f83d9ab
    var h7: UInt32 = 0x5be0cd19

    var bytes = [UInt8](data)
    let bitLength = UInt64(bytes.count) &* 8
    bytes.append(0x80)
    while (bytes.count % 64) != 56 {
      bytes.append(0x00)
    }
    for shift in stride(from: 56, through: 0, by: -8) {
      bytes.append(UInt8(truncatingIfNeeded: bitLength >> shift))
    }

    var w = [UInt32](repeating: 0, count: 64)
    for chunkStart in stride(from: 0, to: bytes.count, by: 64) {
      for i in 0..<16 {
        let j = chunkStart + i * 4
        w[i] =
          (UInt32(bytes[j]) << 24)
          | (UInt32(bytes[j + 1]) << 16)
          | (UInt32(bytes[j + 2]) << 8)
          | UInt32(bytes[j + 3])
      }
      for i in 16..<64 {
        let s0 = rotateRight(w[i - 15], 7) ^ rotateRight(w[i - 15], 18) ^ (w[i - 15] >> 3)
        let s1 = rotateRight(w[i - 2], 17) ^ rotateRight(w[i - 2], 19) ^ (w[i - 2] >> 10)
        w[i] = w[i - 16] &+ s0 &+ w[i - 7] &+ s1
      }

      var a = h0
      var b = h1
      var c = h2
      var d = h3
      var e = h4
      var f = h5
      var g = h6
      var h = h7

      for i in 0..<64 {
        let S1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)
        let ch = (e & f) ^ ((~e) & g)
        let temp1 = h &+ S1 &+ ch &+ k[i] &+ w[i]
        let S0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)
        let maj = (a & b) ^ (a & c) ^ (b & c)
        let temp2 = S0 &+ maj

        h = g
        g = f
        f = e
        e = d &+ temp1
        d = c
        c = b
        b = a
        a = temp1 &+ temp2
      }

      h0 = h0 &+ a
      h1 = h1 &+ b
      h2 = h2 &+ c
      h3 = h3 &+ d
      h4 = h4 &+ e
      h5 = h5 &+ f
      h6 = h6 &+ g
      h7 = h7 &+ h
    }

    var digest = [UInt8]()
    digest.reserveCapacity(32)
    for word in [h0, h1, h2, h3, h4, h5, h6, h7] {
      digest.append(UInt8(truncatingIfNeeded: word >> 24))
      digest.append(UInt8(truncatingIfNeeded: word >> 16))
      digest.append(UInt8(truncatingIfNeeded: word >> 8))
      digest.append(UInt8(truncatingIfNeeded: word))
    }
    return digest
  }

  private static func rotateRight(_ value: UInt32, _ bits: UInt32) -> UInt32 {
    (value >> bits) | (value << (32 - bits))
  }

  private static let k: [UInt32] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]
}
