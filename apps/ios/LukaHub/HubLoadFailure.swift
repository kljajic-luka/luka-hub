import Foundation

/// The one sentence the unreachable screen says (iPhone audit S22). The system's own description
/// ("Could not connect to the server.") is never shown under ours: it repeated the same news in
/// other words. Only a short code stays, for a bug report.
struct HubLoadFailure: Equatable {
  /// What happened, in our words.
  let message: String
  /// "Error −1004" or "HTTP 503": enough to search for, never a sentence.
  let code: String

  init(message: String, code: String) {
    self.message = message
    self.code = code
  }

  init(error: Error) {
    let ns = error as NSError
    code = "Error \(ns.code)".replacingOccurrences(of: "-", with: "−")
    // WebKit refuses some addresses itself: 101 "can't show this URL", 103 a port browsers block.
    if ns.domain == "WebKitErrorDomain" && [101, 103].contains(ns.code) {
      message = "The hub address isn't valid. Check it in Settings."
      return
    }
    guard ns.domain == NSURLErrorDomain else {
      message = "Something went wrong while loading the hub."
      return
    }
    switch ns.code {
    case NSURLErrorNotConnectedToInternet, NSURLErrorDataNotAllowed, NSURLErrorInternationalRoamingOff:
      message = "This iPhone is offline."
    case NSURLErrorTimedOut:
      message = "Your Mac did not answer in time."
    case NSURLErrorCannotConnectToHost, NSURLErrorNetworkConnectionLost, NSURLErrorCannotFindHost,
         NSURLErrorDNSLookupFailed, NSURLErrorResourceUnavailable:
      message = "Your Mac isn't answering."
    case NSURLErrorBadURL, NSURLErrorUnsupportedURL:
      message = "The hub address isn't valid. Check it in Settings."
    case NSURLErrorAppTransportSecurityRequiresSecureConnection, NSURLErrorSecureConnectionFailed,
         NSURLErrorServerCertificateUntrusted, NSURLErrorServerCertificateHasBadDate,
         NSURLErrorServerCertificateNotYetValid, NSURLErrorServerCertificateHasUnknownRoot:
      message = "The hub's connection isn't secure enough for this app. Check the address in Settings."
    default:
      message = "Your Mac isn't answering."
    }
  }

  init(httpStatus: Int) {
    code = "HTTP \(httpStatus)"
    switch httpStatus {
    case 401, 403:
      message = "The hub refused this iPhone. Check your Tailscale identity or the hub token."
    case 502, 503, 504:
      message = "Your Mac answers, but Luka Hub on it isn't running."
    default:
      message = "The hub answered with an error."
    }
  }

  /// What the screen keeps in `loadError`: our sentence, then the code on its own line.
  var display: String { "\(message)\n\(code)" }

  /// Splits a stored `loadError` back into its sentence and code (an older value has no code).
  static func parts(of stored: String) -> (message: String, code: String?) {
    let lines = stored.split(separator: "\n", maxSplits: 1).map(String.init)
    return (lines.first ?? stored, lines.count > 1 ? lines[1] : nil)
  }
}
