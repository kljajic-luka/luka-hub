import Foundation
import SottoCore

/// The hub's address in Sotto's settings.
enum PhoneHub {
  /// Only https: the hub answers the phone on its Tailscale name and nowhere else. Plain http is
  /// for the stand-in a simulator talks to, on the same machine. A path is left out.
  static func address(_ raw: String) -> URL? {
    let typed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !typed.isEmpty, let parts = URLComponents(string: typed.contains("://") ? typed : "https://\(typed)"),
      let scheme = parts.scheme?.lowercased(), let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil
    else { return nil }
    guard scheme == "https" || (scheme == "http" && ["localhost", "127.0.0.1"].contains(host.lowercased())) else { return nil }
    var clean = URLComponents()
    clean.scheme = scheme
    clean.host = host
    clean.port = parts.port
    return clean.url
  }
}

/// The line to his own Mac (ADR 0086 decision 8), and the only file of Sotto on the phone that
/// opens a connection. The keyboard calls it for a take with a direction, after the undo window,
/// and to send one card answer (hold, cancel, or folder pick). The app calls it for "Try again",
/// "Check", and the Claude sessions list while that list is open. A plain take does not come here.
///
/// No key, token or cookie: his tailnet tells the hub who is asking. Nothing is written to disk
/// and nothing is sent twice.
final class MacLine: NSObject, URLSessionDataDelegate {
  private var session: URLSession?
  private var stream = PhoneStream()
  /// The answer's status when it is not the stream, and the start of its body.
  private var refused: (status: Int, body: Data)?
  private var hear: ((PhoneHeard) -> Void)?

  /// Sends one take. `hear` is called on the main thread, and never again after a last line or `close`.
  init(_ body: Data, to hub: URL, hear: @escaping @MainActor (PhoneHeard) -> Void) {
    self.hear = { heard in MainActor.assumeIsolated { hear(heard) } }
    super.init()
    let request = Self.postJSON(hub.appendingPathComponent("api/sotto/takes"), body: body, accept: "text/event-stream")
    let session = URLSession(configuration: Self.quiet(PhoneCall.quietFor), delegate: self, delegateQueue: .main)
    self.session = session
    session.dataTask(with: request).resume()
  }

  /// The hub ends the run on the Mac when the connection closes.
  func close() {
    hear = nil
    session?.invalidateAndCancel()
    session = nil
  }

  /// Whether a `takeId` is a safe single URL path segment (ASCII letters, digits, hyphen, underscore).
  static func isSafeTakeId(_ id: String) -> Bool {
    guard !id.isEmpty, id.count <= 128 else { return false }
    return id.unicodeScalars.allSatisfy { scalar in
      (scalar.value >= 0x30 && scalar.value <= 0x39)
        || (scalar.value >= 0x41 && scalar.value <= 0x5A)
        || (scalar.value >= 0x61 && scalar.value <= 0x7A)
        || scalar == "-" || scalar == "_"
    }
  }

  /// Sends one card answer (`hold`, `cancel`, or `pickFolder`) for an active take.
  /// Single-shot: never retries, follows no redirect, sends no cookies or auth headers.
  static func answer(_ body: Data, takeId: String, to hub: URL) async -> PhoneFault? {
    guard isSafeTakeId(takeId) else { return .failed }
    guard body.count <= RemoteProtocol.answerBytes else { return .tooLong }
    let url = hub
      .appendingPathComponent("api/sotto/takes")
      .appendingPathComponent(takeId)
      .appendingPathComponent("answer")
    let request = postJSON(url, body: body)
    let session = URLSession(configuration: quiet(PhoneCall.firstStepWithin), delegate: Straight(), delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }
    do {
      let (data, response) = try await session.data(for: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      if status == 200 || status == 202 { return nil }
      return PhoneStream.fault(status: status, isStream: false, body: data) ?? .failed
    } catch {
      return PhoneFault(network: (error as NSError).code)
    }
  }

  /// Fetches Sotto's Claude sessions from the Mac. Called only while the sessions list is open.
  static func sessions(from hub: URL) async -> Result<[RemoteSessionRow], PhoneFault> {
    let url = hub.appendingPathComponent("api/sotto/sessions")
    let session = URLSession(configuration: quiet(15), delegate: Straight(), delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }
    do {
      let (data, response) = try await session.data(from: url)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      guard status == 200 else {
        return .failure(PhoneStream.fault(status: status, isStream: false, body: data) ?? .failed)
      }
      guard data.count <= RemoteProtocol.lineBytes,
        let rows = RemoteSessions.decode(from: data)
      else { return .failure(.failed) }
      return .success(rows)
    } catch {
      return .failure(PhoneFault(network: (error as NSError).code))
    }
  }

  /// Whether the hub is there, and knows this phone. Nothing of his is sent.
  static func check(_ hub: URL) async -> PhoneFault? {
    let session = URLSession(configuration: quiet(PhoneCall.firstStepWithin), delegate: Straight(), delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }
    do {
      let (health, _) = try await session.data(from: hub.appendingPathComponent("api/health"))
      guard let fields = try? JSONSerialization.jsonObject(with: health) as? [String: Any], fields["ok"] as? Bool == true else { return .wrongAddress }
      let (_, me) = try await session.data(from: hub.appendingPathComponent("api/me"))
      return (me as? HTTPURLResponse)?.statusCode == 200 ? nil : .notKnown
    } catch {
      return PhoneFault(network: (error as NSError).code)
    }
  }

  private static func postJSON(_ url: URL, body: Data, accept: String? = nil) -> URLRequest {
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if let accept { request.setValue(accept, forHTTPHeaderField: "Accept") }
    return request
  }

  private static func quiet(_ seconds: TimeInterval) -> URLSessionConfiguration {
    let quiet = URLSessionConfiguration.ephemeral
    quiet.timeoutIntervalForRequest = seconds
    quiet.waitsForConnectivity = false
    quiet.httpShouldSetCookies = false
    quiet.urlCache = nil
    return quiet
  }

  private func say(_ heard: [PhoneHeard]) {
    for one in heard {
      hear?(one)
      if one.isLast { close() }
    }
  }

  // MARK: URLSession

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    if status != 200 || response.mimeType != "text/event-stream" { refused = (status, Data()) }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard let body = refused?.body else { return say(stream.feed(data)) }
    refused?.body = body + data.prefix(RemoteProtocol.lineBytes - body.count)
    if body.count + data.count > RemoteProtocol.lineBytes { answered() }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    if refused != nil { return answered() }
    say(error.map { [.fault(PhoneFault(network: ($0 as NSError).code))] } ?? stream.closed())
  }

  private func answered() {
    guard let refused, let fault = PhoneStream.fault(status: refused.status, isStream: false, body: refused.body) else { return }
    say([.fault(fault)])
  }

  /// A take goes to the address he set and is not passed on to another.
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }

  private final class Straight: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
      completionHandler(nil)
    }
  }
}
