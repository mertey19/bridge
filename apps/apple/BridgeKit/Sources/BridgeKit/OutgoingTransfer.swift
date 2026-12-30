import Foundation
import Crypto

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
            let token = job.id
            let response = try await Task.detached {
                try await self.exchange("cancel/" + token, [:], nil)
            }.value
            guard response["id"] as? String == token else {throw DeliveryFailure.invalid}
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

    func send(_ file:URL,kind:String,id:String,expected:String?=nil,folder:String?=nil,relative:String?=nil,progress:@escaping (Double)->Void) async throws {
        let reader = try FileHandle(forReadingFrom:file)
        defer {try? reader.close()}
        var hash = SHA256()
        while let chunk = try reader.read(upToCount:262144), !chunk.isEmpty { hash.update(data:chunk) }
        let size = Int(try reader.offset())
        let sum = hex(hash.finalize())
        if let expected, sum != expected {throw DeliveryFailure.changed}
        guard size<=17179869184, kind != "clipboard" || size<=20971520 else {throw DeliveryFailure.tooLarge}
        var message:[String:Any] = ["id":id,"name":file.lastPathComponent,"size":size,"sha":sum,"kind":kind]
        var route="offer"
        if let folder, let relative {
            try BridgePath.validate(relative)
            route="folderOffer"
            message["share"]=folder
            message["relative"]=relative
        }
        var response = try await exchange(route, message, nil)
        let deadline = ContinuousClock.now.advanced(by:.seconds(120))
        while ["paused","pending","verifying"].contains(response["status"] as? String ?? ""){
            guard ContinuousClock.now < deadline else {throw DeliveryFailure.offline}
            try await Task.sleep(for:.seconds(1))
            response = try await exchange(route, message, nil)
        }
        guard response["id"] as? String == id else { throw DeliveryFailure.invalid }
        let batch = response["batch"] as? Int == 4194304 ? 4194304 : 262144
        while response["status"] as? String == "receiving" {
            try Task.checkCancellation()
            guard response["sha"] as? String == sum, let at = response["offset"] as? Int, at>=0, at<=size else { throw BridgeError.invalid }
            try reader.seek(toOffset:UInt64(at))
            let bytes = try reader.read(upToCount:min(size-at,batch)) ?? Data()
            guard bytes.count == min(size-at,batch) else {throw BridgeError.interrupted}
            response = try await exchange("chunk/\(id)/\(at)",[:],bytes)
            guard response["id"] as? String == id else { throw DeliveryFailure.invalid }
            if response["status"] as? String == "receiving" {
                guard !bytes.isEmpty, response["sha"] as? String == sum, response["offset"] as? Int == at+bytes.count else {throw DeliveryFailure.invalid}
            }
            progress(Double(at+bytes.count)/Double(max(1,size)))
        }
        if response["status"] as? String == "denied" {throw DeliveryFailure.declined}
        if response["status"] as? String == "cancelled" {throw DeliveryFailure.cancelled}
        guard response["status"] as? String == "done",response["sha"] as? String == sum,response["offset"] as? Int == size else {throw BridgeError.interrupted}
    }
}
