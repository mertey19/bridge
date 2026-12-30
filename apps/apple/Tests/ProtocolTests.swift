import XCTest
import BridgeKit
final class ProtocolTests:XCTestCase {
    func testOffer() throws {
        let url = try XCTUnwrap(Bundle(for:Self.self).url(forResource:"offer",withExtension:"json"))
        let value = try JSONDecoder().decode(Offer.self,from:Data(contentsOf:url))
        XCTAssertEqual(value.size,0)
        XCTAssertEqual(value.name,"Ölçü 📑.pdf")
        XCTAssertNotNil(UUID(uuidString:value.id))
    }
    func testFolderNames() throws {
        try BridgePath.validate("Ders/Ölçüm 1.pdf")
        for invalid in ["../secret","C:/report","A//B","A/COM1.txt","Rap\\or",".bridge-undo-123"] {
            XCTAssertThrowsError(try BridgePath.validate(invalid))
        }
        XCTAssertThrowsError(try BridgePath.validate("Ders/Rapor",single:true))
    }
    func testFolderCollisions() throws {
        let file = #"{"size":0,"sha":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","name":"A.txt"}"#
        let copy = file.replacingOccurrences(of:"A.txt",with:"a.txt")
        let json = "{\"share\":\"\(UUID().uuidString)\",\"files\":[\(file),\(copy)]}"
        let snapshot = try JSONDecoder().decode(FolderSnapshot.self,from:Data(json.utf8))
        XCTAssertThrowsError(try snapshot.validate())
    }
    func testRejectInternetAddress() throws {
        let json = #"{"host":"8.8.8.8","port":443,"pin":"bad","name":"test"}"#
        XCTAssertThrowsError(try JSONDecoder().decode(Target.self,from:Data(json.utf8)).validate())
    }
}
