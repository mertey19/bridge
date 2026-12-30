import Foundation
import Crypto
import Security

public struct Target:Codable,Identifiable,Equatable {
    public let host:String, port:Int, pin:String, name:String
    public var id:String { pin }
    public func address(in invitation: String, now: Date = Date()) throws -> Target {
        let bytes = Data(invitation.utf8)
        guard bytes.count <= 16384,
              let message = try? JSONSerialization.jsonObject(with: bytes) as? [String:Any],
              message["v"] as? Int == 1, let token = message["token"] as? String, !token.isEmpty,
              let expiry = message["expires"] as? Double, expiry > now.timeIntervalSince1970 * 1000,
              let candidate = try? JSONDecoder().decode(Target.self, from: bytes)
        else { throw DeliveryFailure.invalid }
        guard candidate.pin == pin else { throw DeliveryFailure.identity }
        try candidate.validate()
        return Target(host: candidate.host, port: candidate.port, pin: pin, name: name)
    }
    public func verified(host:String,port:Int) async throws -> Target {
        let replacement=Target(host:host,port:port,pin:pin,name:name)
        let client=try Client(replacement)
        defer {client.close()}
        let result=try await client.command("hello")
        guard result["permissions"] is [String] else {throw BridgeError.invalid}
        return replacement
    }
    public func validate() throws {
        let octets = host.components(separatedBy:".").compactMap(UInt8.init)
        guard octets.count == 4, octets.map({String($0)}).joined(separator:".")==host,
              octets[0]==10 || (octets[0]==192 && octets[1]==168) || (octets[0]==172 && (16...31).contains(octets[1])),
              (1...65535).contains(port), pin.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil else { throw BridgeError.invalid }
    }
}
public struct Offer:Codable,Identifiable {
    public let id:String, kind:String, name:String, sha:String, size:Int
}
public enum RemoteFailure: String, Error {
    case focus = "FOCUS"
    case noTarget = "NO_TARGET"
    case unsupported = "UNSUPPORTED"
    case busy = "BUSY"
    case expired = "EXPIRED"
}

public struct Client {
    public let target:Target
    private let session:URLSession
    public init(_ target:Target) throws {
        try target.validate()
        self.target = target
        let configuration = URLSessionConfiguration.ephemeral
        configuration.tlsMinimumSupportedProtocolVersion = .TLSv13
        configuration.timeoutIntervalForRequest = 125
        configuration.urlCache = nil
        configuration.httpShouldSetCookies = false
        session = URLSession(configuration:configuration,delegate:try PinnedDelegate(pin:target.pin),delegateQueue:nil)
    }
    public func close(){ session.invalidateAndCancel() }
    public static func localPin() throws -> String {
        var cert:SecCertificate?
        guard SecIdentityCopyCertificate(try KeyStore.identity(),&cert)==errSecSuccess,let cert else { throw BridgeError.identity }
        return hex(SHA256.hash(data:SecCertificateCopyData(cert) as Data))
    }
    public static func pair(_ code:String,name:String) async throws -> Target {
        let raw = Data(code.utf8)
        let target = try JSONDecoder().decode(Target.self,from:raw)
        guard let invitation = try JSONSerialization.jsonObject(with:raw) as? [String:Any],
              invitation["v"] as? Int == 1, let token = invitation["token"] as? String,
              let expiry = invitation["expires"] as? Double, expiry>Date().timeIntervalSince1970*1000 else { throw BridgeError.invalid }
        let client = try Client(target)
        defer {client.close()}
        let response = try await client.command("pair",["token":token,"name":name])
        guard response["permissions"] is [String], expiry > Date().timeIntervalSince1970 * 1000
        else { throw DeliveryFailure.invalid }
        try Task.checkCancellation()
        return target
    }
    func post(_ route:String,_ payload:[String:Any],_ binary:Data?=nil) async throws -> Data {
        guard let url = URL(string:"https://\(target.host):\(target.port)/v1/"+route) else {throw BridgeError.invalid}
        var request = URLRequest(url:url)
        request.httpMethod = "POST"
        request.setValue(binary == nil ? "application/json":"application/octet-stream", forHTTPHeaderField:"Content-Type")
        request.httpBody = try binary ?? JSONSerialization.data(withJSONObject:payload.merging(["v":1]){_,b in b})
        let (bytes,response) = try await session.bytes(for:request)
        let success = (response as? HTTPURLResponse)?.statusCode == 200
        var result = Data()
        for try await byte in bytes {
            guard result.count < (success ? 262144 : 4096) else { throw BridgeError.invalid }
            result.append(byte)
        }
        if !success {
            guard let response = try? JSONSerialization.jsonObject(with:result) as? [String:Any],
                  response["v"] as? Int == 1, let code=response["error"] as? String else { throw DeliveryFailure.invalid }
            if code == "CANCELLED" { throw DeliveryFailure.cancelled }
            if code == "BUSY" && (route == "offer" || route.hasPrefix("chunk/")) { throw DeliveryFailure.busy }
            if code == "OFFSET" { throw DeliveryFailure.offline }
            if code == "UNAVAILABLE" { throw DeliveryFailure.offline }
            if let failure=RemoteFailure(rawValue:code) {throw failure}
            if code=="DENIED" && payload["kind"] as? String == "clipboard" {throw DeliveryFailure.clipboardPermission}
            if let failure=DeliveryFailure(rawValue:code) {throw failure}
            throw DeliveryFailure.invalid
        }
        return result
    }
    public func command(_ route:String,_ payload:[String:Any]=[:],_ binary:Data?=nil) async throws -> [String:Any] {
        let result = try await post(route,payload,binary)
        guard let object = try JSONSerialization.jsonObject(with:result) as? [String:Any], object["v"] as? Int == 1 else {throw BridgeError.invalid}
        return object
    }
    public func poll() async throws -> [Offer] {
        let response = try await command("poll")
        return try JSONDecoder().decode([Offer].self,from:JSONSerialization.data(withJSONObject:response["items"] ?? []))
    }
    public func send(_ file:URL,kind:String,id:String,expected:String?=nil,folder:String?=nil,relative:String?=nil,progress:@escaping (Double)->Void) async throws {
        try await OutgoingTransfer(pin:target.pin, exchange:command).send(file, kind:kind, id:id,
            expected:expected, folder:folder, relative:relative, progress:progress)
    }
    public func receive(_ item:Offer) async throws -> URL {
        try BridgePath.validate(item.name, single: true)
        guard UUID(uuidString:item.id) != nil,!item.name.isEmpty,item.name == (item.name as NSString).lastPathComponent,
              !item.name.hasPrefix("."),!item.name.contains("\\"),item.size>=0,item.size<=17179869184 else {throw BridgeError.invalid}
        guard ["file","clipboard","link"].contains(item.kind),item.kind != "clipboard" || item.size<=20971520,
              item.kind != "link" || item.size<=8192 else {throw DeliveryFailure.tooLarge}
        let dir = URL.documentsDirectory.appending(path:item.id,directoryHint:.isDirectory)
        let fileManager = FileManager.default
        try fileManager.createDirectory(at:dir,withIntermediateDirectories:true)
        let output = dir.appending(path:item.name)
        let partialFile = dir.appending(path:".partial")
        if !fileManager.fileExists(atPath:output.path){
            if !fileManager.fileExists(atPath:partialFile.path){try Data().write(to:partialFile,options:.completeFileProtection)}
            let writer = try FileHandle(forWritingTo:partialFile)
            defer {try? writer.close()}
            var at = Int(try writer.seekToEnd())
            while at<item.size {
                let data = try await post("read/"+item.id,["offset":at])
                guard data.count == min(item.size-at,262144) else {throw BridgeError.interrupted}
                try writer.write(contentsOf:data);try writer.synchronize()
                at += data.count
            }
        }
        let source = fileManager.fileExists(atPath:output.path) ? output : partialFile
        let reader = try FileHandle(forReadingFrom:source)
        defer {try? reader.close()}
        var hash = SHA256()
        while let chunk = try reader.read(upToCount:262144), !chunk.isEmpty {hash.update(data:chunk)}
        guard try reader.offset() == UInt64(item.size),hex(hash.finalize()) == item.sha else {throw BridgeError.invalid}
        if item.kind=="clipboard" && item.name.lowercased().hasSuffix(".png") {try ClipboardImage.validate(source)}
        if source == partialFile { try fileManager.moveItem(at:partialFile,to:output) }
        let receipt = try await command("receipt/"+item.id,["sha":item.sha,"size":item.size])
        guard receipt["status"] as? String=="done", receipt["sha"] as? String==item.sha else {throw BridgeError.interrupted}
        return output
    }
}

