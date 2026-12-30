import UIKit
import UniformTypeIdentifiers
import BridgeKit
final class ShareController:UIViewController {
    let status=UILabel()
    let direct=UIButton(type:.system)
    var fileToSend:URL?
    var destination:Target?
    override func viewDidLoad(){
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let fileButton=UIButton(type:.system,primaryAction:UIAction(title:String(localized:"Queue as a file")){[weak self] _ in self?.enqueue(false)})
        let clipboardButton=UIButton(type:.system,primaryAction:UIAction(title:String(localized:"Queue for clipboard delivery")){[weak self] _ in self?.enqueue(true)})
        let closeButton=UIButton(type:.system,primaryAction:UIAction(title:String(localized:"Close")){[weak self] _ in self?.extensionContext?.completeRequest(returningItems:nil)})
        status.numberOfLines=0;status.text=String(localized:"Open Bridge to choose a device and send.")
        direct.isHidden=true
        direct.addTarget(self,action:#selector(deliver),for:.touchUpInside)
        let stack=UIStackView(arrangedSubviews:[status,fileButton,clipboardButton,direct,closeButton])
        stack.axis = .vertical;stack.spacing=18;stack.translatesAutoresizingMaskIntoConstraints=false
        view.addSubview(stack)
        NSLayoutConstraint.activate([stack.centerYAnchor.constraint(equalTo:view.centerYAnchor),stack.leadingAnchor.constraint(equalTo:view.leadingAnchor,constant:24),stack.trailingAnchor.constraint(equalTo:view.trailingAnchor,constant:-24)])
    }
    func enqueue(_ asClipboard:Bool){
        guard let provider=(extensionContext?.inputItems.first as? NSExtensionItem)?.attachments?.first else {return}
        func finishEnqueue(_ url:URL?){DispatchQueue.main.async {
            self.status.text=url == nil ? String(localized:"Couldn’t save.") : String(localized:"Queued")
            self.fileToSend=url
            self.destination=try? SharedQueue.lastDevice()
            self.direct.isHidden=self.destination == nil || url == nil
            if let device=self.destination {self.direct.setTitle(String(localized:"Send")+" → "+device.name,for:.normal)}
        }}
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) && !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier){
            provider.loadItem(forTypeIdentifier:UTType.url.identifier,options:nil){item,_ in
                guard let url=item as? URL else {finishEnqueue(nil);return}
                self.enqueueData(Data(url.absoluteString.utf8),"Link.txt",asClipboard ? "clipboard":"link",finishEnqueue)
            }
        } else if provider.hasItemConformingToTypeIdentifier(UTType.text.identifier){
            provider.loadItem(forTypeIdentifier:UTType.text.identifier,options:nil){item,_ in
                guard let text=item as? String else {finishEnqueue(nil);return}
                self.enqueueData(Data(text.utf8),"Text.txt",asClipboard ? "clipboard":"file",finishEnqueue)
            }
        } else if let type=provider.registeredTypeIdentifiers.first {
            provider.loadFileRepresentation(forTypeIdentifier:type){url,_ in
                guard let url else {finishEnqueue(nil);return}
                if asClipboard {
                    do {
                        let imageData=try Data(contentsOf:url,options:.mappedIfSafe)
                        let image=try ClipboardImage.decode(imageData,limit:3_000_000,reduce:false)
                        self.enqueueData(try ClipboardImage.png(image),"Photo.png","clipboard",finishEnqueue)
                    }catch DeliveryFailure.tooLarge {
                        do {
                            _ = try SharedQueue.add(url,kind:"file")
                            DispatchQueue.main.async {
                                self.direct.isHidden=true
                                self.status.text=String(localized:"Original photo queued. Open Bridge to resize, send as a file or cancel.")
                            }
                        } catch {finishEnqueue(nil)}
                    }catch {finishEnqueue(nil)}
                }else {finishEnqueue(try? SharedQueue.add(url,kind:"file"))}
            }
        }
    }
    @objc func deliver(){
        guard let target=destination,let url=fileToSend else {return}
        let queueDirectory=url.deletingLastPathComponent()
        let fields=queueDirectory.lastPathComponent.components(separatedBy:"_")
        guard fields.count==2 else {return}
        direct.isEnabled=false;status.text=String(localized:"Awaiting approval")
        let transfer=Task {
            do {
                guard try SharedQueue.lastDevice()==target else {throw BridgeError.identity}
                let client=try Client(target)
                defer {client.close()}
                try await client.deliver(url){_ in}
                try FileManager.default.removeItem(at:queueDirectory)
                status.text=String(localized:"Delivered");direct.isHidden=true
            }catch let failure as DeliveryFailure {
                status.text=failure.explanation
                if failure == .declined || failure == .cancelled { direct.isHidden=true }
            }catch {status.text=String(localized:"Queued · Open Bridge to resume.")}
            direct.isEnabled=true
        }
        Task {try? await Task.sleep(for:.seconds(16));transfer.cancel()}
    }
    func enqueueData(_ data:Data,_ name:String,_ kind:String,_ completion:(URL?)->Void){
        let url=URL.temporaryDirectory.appending(path:name)
        do {try data.write(to:url,options:.completeFileProtection);defer{try? FileManager.default.removeItem(at:url)}
            completion(try SharedQueue.add(url,kind:kind))
        }catch{completion(nil)}
    }
}
