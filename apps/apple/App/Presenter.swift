import SwiftUI
import BridgeKit

struct SlidePreview {
    let current: UIImage?
    let next: UIImage?
    let notes: String
    init(_ response:[String:Any]) {
        func decodeSlide(_ key:String)->UIImage? {
            guard let encoded=response[key] as? String,encoded.utf8.count<=105336,
                  let data=Data(base64Encoded:encoded), data.starts(with:[255,216]),
                  let image=UIImage(data:data),image.size.width<=640,image.size.height<=2560 else{return nil}
            return image
        }
        current=decodeSlide("image")
        next=decodeSlide("next")
        notes=String((response["notes"] as? String ?? "").prefix(2049))
    }
}

struct PresenterView:View {
    @ObservedObject var model:BridgeModel
    @Binding var start:Date?
    @Binding var slide:Int?
    @Binding var black:Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var preview:SlidePreview?
    @State private var previewEnabled=false
    @State private var commandInFlight=false
    @State private var commandError=""
    @State private var laser:CGPoint?
    @State private var sessionGeneration=0
    @State private var tapSequence=0

    private func sendPresentationCommand(_ operation:String,at point:CGPoint?=nil) async {
        guard !commandInFlight,phase == .active,let client=try? model.makeClient() else{return}
        commandInFlight=true
        let requestGeneration=sessionGeneration
        defer{client.close();commandInFlight=false}
        var payload:[String:Any]=["id":UUID().uuidString.lowercased(),"op":operation,"at":Int(Date().timeIntervalSince1970*1000)]
        if let point {
            payload["x"]=Int(1000*point.x)
            payload["y"]=Int(1000*point.y)
        }
        do {
            let result=try await client.command("presentation",payload)
            guard phase == .active,client.target==model.target,requestGeneration==sessionGeneration,!Task.isCancelled else{return}
            commandError=""
            if let point {laser=point;tapSequence+=1;return}
            if operation=="exit" {start=nil;slide=nil;previewEnabled=false;preview=nil;black=false;return}
            if start==nil || operation=="start" {start=Date()}
            slide=result["slide"] as? Int
            black=result["black"] as? Bool ?? false
            preview=operation=="preview" ? SlidePreview(result) : nil
        } catch {
            guard requestGeneration==sessionGeneration else{return}
            preview=nil
            if operation=="preview"{previewEnabled=false}
            commandError=String(localized:"Check the slide show and presentation permissions.")
        }
    }
    private var laserPad:some View {
        let size=preview?.current?.size ?? CGSize(width:16,height:9)
        return GeometryReader {area in
            ZStack {
                if let image=preview?.current {
                    Image(uiImage:image).resizable().scaledToFit()
                } else {
                    Label("Tap to point in PowerPoint",systemImage:"scope")
                }
                if let laser {
                    Circle().fill(.red).frame(width:16,height:16).overlay(Circle().stroke(.white,lineWidth:2))
                        .position(x:laser.x*area.size.width,y:laser.y*area.size.height)
                }
            }.frame(maxWidth:.infinity,maxHeight:.infinity)
            .background(.blue.opacity(0.12),in:RoundedRectangle(cornerRadius:14))
            .contentShape(Rectangle())
            .onTapGesture { location in
                let point=CGPoint(x:location.x/max(area.size.width,1),y:location.y/max(area.size.height,1))
                Task{await sendPresentationCommand("laser",at:point)}
            }
        }.aspectRatio(size.width/max(size.height,1),contentMode:.fit)
    }
    var body:some View {
        NavigationStack {
            ScrollView {
                VStack(alignment:.leading,spacing:16){
                    HStack {
                        Text("Slide").font(.headline)
                        Text(slide.map{String($0)} ?? "—").font(.title.bold())
                        Spacer()
                        if let start {Text(start,style:.timer).monospacedDigit().font(.title2)}
                    }
                    Toggle("Live preview and notes",isOn:$previewEnabled).disabled(commandInFlight)
                    if !commandError.isEmpty {Text(commandError).font(.callout).foregroundStyle(.secondary)}
                    laserPad
                    HStack {
                        Button("Start"){Task{await sendPresentationCommand("start")}}
                        Button(black ? String(localized:"Restore"):String(localized:"Black out")){Task{await sendPresentationCommand("black")}}
                        Button("Exit",role:.destructive){Task{await sendPresentationCommand("exit")}}
                    }.buttonStyle(.bordered).disabled(commandInFlight)
                    if let next=preview?.next {
                        Text("Next slide").font(.headline)
                        Image(uiImage:next).resizable().scaledToFit().frame(maxHeight:155)
                    }
                    if let notes=preview?.notes,!notes.isEmpty {
                        Text("Speaker notes").font(.headline)
                        Text(notes)
                    }
                }.padding()
            }
            .safeAreaInset(edge:.bottom){
                HStack {
                    Button {Task{await sendPresentationCommand("previous")}} label:{Label("Previous",systemImage:"chevron.left").frame(maxWidth:.infinity,minHeight:52)}
                    Button {Task{await sendPresentationCommand("next")}} label:{Label("Next",systemImage:"chevron.right").frame(maxWidth:.infinity,minHeight:52)}
                }.buttonStyle(.borderedProminent).disabled(commandInFlight).padding().background(.thinMaterial)
            }
            .navigationTitle("Presenter view").navigationBarTitleDisplayMode(.inline)
            .toolbar {Button("Close"){dismiss()}}
        }
        .task(id:previewEnabled) {
            while previewEnabled && !Task.isCancelled {
                await sendPresentationCommand("preview")
                try? await Task.sleep(for:.seconds(2))
            }
        }
        .task(id:tapSequence) {
            try? await Task.sleep(for:.milliseconds(1250))
            if !Task.isCancelled {laser=nil}
        }
        .onChange(of:model.target){_,_ in sessionGeneration+=1;preview=nil;dismiss()}
        .onChange(of:phase){_,state in if state != .active {sessionGeneration+=1;preview=nil;previewEnabled=false}}
    }
}
