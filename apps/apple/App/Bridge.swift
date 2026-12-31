import SwiftUI
import BridgeKit
import PhotosUI
import VisionKit
import AVFoundation

@main struct Bridge: App {
    var body: some Scene {
        WindowGroup { HomeView() }
            .backgroundTask(.appRefresh(FolderRefresh.identifier)) {
                await FolderRefresh.check()
            }
    }
}
@MainActor final class BridgeModel: ObservableObject {
    @Published var devices:[Target] = []
    @Published var target:Target?
    @Published var pending:[Offer] = []
    @Published var queue:[URL] = []
    @Published var status = ""
    @Published var progress:Double?
    @Published var busy = false
    @Published var lastReceivedFile:URL?
    var task:Task<Void,Never>?
    private let discovery=Discovery()
    private var activeProbes=Set<String>()
    func setDiscoveryEnabled(_ enabled:Bool) {discovery.setEnabled(enabled && !devices.isEmpty)}
    func retryDiscovery(){discovery.restart()}
    private func verifyDiscoveredAddress(_ device:Target,host:String,port:Int,epoch:UUID) {
        let probeKey=device.pin+host+String(port)
        guard (device.host != host || device.port != port),activeProbes.insert(probeKey).inserted else {return}
        Task {
            defer {activeProbes.remove(probeKey)}
            for delaySeconds in [0,2,5] {
                if delaySeconds>0 {try? await Task.sleep(for:.seconds(delaySeconds))}
                guard discovery.current(epoch), devices.contains(device) else{return}
                guard let verified=try? await device.verified(host:host,port:port) else {continue}
                guard discovery.current(epoch),let deviceIndex=devices.firstIndex(of:device) else{return}
                devices[deviceIndex]=verified
                if target?.pin == verified.pin {target=verified}
                saveDevices()
                return
            }
        }
    }
    init(){
        if let data=UserDefaults.standard.data(forKey:"devices"), let saved=try? JSONDecoder().decode([Target].self,from:data){
            var pins=Set<String>()
            devices = saved.filter { device in pins.insert(device.pin).inserted }
            target = devices.first
            try? SharedQueue.remember(target)
        }
        discovery.found={ [weak self] prefix,host,port,generation in
            guard let self, prefix.count==10 else{return}
            for device in self.devices where device.pin.hasPrefix(prefix) {
                self.verifyDiscoveredAddress(device,host:host,port:port,epoch:generation)
            }
        }
        reloadQueue()
    }
    func saveDevices(){
        try? SharedQueue.remember(target)
        if let device = target {
            devices.removeAll { $0.pin == device.pin }
            devices.insert(device, at: 0)
        }
        UserDefaults.standard.set(try? JSONEncoder().encode(devices),forKey:"devices")
    }
    func reloadQueue() {
        queue = (try? SharedQueue.list()) ?? []
    }
    func performAction(_ operation:@escaping @MainActor () async throws -> Void){
        guard !busy else {return}
        busy=true
        task=Task {
            defer {progress=nil;busy=false;reloadQueue()}
            do {try await operation()}
            catch let error as DeliveryFailure {status=error.explanation}
            catch {status=Task.isCancelled ? String(localized:"Queued · Open Bridge to resume.") : String(localized:"Couldn’t finish. Check the network, permissions and device.")}
        }
    }
    func connect(_ code:String){
        performAction {
            self.status=String(localized:"Waiting for desktop approval")
            let paired = try await Client.pair(code,name:UIDevice.current.model)
            if let known = self.devices.first(where: { $0.pin == paired.pin }) {
                self.target = try await known.verified(host:paired.host, port:paired.port)
            } else {
                self.target = paired
            }
            self.saveDevices();self.setDiscoveryEnabled(true);self.status=String(localized:"Paired")
        }
    }
    func updateAddress(_ invitation: String) {
        guard let device = target else { return }
        performAction {
            let candidate = try device.address(in: invitation)
            self.status = String(localized:"Waiting for desktop approval")
            let approved = try await Client.pair(invitation, name: UIDevice.current.model)
            guard candidate.pin == approved.pin, candidate.host == approved.host,
                  candidate.port == approved.port else { throw DeliveryFailure.identity }
            let verified = try await device.verified(host: candidate.host, port: candidate.port)
            _ = try device.address(in: invitation)
            try Task.checkCancellation()
            guard self.target == device, self.devices.contains(device) else { throw DeliveryFailure.wrongTarget }
            self.target = verified
            self.saveDevices()
            self.status = String(localized:"Connection updated")
        }
    }
    func makeClient() throws -> Client {
        guard let target else {throw BridgeError.denied}
        return try Client(target)
    }
    func sendQueuedFile(_ file: URL, again: Bool = false) {
        performAction {
            let client=try self.makeClient()
            defer {client.close()}
            let queueDirectory = file.deletingLastPathComponent()
            self.status=String(localized:"Waiting for recipient approval")
            try await client.deliver(file, again: again, cancelOnStop: true) { fractionSent in
                Task { @MainActor in self.progress = fractionSent }
            }
            self.status = String(localized: "Delivered")
            self.saveDevices()
            try FileManager.default.removeItem(at:queueDirectory)
        }
    }
    func enqueueFile(_ url: URL, kind: String = "file") throws {
        _ = try SharedQueue.add(url,kind:kind)
        status = String(localized: "Queued")
        reloadQueue()
    }
    func enqueueData(_ bytes: Data, name: String, kind: String) throws {
        let url=URL.temporaryDirectory.appending(path:name)
        try bytes.write(to:url,options:.completeFileProtection)
        defer {try? FileManager.default.removeItem(at:url)}
        try enqueueFile(url,kind:kind)
    }
}
private struct PollContext: Equatable {
    let device: Target?
    let active: Bool
}

