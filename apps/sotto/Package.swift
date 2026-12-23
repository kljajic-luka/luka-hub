// swift-tools-version: 6.0
// Sotto: one key, any app (ADR 0083). The speech model runs inside the app through FluidAudio,
// pinned to an exact release so a take is read by the same code every time.
import PackageDescription

let package = Package(
  name: "Sotto",
  // The iPhone app compiles the same rules (ADR 0086). Its deployment target is that of apps/ios.
  platforms: [.macOS(.v14), .iOS("26.2")],
  products: [
    .library(name: "SottoCore", targets: ["SottoCore"]),
    .library(name: "SottoModels", targets: ["SottoModels"]),
  ],
  dependencies: [
    .package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.18.8")
  ],
  targets: [
    .target(name: "SottoCore", swiftSettings: [.swiftLanguageMode(.v5)]),
    // What the Mac app and the iPhone app both need from Apple's frameworks: the speech model and
    // the built-in language model. The rules stay in SottoCore, which imports only Foundation.
    .target(
      name: "SottoModels",
      dependencies: ["SottoCore", .product(name: "FluidAudio", package: "FluidAudio")],
      swiftSettings: [.swiftLanguageMode(.v5)]
    ),
    .executableTarget(
      name: "Sotto",
      dependencies: ["SottoCore", "SottoModels", .product(name: "FluidAudio", package: "FluidAudio")],
      swiftSettings: [.swiftLanguageMode(.v5)]
    ),
    .testTarget(name: "SottoCoreTests", dependencies: ["SottoCore"], resources: [.copy("Fixtures")], swiftSettings: [.swiftLanguageMode(.v5)])
  ]
)
