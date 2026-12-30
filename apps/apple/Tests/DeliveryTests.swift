import XCTest
@testable import BridgeKit
import UIKit

final class DeliveryTests: XCTestCase {
    private func payload() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString.lowercased() + "_file")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        addTeardownBlock { try FileManager.default.removeItem(at: folder) }
        try Data().write(to: folder.appending(path: ".ready"))
        let file = folder.appending(path: "ders.txt")
        try Data(repeating: 65, count: 262145).write(to: file)
        return file
    }

    func testOfferIdentityAfterRejectionAndCancellation() async throws {
        for status in ["denied", "cancelled"] {
            let file = try payload()
            let hash = try Client.checksum(file)
            var requests = [String]()
            let delivery = OutgoingTransfer(pin: "A") { route, object, _ in
                XCTAssertEqual(route, "offer")
                requests.append(try XCTUnwrap(object["id"] as? String))
                return ["id": requests.last!, "status": requests.count == 1 ? status : "done", "sha": hash, "offset": 262145]
            }
            for _ in 0..<2 {
                do { try await delivery.deliver(file) { _ in }; XCTFail("Expected a terminal decision") }
                catch { XCTAssertEqual((error as? DeliveryFailure)?.rawValue, status) }
            }
            XCTAssertEqual(requests.count, 1)
            try await delivery.deliver(file, again: true) { _ in }
            XCTAssertEqual(Set(requests).count, 2)
            XCTAssertEqual(try QueueEntry.read(file).history[requests[0]], status)
        }
    }

    func testExtensionTimeoutThenLostFinalReplyUsesSingleJobAndSingleOutput() async throws {
        let file = try payload()
        let hash = try Client.checksum(file)
        var ids = [String]()
        var output = Data()
        var writes = 0
        let exchange: OutgoingTransfer.Exchange = { route, message, bytes in
            if route == "offer" {
                ids.append(try XCTUnwrap(message["id"] as? String))
                XCTAssertThrowsError(try QueueLease(file))
                return ["id": ids.last!, "sha": hash, "status": output.count == 262145 ? "done" : "receiving", "offset": output.count]
            }
            XCTAssertEqual(route, "chunk/\(try XCTUnwrap(ids.last))/\(output.count)")
            output.append(try XCTUnwrap(bytes))
            writes += 1
            throw DeliveryFailure.offline
        }
        for size in [262144, 262145] {
            do { try await OutgoingTransfer(pin:"A", exchange:exchange).deliver(file) { _ in }; XCTFail("Acknowledgement lost") }
            catch { XCTAssertEqual(error as? DeliveryFailure, .offline) }
            XCTAssertEqual(output.count, size)
            XCTAssertNil(try QueueEntry.read(file).result)
        }
        do { try await OutgoingTransfer(pin:"B", exchange:exchange).deliver(file) { _ in }; XCTFail("Unexpected target") }
        catch { XCTAssertEqual(error as? DeliveryFailure, .wrongTarget) }
        try await OutgoingTransfer(pin:"A", exchange:exchange).deliver(file) { _ in }
        XCTAssertEqual(ids.count, 3)
        XCTAssertEqual(Set(ids).count, 1)
        XCTAssertEqual(writes, 2)
        XCTAssertEqual(try Data(contentsOf:file), output)
        XCTAssertEqual(try QueueEntry.read(file).result, "done")
    }

    func testTransparentPNGAndExtensionPixelBudget() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let image = UIGraphicsImageRenderer(size: CGSize(width: 90, height: 180), format: format).image { context in
            UIColor.blue.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 35, height: 50))
        }
        let png = try ClipboardImage.png(image)
        XCTAssertThrowsError(try ClipboardImage.decode(png, limit: 1000, reduce: false))
        XCTAssertThrowsError(try ClipboardImage.decode(Data([0, 1]), limit: 1000, reduce: true))
        let reduced = try ClipboardImage.decode(png, limit: 1000, reduce: true)
        XCTAssertLessThanOrEqual(reduced.size.width * reduced.size.height, 1000)
        XCTAssertGreaterThan(reduced.size.height, reduced.size.width)
        let full = try ClipboardImage.decode(png, limit: 16200, reduce: false)
        XCTAssertNotEqual(full.cgImage?.alphaInfo, CGImageAlphaInfo.none)
    }
}
