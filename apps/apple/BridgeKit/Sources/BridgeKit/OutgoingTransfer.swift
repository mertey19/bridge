import Foundation
import CryptoKit

struct OutgoingTransfer {
    typealias Exchange = (String, [String:Any], Data?) async throws -> [String:Any]
    let pin: String
    let exchange: Exchange

    func deliver(_ file:URL, again:Bool=false, cancelOnStop:Bool=false,
                        progress:@escaping (Double)->Void) async throws {
        let lease=try QueueLease(file)
        defer {withExtendedLifetime(lease) {}}
        var job=try QueueEntry.read(file)
        let hash=try Client.checksum(file)
        try job.prepare(target:pin,checksum:hash,again:again)
        try job.write(file)
        do {
            try await send(file,kind:job.kind,id:job.id,expected:hash,progress:progress)
        } catch {
            if let decision=error as? DeliveryFailure, decision == .cancelled || decision == .declined {
                job.result=decision.rawValue
                try job.write(file)
                throw decision
            }
            guard cancelOnStop && Task.isCancelled else {throw error}
            let transferId = job.id
            let response = try await Task.detached {
                try await self.exchange("cancel/" + transferId, [:], nil)
            }.value
            guard response["id"] as? String == transferId else {throw DeliveryFailure.invalid}
            if response["status"] as? String == "done" {
                let length = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize
                guard let length, response["offset"] as? Int == length else {throw DeliveryFailure.integrity}
            }
            try job.record(response)
            try job.write(file)
            if let decision=job.decision {throw decision}
        }
        job.result="done"
        try job.write(file)
    }

    func send(
        _ file: URL,
        kind: String,
        id transferId: String,
        expected expectedChecksum: String? = nil,
        folder shareId: String? = nil,
        relative relativePath: String? = nil,
        progress: @escaping (Double) -> Void
    ) async throws {
        let reader = try FileHandle(forReadingFrom: file)
        defer { try? reader.close() }

        let defaultChunkSize = 262_144
        let batchSize = 4_194_304
        var hasher = SHA256()
        while let chunk = try reader.read(upToCount: defaultChunkSize), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        let fileSize = Int(try reader.offset())
        let checksum = hex(hasher.finalize())
        if let expectedChecksum, checksum != expectedChecksum { throw DeliveryFailure.changed }
        guard fileSize <= 17_179_869_184,
              kind != "clipboard" || fileSize <= 20_971_520 else { throw DeliveryFailure.tooLarge }

        var offer: [String: Any] = [
            "id": transferId, "name": file.lastPathComponent,
            "size": fileSize, "sha": checksum, "kind": kind
        ]
        var route = "offer"
        if let shareId, let relativePath {
            try BridgePath.validate(relativePath)
            route = "folderOffer"
            offer["share"] = shareId
            offer["relative"] = relativePath
        }

        var response = try await exchange(route, offer, nil)
        let deadline = ContinuousClock.now.advanced(by: .seconds(120))
        while ["paused", "pending", "verifying"].contains(response["status"] as? String ?? "") {
            guard ContinuousClock.now < deadline else { throw DeliveryFailure.offline }
            try await Task.sleep(for: .seconds(1))
            response = try await exchange(route, offer, nil)
        }
        guard response["id"] as? String == transferId else { throw DeliveryFailure.invalid }

        let chunkSize = response["batch"] as? Int == batchSize ? batchSize : defaultChunkSize
        while response["status"] as? String == "receiving" {
            try Task.checkCancellation()
            guard response["sha"] as? String == checksum,
                  let offset = response["offset"] as? Int,
                  offset >= 0, offset <= fileSize else { throw BridgeError.invalid }

            try reader.seek(toOffset: UInt64(offset))
            let requestedBytes = min(fileSize - offset, chunkSize)
            let chunk = try reader.read(upToCount: requestedBytes) ?? Data()
            guard chunk.count == requestedBytes else { throw BridgeError.interrupted }

            response = try await exchange("chunk/\(transferId)/\(offset)", [:], chunk)
            guard response["id"] as? String == transferId else { throw DeliveryFailure.invalid }
            let nextOffset = offset + chunk.count
            if response["status"] as? String == "receiving" {
                guard !chunk.isEmpty,
                      response["sha"] as? String == checksum,
                      response["offset"] as? Int == nextOffset else { throw DeliveryFailure.invalid }
            }
            progress(Double(nextOffset) / Double(max(1, fileSize)))
        }
        if response["status"] as? String == "denied" { throw DeliveryFailure.declined }
        if response["status"] as? String == "cancelled" { throw DeliveryFailure.cancelled }
        guard response["status"] as? String == "done",
              response["sha"] as? String == checksum,
              response["offset"] as? Int == fileSize else { throw BridgeError.interrupted }
    }
}
