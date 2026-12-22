import XCTest

@testable import SottoCore

final class LandingTests: XCTestCase {
  func testNoFocusOrNoTextFieldMeansNowhereToType() {
    XCTAssertEqual(Landing.plan(for: FocusFacts(hasFocus: false, selectionSettable: false, valueReadable: false, takesText: false)), [])
    XCTAssertEqual(Landing.plan(for: FocusFacts(hasFocus: true, selectionSettable: true, valueReadable: true, takesText: false)), [])
  }

  func testAccessibilityFirstOnlyWhenTheResultCanBeChecked() {
    XCTAssertEqual(Landing.plan(for: FocusFacts(hasFocus: true, selectionSettable: true, valueReadable: true, takesText: true)), [.accessibility, .paste, .typed])
    // An app that takes the call but hides its value could swallow it or not: never risk landing twice.
    XCTAssertEqual(Landing.plan(for: FocusFacts(hasFocus: true, selectionSettable: true, valueReadable: false, takesText: true)), [.paste, .typed])
    XCTAssertEqual(Landing.plan(for: FocusFacts(hasFocus: true, selectionSettable: false, valueReadable: true, takesText: true)), [.paste, .typed])
  }

  func testAnAccessibilityInsertIsCheckedAgainstTheFieldsValue() {
    XCTAssertTrue(Landing.accessibilityInsertTook(before: "Hello", after: "Hello world", inserted: " world"))
    XCTAssertFalse(Landing.accessibilityInsertTook(before: "Hello", after: "Hello", inserted: " world"), "the app said yes and did nothing")
    XCTAssertFalse(Landing.accessibilityInsertTook(before: "Hello", after: "Hello!", inserted: " world"))
  }

  func testCountsCheckAnInsertWithoutReadingALongDocument() {
    XCTAssertEqual(Landing.accessibilityInsertTook(countBefore: 100, countAfter: 112, selected: 0, inserted: 12), true)
    XCTAssertEqual(Landing.accessibilityInsertTook(countBefore: 100, countAfter: 100, selected: 0, inserted: 12), false, "the app said yes and did nothing")
    XCTAssertEqual(Landing.accessibilityInsertTook(countBefore: 100, countAfter: 107, selected: 5, inserted: 12), true)
    XCTAssertNil(Landing.accessibilityInsertTook(countBefore: 100, countAfter: 100, selected: 12, inserted: 12), "counts cannot tell: compare the values")
  }

  func testAPasswordFieldOrAButtonIsNotAPlaceToType() {
    XCTAssertFalse(Landing.takesText(role: "AXTextField", subrole: "AXSecureTextField"))
    XCTAssertFalse(Landing.takesText(role: "AXButton", subrole: nil))
    XCTAssertFalse(Landing.takesText(role: "AXOutline", subrole: nil), "a Finder list")
    XCTAssertTrue(Landing.takesText(role: "AXTextArea", subrole: nil))
    XCTAssertTrue(Landing.takesText(role: "AXTextField", subrole: "AXSearchField"))
    XCTAssertTrue(Landing.takesText(role: "AXWebArea", subrole: nil), "a page whose field Accessibility does not show")
    XCTAssertTrue(Landing.takesText(role: nil, subrole: nil))
  }

  func testTextIsTrimmedAndNeverEndsWithANewline() {
    XCTAssertEqual(Landing.text("  Run the tests.\n", after: nil), "Run the tests.")
    XCTAssertEqual(Landing.text("\n", after: "a"), "")
  }

  func testASpaceGoesInFrontAfterAWordOrSentence() {
    XCTAssertEqual(Landing.text("Then push.", after: "."), " Then push.")
    XCTAssertEqual(Landing.text("and more", after: "d"), " and more")
  }

  func testNoSpaceAtTheStartAfterSpaceOrAfterAnOpeningMark() {
    XCTAssertEqual(Landing.text("Hello", after: nil), "Hello")
    XCTAssertEqual(Landing.text("Hello", after: " "), "Hello")
    XCTAssertEqual(Landing.text("Hello", after: "\n"), "Hello")
    XCTAssertEqual(Landing.text("Hello", after: "("), "Hello")
    XCTAssertEqual(Landing.text("main", after: "/"), "main")
    XCTAssertEqual(Landing.text(", and then", after: "d"), ", and then")
  }

  func testWordCount() {
    XCTAssertEqual(Landing.wordCount("Run the  type check.\nNow"), 5)
    XCTAssertEqual(Landing.wordCount(""), 0)
  }
}
