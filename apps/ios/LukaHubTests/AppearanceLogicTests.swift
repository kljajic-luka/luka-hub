import UIKit
import XCTest
@testable import Luka_Hub

/// iPhone audit session 17: the page's text size bridge (ADR 0075 F68), the message field's
/// room at large sizes, and the one-frame appearance change (ADR 0073 F70 A).
final class AppearanceLogicTests: XCTestCase {
  /// The page reads `window.__lukaNativeType` at load and gets every change through its setter;
  /// an older page has no setter and is left alone.
  func testTypeSourceCarriesTheCategory() {
    let source = AppBridge.typeSource(.accessibilityExtraExtraExtraLarge)
    XCTAssertEqual(source, "window.__lukaNativeType={\"category\":\"UICTContentSizeCategoryAccessibilityXXXL\"};window.__lukaSetNativeType&&window.__lukaSetNativeType(window.__lukaNativeType);")
    XCTAssertTrue(AppBridge.typeSource(.large).contains("\"UICTContentSizeCategoryL\""))
  }

  /// Six lines at the default size, as before; at the largest sizes more than two lines, but
  /// never more than about a third of the screen, so the keyboard and the thread keep their room.
  func testFieldRoomGrowsWithTheTextSize() {
    XCTAssertEqual(ComposerLogic.fieldMaxHeight(lineHeight: 20.3, screenHeight: 844), 156)
    XCTAssertEqual(ComposerLogic.fieldMaxHeight(lineHeight: 15, screenHeight: 844), 156, "smaller text keeps the old limit")
    let ax5 = ComposerLogic.fieldMaxHeight(lineHeight: 63.5, screenHeight: 844)
    XCTAssertGreaterThan(ax5, 22 + 63.5 * 4, "at least four lines at the largest size")
    XCTAssertLessThanOrEqual(ax5, 844 * 0.36)
    // Landscape: the screen is short, the old limit stays.
    XCTAssertEqual(ComposerLogic.fieldMaxHeight(lineHeight: 63.5, screenHeight: 390), 156)
  }

  /// A saved theme wins; otherwise the system's. The app always pins one, so a system change
  /// reaches it only through `Appearance` (no system cross-fade through a blank frame).
  func testResolvedStyle() {
    XCTAssertEqual(Appearance.resolve(saved: "dark", system: .light), .dark)
    XCTAssertEqual(Appearance.resolve(saved: "light", system: .dark), .light)
    XCTAssertEqual(Appearance.resolve(saved: "system", system: .dark), .dark)
    XCTAssertEqual(Appearance.resolve(saved: nil, system: .light), .light)
    XCTAssertEqual(Appearance.resolve(saved: nil, system: .unspecified), .dark, "dark is the reference look")
  }

  /// The picture over the change comes off when the page says it painted the new theme, or after
  /// a short limit when it never says so (an older page), and never twice.
  @MainActor
  func testCoverLeavesOnPaintOrTimeout() {
    // A window of its own in the test host's scene, on screen so it can be pictured.
    guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
      return XCTFail("no window scene in the test host")
    }
    let window = UIWindow(windowScene: scene)
    window.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
    window.rootViewController = UIViewController()
    window.rootViewController?.view.backgroundColor = .systemBackground
    window.overrideUserInterfaceStyle = .light
    window.isHidden = false
    defer { window.isHidden = true }
    RunLoop.current.run(until: Date().addingTimeInterval(0.2))
    let appearance = Appearance(coverLimit: 0.2)
    appearance.attach(window, system: .light)
    appearance.saved = "dark"
    XCTAssertEqual(window.overrideUserInterfaceStyle, .dark)
    XCTAssertTrue(appearance.covering, "a cover while the page draws the new theme")
    appearance.pagePainted()
    XCTAssertFalse(appearance.covering)
    appearance.saved = "light"
    XCTAssertTrue(appearance.covering)
    let gone = expectation(description: "the cover leaves by itself")
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
      XCTAssertFalse(appearance.covering)
      gone.fulfill()
    }
    wait(for: [gone], timeout: 2)
    // The same style again changes nothing and puts up no cover.
    appearance.saved = "light"
    XCTAssertFalse(appearance.covering)
    XCTAssertEqual(appearance.changes, 2)
  }

  /// Only an iPhone sends the page its text size; an iPad keeps the page's sizes for now (as the
  /// Mac does), and so does an app with `webType` set.
  func testOnlyThePhoneSendsTheTextSize() {
    XCTAssertTrue(AppBridge.sendsTextSize(idiom: .phone, optedOut: false))
    XCTAssertFalse(AppBridge.sendsTextSize(idiom: .pad, optedOut: false))
    XCTAssertFalse(AppBridge.sendsTextSize(idiom: .mac, optedOut: false))
    XCTAssertFalse(AppBridge.sendsTextSize(idiom: .phone, optedOut: true))
  }

  /// A system change while the app is away waits for nothing: it lands the moment the app is
  /// back. While the app is in front it still waits out iOS's own cross-fade.
  @MainActor
  func testChangeWhileAwayLandsOnReturn() {
    guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
      return XCTFail("no window scene in the test host")
    }
    let window = UIWindow(windowScene: scene)
    window.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
    window.rootViewController = UIViewController()
    window.isHidden = false
    defer { window.isHidden = true }
    var active = false
    let appearance = Appearance(coverLimit: 0.1, isActive: { active })
    appearance.attach(window, system: .light)
    XCTAssertEqual(window.overrideUserInterfaceStyle, .light)
    appearance.systemChanged(.dark)
    RunLoop.current.run(until: Date().addingTimeInterval(appearance.systemDelay + 0.2))
    XCTAssertEqual(window.overrideUserInterfaceStyle, .light, "nothing flips while the app is away")
    active = true
    appearance.sceneBecameActive()
    XCTAssertEqual(window.overrideUserInterfaceStyle, .dark, "the flip lands at once on return")
    appearance.sceneBecameActive()
    XCTAssertEqual(appearance.changes, 1, "and only once")
    // In front, the change waits for the system's fade.
    appearance.systemChanged(.light)
    XCTAssertEqual(window.overrideUserInterfaceStyle, .dark)
    RunLoop.current.run(until: Date().addingTimeInterval(appearance.systemDelay + 0.2))
    XCTAssertEqual(window.overrideUserInterfaceStyle, .light)
  }
}
