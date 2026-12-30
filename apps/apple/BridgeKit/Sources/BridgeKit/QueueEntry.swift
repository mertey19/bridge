import Foundation
import Darwin

public enum DeliveryFailure: String, Error {
    case declined = "denied", cancelled, busy, wrongTarget, changed
    case permission = "DENIED", space = "SPACE", tooLarge = "TOO_LARGE"
    case conflict = "CONFLICT", identity = "IDENTITY", invalid = "INVALID"
    case clipboardPermission, integrity = "INTEGRITY", offline = "OFFLINE"

    public var explanation: String {
        switch self {
        case .declined: return String(localized:"Declined")
        case .cancelled: return String(localized:"Cancelled")
        case .busy: return String(localized:"This file is being sent in another window.")
        case .wrongTarget: return String(localized:"Choose the original destination for this queued file.")
        case .changed, .integrity: return String(localized:"The file has changed. Select the original file again.")
        case .permission: return String(localized:"Check Devices → Permissions on the receiving device.")
        case .clipboardPermission: return String(localized:"On Windows, turn on Devices → Permissions → Clipboard.")
        case .space: return String(localized:"The receiving device is low on storage.")
        case .tooLarge: return String(localized:"Size limit exceeded. Choose a smaller file.")
        case .identity: return String(localized:"Device identity mismatch. Verify the destination.")
        case .conflict: return String(localized:"The transfer changed. Refresh its status.")
        case .invalid: return String(localized:"Invalid file format or response.")
        case .offline: return String(localized:"Check the connection and resume.")
        }
    }
}

public struct QueueEntry: Codable {
    public var id: String
    public var pin: String?
    public var sha: String?
    public var decision: DeliveryFailure? { result.flatMap(DeliveryFailure.init(rawValue:)) }
    public var result: String?
    public var history: [String:String] = [:]
    public var filename: String?
    public var kind: String

    public static func read(_ file: URL) throws -> QueueEntry {
        let directory = file.deletingLastPathComponent()
        let meta = directory.appending(path:".bridge-job")
        let parts = directory.lastPathComponent.components(separatedBy:"_")
        guard parts.count == 2, UUID(uuidString:parts[0]) != nil,
              ["file","clipboard","link"].contains(parts[1]),
              FileManager.default.fileExists(atPath:directory.appending(path:".ready").path),
              !file.lastPathComponent.hasPrefix(".") else { throw DeliveryFailure.invalid }
        guard FileManager.default.fileExists(atPath:meta.path) else {
            return QueueEntry(id:parts[0], filename:file.lastPathComponent, kind:parts[1])
        }
        let job = try JSONDecoder().decode(Self.self,from:Data(contentsOf:meta))
        guard job.filename == file.lastPathComponent, job.kind == parts[1],
              UUID(uuidString:job.id) != nil else {throw DeliveryFailure.invalid}
        return job
    }

    public func write(_ file:URL) throws {
        try JSONEncoder().encode(self).write(to:file.deletingLastPathComponent().appending(path:".bridge-job"),
                                            options:[.atomic,.completeFileProtection])
    }
    public mutating func prepare(target:String, checksum:String, again:Bool) throws {
        if let pin, pin != target {throw DeliveryFailure.wrongTarget}
        if let sha, sha != checksum {throw DeliveryFailure.changed}
        guard result != "done" else {throw DeliveryFailure.conflict}
        if let decision {
            guard again && (decision == .declined || decision == .cancelled) else {throw decision}
            history[id] = decision.rawValue
            id = UUID().uuidString.lowercased()
            result = nil
        }
        pin = target
        sha = checksum
    }
    public mutating func record(_ response:[String:Any]) throws {
        guard let status = response["status"] as? String else {throw DeliveryFailure.invalid}
        switch status {
        case "cancelled","denied":
            result = status
        case "done":
            guard let sha, response["sha"] as? String == sha else {throw DeliveryFailure.integrity}
            result = "done"
        default: throw DeliveryFailure.offline
        }
    }
}

// The OS releases the lock if the share extension is suspended and later terminated.
public final class QueueLease {
    private let descriptor:Int32
    public init(_ file:URL) throws {
        let lock=file.deletingLastPathComponent().appending(path:".bridge-lock")
        let lockDescriptor=open(lock.path,O_RDWR | O_CREAT | O_NOFOLLOW,0o600)
        guard lockDescriptor >= 0 else {throw DeliveryFailure.invalid}
        guard flock(lockDescriptor,LOCK_EX | LOCK_NB)==0 else {
            close(lockDescriptor)
            throw DeliveryFailure.busy
        }
        descriptor=lockDescriptor
    }
    deinit {close(descriptor)}
}

extension Client {
    public func deliver(_ file:URL, again:Bool=false, cancelOnStop:Bool=false,
                        progress:@escaping (Double)->Void) async throws {
        try await OutgoingTransfer(pin:target.pin, exchange:command).deliver(file, again:again,
            cancelOnStop:cancelOnStop, progress:progress)
    }
}
