import XCTest
import BridgeKit

final class QueueTests: XCTestCase {
    private func legacyPayload() throws -> URL {
        let root=FileManager.default.temporaryDirectory.appending(path:UUID().uuidString.lowercased()+"_file")
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false)
        addTeardownBlock { try FileManager.default.removeItem(at:root) }
        try Data().write(to:root.appending(path:".ready"))
        let file=root.appending(path:"Ders.txt")
        try Data(repeating:42,count:262145).write(to:file)
        return file
    }
    func testTerminalDecisionsNeedExplicitResend() throws {
        for status in ["denied","cancelled"] {
            let file=try legacyPayload()
            var job=try QueueEntry.read(file)
            let original=job.id
            try job.prepare(target:"A",checksum:"hash",again:false)
            try job.record(["status":status])
            try job.write(file)
            job=try QueueEntry.read(file)
            XCTAssertThrowsError(try job.prepare(target:"A",checksum:"hash",again:false))
            try job.prepare(target:"A",checksum:"hash",again:true)
            XCTAssertNotEqual(job.id,original)
            XCTAssertEqual(job.history[original],status)
        }
    }
    func testExtensionHandoffAfterFirstChunkAndLostReceipt() throws {
        let file=try legacyPayload()
        let hash=try Client.checksum(file)
        let token=try QueueEntry.read(file).id
        do {
            let owner=try QueueLease(file)
            defer{withExtendedLifetime(owner){}}
            XCTAssertThrowsError(try QueueLease(file))
            var entry=try QueueEntry.read(file)
            try entry.prepare(target:"A",checksum:hash,again:false)
            try entry.write(file)
        }
        let owner=try QueueLease(file)
        defer{withExtendedLifetime(owner){}}
        var job=try QueueEntry.read(file)
        XCTAssertThrowsError(try job.prepare(target:"B",checksum:hash,again:false))
        XCTAssertThrowsError(try job.prepare(target:"A",checksum:"other",again:false))
        try job.prepare(target:"A",checksum:hash,again:false)
        XCTAssertEqual(job.id,token)
        let reader=try FileHandle(forReadingFrom:file)
        defer{try? reader.close()}
        try reader.seek(toOffset:262144)
        XCTAssertEqual(try reader.readToEnd()?.count,1)
        XCTAssertThrowsError(try job.record(["status":"done","sha":"invalid"]))
        try job.record(["status":"done","sha":hash])
        try job.write(file)
        XCTAssertEqual(try QueueEntry.read(file).result,"done")
    }
    func testUntrustedIncomingNames() {
        for path in [".bridge-job","../x.png","folder/file.png","COM1.txt"] {
            XCTAssertThrowsError(try BridgePath.validate(path,single:true))
        }
    }
    func testAddressChangesNeedSameIdentityAndFreshInvite() throws {
        let pin = String(repeating: "a", count: 64)
        func invite(_ host: String, _ key: String) throws -> String {
            let data = try JSONSerialization.data(withJSONObject: [
                "v": 1, "host": host, "port": 47361, "pin": key, "token": "test-only",
                "expires": 20_000, "name": "Desktop"
            ])
            return String(decoding: data, as: UTF8.self)
        }
        let original = try invite("192.168.1.10", pin)
        let device = try JSONDecoder().decode(Target.self, from: Data(original.utf8))
        let now = Date(timeIntervalSince1970: 10)
        let moved = try invite("192.168.1.11", pin)
        XCTAssertEqual(try device.address(in: moved, now: now).host, "192.168.1.11")
        XCTAssertThrowsError(try device.address(in: moved, now: Date(timeIntervalSince1970: 21)))
        XCTAssertThrowsError(try device.address(in: invite("192.168.1.10", String(repeating:"b",count:64)), now: now))
        XCTAssertThrowsError(try device.address(in: invite("8.8.8.8", pin), now: now))
    }

    func testIncomingSnapshotDistinguishesLegacyEmptyAndTruncatedLists() throws {
        var payload: [String:Any] = ["share": UUID().uuidString, "files": [String]()]
        func validate() throws {
            let data = try JSONSerialization.data(withJSONObject:payload)
            try JSONDecoder().decode(FolderSnapshot.self, from:data).validate()
        }
        try validate()
        payload["canPropose"] = true
        XCTAssertThrowsError(try validate())
        payload["count"] = 0
        payload["complete"] = true
        payload["digest"] = "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945"
        try validate()
        payload["count"] = 1
        XCTAssertThrowsError(try validate())
        payload["count"] = 0
        payload["complete"] = false
        XCTAssertThrowsError(try validate())
    }
}
