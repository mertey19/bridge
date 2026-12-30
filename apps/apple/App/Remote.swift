import SwiftUI
import BridgeKit

struct SystemMonitorView:View {
    @ObservedObject var model:BridgeModel
    @State var reading:[String:Any]=[:]
    @State var live=false
    @Environment(\.scenePhase) var scene
    func display(_ metric:String)->String{
        guard let value=reading[metric] as? Double,live else {return "—"}
        return metric=="cpu" ? String(format:"%.1f %%",value):String(format:"%.2f GiB",value/1073741824)
    }
    var body:some View {
        List {
            Text(live ? "Canlı":"Bağlantı veya izleme izni gerekli")
            if let at=reading["at"] as? Double {Text(Date(timeIntervalSince1970:at/1000),style:.time)}
            LabeledContent("CPU",value:display("cpu"))
            LabeledContent("RAM",value:display("ram")+" / "+display("ramTotal"))
            LabeledContent("Disk",value:display("disk")+" / "+display("diskTotal"))
            LabeledContent("GPU",value:live ? ((reading["gpu"] as? Double).map{String(format:"%.1f %%",$0)} ?? (reading["gpuStatus"] as? String == "permission" ? "İzin gerekli":"Desteklenmiyor")):"—")
            LabeledContent("Sıcaklık",value:"Desteklenmiyor")
            Text(reading["source"] as? String ?? "").font(.caption)
        }.navigationTitle("İzle").task(id:model.target?.pin){
            live=false
            guard let client=try? model.client() else {return}
            defer {client.close()}
            while !Task.isCancelled {
                if scene == .active,let response=try? await client.command("monitor"){
                    reading=response;live=true
                }else{live=false}
                try? await Task.sleep(for:.seconds(2))
            }
        }
    }
}
struct RemoteControlView:View {
    @ObservedObject var model:BridgeModel
    @State var mode="media",label="",text="",session=""
    @State var active=false,drag=false,connected=false,canSeek=false
    @State var start=Date()
    @State var point=CGSize.zero
    @State var sensitivity=1.0
    @Environment(\.scenePhase) var phase
    func command(_ op:String,_ data:[String:Any]=[:]){
        guard let client=try? model.client() else {return}
        let id=UUID().uuidString.lowercased()
        let group=mode
        var payload=data
        payload["id"]=id;payload["op"]=op;payload["session"]=session
        payload["at"]=Int(Date().timeIntervalSince1970*1000)
        Task {
            defer {client.close()}
            do {
                let response=try await client.command(group,payload)
                connected=true
                if op=="request" {session=id}
                if op=="start" {start=Date()}
                if op=="stop" {active=false;session=""}
                if let status=response["status"] as? String {
                    active=status=="active";label=active ? "Etkin":"Onay bekleniyor"
                }else if let volume=response["volume"] as? Int {
                    label="Ses %\(volume)"+(response["muted"] as? Bool == true ? " · Sessiz":"")
                }else {
                    label=[response["name"],response["state"],response["title"]].compactMap{$0 as? String}.joined(separator:" · ")
                    canSeek=response["canSeek"] as? Bool ?? false
                    if let time=response["position"] as? Double,let duration=response["duration"] as? Double,duration>0{label += " \(Int(time)) / \(Int(duration)) s"}
                }
            }catch {connected=false;label="Hedefi, odağı ve izni kontrol et."
                if op=="heartbeat" || op=="stop"{active=false;session=""}
            }
        }
    }
    var body:some View {
        ScrollView {
            VStack(spacing:16){
                Picker("Kumanda",selection:$mode){
                    Text("Medya").tag("media");Text("Sunum").tag("presentation");Text("Giriş").tag("input")
                }.pickerStyle(.segmented).disabled(!session.isEmpty)
                Text(model.target?.name ?? "Cihaz seç")
                Text(label).accessibilityLabel(connected ? "Bağlı "+label:label)
                if mode=="input"{
                    Text("Windows · Yalnızca Not Defteri ön plandayken")
                    if session.isEmpty {Button("Kontrol iste"){command("request")}}
                    else {Button("Durdur",role:.destructive){command("stop")}}
                    if active {
                        RoundedRectangle(cornerRadius:16).fill(.quaternary).frame(height:220)
                            .overlay(Text("Dokunmatik yüzey"))
                            .gesture(DragGesture(minimumDistance:2).onChanged{v in
                                let dx=Int((v.translation.width-point.width)*sensitivity)
                                let dy=Int((v.translation.height-point.height)*sensitivity)
                                point=v.translation
                                command("move",["x":dx,"y":dy])
                            }.onEnded{_ in point = .zero})
                            .onTapGesture {command("tap")}
                        Slider(value:$sensitivity,in:0.5...3).accessibilityLabel("Hassasiyet")
                        HStack{
                            Button("Sağ tık"){command("right")}
                            Button(drag ? "Bırak":"Tut"){drag.toggle();command(drag ? "down":"up")}
                            Button("↑"){command("scroll",["y":120])}
                            Button("↓"){command("scroll",["y":-120])}
                        }
                        TextField("Metin",text:$text).textFieldStyle(.roundedBorder)
                        Button("Yaz"){command("text",["text":text]);text=""}
                    }
                }else{
                    if mode=="presentation"{
                        Text(start,style:.timer).monospacedDigit()
                        Button("Başlat"){command("start")}
                        Button("Karart · PowerPoint"){command("black")}
                        Button("Çık"){command("exit")}
                    }else {
                        Button("Etkin oynatıcı"){command("status")}
                        Button("Oynat / Duraklat"){command("toggle")}
                        if canSeek { HStack{Button("−10 s"){command("rewind")};Button("+10 s"){command("forward")}} }
                        HStack{Button("Ses −"){command("quieter")};Button("Sessiz"){command("mute")};Button("Ses +"){command("louder")}}
                    }
                    HStack{Button("Geri"){command("previous")};Button("İleri"){command("next")}}
                }
            }.padding().buttonStyle(.bordered).controlSize(.large).disabled(model.target==nil)
        }.navigationTitle("Kumanda")
        .task(id:session){
            while !session.isEmpty && !Task.isCancelled {
                try? await Task.sleep(for:.seconds(1))
                if !Task.isCancelled && phase == .active {command("heartbeat")}
            }
        }.onDisappear{if !session.isEmpty {command("stop")}}
        .onChange(of:phase){_,state in if state != .active && !session.isEmpty {command("stop")}}
    }
}
