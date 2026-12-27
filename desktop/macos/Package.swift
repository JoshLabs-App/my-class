// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "TingdaoMac",
    platforms: [.macOS(.v13)],
    dependencies: [
        .package(path: "../../ios/TingdaoPackStore"),
    ],
    targets: [
        .executableTarget(
            name: "TingdaoMac",
            dependencies: [
                .product(name: "TingdaoPackStore", package: "TingdaoPackStore"),
            ],
            path: "Sources/TingdaoMac"
        ),
    ]
)
