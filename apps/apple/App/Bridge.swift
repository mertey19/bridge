import SwiftUI
import BridgeKit
import PhotosUI
import VisionKit
import AVFoundation

@main struct Bridge: App {
    var body:some Scene {WindowGroup {HomeView()}}
}
@MainActor final class BridgeModel: ObservableObject {
    @Published var devices:[Target] = []
    @Published var target:Target?
    @Published var pending:[Offer] = []
    @Published var queue:[URL] = []
    @Published var status = ""
    @Published var progress:Double?
    @Published var busy = false
    @Published var last:URL?
    var task:Task<Void,Never>?
    init(){
        if let data=UserDefaults.standard.data(forKey:"devices"), let saved=try? JSONDecoder().decode([Target].self,from:data){
            devices=saved; target=saved.first
        }
        reload()
    }
    func save(){
        try? SharedQueue.remember(target)
        if let device=target {devices.removeAll{$0.pin==device.pin};devices.insert(device,at:0)}
        UserDefaults.standard.set(try? JSONEncoder().encode(devices),forKey:"devices")
    }
    func reload(){queue=(try? SharedQueue.list()) ?? []}
    func run(_ operation:@escaping @MainActor () async throws -> Void){
        guard !busy else {return}
        busy=true
        task=Task {
            defer {progress=nil;busy=false;reload()}
            do {try await operation()}
            catch {status=Task.isCancelled ? String(localized:"İptal edildi") : String(localized:"İşlem başarısız. Ağı, izinleri ve hedefi kontrol et.")}
        }
    }
    func connect(_ code:String){
        run {
            self.status=String(localized:"Masaüstünde onay bekleniyor")
            self.target=try await Client.pair(code,name:UIDevice.current.model)
            self.save();self.status=String(localized:"Eşleştirildi")
        }
    }
    func client() throws -> Client {
        guard let target else {throw BridgeError.denied}
        return try Client(target)
    }
    func send(_ file:URL){
        run {
            let client=try self.client()
            defer {client.close()}
            let dir=file.deletingLastPathComponent()
            let parts=dir.lastPathComponent.components(separatedBy:"_")
            guard parts.count==2,UUID(uuidString:parts[0]) != nil else {throw BridgeError.invalid}
            self.status=String(localized:"Alıcı onayı bekleniyor")
            try await withTaskCancellationHandler {
                try await client.send(file,kind:parts[1],id:parts[0]){ value in Task { @MainActor in self.progress=value } }
            } onCancel: {
                Task {
                    if let other=try? Client(client.target) {
                        defer {other.close()}
                        _ = try? await other.command("cancel/"+parts[0])
                    }
                }
            }
            self.status=String(localized:"Teslim edildi");self.save()
            try FileManager.default.removeItem(at:dir)
        }
    }
    func stage(_ url:URL,kind:String="file") throws {
        _ = try SharedQueue.add(url,kind:kind)
        status=String(localized:"Kuyrukta");reload()
    }
    func data(_ bytes:Data,name:String,kind:String) throws {
        let url=URL.temporaryDirectory.appending(path:name)
        try bytes.write(to:url,options:.completeFileProtection)
        defer {try? FileManager.default.removeItem(at:url)}
        try stage(url,kind:kind)
    }
}
struct HomeView:View {
    @StateObject var model=BridgeModel()
    @Environment(\.horizontalSizeClass) private var width
    @State private var tab = 0
    @Environment(\.scenePhase) var scene
    @State var code="",text=""
    @State var picker=false,scanner=false,camera=false,qr=false
    @State var photo:PhotosPickerItem?
    @State var pages:[UIImage]=[]
    @State var pageName=String(localized:"Belge")
    @State var quality=0.8
    @State var editing=false
    @State var receivedKind=""
    @State var receivedLink:URL?
    @Environment(\.openURL) var openURL
    var body:some View {
        TabView(selection:$tab) {
            Group {
                if width == .regular && !model.devices.isEmpty {
                    NavigationSplitView {
                        List(model.devices) { device in
                            Button {
                                model.target = device
                                model.save()
                            } label: {
                                HStack {
                                    Label(device.name,systemImage:"desktopcomputer")
                                    Spacer()
                                    if device.pin == model.target?.pin {
                                        Image(systemName:"checkmark.circle.fill")
                                    }
                                }.frame(minHeight:44)
                            }.disabled(model.busy)
                        }.navigationTitle("Cihazlar")
                    } detail: {
                        send.navigationTitle("Gönder")
                    }
                } else {
                    NavigationStack {send.navigationTitle("Gönder")}
                }
            }.tabItem{Label("Gönder",systemImage:"paperplane")}.tag(0)
            NavigationStack {RemoteControlView(model:model)}.tabItem{Label("Kumanda",systemImage:"hand.tap")}.tag(1)
            NavigationStack {SystemMonitorView(model:model)}.tabItem{Label("İzle",systemImage:"gauge")}.tag(2)
            NavigationStack {devices.navigationTitle("Cihazlar")}.tabItem{Label("Cihazlar",systemImage:"desktopcomputer")}.tag(3)
        }.onChange(of:model.target?.pin) { _,_ in
            model.pending = []
            model.last = nil
            receivedLink = nil
        }.onChange(of:scene){_,v in if v == .active {model.reload()}}
        .safeAreaInset(edge:.top){
            if !model.status.isEmpty || model.busy {
                HStack{Text(model.status).font(.footnote);if let p=model.progress {ProgressView(value:p)}
                    if model.busy {Button("İptal"){model.task?.cancel()}}
                    else {Button(String(localized:"Kapat")){model.status=""}}}.padding(8).background(.thinMaterial)
            }
        }
    }
    var devices:some View {
        List {
            Section("Eşleştir"){
                Button("QR tara"){qr=true}.disabled(!DataScannerViewController.isSupported || !DataScannerViewController.isAvailable)
                TextField("Davet",text:$code,axis:.vertical).textInputAutocapitalization(.never).autocorrectionDisabled()
                Text("Bu cihazın parmak izi").font(.caption)
                Text((try? Client.localPin()) ?? String(localized:"Keychain kullanılamıyor")).font(.caption.monospaced()).textSelection(.enabled)
                Button("Bağlan"){model.connect(code);code=""}.disabled(code.isEmpty || model.busy)
            }
            ForEach(model.devices){ device in
                Button {model.target=device;model.save();tab=0} label:{VStack(alignment:.leading){Text(device.name);Text(device.pin).font(.caption2)}}.disabled(model.busy)
                .swipeActions { Button("Unut",role:.destructive){UserDefaults.standard.removeObject(forKey:"folder."+device.pin);model.devices.removeAll{$0==device};if model.target == device {model.target=model.devices.first};model.save()}.disabled(model.busy) }
            }
        }.sheet(isPresented:$qr){PairingScanner{code=$0;qr=false}}
    }
    private func tile(_ title: LocalizedStringKey, icon: String, tint: Color) -> some View {
        VStack(spacing:10) {
            Image(systemName:icon).font(.title2).foregroundStyle(tint)
                .frame(width:44,height:44).background(tint.opacity(0.12),in:Circle())
            Text(title).font(.subheadline.weight(.medium)).foregroundStyle(.primary)
        }.frame(maxWidth:.infinity,minHeight:104).padding(6)
            .background(Color(uiColor:.secondarySystemGroupedBackground),in:RoundedRectangle(cornerRadius:16))
            .contentShape(Rectangle())
    }
    private var destination:some View {
        HStack(spacing:14) {
            Image(systemName:"desktopcomputer").font(.title2)
                .frame(width:48,height:48).background(.white.opacity(0.16),in:RoundedRectangle(cornerRadius:14))
            if model.devices.isEmpty {
                Button {tab=3} label: {
                    Label("İlk cihazını bağla",systemImage:"plus").frame(minHeight:44)
                }
            } else {
                VStack(alignment:.leading,spacing:4) {
                    Text("Gönderim hedefi").font(.caption).opacity(0.85)
                    Menu {
                        ForEach(model.devices) { device in
                            Button {model.target=device;model.save()} label: {
                                if device.pin == model.target?.pin {Label(device.name,systemImage:"checkmark")}
                                else {Text(device.name)}
                            }
                        }
                    } label: {
                        HStack {
                            Text(model.target?.name ?? "").font(.headline)
                            Spacer()
                            Image(systemName:"chevron.up.chevron.down").font(.caption)
                        }.frame(minHeight:44)
                    }.disabled(model.busy)
                }
            }
            Spacer(minLength:0)
        }.padding(18).foregroundStyle(.white).tint(.white)
            .background(LinearGradient(colors:[Color(red:0.07,green:0.16,blue:0.35),Color(red:0.13,green:0.32,blue:0.81)],startPoint:.leading,endPoint:.trailing),in:RoundedRectangle(cornerRadius:20))
    }
    var send:some View {
        List {
            Section {
                destination
                LazyVGrid(columns:[GridItem(.adaptive(minimum:126),spacing:12)],spacing:12) {
                    PhotosPicker(selection:$photo,matching:.images,preferredItemEncoding:.current) {
                        tile("Fotoğraf",icon:"photo.on.rectangle",tint:.purple)
                    }
                    Button {picker=true} label:{tile("Dosya",icon:"folder.fill",tint:.blue)}
                    Button {camera=true} label:{tile("Kamera",icon:"camera.fill",tint:.teal)}
                        .disabled(!UIImagePickerController.isSourceTypeAvailable(.camera))
                    Button {scanner=true} label:{tile("Belge tara",icon:"doc.viewfinder",tint:.orange)}
                        .disabled(!VNDocumentCameraViewController.isSupported)
                }.buttonStyle(.plain).disabled(model.busy)
            }.listRowInsets(EdgeInsets(top:6,leading:0,bottom:6,trailing:0))
                .listRowSeparator(.hidden).listRowBackground(Color.clear)
            Section("Pano ve bağlantılar") {
                TextField("Metin veya bağlantı",text:$text,axis:.vertical).textInputAutocapitalization(.never)
                Button("Pano için sıraya ekle"){model.run{try model.data(Data(text.utf8),name:"Pano.txt",kind:"clipboard")}}.disabled(text.isEmpty)
                Button("Bağlantı olarak ekle"){model.run{try model.data(Data(text.utf8),name:"Link.txt",kind:"link")}}.disabled(!["http","https"].contains(URL(string:text)?.scheme?.lowercased() ?? ""))
            }
            if let target = model.target {
                NavigationLink("Klasörden al") { FolderImport(target:target).id(target.pin) }
            }
            Section("Kuyrukta"){
                ForEach(model.queue,id:\.self){queuedFile in
                    Button {model.send(queuedFile)} label:{Label("Gönder · \(queuedFile.lastPathComponent)",systemImage:"arrow.up.circle.fill").frame(minHeight:44)}.disabled(model.target==nil || model.busy)
                    .swipeActions {Button("Sil",role:.destructive){try? FileManager.default.removeItem(at:queuedFile.deletingLastPathComponent());model.reload()}.disabled(model.busy)}
                }
            }
            Section("Gelen istekler"){
                ForEach(model.pending){offer in
                    VStack(alignment:.leading){
                        Text(offer.name)
                        HStack{
                            Button("Kabul et"){model.run{
                                let client=try model.client();defer{client.close()}
                                let received=try await client.receive(offer)
                                model.last=received;receivedKind=offer.kind;receivedLink=nil
                                if offer.kind=="link",let url=URL(string:try String(contentsOf:received,encoding:.utf8)),
                                   ["https","http"].contains(url.scheme?.lowercased() ?? ""),url.host != nil,
                                   url.user==nil,url.password==nil {receivedLink=url}
                                model.status=String(localized:"Teslim edildi")
                            }}
                            Button("Reddet"){model.run{
                                let client=try model.client();defer{client.close()}
                                _=try await client.command("decline/"+offer.id)
                            }}
                        }.buttonStyle(.bordered)
                    }
                }
                if let url=model.last {
                    if receivedKind=="clipboard" {
                        Button("Kopyala"){
                            if url.pathExtension.lowercased()=="png",let image=UIImage(contentsOfFile:url.path) {
                                UIPasteboard.general.image=image
                            }else if let text=try? String(contentsOf:url,encoding:.utf8){UIPasteboard.general.string=text}
                        }
                    }else if let link=receivedLink {
                        Text(link.host(percentEncoded:true) ?? "")
                        Text(link.absoluteString).font(.caption)
                        Button("Aç"){openURL(link)}
                        Button("Kopyala"){UIPasteboard.general.url=link}
                        Button("Reddet"){model.last=nil;receivedLink=nil}
                    }else {ShareLink(item:url)}
                }
            }
        }
        .task(id:model.target?.pin){
            model.pending=[]
            guard let client=try? model.client() else {return}
            defer {client.close()}
            while !Task.isCancelled{
                if scene == .active,let items=try? await client.poll(), !Task.isCancelled {model.pending=items}
                try? await Task.sleep(for:.seconds(3))
            }
        }
        .fileImporter(isPresented:$picker,allowedContentTypes:[.item],allowsMultipleSelection:true){ result in
            model.run { for url in try result.get() {
                let access=url.startAccessingSecurityScopedResource()
                defer {if access {url.stopAccessingSecurityScopedResource()}}
                try model.stage(url)
            }}
        }
        .onChange(of:photo){_,item in
            guard let item else {return}
            photo=nil
            model.run {
                guard let raw=try await item.loadTransferable(type:Data.self),let image=UIImage(data:raw) else {throw BridgeError.invalid}
                pages=[image];editing=true
            }
        }
        .sheet(isPresented:$scanner){DocumentScanner{images in scanner=false;pages=images;editing = !images.isEmpty}}
        .sheet(isPresented:$camera){PhotoCapture{images in camera=false;pages=images;editing = !images.isEmpty}}
        .sheet(isPresented:$editing){editor}
    }
    var editor:some View {
        NavigationStack{
            List{
                ForEach(pages.indices,id:\.self){i in
                    VStack {Image(uiImage:pages[i]).resizable().scaledToFit().frame(maxHeight:250)
                        Button("Döndür"){
                            let original=pages[i]
                            let size=CGSize(width:original.size.height,height:original.size.width)
                            pages[i]=UIGraphicsImageRenderer(size:size).image {context in
                                context.cgContext.translateBy(x:size.width,y:0);context.cgContext.rotate(by:.pi/2)
                                original.draw(at:.zero)
                            }
                        }
                    }
                }.onDelete{pages.remove(atOffsets:$0)}.onMove{pages.move(fromOffsets:$0,toOffset:$1)}
                TextField("Dosya adı",text:$pageName)
                Slider(value:$quality,in:0.3...1).accessibilityLabel("Kalite")
                if let first=pages.first {
                    Button("PNG · Panoya gönder"){model.run{
                        guard let data=first.pngData() else {throw BridgeError.invalid}
                        try model.data(data,name:"Fotoğraf.png",kind:"clipboard")
                    };editing=false}
                    Button("JPEG · Dosya"){model.run{
                        guard let data=first.jpegData(compressionQuality:quality) else {throw BridgeError.invalid}
                        try model.data(data,name:"Fotoğraf.jpg",kind:"file")
                    };editing=false}
                    Button("PDF oluştur"){
                        let images=pages
                        model.run {
                            guard !pageName.isEmpty,!pageName.contains("/"),!pageName.hasPrefix(".") else {throw BridgeError.invalid}
                            let url=URL.temporaryDirectory.appending(path:pageName+".pdf")
                            let bounds=CGRect(x:0,y:0,width:595,height:842)
                            try UIGraphicsPDFRenderer(bounds:bounds).writePDF(to:url){pdf in
                                for image in images {autoreleasepool {
                                    pdf.beginPage()
                                    let scale=min(bounds.width/image.size.width,bounds.height/image.size.height)
                                    let width=image.size.width*scale,height=image.size.height*scale
                                    let reduced=image.jpegData(compressionQuality:quality).flatMap{UIImage(data:$0)} ?? image
                                    reduced.draw(in:CGRect(x:(595-width)/2,y:(842-height)/2,width:width,height:height))
                                }}
                            }
                            try model.stage(url);try? FileManager.default.removeItem(at:url)
                        }
                        editing=false
                    }
                }
            }.navigationTitle("Önizleme").toolbar{EditButton()}
        }
    }
}
