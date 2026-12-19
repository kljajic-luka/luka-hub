import XCTest
@testable import Luka_Hub

/// iPhone audit S22: the unreachable screen says one sentence of ours, never the system's.
final class HubLoadFailureTests: XCTestCase {
  private func urlError(_ code: Int) -> NSError {
    NSError(domain: NSURLErrorDomain, code: code, userInfo: [NSLocalizedDescriptionKey: "Could not connect to the server."])
  }

  func testNeverShowsTheSystemSentence() {
    for code in [NSURLErrorCannotConnectToHost, NSURLErrorNotConnectedToInternet, NSURLErrorTimedOut,
                 NSURLErrorNetworkConnectionLost, NSURLErrorCannotFindHost, NSURLErrorBadURL,
                 NSURLErrorAppTransportSecurityRequiresSecureConnection, NSURLErrorUnknown] {
      let error = urlError(code)
      let failure = HubLoadFailure(error: error)
      XCTAssertFalse(failure.display.contains(error.localizedDescription), "code \(code)")
      XCTAssertFalse(failure.message.isEmpty)
      XCTAssertEqual(failure.code, "Error \(code)".replacingOccurrences(of: "-", with: "−"))
    }
  }

  func testOneSentencePerKindOfFailure() {
    XCTAssertEqual(HubLoadFailure(error: urlError(NSURLErrorCannotConnectToHost)).message, "Your Mac isn't answering.")
    XCTAssertEqual(HubLoadFailure(error: urlError(NSURLErrorNotConnectedToInternet)).message, "This iPhone is offline.")
    XCTAssertEqual(HubLoadFailure(error: urlError(NSURLErrorTimedOut)).message, "Your Mac did not answer in time.")
    XCTAssertEqual(HubLoadFailure(httpStatus: 503).message, "Your Mac answers, but Luka Hub on it isn't running.")
    XCTAssertEqual(HubLoadFailure(httpStatus: 403).code, "HTTP 403")
    let blockedPort = NSError(domain: "WebKitErrorDomain", code: 103, userInfo: [NSLocalizedDescriptionKey: "Not allowed to use restricted network port"])
    XCTAssertEqual(HubLoadFailure(error: blockedPort).message, "The hub address isn't valid. Check it in Settings.")
    XCTAssertFalse(HubLoadFailure(error: blockedPort).display.contains("restricted"))
    let other = NSError(domain: "WebKitErrorDomain", code: 102, userInfo: [NSLocalizedDescriptionKey: "Frame load interrupted"])
    XCTAssertEqual(HubLoadFailure(error: other).message, "Something went wrong while loading the hub.")
  }

  func testStoredValueSplitsBackIntoSentenceAndCode() {
    let failure = HubLoadFailure(error: urlError(NSURLErrorCannotConnectToHost))
    let parts = HubLoadFailure.parts(of: failure.display)
    XCTAssertEqual(parts.message, "Your Mac isn't answering.")
    XCTAssertEqual(parts.code, "Error −1004")
    XCTAssertEqual(HubLoadFailure.parts(of: "An older single line").code, nil)
  }
}
