// swift-tools-version: 5.9
import PackageDescription
let package = Package(
    name: "BridgeKit", platforms: [.iOS(.v17)],
    products: [.library(name: "BridgeKit", targets: ["BridgeKit"])],
    dependencies: [
        .package(url: "https://github.com/apple/swift-certificates.git", from: "1.6.0"),
        .package(url: "https://github.com/apple/swift-asn1.git", from: "1.3.0"),
        .package(url: "https://github.com/apple/swift-crypto.git", from: "3.8.0")
    ],
    targets: [.target(name:"BridgeKit", dependencies:[
        .product(name:"X509", package:"swift-certificates"),
        .product(name:"SwiftASN1", package:"swift-asn1"),
        .product(name:"Crypto", package:"swift-crypto")
    ])])
