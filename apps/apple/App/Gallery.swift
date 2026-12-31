import SwiftUI
import QuickLookThumbnailing
import BridgeKit

struct DeviceCarousel:View {
    @ObservedObject var model:BridgeModel
    let connect:()->Void
    var body:some View {
        if model.devices.isEmpty {
            Button(action:connect) {
                Label("Connect your first device",systemImage:"plus.circle").frame(maxWidth:.infinity,minHeight:70)
            }.buttonStyle(.borderedProminent)
        } else {
            ScrollView(.horizontal,showsIndicators:false) {
                HStack(spacing:12) {
                    ForEach(model.devices) {device in
                        let selected = device.pin == model.target?.pin
                        Button {
                            model.target=device
                            model.saveDevices()
                        } label: {
                            HStack(spacing:14) {
                                Image(systemName:"desktopcomputer").font(.title)
                                VStack(alignment:.leading,spacing:5) {
                                    Text(selected ? LocalizedStringKey("Send to") : LocalizedStringKey("Devices")).font(.caption)
                                    Text(device.name).font(.headline).lineLimit(2)
                                    Text(device.pin.prefix(8)).font(.caption.monospaced()).opacity(0.8)
                                }
                                Spacer()
                                Image(systemName:selected ? "checkmark.circle.fill":"circle")
                            }
                            .padding(18).frame(width:260,alignment:.leading)
                            .foregroundStyle(.white)
                            .background(LinearGradient(colors:[Color(red:0.06,green:0.13,blue:0.28),selected ? .blue : .indigo.opacity(0.8)],startPoint:.topLeading,endPoint:.bottomTrailing),in:RoundedRectangle(cornerRadius:20))
                        }.accessibilityAddTraits(selected ? .isSelected : []).disabled(model.busy)
                    }
                }.scrollTargetLayout()
            }.scrollTargetBehavior(.viewAligned).buttonStyle(.plain)
        }
    }
}

private struct QueueTile:View {
    @ObservedObject var model:BridgeModel
    let file:URL
    @State private var thumbnail:UIImage?
    var body:some View {
        let entry = try? QueueEntry.read(file)
        let bound = entry?.pin == nil || entry?.pin == model.target?.pin
        VStack(alignment:.leading,spacing:10) {
            ZStack {
                RoundedRectangle(cornerRadius:13).fill(Color.blue.opacity(0.08))
                if let thumbnail {
                    Image(uiImage:thumbnail).resizable().scaledToFit().padding(6)
                } else {
                    Image(systemName:"doc.fill").font(.largeTitle).foregroundStyle(.blue)
                }
            }.frame(height:105)
            Text(file.lastPathComponent).font(.subheadline.weight(.medium)).lineLimit(2,reservesSpace:true)
            if !bound {Text(DeliveryFailure.wrongTarget.explanation).font(.caption)}
            if let decision=entry?.decision {Text(decision.explanation).font(.caption)}
            Button {
                model.sendQueuedFile(file,again:entry?.decision != nil)
            } label:{
                Label(entry?.decision == nil ? String(localized:"Send"):String(localized:"Send again"),systemImage:"paperplane.fill")
                    .frame(maxWidth:.infinity,minHeight:36)
            }.buttonStyle(.borderedProminent).disabled(model.busy || !bound || model.target==nil || entry==nil)
        }.padding(12).background(.background,in:RoundedRectangle(cornerRadius:18))
        .task(id:file){
            guard ["png","jpg","jpeg","heif","heic","pdf"].contains(file.pathExtension.lowercased()) else{return}
            let request = QLThumbnailGenerator.Request(fileAt:file,size:CGSize(width:160,height:110),scale:2,representationTypes:.thumbnail)
            thumbnail = try? await QLThumbnailGenerator.shared.generateBestRepresentation(for:request).uiImage
        }
    }
}

struct FileGallery:View {
    @ObservedObject var model:BridgeModel
    var body:some View {
        ScrollView {
            VStack(alignment:.leading,spacing:16){
                if let target=model.target {Label(target.name,systemImage:"desktopcomputer").font(.headline)}
                if model.queue.isEmpty {
                    ContentUnavailableView("No queued files",systemImage:"tray",description:Text("Choose a photo or file in Send."))
                }
                LazyVGrid(columns:[GridItem(.adaptive(minimum:145),spacing:12)],spacing:12){
                    ForEach(model.queue,id:\.self){file in QueueTile(model:model,file:file)}
                }
            }.padding()
        }.background(Color(uiColor:.systemGroupedBackground)).navigationTitle("Gallery")
            .onAppear{model.reloadQueue()}
    }
}
