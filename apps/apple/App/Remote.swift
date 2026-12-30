import SwiftUI
import UIKit
import BridgeKit

struct SystemMonitorView:View {
    @ObservedObject var model:BridgeModel
    @State var reading:[String:Any]=[:]
    @State var live=false
    @State private var status = ""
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
            Label(model.target?.name ?? String(localized:"Choose a device"),systemImage:"desktopcomputer").font(.headline)
            Text(live ? String(localized:"Live"):status).foregroundStyle(live ? Color.green : Color.secondary)
            if let at=reading["at"] as? Double {Text(Date(timeIntervalSince1970:at/1000),style:.time)}
            }
            Section("System") {
                usage("cpu")
                usage("ram",total:"ramTotal")
                usage("disk",total:"diskTotal")
            }
            Section("Sensors") {
            LabeledContent("GPU",value:live ? ((reading["gpu"] as? Double).map{String(format:"%.1f %%",$0)} ?? (reading["gpuStatus"] as? String == "permission" ? String(localized:"Permission required"):String(localized:"Unsupported"))):"—")
            LabeledContent(String(localized:"Temperature"),value:String(localized:"Unsupported"))
            }
            Text(reading["source"] as? String ?? "").font(.caption).foregroundStyle(.secondary)
        }.navigationTitle("Monitor").task(id:model.target){
            live = false
            reading = [:]
            status = String(localized:"Check the connection and monitoring permission")
            guard let client = try? model.client() else { return }
            defer { client.close() }
            while !Task.isCancelled {
                if scene == .active {
                    do {
                        let response = try await client.command("monitor")
                        guard !Task.isCancelled, client.target == model.target else { return }
                        if scene == .active, let at = response["at"] as? Double,
                           abs(Date().timeIntervalSince1970 * 1000 - at) <= 15000 {
                            reading = response
                            live = true
                        } else {
                            live = false
                            status = String(localized:"Reading out of date")
                        }
                    } catch {
                        guard !Task.isCancelled, client.target == model.target else { return }
                        live = false
                        status = (error as? DeliveryFailure) == .permission
                            ? String(localized:"Permission required") : String(localized:"Offline")
                    }
                } else { live = false }
                try? await Task.sleep(for:.seconds(2))
            }
        }
    }
}
struct RemoteControlView:View {
    @ObservedObject var model:BridgeModel
    @State var mode="media",label="",text="",session=""
    @State var active=false,drag=false,connected=false,canSeek=false
    @State private var textOnly = false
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
                guard group==mode, client.target==model.target, currentSession==session else {return}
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
                if op=="request" {session=id; textOnly=response["textOnly"] as? Bool ?? false}
                if op=="start" {start=Date()}
                if op=="stop" {active=false;session="";drag=false;connected=false;label=String(localized:"Stopped");return}
                if let status=response["status"] as? String {
                    active=status=="active";label=active ? String(localized:"Active"):String(localized:"Awaiting approval")
                }else if let volume=response["volume"] as? Int {
                    label=String(localized:"Volume")+" \(volume)%"+(response["muted"] as? Bool == true ? " · "+String(localized:"Muted"):"")
                }else {
                    label=[response["name"],response["state"],response["title"]].compactMap{$0 as? String}.joined(separator:" · ")
                    canSeek=response["canSeek"] as? Bool ?? false
                    if let time=response["position"] as? Double,let duration=response["duration"] as? Double,duration>0{label += " \(Int(time)) / \(Int(duration)) s"}
                }
            } catch let reason as RemoteFailure {
                guard group==mode, client.target==model.target, currentSession==session else {return}
                connected=false
                switch reason {
                case .focus: label=String(localized:"Presentation paused. Bring the slide show to the foreground on your computer.")
                case .noTarget: playerKey=nil;label=group=="media" ? String(localized:"No active player found.") : String(localized:"Choose an open presentation.")
                case .unsupported: label=String(localized:"This action is unavailable.")
                case .busy: label=String(localized:"The previous command is still running.")
                case .expired: label=String(localized:"The command expired.")
                }
                if group=="input" {active=false;session=""}
            }catch {
                guard group==mode, client.target==model.target, currentSession==session else {return}
                connected=false;label=String(localized:"Check the device, connection and permission.")
                if op=="heartbeat" || op=="stop"{active=false;session=""}
            }
        }
    }
    var body:some View {
        ScrollView {
            VStack(spacing:16){
                Picker("Remote",selection:$mode){
                    Text("Media").tag("media");Text("Presentation").tag("presentation");Text("Input").tag("input")
                }.pickerStyle(.segmented).disabled(!session.isEmpty)
                HStack(spacing:14) {
                    Image(systemName:mode=="presentation" ? "rectangle.on.rectangle" : mode=="media" ? "waveform" : "cursorarrow.motionlines")
                        .font(.title2).frame(width:46,height:46).background(.white.opacity(0.14),in:RoundedRectangle(cornerRadius:14))
                    VStack(alignment:.leading,spacing:5) {
                        Text(model.target?.name ?? String(localized:"Select a device")).font(.headline)
                        Text(label.isEmpty ? String(localized:"Ready for commands") : label).font(.subheadline)
                        if connected {Label("Connected",systemImage:"checkmark.circle").font(.caption)}
                    }
                    Spacer()
                    if playbackBusy {ProgressView().tint(.white)}
                }.padding(18).foregroundStyle(.white)
                 .background(LinearGradient(colors:[Color(red:0.09,green:0.19,blue:0.43),.blue],startPoint:.leading,endPoint:.trailing),in:RoundedRectangle(cornerRadius:20))
                if mode=="input"{
                    if textOnly && !session.isEmpty {
                        Text("Mac · Text insertion in TextEdit only. Accessibility permission is required.")
                    } else {
                        Text("Windows · Only while Notepad has focus")
                    }
                    if session.isEmpty {Button("Request control"){command("request")}}
                    else {Button("Stop",role:.destructive){command("stop")}}
                    if active && !textOnly {
                        TouchSurface(sensitivity: CGFloat(sensitivity), send: command)
                            .frame(height:220)
                            .background(Color.blue.opacity(0.08),in:RoundedRectangle(cornerRadius:20))
                            .overlay {
                                VStack(spacing:10) {
                                    Image(systemName:"hand.draw").font(.largeTitle).foregroundStyle(.blue)
                                    Text("Trackpad").font(.headline)
                                    Text("Use two fingers to scroll or tap to right-click").font(.caption)
                                }.allowsHitTesting(false)
                            }
                            .accessibilityLabel("Trackpad")
                        Button("Left click"){command("tap")}
                        Slider(value:$sensitivity,in:0.5...3).accessibilityLabel("Sensitivity")
                        HStack{
                            Button("Right click"){command("right")}
                            Button(drag ? String(localized:"Release"):String(localized:"Hold")){drag.toggle();command(drag ? "down":"up")}
                            Button("↑"){command("scroll",["y":120])}
                            Button("↓"){command("scroll",["y":-120])}
                        }
                    }
                    if active {
                        TextField("Text",text:$text).textFieldStyle(.roundedBorder)
                        Button("Type"){command("text",["text":text]);text=""}
                    }
                }else{
                    if mode=="presentation"{
                        HStack {
                            VStack(alignment:.leading) {
                                Text("Slide").font(.caption).foregroundStyle(.secondary)
                                Text(slideNumber.map{String($0)} ?? "—").font(.system(.largeTitle,design:.rounded,weight:.bold))
                            }
                            Spacer()
                            if let start { Text(start,style:.timer).font(.title2.monospacedDigit()) }
                        }.padding(.horizontal)
                        HStack {
                            Button {command("start")} label:{Label("Start",systemImage:"play.fill")}
                            Button {command("black")} label:{Image(systemName:blackScreen ? "sun.max" : "moon.fill")}
                            .accessibilityLabel(blackScreen ? String(localized:"Restore"):String(localized:"Black out"))
                            Button("Exit",role:.destructive){command("exit")}
                        }
                        Button("Refresh presentation"){command("status")}.buttonStyle(.plain)
                        Toggle("Haptics on slide change",isOn:$slideFeedback).font(.subheadline)
                    }else {
                        Button("Active player"){command("status")}
                        Button("Volume level"){command("volume")}
                        Button("Play / Pause"){command("toggle")}.disabled(!canToggle)
                        if canSeek { HStack{Button("−10 s"){command("rewind")};Button("+10 s"){command("forward")}} }
                        HStack {
                            Button {command("quieter")} label:{Image(systemName:"speaker.wave.1")}
                                .accessibilityLabel("Volume −")
                            Button {command("mute")} label:{Image(systemName:"speaker.slash")}
                                .accessibilityLabel("Toggle mute")
                            Button {command("louder")} label:{Image(systemName:"speaker.wave.3")}
                                .accessibilityLabel("Volume +")
                        }
                    }
                    HStack(spacing:14){
                        Button {command("previous")} label:{Label("Previous",systemImage:"chevron.left").frame(maxWidth:.infinity,minHeight:60)}
                            .disabled(mode=="media" && !canPrevious)
                        Button {command("next")} label:{Label("Next",systemImage:"chevron.right").frame(maxWidth:.infinity,minHeight:60)}
                            .buttonStyle(.borderedProminent)
                            .disabled(mode=="media" && !canNext)
                    }.disabled(playbackBusy)
                }
            }.padding().buttonStyle(.bordered).controlSize(.large).disabled(model.target==nil)
        }.navigationTitle("Remote")
        .sensoryFeedback(.selection,trigger:feedbackCount)
        .onChange(of:session){_,value in if value.isEmpty {drag=false}}
        .onChange(of:mode){_,_ in label="";connected=false;canSeek=false;canPrevious=true;canNext=true;canToggle=true;playerKey=nil}
        .onChange(of:model.target){_,_ in label="";connected=false;session="";active=false;slideNumber=nil;start=nil;playerKey=nil;canSeek=false;canPrevious=true;canNext=true;canToggle=true;blackScreen=false;drag=false}
        .task(id:session){
            while !session.isEmpty && !Task.isCancelled {
                try? await Task.sleep(for:.seconds(1))
                if !Task.isCancelled && phase == .active {command("heartbeat")}
            }
        }.onDisappear{if !session.isEmpty {command("stop")}}
        .onChange(of:phase){_,state in if state != .active && !session.isEmpty {command("stop")}}
    }
}
