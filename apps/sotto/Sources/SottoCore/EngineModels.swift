import Foundation

/// The models the menu offers for directions. Each has passed the golden set on the prompt in
/// the code: `npm run sotto:golden -- --model <id> --accept` writes `ops/sotto/golden-models.json`,
/// and a test fails when this list names a model that is not in it (ADR 0084 decision 7).
/// Not here, on 2026-12-23 with 14 of 15 needed: Haiku 5.5 (11 of 15) and Opus 5.6 (13 of 15).
public struct EngineModelChoice: Equatable, Sendable {
  public let id: String
  public let name: String
}

public enum EngineModels {
  public static let choices = [
    EngineModelChoice(id: "claude-sonnet-5-6", name: "Sonnet 5.6")
  ]

  /// The name to show for a model, also for one set by hand.
  public static func name(of id: String) -> String { choices.first { $0.id == id }?.name ?? id }
}
