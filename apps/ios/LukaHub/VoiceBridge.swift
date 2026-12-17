import Foundation
import OSLog
import WebKit

private let log = Logger(subsystem: "com.kljajicluka.lukahub", category: "voice")

/// `window.webkit.messageHandlers.lukaVoice` (ADR 0022). Every `postMessage({cmd, ...})` returns a
/// Promise from the native side:
///
/// | cmd      | args                 | resolves with                                   |
/// |----------|----------------------|-------------------------------------------------|
/// | status   |                      | `{state, elapsed, id, inputName, maxSeconds, pending}` |
/// | start    |                      | recording `{id, createdAt, seconds, bytes, mimeType}`  |
/// | stop     |                      | the finished recording                          |
/// | read     | `id, offset, length` | base64 of that byte range of the m4a            |
/// | delete   | `id`                 | `{ok: true}`                                    |
/// | settings | `update?`            | opens the app's Settings sheet; `update` names a ready hub update |
///
/// Errors reject the Promise with a plain-language message. State changes (including a stop from
/// the lock screen or the 30-minute limit) are also sent as a `lukavoice` window event.
@MainActor
final class VoiceBridge: NSObject, WKScriptMessageHandlerWithReply {
  static let name = "lukaVoice"

  weak var webView: WKWebView?
  /// Opens Settings. The page passes a ready hub update's line, or nil (ADR 0075 F18).
  var openSettings: ((String?) -> Void)?
  private let recorder = VoiceRecorder.shared

  override init() {
    super.init()
    recorder.onChange = { [weak self] event in self?.emit(event) }
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    guard Self.isAuthorizedMessage(message) else {
      replyHandler(nil, "Unauthorized origin")
      return
    }
    let body = message.body as? [String: Any] ?? [:]
    let cmd = body["cmd"] as? String ?? ""
    if cmd != "status" && cmd != "read" { log.info("bridge \(cmd, privacy: .public) \(body["id"] as? String ?? "", privacy: .public)") }
    Task { @MainActor in
      do {
        replyHandler(try await self.handle(cmd, body), nil)
      } catch {
        log.error("bridge \(cmd, privacy: .public) failed: \(error.localizedDescription, privacy: .public)")
        replyHandler(nil, error.localizedDescription)
      }
    }
  }

  private static func isAuthorizedMessage(_ message: WKScriptMessage) -> Bool {
    guard message.frameInfo.isMainFrame else { return false }
    let originHost = message.frameInfo.securityOrigin.host.lowercased()
    let hubHost = HubSettings.hubURL.host?.lowercased() ?? ""
    return !hubHost.isEmpty && originHost == hubHost
  }

  private func handle(_ cmd: String, _ body: [String: Any]) async throws -> Any {
    switch cmd {
    case "status":
      return status()
    case "prepare":
      recorder.prepare()
      return ["ok": true]
    case "start":
      return Self.json(try await recorder.start())
    case "stop":
      return Self.json(try await recorder.stop())
    case "read":
      guard let id = body["id"] as? String, VoiceRecorder.isValidId(id) else { throw VoiceError.notFound }
      let offset = (body["offset"] as? NSNumber)?.intValue ?? 0
      let length = min((body["length"] as? NSNumber)?.intValue ?? 1_000_000, 4_000_000)
      return try recorder.read(id: id, offset: offset, length: length).base64EncodedString()
    case "delete":
      guard let id = body["id"] as? String, VoiceRecorder.isValidId(id) else { throw VoiceError.notFound }
      recorder.delete(id: id)
      return ["ok": true]
    case "settings":
      openSettings?((body["update"] as? String).map { String($0.prefix(120)) })
      return ["ok": true]
    default:
      throw VoiceError.failed("Unknown command \(cmd)")
    }
  }

  func status() -> [String: Any] {
    [
      "state": recorder.state.rawValue,
      "elapsed": recorder.elapsed,
      "id": recorder.currentId ?? NSNull(),
      "inputName": recorder.inputName,
      "maxSeconds": VoiceRecorder.maxSeconds,
      "pending": recorder.pending().map(Self.json)
    ]
  }

  private func emit(_ event: String) {
    var detail = status()
    detail["event"] = event
    guard let webView,
          let data = try? JSONSerialization.data(withJSONObject: detail),
          let json = String(data: data, encoding: .utf8) else { return }
    webView.evaluateJavaScript(
      "window.dispatchEvent(new CustomEvent('lukavoice', { detail: \(json) }))",
      completionHandler: nil
    )
  }

  static func json(_ rec: NativeRecording) -> [String: Any] {
    [
      "id": rec.id,
      "createdAt": rec.createdAt.timeIntervalSince1970 * 1000,
      "seconds": rec.seconds,
      "bytes": rec.bytes,
      "mimeType": rec.mimeType
    ]
  }
}
