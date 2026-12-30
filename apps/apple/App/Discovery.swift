import Foundation
import Network
import BridgeKit

// Bonjour identifies candidates. A pinned TLS hello decides whether an endpoint can replace the saved one.
final class Discovery: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
    private let browser=NetServiceBrowser()
    private let monitor=NWPathMonitor()
    private var services:[NetService]=[]
    private var epoch=UUID()
    private var active=false
    var found:((String,String,Int,UUID)->Void)?

    override init() {
        super.init()
        browser.delegate=self
        monitor.pathUpdateHandler={ [weak self] _ in
            DispatchQueue.main.async { self?.restart() }
        }
        monitor.start(queue:DispatchQueue(label:"Bridge.LAN"))
    }
    func setEnabled(_ value:Bool) {
        active=value
        restart()
    }
    func current(_ generation:UUID)->Bool {active && epoch==generation}
    func restart() {
        epoch=UUID()
        browser.stop()
        for service in services {service.stop();service.delegate=nil}
        services.removeAll()
        if active {browser.searchForServices(ofType:"_bridge-local._tcp.",inDomain:"local.")}
    }
    func netServiceBrowser(_ browser:NetServiceBrowser,didFind service:NetService,moreComing:Bool) {
        guard active,services.count<32,service.name.hasPrefix("Bridge-") else{return}
        services.append(service)
        service.delegate=self
        service.resolve(withTimeout:5)
    }
    func netServiceBrowser(_ browser:NetServiceBrowser,didRemove service:NetService,moreComing:Bool) {
        services.removeAll{$0==service}
    }
    func netServiceDidResolveAddress(_ service:NetService) {
        guard active,services.contains(where:{$0===service}), (1...65535).contains(service.port) else{return}
        let candidates=(service.addresses ?? []).compactMap { data -> String? in
            guard data.count>=MemoryLayout<sockaddr_in>.size else{return nil}
            let address=data.withUnsafeBytes{$0.loadUnaligned(as:sockaddr_in.self)}
            guard address.sin_family==AF_INET else{return nil}
            var ipv4Address=address.sin_addr
            var addressBuffer=[CChar](repeating:0,count:Int(INET_ADDRSTRLEN))
            guard inet_ntop(AF_INET,&ipv4Address,&addressBuffer,socklen_t(INET_ADDRSTRLEN)) != nil else{return nil}
            return String(cString:addressBuffer)
        }
        for address in candidates.prefix(4) {
            found?(String(service.name.dropFirst(7)),address,service.port,epoch)
        }
    }
    deinit { monitor.cancel() }
}
