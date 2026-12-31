import Foundation
import Security
import CryptoKit
import X509
import SwiftASN1

public enum BridgeError: Error { case identity, denied, invalid, interrupted, unavailable }

enum KeyStore {
    static let label = "Bridge Local TLS v1"
    static var group:String { Bundle.main.object(forInfoDictionaryKey:"KeyGroup") as? String ?? "" }
    static func lookup() -> SecIdentity? {
        let query: [CFString:Any] = [kSecClass:kSecClassIdentity, kSecAttrLabel:label,kSecAttrAccessGroup:group,
            kSecReturnRef:true, kSecMatchLimit:kSecMatchLimitOne]
        var item:CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary,&item) == errSecSuccess else { return nil }
        return (item as! SecIdentity)
    }
    static func identity() throws -> SecIdentity {
        if let result = lookup() { return result }
        let key = P256.Signing.PrivateKey()
        let signing = Certificate.PrivateKey(key)
        let name = try DistinguishedName { CommonName("Bridge-" + UUID().uuidString) }
        let cert = try Certificate(version:.v3, serialNumber:.init(), publicKey: signing.publicKey,
            notValidBefore:Date().addingTimeInterval(-60), notValidAfter:Date().addingTimeInterval(5*365*86400),
            issuer:name, subject:name, signatureAlgorithm:.ecdsaWithSHA256,
            extensions:Certificate.Extensions(), issuerPrivateKey:signing)
        var der = DER.Serializer()
        try der.serialize(cert)
        let attrs:[CFString:Any] = [kSecAttrKeyClass:kSecAttrKeyClassPrivate,kSecAttrKeyType:kSecAttrKeyTypeECSECPrimeRandom]
        guard let secKey = SecKeyCreateWithData(key.x963Representation as CFData,attrs as CFDictionary,nil),
              let certificate = SecCertificateCreateWithData(nil,Data(der.serializedBytes) as CFData) else { throw BridgeError.identity }
        let priv:[CFString:Any] = [kSecClass:kSecClassKey,kSecValueRef:secKey,kSecAttrAccessGroup:group,kSecAttrLabel:label,kSecAttrAccessible:kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let pub:[CFString:Any] = [kSecClass:kSecClassCertificate,kSecValueRef:certificate,kSecAttrAccessGroup:group,kSecAttrLabel:label]
        guard SecItemAdd(priv as CFDictionary,nil) == errSecSuccess,
              SecItemAdd(pub as CFDictionary,nil) == errSecSuccess, let result = lookup() else { throw BridgeError.identity }
        return result
    }
}

final class PinnedDelegate: NSObject, URLSessionDelegate, URLSessionTaskDelegate, @unchecked Sendable {
    let identity: SecIdentity
    let pin: String
    init(pin:String) throws { self.pin = pin; self.identity = try KeyStore.identity() }
    func urlSession(_ session: URLSession, didReceive challenge:URLAuthenticationChallenge,
                    completionHandler done:@escaping(URLSession.AuthChallengeDisposition,URLCredential?)->Void) {
        let space = challenge.protectionSpace
        if space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
           let trust = space.serverTrust,
           let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
           let leaf = chain.first,
           hex(SHA256.hash(data:SecCertificateCopyData(leaf) as Data)) == pin {
            done(.useCredential,URLCredential(trust:trust))
        } else if space.authenticationMethod == NSURLAuthenticationMethodClientCertificate {
            done(.useCredential,URLCredential(identity:identity,certificates:nil,persistence:.forSession))
        } else { done(.cancelAuthenticationChallenge,nil) }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}
func hex<D: Sequence>(_ bytes:D) -> String where D.Element == UInt8 { bytes.map {String(format:"%02x",$0)}.joined() }
