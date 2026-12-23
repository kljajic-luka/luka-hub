import XCTest

@testable import SottoCore

final class TriggerKeyTests: XCTestCase {
  // Flags as macOS reports them: the kind of modifier, and the side it is on.
  private let leftControl: UInt64 = 0x4_0001, rightControl: UInt64 = 0x4_2000
  private let leftOption: UInt64 = 0x8_0020, rightOption: UInt64 = 0x8_0040
  private let leftCommand: UInt64 = 0x10_0008, rightCommand: UInt64 = 0x10_0010
  private let shift: UInt64 = 0x2_0002

  func testEachKeyKnowsItselfFromItsTwin() {
    let own: [(TriggerKey, UInt64, UInt64)] = [(.leftControl, leftControl, rightControl), (.rightOption, rightOption, leftOption), (.rightCommand, rightCommand, leftCommand)]
    for (key, down, twin) in own {
      XCTAssertTrue(key.isDown(flags: down), key.label)
      XCTAssertFalse(key.isDown(flags: twin), key.label)
      XCTAssertFalse(key.isDown(flags: 0), key.label)
      XCTAssertFalse(key.othersHeld(flags: down), key.label)
      XCTAssertTrue(key.othersHeld(flags: down | twin), key.label)
    }
  }

  func testAnyOtherModifierMakesItAShortcutAndShiftDoesNot() {
    for key in TriggerKey.allCases {
      let own = [TriggerKey.leftControl: leftControl, .rightOption: rightOption, .rightCommand: rightCommand][key]!
      for other in [leftControl, rightControl, leftOption, rightOption, leftCommand, rightCommand] where other != own {
        XCTAssertTrue(key.othersHeld(flags: own | other), key.label)
      }
      XCTAssertFalse(key.othersHeld(flags: own | shift), key.label)
      // A key made by software may carry only the kind, without a side.
      let kinds: [TriggerKey: UInt64] = [.leftControl: 0x10_0000, .rightOption: 0x4_0000, .rightCommand: 0x8_0000]
      XCTAssertTrue(key.othersHeld(flags: own | kinds[key]!), key.label)
    }
  }

  func testTheKeysAreDifferentAndTheFirstIsTheStandard() {
    XCTAssertEqual(Set(TriggerKey.allCases.map(\.keyCode)).count, 3)
    XCTAssertEqual(Set(TriggerKey.allCases.map(\.symbol)).count, 3)
    XCTAssertEqual(TriggerKey.standard, .leftControl)
  }

  func testTheModelListStartsWithTheDefault() {
    XCTAssertEqual(EngineModels.choices.first?.id, EngineSettings.defaultModel)
    XCTAssertEqual(EngineModels.name(of: "claude-something-else"), "claude-something-else")
    for choice in EngineModels.choices {
      guard case .success = EngineSettings(configFolder: "/tmp/x", model: choice.id).checked() else { return XCTFail(choice.id) }
    }
  }
}
