import Foundation
import CryptoKit

public enum BridgePath {
    public static func validate(_ path: String, single: Bool = false) throws {
        let parts = path.components(separatedBy: "/")
        guard path.utf8.count <= 512, parts.count <= (single ? 1 : 16) else { throw BridgeError.invalid }
        for name in parts {
            guard !name.isEmpty, name.utf8.count <= 200, !name.hasSuffix("."), !name.hasSuffix(" "),
                  !name.lowercased().hasPrefix(".bridge"),
                  name.utf8.elementsEqual(name.precomposedStringWithCanonicalMapping.utf8),
                  name.range(of: #"[\\:*?"<>|\x00-\x1f\x7f\x{202a}-\x{202e}\x{2066}-\x{2069}]"#, options: .regularExpression) == nil,
                  name.range(of: #"^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³]) *(\.|$)"#, options: [.caseInsensitive,.regularExpression]) == nil
            else { throw BridgeError.invalid }
        }
    }
}

public struct FolderEntry: Codable, Equatable, Identifiable {
    public let name: String
    public let size: Int
    public let sha: String
    public var id: String { name }
    public init(name:String,size:Int,sha:String) { self.name=name; self.size=size; self.sha=sha }
}

public struct FolderSnapshot: Codable, Equatable {
    public let share: String
    public let canPropose: Bool?
    public let files: [FolderEntry]
    public let count: Int?
    public let complete: Bool?
    public let digest: String?
    public func validate() throws {
        guard UUID(uuidString:share) != nil, files.count <= 256 else { throw BridgeError.invalid }
        var keys = Set<String>()
        for entry in files {
            try BridgePath.validate(entry.name)
            guard keys.insert(entry.name.uppercased()).inserted,
                  (0...17179869184).contains(entry.size),
                  entry.sha.range(of:"^[a-f0-9]{64}$", options:.regularExpression) != nil
            else { throw BridgeError.invalid }
        }
        if count != nil || complete != nil || digest != nil || canPropose == true {
            guard complete == true, count == files.count else { throw DeliveryFailure.integrity }
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.withoutEscapingSlashes]
            let rows = try files.map { entry -> String in
                let name = String(decoding: try encoder.encode(entry.name), as: UTF8.self)
                return "{\"name\":\(name),\"size\":\(entry.size),\"sha\":\"\(entry.sha)\"}"
            }
            let bytes = Data(("[" + rows.joined(separator: ",") + "]").utf8)
            guard digest == hex(SHA256.hash(data: bytes)) else { throw DeliveryFailure.integrity }
        }
    }
}

extension Client {
    public func folderSnapshot() async throws -> FolderSnapshot {
        let result = try await command("manifest")
        let snapshot = try JSONDecoder().decode(FolderSnapshot.self, from: JSONSerialization.data(withJSONObject:result))
        try snapshot.validate()
        return snapshot
    }

    public static func checksum(_ source: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: source)
        defer { try? handle.close() }
        var hash = SHA256()
        while let data = try handle.read(upToCount:262144), !data.isEmpty {
            try Task.checkCancellation()
            hash.update(data:data)
        }
        return hex(hash.finalize())
    }

    // The caller removes the verified staging file after importing it.
    public func downloadEntry(_ entry: FolderEntry, in snapshot: FolderSnapshot) async throws -> URL {
        try snapshot.validate()
        guard snapshot.files.contains(entry) else { throw BridgeError.denied }
        let stagedFile = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data().write(to:stagedFile, options:[.withoutOverwriting,.completeFileProtection])
        do {
            let writer = try FileHandle(forWritingTo:stagedFile)
            defer { try? writer.close() }
            var offset = 0
            while offset < entry.size {
                try Task.checkCancellation()
                let chunk = try await post("block",["name":entry.name,"offset":offset,"share":snapshot.share])
                guard chunk.count == min(262144,entry.size-offset) else { throw BridgeError.interrupted }
                try writer.write(contentsOf:chunk)
                offset += chunk.count
            }
            try writer.synchronize()
            guard try Self.checksum(stagedFile) == entry.sha else { throw BridgeError.invalid }
            return stagedFile
        } catch {
            try? FileManager.default.removeItem(at:stagedFile)
            throw error
        }
    }
}