struct HomeView:View {
    @StateObject var model=BridgeModel()
    @Environment(\.horizontalSizeClass) private var width
    private enum Tab: Hashable { case send, remote, monitor, devices }
    @State private var tab: Tab = .send
    @Environment(\.scenePhase) var scene
    @State var code = ""
    @State var text = ""
    @State var picker = false
    @State var scanner = false
    @State var camera = false
    @State var qr = false
    @State var photo:PhotosPickerItem?
    @State var pages:[UIImage]=[]
    @State private var originalPhoto: Data?
    @State private var originalName="Photo.heic"
    @State private var resizeChoice=false
    @State var pageName=String(localized:"Document")
    @State var quality=0.8
    @State var editing=false
    @State private var reducePNG=false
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
                                model.saveDevices()
                            } label: {
                                HStack {
                                    Label(device.name,systemImage:"desktopcomputer")
                                    Spacer()
                                    if device.pin == model.target?.pin {
                                        Image(systemName:"checkmark.circle.fill")
                                    }
                                }.frame(minHeight:44)
                            }.disabled(model.busy)
                        }.navigationTitle("Devices")
                    } detail: {
                        send.navigationTitle("Send")
                    }
                } else {
                    NavigationStack {send.navigationTitle("Send")}
                }
            }.tabItem{Label("Send",systemImage:"paperplane")}.tag(Tab.send)
            NavigationStack {RemoteControlView(model:model)}.tabItem{Label("Remote",systemImage:"hand.tap")}.tag(Tab.remote)
            NavigationStack {SystemMonitorView(model:model)}.tabItem{Label("Monitor",systemImage:"gauge")}.tag(Tab.monitor)
            NavigationStack {devices.navigationTitle("Devices")}.tabItem{Label("Devices",systemImage:"desktopcomputer")}.tag(Tab.devices)
        }.onChange(of:model.target?.pin) { _,_ in
            model.pending = []
            model.lastReceivedFile = nil
            receivedLink = nil
        }.onChange(of:scene,initial:true) { _, scenePhase in
            model.setDiscoveryEnabled(scenePhase == .active)
            if scenePhase == .active {model.reloadQueue()}
            if scenePhase == .background {FolderRefresh.schedule()}
        }
        .safeAreaInset(edge:.top){
            if !model.status.isEmpty || model.busy {
                HStack{Text(model.status).font(.footnote);if let progress=model.progress {ProgressView(value:progress)}
                    if model.busy {Button("Cancel"){model.task?.cancel()}}
                    else {Button(String(localized:"Close")){model.status=""}}}.padding(8).background(.thinMaterial)
            }
        }
    }
    var devices:some View {
        List {
            Section("Pair"){
                if !model.devices.isEmpty { Button("Retry now"){model.retryDiscovery()} }
                Button("Scan QR code"){qr=true}.disabled(!DataScannerViewController.isSupported || !DataScannerViewController.isAvailable)
                TextField("Invitation",text:$code,axis:.vertical).textInputAutocapitalization(.never).autocorrectionDisabled()
                Text("This device’s fingerprint").font(.caption)
                Text((try? Client.localPin()) ?? String(localized:"Keychain unavailable")).font(.caption.monospaced()).textSelection(.enabled)
                Button("Connect"){model.connect(code);code=""}.disabled(code.isEmpty || model.busy)
                if let selected = model.target {
                    Button("Update connection · \(selected.name)") {
                        model.updateAddress(code)
                        code = ""
                    }.disabled(code.isEmpty || model.busy)
                }
            }
            ForEach(model.devices){ device in
                Button {model.target=device;model.saveDevices();tab = .send} label:{VStack(alignment:.leading){Text(device.name);Text(device.pin).font(.caption2)}}.disabled(model.busy)
                .swipeActions { Button("Forget",role:.destructive){FolderRefresh.clear(device.pin);model.devices.removeAll{$0==device};if model.target == device {model.target=model.devices.first};model.saveDevices()}.disabled(model.busy) }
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
                Button {tab = .devices} label: {
                    Label("Connect your first device",systemImage:"plus").frame(minHeight:44)
                }
            } else {
                VStack(alignment:.leading,spacing:4) {
                    Text("Send to").font(.caption).opacity(0.85)
                    Menu {
                        ForEach(model.devices) { device in
                            Button {model.target=device;model.saveDevices()} label: {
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
                        tile("Photo",icon:"photo.on.rectangle",tint:.purple)
                    }
                    Button {picker=true} label:{tile("File",icon:"folder.fill",tint:.blue)}
                    Button {camera=true} label:{tile("Camera",icon:"camera.fill",tint:.teal)}
                        .disabled(!UIImagePickerController.isSourceTypeAvailable(.camera))
                    Button {scanner=true} label:{tile("Scan document",icon:"doc.viewfinder",tint:.orange)}
                        .disabled(!VNDocumentCameraViewController.isSupported)
                }.buttonStyle(.plain).disabled(model.busy)
            }.listRowInsets(EdgeInsets(top:6,leading:0,bottom:6,trailing:0))
                .listRowSeparator(.hidden).listRowBackground(Color.clear)
            Section("Clipboard and links") {
                TextField("Text or link",text:$text,axis:.vertical).textInputAutocapitalization(.never)
                Button("Queue for clipboard"){model.performAction{try model.enqueueData(Data(text.utf8),name:"Clipboard.txt",kind:"clipboard")}}.disabled(text.isEmpty)
                Button("Queue as a link"){model.performAction{try model.enqueueData(Data(text.utf8),name:"Link.txt",kind:"link")}}.disabled(!["http","https"].contains(URL(string:text)?.scheme?.lowercased() ?? ""))
            }
            if let target = model.target {
                NavigationLink("Import from folder") {
                    FolderImport(target:target).id(target.pin + target.host + String(target.port))
                }
                if let token = UserDefaults.standard.string(forKey:"hint." + target.pin),
                   token != UserDefaults.standard.string(forKey:"seen." + target.pin) {
                    Text("The folder may have changed. Refresh the preview.").font(.caption)
                }
            }
            Section("Queued"){
                ForEach(model.queue,id:\.self){queuedFile in
                    let entry = try? QueueEntry.read(queuedFile)
                    let bound = entry?.pin == nil || entry?.pin == model.target?.pin
                    VStack(alignment:.leading,spacing:4) {
                        Text(queuedFile.lastPathComponent).font(.headline)
                        if entry?.kind=="file" && ["heic","heif","jpg","jpeg","png"].contains(queuedFile.pathExtension.lowercased()){
                            Button("Resize for clipboard") {
                                model.performAction {
                                    let data=try Data(contentsOf:queuedFile,options:.mappedIfSafe)
                                    let image=try ClipboardImage.decode(data,limit:12_000_000,reduce:true)
                                    try model.enqueueData(ClipboardImage.png(image,reduce:true),name:"Photo.png",kind:"clipboard")
                                }
                            }.buttonStyle(.bordered).disabled(!bound || model.busy)
                        }
                        if let decision=entry?.decision {Text(decision.explanation).foregroundStyle(.secondary)}
                        if !bound {Text(DeliveryFailure.wrongTarget.explanation).font(.caption)}
                        Button {model.sendQueuedFile(queuedFile,again:entry?.decision != nil)} label:{
                            Label(entry?.decision == nil ? String(localized:"Send"):String(localized:"Send again"),systemImage:"arrow.up.circle.fill")
                                .frame(minHeight:44)
                        }.disabled(model.target==nil || model.busy || !bound)
                    }
                    .swipeActions {Button("Delete",role:.destructive){model.performAction { let lease=try QueueLease(queuedFile);defer{withExtendedLifetime(lease){}}
                        try FileManager.default.removeItem(at:queuedFile.deletingLastPathComponent()) }}.disabled(model.busy)}
                }
            }
            Section("Incoming requests"){
                ForEach(model.pending){offer in
                    VStack(alignment:.leading){
                        Text(offer.name)
                        HStack{
                            Button("Accept"){model.performAction{
                                let client=try model.makeClient();defer{client.close()}
                                let received=try await client.receive(offer)
                                guard model.target == client.target else { throw DeliveryFailure.wrongTarget }
                                model.lastReceivedFile=received;receivedKind=offer.kind;receivedLink=nil
                                if offer.kind=="link",let url=URL(string:try String(contentsOf:received,encoding:.utf8)),
                                   ["https","http"].contains(url.scheme?.lowercased() ?? ""),url.host != nil,
                                   url.user==nil,url.password==nil {receivedLink=url}
                                model.status=String(localized:"Delivered")
                            }}
                            Button("Decline"){model.performAction{
                                let client=try model.makeClient();defer{client.close()}
                                _=try await client.command("decline/"+offer.id)
                            }}
                        }.buttonStyle(.bordered)
                    }
                }
                if let url=model.lastReceivedFile {
                    if receivedKind=="clipboard" {
                        Button("Copy"){
                            if url.pathExtension.lowercased()=="png",let image=UIImage(contentsOfFile:url.path) {
                                UIPasteboard.general.image=image
                            }else if let text=try? String(contentsOf:url,encoding:.utf8){UIPasteboard.general.string=text}
                        }
                    }else if let link=receivedLink {
                        Text(link.host(percentEncoded:true) ?? "")
                        Text(link.absoluteString).font(.caption)
                        Button("Open"){openURL(link)}
                        Button("Copy"){UIPasteboard.general.url=link}
                        Button("Decline"){model.lastReceivedFile=nil;receivedLink=nil}
                    }else {ShareLink(item:url)}
                }
            }
        }
        .task(id: PollContext(device:model.target, active: scene == .active)){
            model.pending=[]
            guard scene == .active else { return }
            var failures = 0
            guard let client=try? model.makeClient() else {return}
            defer {client.close()}
            while !Task.isCancelled{
                if scene == .active {
                    do {
                        let items = try await client.poll()
                        guard !Task.isCancelled, scene == .active, model.target == client.target else {return}
                        model.pending = items
                        failures = 0
                    } catch {
                        guard !Task.isCancelled, model.target == client.target else {return}
                        model.pending = []
                        failures = min(failures + 1, 3)
                    }
                }
                try? await Task.sleep(for:.seconds(3 << failures))
            }
        }
        .fileImporter(isPresented:$picker,allowedContentTypes:[.item],allowsMultipleSelection:true){ result in
            model.performAction { for url in try result.get() {
                let access=url.startAccessingSecurityScopedResource()
                defer {if access {url.stopAccessingSecurityScopedResource()}}
                try model.enqueueFile(url)
            }}
        }
        .onChange(of:photo){_,item in
            guard let item else {return}
            photo=nil
            model.performAction {
                guard let photoData=try await item.loadTransferable(type:Data.self) else {throw BridgeError.invalid}
                originalPhoto=photoData
                originalName="Photo."+(item.supportedContentTypes.first?.preferredFilenameExtension ?? "heic")
                do {
                    pages=[try ClipboardImage.decode(photoData,limit:12_000_000,reduce:false)]
                    editing=true
                } catch DeliveryFailure.tooLarge {resizeChoice=true}
            }
        }
        .sheet(isPresented:$scanner){DocumentScanner{images in scanner=false;originalPhoto=nil;pages=images;editing = !images.isEmpty}}
        .sheet(isPresented:$camera){PhotoCapture{images in camera=false;originalPhoto=nil;pages=images;editing = !images.isEmpty}}
        .sheet(isPresented:$editing){editor}
        .confirmationDialog("Large photo",isPresented:$resizeChoice){
            Button("Resize for clipboard"){
                model.performAction {
                    guard let originalPhoto else {throw DeliveryFailure.invalid}
                    pages=[try ClipboardImage.decode(originalPhoto,limit:12_000_000,reduce:true)]
                    editing=true
                }
            }
            Button("Send original file"){
                model.performAction {
                    guard let originalPhoto else {throw DeliveryFailure.invalid}
                    try model.enqueueData(originalPhoto,name:originalName,kind:"file")
                }
            }
            Button("Cancel",role:.cancel){originalPhoto=nil}
        }
    }
    var editor:some View {
        NavigationStack{
            List{
                ForEach(pages.indices,id:\.self){i in
                    VStack {Image(uiImage:pages[i]).resizable().scaledToFit().frame(maxHeight:250)
                        Button("Rotate"){
                            let original=pages[i]
                            let size=CGSize(width:original.size.height,height:original.size.width)
                            pages[i]=UIGraphicsImageRenderer(size:size).image {context in
                                context.cgContext.translateBy(x:size.width,y:0);context.cgContext.rotate(by:.pi/2)
                                original.draw(at:.zero)
                            }
                        }
                    }
                }.onDelete{pages.remove(atOffsets:$0)}.onMove{pages.move(fromOffsets:$0,toOffset:$1)}
                TextField("File name",text:$pageName)
                Slider(value:$quality,in:0.3...1).accessibilityLabel("Quality")
                if let first=pages.first {
                    Button("PNG · Send to clipboard"){model.performAction{
                        do {
                            try model.enqueueData(ClipboardImage.png(first),name:"Photo.png",kind:"clipboard")
                            editing=false
                        } catch DeliveryFailure.tooLarge {reducePNG=true}
                    }}
                    .confirmationDialog("Large photo",isPresented:$reducePNG){
                        Button("Resize for clipboard"){
                            model.performAction {
                                try model.enqueueData(ClipboardImage.png(first,reduce:true),name:"Photo.png",kind:"clipboard")
                                editing=false
                            }
                        }
                        Button("Send original file"){
                            model.performAction {
                                if let originalPhoto {try model.enqueueData(originalPhoto,name:originalName,kind:"file")}
                                else if let png=first.pngData(){try model.enqueueData(png,name:"Photo.png",kind:"file")}
                                else {throw DeliveryFailure.invalid}
                                editing=false
                            }
                        }
                        Button("Cancel",role:.cancel){}
                    }
                    if let originalPhoto {
                        Button("Send original file"){
                            model.performAction {try model.enqueueData(originalPhoto,name:originalName,kind:"file");editing=false}
                        }
                    }
                    Button("JPEG · File"){model.performAction{
                        guard let data=first.jpegData(compressionQuality:quality) else {throw BridgeError.invalid}
                        try model.enqueueData(data,name:"Photo.jpg",kind:"file")
                    };editing=false}
                    Button("Create PDF"){
                        let images=pages
                        model.performAction {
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
                            try model.enqueueFile(url);try? FileManager.default.removeItem(at:url)
                        }
                        editing=false
                    }
                }
            }.navigationTitle("Preview").toolbar{EditButton()}
        }
    }
}
