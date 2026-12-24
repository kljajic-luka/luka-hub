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
/// and the app for "Try again" and "Check". A plain take does not come here.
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
    var request = URLRequest(url: hub.appendingPathComponent("api/sotto/takes"))
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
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
