// swift-tools-version: 6.0
// Sotto: one key, any app (ADR 0083). The speech model runs inside the app through FluidAudio,
// pinned to an exact release so a take is read by the same code every time.
import PackageDescription

let package = Package(
  name: "Sotto",
  platforms: [.macOS(.v14)],
  dependencies: [
    .package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.18.8")
  ],
  targets: [
    .target(name: "SottoCore", swiftSettings: [.swiftLanguageMode(.v5)]),
    .executableTarget(
      name: "Sotto",
      dependencies: ["SottoCore", .product(name: "FluidAudio", package: "FluidAudio")],
      swiftSettings: [.swiftLanguageMode(.v5)]
    ),
    .testTarget(name: "SottoCoreTests", dependencies: ["SottoCore"], resources: [.copy("Fixtures")], swiftSettings: [.swiftLanguageMode(.v5)])
  ]
)
