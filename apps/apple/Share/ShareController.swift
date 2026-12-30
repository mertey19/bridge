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
        let file=UIButton(type:.system,primaryAction:UIAction(title:String(localized:"Dosya olarak sıraya ekle")){[weak self] _ in self?.enqueue(false)})
        let clip=UIButton(type:.system,primaryAction:UIAction(title:String(localized:"Panoya gönderim için sıraya ekle")){[weak self] _ in self?.enqueue(true)})
        let close=UIButton(type:.system,primaryAction:UIAction(title:String(localized:"Kapat")){[weak self] _ in self?.extensionContext?.completeRequest(returningItems:nil)})
        status.numberOfLines=0;status.text=String(localized:"Bridge’i açınca hedefi seçip gönder.")
        direct.isHidden=true
        direct.addTarget(self,action:#selector(deliver),for:.touchUpInside)
        let stack=UIStackView(arrangedSubviews:[status,file,clip,direct,close])
        stack.axis = .vertical;stack.spacing=18;stack.translatesAutoresizingMaskIntoConstraints=false
        view.addSubview(stack)
        NSLayoutConstraint.activate([stack.centerYAnchor.constraint(equalTo:view.centerYAnchor),stack.leadingAnchor.constraint(equalTo:view.leadingAnchor,constant:24),stack.trailingAnchor.constraint(equalTo:view.trailingAnchor,constant:-24)])
    }
    func enqueue(_ clip:Bool){
        guard let p=(extensionContext?.inputItems.first as? NSExtensionItem)?.attachments?.first else {return}
        func finish(_ url:URL?){DispatchQueue.main.async {
            self.status.text=url == nil ? String(localized:"Kaydedilemedi.") : String(localized:"Kuyrukta")
            self.fileToSend=url
            self.destination=try? SharedQueue.lastDevice()
            self.direct.isHidden=self.destination == nil || url == nil
            if let device=self.destination {self.direct.setTitle(String(localized:"Gönder")+" → "+device.name,for:.normal)}
        }}
        if p.hasItemConformingToTypeIdentifier(UTType.url.identifier) && !p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier){
            p.loadItem(forTypeIdentifier:UTType.url.identifier,options:nil){item,_ in
                guard let url=item as? URL else {finish(nil);return}
                self.store(Data(url.absoluteString.utf8),"Link.txt",clip ? "clipboard":"link",finish)
            }
        } else if p.hasItemConformingToTypeIdentifier(UTType.text.identifier){
            p.loadItem(forTypeIdentifier:UTType.text.identifier,options:nil){item,_ in
                guard let text=item as? String else {finish(nil);return}
                self.store(Data(text.utf8),"Metin.txt",clip ? "clipboard":"file",finish)
            }
        } else if let type=p.registeredTypeIdentifiers.first {
            p.loadFileRepresentation(forTypeIdentifier:type){url,_ in
                guard let url else {finish(nil);return}
                if clip {
                    guard let png=UIImage(contentsOfFile:url.path)?.pngData() else {finish(nil);return}
                    self.store(png,"Fotoğraf.png","clipboard",finish)
                }else {finish(try? SharedQueue.add(url,kind:"file"))}
            }
        }
    }
    @objc func deliver(){
        guard let target=destination,let url=fileToSend else {return}
        let dir=url.deletingLastPathComponent()
        let fields=dir.lastPathComponent.components(separatedBy:"_")
        guard fields.count==2 else {return}
        direct.isEnabled=false;status.text=String(localized:"Onay bekleniyor")
        let transfer=Task {
            do {
                guard try SharedQueue.lastDevice()==target else {throw BridgeError.identity}
                let client=try Client(target)
                defer {client.close()}
                try await client.send(url,kind:fields[1],id:fields[0]){_ in}
                try FileManager.default.removeItem(at:dir)
                status.text=String(localized:"Teslim edildi");direct.isHidden=true
            }catch {status.text=String(localized:"Kuyrukta · Bridge’i açıp sürdür.")}
            direct.isEnabled=true
        }
        Task {try? await Task.sleep(for:.seconds(16));transfer.cancel()}
    }
    func store(_ data:Data,_ name:String,_ kind:String,_ done:(URL?)->Void){
        let url=URL.temporaryDirectory.appending(path:name)
        do {try data.write(to:url,options:.completeFileProtection);defer{try? FileManager.default.removeItem(at:url)}
            done(try SharedQueue.add(url,kind:kind))
        }catch{done(nil)}
    }
}
