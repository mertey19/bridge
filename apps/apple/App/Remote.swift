import SwiftUI
import UIKit
import BridgeKit

struct SystemMonitorView:View {
    @ObservedObject var model:BridgeModel
    @State var reading:[String:Any]=[:]
    @State var live=false
    @State private var status = ""
    @Environment(\.scenePhase) var scene
    func formatMetric(_ metric:String)->String{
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
                Text(formatMetric(key) + (total.map { " / " + formatMetric($0) } ?? ""))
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
            if let sampleTimeMs=reading["at"] as? Double {Text(Date(timeIntervalSince1970:sampleTimeMs/1000),style:.time)}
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
            guard let client = try? model.makeClient() else { return }
            defer { client.close() }
            while !Task.isCancelled {
                if scene == .active {
                    do {
                        let response = try await client.command("monitor")
                        guard !Task.isCancelled, client.target == model.target else { return }
                        if scene == .active, let sampleTimeMs = response["at"] as? Double,
                           abs(Date().timeIntervalSince1970 * 1000 - sampleTimeMs) <= 15000 {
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
    @State var mode = "media"
    @State var label = ""
    @State var text = ""
    @State var session = ""
    @State var active = false
    @State var drag = false
    @State var connected = false
    @State var canSeek = false
    @State private var textOnly = false
    @State private var start:Date?
    @State private var slideNumber:Int?
    @State private var presenterOpen=false
    @State private var blackScreen=false
    @State private var playbackBusy=false
    @State private var playerKey:String?
    @State private var canToggle = true
    @State private var canNext = true
    @State private var canPrevious = true
    @State private var feedbackCount=0
    @AppStorage("slideFeedback") private var slideFeedback=true
    @State private var motionPending = false
    @State var sensitivity=1.0
    @Environment(\.scenePhase) var phase
    func sendCommand(_ operation: String, _ arguments: [String: Any] = [:]) {
        if mode != "input" && playbackBusy { return }
        let isMotion = operation == "move" || operation == "scroll"
        if isMotion && motionPending {return}
        guard let client=try? model.makeClient() else {return}
        if isMotion {motionPending=true}
        let currentSession=session
        let commandId=UUID().uuidString.lowercased()
        let commandMode=mode
        if commandMode != "input" { playbackBusy=true }
        var payload=arguments
        if commandMode == "media", let playerKey, ["toggle","next","previous","rewind","forward"].contains(operation) {
            payload["player"]=playerKey
        }
        payload["id"] = commandId
        payload["op"] = operation
        payload["session"] = session
        payload["at"]=Int(Date().timeIntervalSince1970*1000)
        Task {
            defer {client.close();if commandMode != "input" {playbackBusy=false};if isMotion {motionPending=false}}
            do {
                let response=try await client.command(commandMode,payload)
                guard commandMode==mode, client.target==model.target, currentSession==session else {return}
                connected=true
                if operation == "laser" { return }
                if commandMode=="media", let player=response["player"] as? String {
                    playerKey=player
                    canToggle=response["canToggle"] as? Bool ?? true
                    canNext=response["canNext"] as? Bool ?? true
                    canPrevious=response["canPrevious"] as? Bool ?? true
                }
                if commandMode=="presentation" {
                    slideNumber=response["slide"] as? Int
                    blackScreen=response["black"] as? Bool ?? false
                    if operation=="exit" {start=nil;slideNumber=nil}
                    if slideFeedback && ["next","previous"].contains(operation) {feedbackCount += 1}
                }
                if operation=="request" {session=commandId; textOnly=response["textOnly"] as? Bool ?? false}
                if operation=="start" {start=Date()}
                if operation=="stop" {active=false;session="";drag=false;connected=false;label=String(localized:"Stopped");return}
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
                guard commandMode==mode, client.target==model.target, currentSession==session else {return}
                connected=false
                switch reason {
                case .focus: label=String(localized:"Presentation paused. Bring the slide show to the foreground on your computer.")
                case .noTarget: playerKey=nil;label=commandMode=="media" ? String(localized:"No active player found.") : String(localized:"Choose an open presentation.")
                case .unsupported: label=String(localized:"This action is unavailable.")
                case .busy: label=String(localized:"The previous command is still running.")
                case .expired: label=String(localized:"The command expired.")
                }
                if commandMode=="input" {active=false;session=""}
            }catch {
                guard commandMode==mode, client.target==model.target, currentSession==session else {return}
                connected=false;label=String(localized:"Check the device, connection and permission.")
                if operation=="heartbeat" || operation=="stop"{active=false;session=""}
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
                    if session.isEmpty {Button("Request control"){sendCommand("request")}}
                    else {Button("Stop",role:.destructive){sendCommand("stop")}}
                    if active && !textOnly {
                        TouchSurface(sensitivity: CGFloat(sensitivity), send: sendCommand)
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
                        Button("Left click"){sendCommand("tap")}
                        Slider(value:$sensitivity,in:0.5...3).accessibilityLabel("Sensitivity")
                        HStack{
                            Button("Right click"){sendCommand("right")}
                            Button(drag ? String(localized:"Release"):String(localized:"Hold")){drag.toggle();sendCommand(drag ? "down":"up")}
                            Button("↑"){sendCommand("scroll",["y":120])}
                            Button("↓"){sendCommand("scroll",["y":-120])}
                        }
                    }
                    if active {
                        TextField("Text",text:$text).textFieldStyle(.roundedBorder)
                        Button("Type"){sendCommand("text",["text":text]);text=""}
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
                            Button {sendCommand("start")} label:{Label("Start",systemImage:"play.fill")}
                            Button {sendCommand("black")} label:{Image(systemName:blackScreen ? "sun.max" : "moon.fill")}
                            .accessibilityLabel(blackScreen ? String(localized:"Restore"):String(localized:"Black out"))
                            Button("Exit",role:.destructive){sendCommand("exit")}
                        }
                        GeometryReader { area in
                            Label("Tap to point in PowerPoint", systemImage:"scope")
                                .frame(maxWidth:.infinity, maxHeight:.infinity)
                                .background(.red.opacity(0.09), in:RoundedRectangle(cornerRadius:14))
                                .contentShape(Rectangle())
                                .onTapGesture { location in
                                    let x = Int(location.x * 1000 / max(area.size.width, 1))
                                    let y = Int(location.y * 1000 / max(area.size.height, 1))
                                    sendCommand("laser", ["x":x, "y":y])
                                }
                        }.aspectRatio(16.0 / 9.0, contentMode:.fit)
                        Button {presenterOpen=true} label:{Label("Presenter view",systemImage:"arrow.up.left.and.arrow.down.right")}
                        Button("Refresh presentation"){sendCommand("status")}.buttonStyle(.plain)
                        Toggle("Haptics on slide change",isOn:$slideFeedback).font(.subheadline)
                    }else {
                        Button("Active player"){sendCommand("status")}
                        Button("Volume level"){sendCommand("volume")}
                        Button("Play / Pause"){sendCommand("toggle")}.disabled(!canToggle)
                        if canSeek { HStack{Button("−10 s"){sendCommand("rewind")};Button("+10 s"){sendCommand("forward")}} }
                        HStack {
                            Button {sendCommand("quieter")} label:{Image(systemName:"speaker.wave.1")}
                                .accessibilityLabel("Volume −")
                            Button {sendCommand("mute")} label:{Image(systemName:"speaker.slash")}
                                .accessibilityLabel("Toggle mute")
                            Button {sendCommand("louder")} label:{Image(systemName:"speaker.wave.3")}
                                .accessibilityLabel("Volume +")
                        }
                    }
                    HStack(spacing:14){
                        Button {sendCommand("previous")} label:{Label("Previous",systemImage:"chevron.left").frame(maxWidth:.infinity,minHeight:60)}
                            .disabled(mode=="media" && !canPrevious)
                        Button {sendCommand("next")} label:{Label("Next",systemImage:"chevron.right").frame(maxWidth:.infinity,minHeight:60)}
                            .buttonStyle(.borderedProminent)
                            .disabled(mode=="media" && !canNext)
                    }.disabled(playbackBusy)
                }
            }.padding().buttonStyle(.bordered).controlSize(.large).disabled(model.target==nil)
        }.navigationTitle("Remote")
        .fullScreenCover(isPresented:$presenterOpen){
            PresenterView(model:model,start:$start,slide:$slideNumber,black:$blackScreen)
        }
        .sensoryFeedback(.selection,trigger:feedbackCount)
        .onChange(of:session){_,value in if value.isEmpty {drag=false}}
        .onChange(of:mode){_,_ in label="";connected=false;canSeek=false;canPrevious=true;canNext=true;canToggle=true;playerKey=nil}
        .onChange(of:model.target){_,_ in label="";connected=false;session="";active=false;slideNumber=nil;start=nil;playerKey=nil;canSeek=false;canPrevious=true;canNext=true;canToggle=true;blackScreen=false;drag=false}
        .task(id:session){
            while !session.isEmpty && !Task.isCancelled {
                try? await Task.sleep(for:.seconds(1))
                if !Task.isCancelled && phase == .active {sendCommand("heartbeat")}
            }
        }.onDisappear{if !session.isEmpty {sendCommand("stop")}}
        .onChange(of:phase){_,state in if state != .active && !session.isEmpty {sendCommand("stop")}}
    }
}