public enum SharedQueue {
    public static func remember(_ target:Target?) throws {
        let url=try folder().appending(path:".last-device")
        if let target {
            try JSONEncoder().encode(target).write(to:url,options:[.atomic,.completeFileProtection])
        } else if FileManager.default.fileExists(atPath:url.path) {
            try FileManager.default.removeItem(at:url)
        }
    }
    public static func lastDevice() throws -> Target {
        let url=try folder().appending(path:".last-device")
        return try JSONDecoder().decode(Target.self,from:Data(contentsOf:url))
    }
    public static func folder() throws -> URL {
        guard let group=Bundle.main.object(forInfoDictionaryKey:"BridgeGroup") as? String,
              let dir=FileManager.default.containerURL(forSecurityApplicationGroupIdentifier:group) else {throw BridgeError.unavailable}
        return dir
    }
    public static func add(_ source:URL,kind:String) throws -> URL {
        guard ["file","link","clipboard"].contains(kind),!source.lastPathComponent.hasPrefix(".") else {throw DeliveryFailure.invalid}
        if kind=="clipboard"{
            let bytes=try source.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? Int.max
            guard bytes<=20971520 else {throw DeliveryFailure.tooLarge}
            if source.pathExtension.lowercased()=="png" {try ClipboardImage.validate(source)}
            else if source.pathExtension.lowercased() != "txt" {throw DeliveryFailure.invalid}
        }
        let token=UUID().uuidString.lowercased()
        let dir = try folder().appending(path:token+"_"+kind,directoryHint:.isDirectory)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
        let file = dir.appending(path:source.lastPathComponent)
        try FileManager.default.copyItem(at:source,to:file)
        try FileManager.default.setAttributes([.protectionKey:FileProtectionType.complete],ofItemAtPath:file.path)
        let device = try? lastDevice()
        try QueueEntry(id:token,pin:device?.pin,filename:file.lastPathComponent,kind:kind).write(file)
        try Data().write(to:dir.appending(path:".ready"),options:.atomic)
        return file
    }
    public static func list() throws -> [URL] {
        let fileManager=FileManager.default
        return try fileManager.contentsOfDirectory(at:folder(),includingPropertiesForKeys:nil,options:.skipsHiddenFiles).compactMap { dir in
            guard fileManager.fileExists(atPath:dir.appending(path:".ready").path) else {return nil}
            let payloads=try fileManager.contentsOfDirectory(at:dir,includingPropertiesForKeys:[.isRegularFileKey],options:.skipsHiddenFiles)
            for file in payloads {
                guard let entry=try? QueueEntry.read(file), entry.result != "done",
                      (try? file.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile)==true else {continue}
                return file
            }
            return nil
        }
    }
}
