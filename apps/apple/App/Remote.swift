import SwiftUI
import UIKit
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
    private func usage(_ key:String, total:String? = nil) -> some View {
        let readingValue = reading[key] as? Double
        let capacity = total.flatMap { reading[$0] as? Double } ?? 100
        return VStack(alignment:.leading, spacing:10) {
            HStack {
                Text(key.uppercased()).font(.headline)
                Spacer()
                Text(display(key) + (total.map { " / " + display($0) } ?? ""))
                    .font(.callout.monospacedDigit()).foregroundStyle(.secondary)
            }
            if live, let readingValue, capacity > 0 {
                ProgressView(value:min(max(readingValue / capacity,0),1)).tint(.blue)
            }
        }.padding(.vertical,7)
    }
    var body:some View {
        List {
            Section {
            Label(model.target?.name ?? String(localized:"Bir cihaz seç"),systemImage:"desktopcomputer").font(.headline)
            Text(live ? String(localized:"Canlı"):String(localized:"Bağlantı veya izleme izni gerekli")).foregroundStyle(live ? Color.green : Color.secondary)
            if let at=reading["at"] as? Double {Text(Date(timeIntervalSince1970:at/1000),style:.time)}
            }
            Section("Sistem") {
                usage("cpu")
                usage("ram",total:"ramTotal")
                usage("disk",total:"diskTotal")
            }
            Section("Sensörler") {
            LabeledContent("GPU",value:live ? ((reading["gpu"] as? Double).map{String(format:"%.1f %%",$0)} ?? (reading["gpuStatus"] as? String == "permission" ? String(localized:"İzin gerekli"):String(localized:"Desteklenmiyor"))):"—")
            LabeledContent(String(localized:"Sıcaklık"),value:String(localized:"Desteklenmiyor"))
            }
            Text(reading["source"] as? String ?? "").font(.caption).foregroundStyle(.secondary)
        }.navigationTitle("İzle").task(id:model.target?.pin){
            live=false
            guard let client=try? model.client() else {return}
            defer {client.close()}
            while !Task.isCancelled {
                if scene == .active,let response=try? await client.command("monitor"), !Task.isCancelled, scene == .active {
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
    @State private var start:Date?
    @State private var slideNumber:Int?
    @State private var blackScreen=false
    @State private var playbackBusy=false
    @State private var playerKey:String?
    @State private var canToggle=true, canNext=true, canPrevious=true
    @State private var feedbackCount=0
    @AppStorage("slideFeedback") private var slideFeedback=true
    @State private var motionPending = false
    @State var sensitivity=1.0
    @Environment(\.scenePhase) var phase
    func command(_ op:String,_ data:[String:Any]=[:]){
        if mode != "input" && playbackBusy { return }
        let motion = op == "move" || op == "scroll"
        if motion && motionPending {return}
        guard let client=try? model.client() else {return}
        if motion {motionPending=true}
        let currentSession=session
        let id=UUID().uuidString.lowercased()
        let group=mode
        if group != "input" { playbackBusy=true }
        var payload=data
        if group == "media", let playerKey, ["toggle","next","previous","rewind","forward"].contains(op) {
            payload["player"]=playerKey
        }
        payload["id"]=id;payload["op"]=op;payload["session"]=session
        payload["at"]=Int(Date().timeIntervalSince1970*1000)
        Task {
            defer {client.close();if group != "input" {playbackBusy=false};if motion {motionPending=false}}
            do {
                let response=try await client.command(group,payload)
                guard group==mode, client.target.pin==model.target?.pin, currentSession==session else {return}
                connected=true
                if group=="media", let player=response["player"] as? String {
                    playerKey=player
                    canToggle=response["canToggle"] as? Bool ?? true
                    canNext=response["canNext"] as? Bool ?? true
                    canPrevious=response["canPrevious"] as? Bool ?? true
                }
                if group=="presentation" {
                    slideNumber=response["slide"] as? Int
                    blackScreen=response["black"] as? Bool ?? false
                    if op=="exit" {start=nil;slideNumber=nil}
                    if slideFeedback && ["next","previous"].contains(op) {feedbackCount += 1}
                }
                if op=="request" {session=id}
                if op=="start" {start=Date()}
                if op=="stop" {active=false;session="";drag=false;connected=false;label=String(localized:"Durduruldu");return}
                if let status=response["status"] as? String {
                    active=status=="active";label=active ? String(localized:"Etkin"):String(localized:"Onay bekleniyor")
                }else if let volume=response["volume"] as? Int {
                    label=String(localized:"Ses")+" \(volume)%"+(response["muted"] as? Bool == true ? " · "+String(localized:"Sessiz"):"")
                }else {
                    label=[response["name"],response["state"],response["title"]].compactMap{$0 as? String}.joined(separator:" · ")
                    canSeek=response["canSeek"] as? Bool ?? false
                    if let time=response["position"] as? Double,let duration=response["duration"] as? Double,duration>0{label += " \(Int(time)) / \(Int(duration)) s"}
                }
            } catch let reason as RemoteFailure {
                guard group==mode, client.target.pin==model.target?.pin, currentSession==session else {return}
                connected=false
                switch reason {
                case .focus: label=String(localized:"Sunum duraklatıldı. Bilgisayarda slayt gösterisini öne getir.")
                case .noTarget: playerKey=nil;label=group=="media" ? String(localized:"Etkin oynatıcı bulunamadı.") : String(localized:"Açık bir sunum seç.")
                case .unsupported: label=String(localized:"Bu işlem desteklenmiyor.")
                case .busy: label=String(localized:"Önceki komut işleniyor.")
                case .expired: label=String(localized:"Komutun süresi doldu.")
                }
                if group=="input" {active=false;session=""}
            }catch {
                guard group==mode, client.target.pin==model.target?.pin, currentSession==session else {return}
                connected=false;label=String(localized:"Hedefi, bağlantıyı ve izni kontrol et.")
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
                HStack(spacing:14) {
                    Image(systemName:mode=="presentation" ? "rectangle.on.rectangle" : mode=="media" ? "waveform" : "cursorarrow.motionlines")
                        .font(.title2).frame(width:46,height:46).background(.white.opacity(0.14),in:RoundedRectangle(cornerRadius:14))
                    VStack(alignment:.leading,spacing:5) {
                        Text(model.target?.name ?? String(localized:"Cihaz seç")).font(.headline)
                        Text(label.isEmpty ? String(localized:"Komut bekleniyor") : label).font(.subheadline)
                        if connected {Label("Bağlı",systemImage:"checkmark.circle").font(.caption)}
                    }
                    Spacer()
                    if playbackBusy {ProgressView().tint(.white)}
                }.padding(18).foregroundStyle(.white)
                 .background(LinearGradient(colors:[Color(red:0.09,green:0.19,blue:0.43),.blue],startPoint:.leading,endPoint:.trailing),in:RoundedRectangle(cornerRadius:20))
                if mode=="input"{
                    Text("Windows · Yalnızca Not Defteri ön plandayken")
                    if session.isEmpty {Button("Kontrol iste"){command("request")}}
                    else {Button("Durdur",role:.destructive){command("stop")}}
                    if active {
                        TouchSurface(sensitivity: CGFloat(sensitivity), send: command)
                            .frame(height:220)
                            .background(Color.blue.opacity(0.08),in:RoundedRectangle(cornerRadius:20))
                            .overlay {
                                VStack(spacing:10) {
                                    Image(systemName:"hand.draw").font(.largeTitle).foregroundStyle(.blue)
                                    Text("Dokunmatik yüzey").font(.headline)
                                    Text("İki parmakla kaydır veya sağ tıkla").font(.caption)
                                }.allowsHitTesting(false)
                            }
                            .accessibilityLabel("Dokunmatik yüzey")
                        Button("Sol tık"){command("tap")}
                        Slider(value:$sensitivity,in:0.5...3).accessibilityLabel("Hassasiyet")
                        HStack{
                            Button("Sağ tık"){command("right")}
                            Button(drag ? String(localized:"Bırak"):String(localized:"Tut")){drag.toggle();command(drag ? "down":"up")}
                            Button("↑"){command("scroll",["y":120])}
                            Button("↓"){command("scroll",["y":-120])}
                        }
                        TextField("Metin",text:$text).textFieldStyle(.roundedBorder)
                        Button("Yaz"){command("text",["text":text]);text=""}
                    }
                }else{
                    if mode=="presentation"{
                        HStack {
                            VStack(alignment:.leading) {
                                Text("Slayt").font(.caption).foregroundStyle(.secondary)
                                Text(slideNumber.map{String($0)} ?? "—").font(.system(.largeTitle,design:.rounded,weight:.bold))
                            }
                            Spacer()
                            if let start { Text(start,style:.timer).font(.title2.monospacedDigit()) }
                        }.padding(.horizontal)
                        HStack {
                            Button {command("start")} label:{Label("Başlat",systemImage:"play.fill")}
                            Button {command("black")} label:{Image(systemName:blackScreen ? "sun.max" : "moon.fill")}
                            .accessibilityLabel(blackScreen ? String(localized:"Ekranı aç"):String(localized:"Karart"))
                            Button("Çık",role:.destructive){command("exit")}
                        }
                        Button("Sunum bilgisini yenile"){command("status")}.buttonStyle(.plain)
                        Toggle("Slayt geçişinde titreşim",isOn:$slideFeedback).font(.subheadline)
                    }else {
                        Button("Etkin oynatıcı"){command("status")}
                        Button("Ses düzeyi"){command("volume")}
                        Button("Oynat / Duraklat"){command("toggle")}.disabled(!canToggle)
                        if canSeek { HStack{Button("−10 s"){command("rewind")};Button("+10 s"){command("forward")}} }
                        HStack {
                            Button {command("quieter")} label:{Image(systemName:"speaker.wave.1")}
                                .accessibilityLabel("Ses −")
                            Button {command("mute")} label:{Image(systemName:"speaker.slash")}
                                .accessibilityLabel("Sesi kapat veya aç")
                            Button {command("louder")} label:{Image(systemName:"speaker.wave.3")}
                                .accessibilityLabel("Ses +")
                        }
                    }
                    HStack(spacing:14){
                        Button {command("previous")} label:{Label("Geri",systemImage:"chevron.left").frame(maxWidth:.infinity,minHeight:60)}
                            .disabled(mode=="media" && !canPrevious)
                        Button {command("next")} label:{Label("İleri",systemImage:"chevron.right").frame(maxWidth:.infinity,minHeight:60)}
                            .buttonStyle(.borderedProminent)
                            .disabled(mode=="media" && !canNext)
                    }.disabled(playbackBusy)
                }
            }.padding().buttonStyle(.bordered).controlSize(.large).disabled(model.target==nil)
        }.navigationTitle("Kumanda")
        .sensoryFeedback(.selection,trigger:feedbackCount)
        .onChange(of:session){_,value in if value.isEmpty {drag=false}}
        .onChange(of:mode){_,_ in label="";connected=false;canSeek=false;canPrevious=true;canNext=true;canToggle=true;playerKey=nil}
        .onChange(of:model.target?.pin){_,_ in label="";connected=false;session="";active=false;slideNumber=nil;start=nil;playerKey=nil;canSeek=false;canPrevious=true;canNext=true;canToggle=true;blackScreen=false;drag=false}
        .task(id:session){
            while !session.isEmpty && !Task.isCancelled {
                try? await Task.sleep(for:.seconds(1))
                if !Task.isCancelled && phase == .active {command("heartbeat")}
            }
        }.onDisappear{if !session.isEmpty {command("stop")}}
        .onChange(of:phase){_,state in if state != .active && !session.isEmpty {command("stop")}}
    }
}
