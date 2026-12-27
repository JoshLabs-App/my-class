// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "TingdaoPackStore",
    platforms: [
        .iOS(.v17),
        .macOS(.v13),
    ],
    products: [
        .library(
            name: "TingdaoPackStore",
            targets: ["TingdaoPackStore"]
        ),
    ],
    targets: [
        .target(
            name: "TingdaoPackStore",
            path: "Sources/TingdaoPackStore"
        ),
        .testTarget(
            name: "TingdaoPackStoreTests",
            dependencies: ["TingdaoPackStore"],
            path: "Tests/TingdaoPackStoreTests"
        ),
    ]
)
