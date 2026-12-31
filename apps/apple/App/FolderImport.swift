import SwiftUI
import UniformTypeIdentifiers
import BridgeKit

private struct ImportPlan: Equatable {
    struct Change: Equatable, Identifiable {
        let entry: FolderEntry
        let destination: String
        var id: String { entry.name }
    }
    let snapshot: FolderSnapshot
    let changes: [Change]
    let outgoing: [FolderEntry]
}

private enum FolderAccess {
    static func bookmark(_ url: URL) throws -> Data {
        guard url.startAccessingSecurityScopedResource() else { throw BridgeError.denied }
        defer { url.stopAccessingSecurityScopedResource() }
        return try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
    }

    static func coordinate<Value>(_ bookmark: Data, write: Bool,
                                  action: @escaping (URL) throws -> Value) throws -> Value {
        var stale = false
        let folder = try URL(resolvingBookmarkData: bookmark, options: .withoutUI,
                             relativeTo: nil, bookmarkDataIsStale: &stale)
        guard !stale, folder.startAccessingSecurityScopedResource() else { throw BridgeError.denied }
        defer { folder.stopAccessingSecurityScopedResource() }
        var failure: NSError?
        var result: Result<Value,Error>?
        let access: (URL) -> Void = { root in
            result = Result {
                let values = try root.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                guard values.isDirectory == true, values.isSymbolicLink != true else { throw BridgeError.invalid }
                return try action(root)
            }
        }
        let coordinator = NSFileCoordinator()
        if write { coordinator.coordinate(writingItemAt: folder, options: [], error: &failure, byAccessor: access) }
        else { coordinator.coordinate(readingItemAt: folder, options: [], error: &failure, byAccessor: access) }
        if let failure { throw failure }
        guard let result else { throw BridgeError.unavailable }
        return try result.get()
    }

    static func resolve(_ relative: String, inside root: URL, createParents: Bool) throws -> URL {
        try BridgePath.validate(relative)
        var file = root
        let components = relative.components(separatedBy: "/")
        for (componentIndex, component) in components.enumerated() {
            file.appendPathComponent(component)
            let isParentDirectory = componentIndex < components.count - 1
            if FileManager.default.fileExists(atPath:file.path) {
                let values = try file.resourceValues(forKeys:[.isSymbolicLinkKey,.isDirectoryKey,.isRegularFileKey])
                guard values.isSymbolicLink != true, isParentDirectory ? values.isDirectory == true : values.isRegularFile == true
                else { throw BridgeError.invalid }
            } else if isParentDirectory && createParents {
                try FileManager.default.createDirectory(at:file, withIntermediateDirectories:false)
            }
        }
        return file
    }

    static func preview(_ snapshot: FolderSnapshot, bookmark: Data) throws -> ImportPlan {
        try coordinate(bookmark, write:false) { root in
            var changes = [ImportPlan.Change]()
            var destinations = Set<String>()
            for entry in snapshot.files {
                let file = try resolve(entry.name, inside:root, createParents:false)
                var name = entry.name
                if FileManager.default.fileExists(atPath:file.path) {
                    if try Client.checksum(file) == entry.sha { continue }
                    let parent = (name as NSString).deletingLastPathComponent
                    let ext = (name as NSString).pathExtension
                    let alias = "Bridge-" + String(entry.sha.prefix(16)) + (ext.isEmpty ? "" : "." + ext)
                    name = parent.isEmpty ? alias : parent + "/" + alias
                    let copy = try resolve(name, inside:root, createParents:false)
                    if FileManager.default.fileExists(atPath:copy.path) {
                        guard try Client.checksum(copy) == entry.sha else { throw BridgeError.interrupted }
                        continue
                    }
                }
                guard destinations.insert(name.uppercased()).inserted else { throw BridgeError.invalid }
                changes.append(.init(entry:entry, destination:name))
            }
            var outgoing:[FolderEntry]=[]
            if snapshot.canPropose == true {
                let remote=Dictionary(uniqueKeysWithValues:snapshot.files.map{($0.name.uppercased(),$0.sha)})
                var count=0
                func scanDirectory(_ directory:URL, prefix:String) throws {
                    for url in try FileManager.default.contentsOfDirectory(at:directory,includingPropertiesForKeys:[.isRegularFileKey,.isDirectoryKey,.isSymbolicLinkKey,.fileSizeKey],options:.skipsHiddenFiles) {
                        let name=prefix+url.lastPathComponent
                        try BridgePath.validate(name)
                        let attrs=try url.resourceValues(forKeys:[.isRegularFileKey,.isDirectoryKey,.isSymbolicLinkKey,.fileSizeKey])
                        guard attrs.isSymbolicLink != true else {throw BridgeError.invalid}
                        if attrs.isDirectory==true { try scanDirectory(url,prefix:name+"/");continue }
                        count+=1
                        guard count<=256,attrs.isRegularFile==true,let size=attrs.fileSize else{throw BridgeError.invalid}
                        let sha=try Client.checksum(url)
                        if remote[name.uppercased()]==sha || url.lastPathComponent.hasPrefix("Bridge-"+String(sha.prefix(16))) {continue}
                        outgoing.append(FolderEntry(name:name,size:size,sha:sha))
                    }
                }
                try scanDirectory(root,prefix:"")
                outgoing.sort{$0.name<$1.name}
            }
            return ImportPlan(snapshot:snapshot,changes:changes,outgoing:outgoing)
        }
    }

    static func propose(_ entry:FolderEntry,plan:ImportPlan,bookmark:Data,target:Target) async throws {
        let client=try Client(target)
        defer {client.close()}
        let current=try await client.folderSnapshot()
        guard current.canPropose==true, current==plan.snapshot, plan.outgoing.contains(entry),
              try preview(current,bookmark:bookmark)==plan else {throw DeliveryFailure.conflict}
        let tokenKey="pending."+target.pin+"."+current.share+"."+entry.sha+"."+entry.name
        let transferId=UserDefaults.standard.string(forKey:tokenKey) ?? UUID().uuidString.lowercased()
        let stagingDirectory=URL.temporaryDirectory.appending(path:UUID().uuidString,directoryHint:.isDirectory)
        try FileManager.default.createDirectory(at:stagingDirectory,withIntermediateDirectories:false)
        defer{try? FileManager.default.removeItem(at:stagingDirectory)}
        let stagedFile=stagingDirectory.appending(path:(entry.name as NSString).lastPathComponent)
        try coordinate(bookmark,write:false) {root in
            let sourceFile=try resolve(entry.name,inside:root,createParents:false)
            try FileManager.default.copyItem(at:sourceFile,to:stagedFile)
        }
        UserDefaults.standard.set(transferId,forKey:tokenKey)
        do {
            try await client.send(stagedFile,kind:"file",id:transferId,expected:entry.sha,folder:current.share,relative:entry.name){_ in}
        } catch let issue as DeliveryFailure {
            if issue == .cancelled || issue == .declined {UserDefaults.standard.removeObject(forKey:tokenKey)}
            throw issue
        }
    }

    static func syncFolder(target: Target, bookmark: Data, approved: ImportPlan?) async throws -> ImportPlan {
        let client = try Client(target)
        defer { client.close() }
        let snapshot = try await client.folderSnapshot()
        let plan = try preview(snapshot,bookmark:bookmark)
        guard let approved else { return plan }
        guard plan == approved else { throw BridgeError.interrupted }
        for change in plan.changes {
            let downloadedFile = try await client.downloadEntry(change.entry,in:snapshot)
            defer { try? FileManager.default.removeItem(at:downloadedFile) }
            try Task.checkCancellation()
            try coordinate(bookmark,write:true) { root in
                let file = try resolve(change.destination,inside:root,createParents:true)
                // copyItem fails if a writer created the destination after review.
                try FileManager.default.copyItem(at:downloadedFile,to:file)
                guard try Client.checksum(file) == change.entry.sha else { throw BridgeError.interrupted }
            }
        }
        return try preview(snapshot,bookmark:bookmark)
    }
}

struct FolderImport: View {
    let target: Target
    @Environment(\.scenePhase) private var scene
    @State private var picking = false
    @State private var plan: ImportPlan?
    @State private var message = ""
    @State private var operation: Task<Void,Never>?
    @State private var checkInBackground = false
    @AppStorage("folderCheckUnavailable") private var unavailable = false
    private var key: String { "folder." + target.pin }

    private func refresh(approved: ImportPlan? = nil) {
        guard operation == nil, let data = UserDefaults.standard.data(forKey:key) else { return }
        message = approved == nil ? String(localized:"Comparing…") : String(localized:"Receiving…")
        operation = Task {
            defer { operation = nil }
            do {
                let reviewed = try await FolderAccess.syncFolder(target:target,bookmark:data,approved:approved)
                try Task.checkCancellation()
                plan = reviewed
                let defaults = UserDefaults.standard
                defaults.set(defaults.string(forKey:"hint." + target.pin), forKey:"seen." + target.pin)
                message = reviewed.changes.isEmpty && reviewed.outgoing.isEmpty ? String(localized:"No changes") : String(localized:"Review the preview.")
            } catch {
                plan = nil
                message = Task.isCancelled ? String(localized:"Stopped") : String(localized:"Check the network and folder permission. Select the folder again if needed.")
            }
        }
    }

    var body: some View {
        List {
            if plan?.snapshot.canPropose==true {
                Text("Two-way preview. Confirm each transfer and folder copy separately.")
            }else{
                Text("Receive only from \(target.name). Changed files are saved with a different name. Nothing is deleted.")
            }
            Button("Choose destination folder") { picking = true }.disabled(operation != nil)
            if UserDefaults.standard.data(forKey:key) != nil {
                Toggle("Check for changes in the background", isOn:$checkInBackground)
                    .onChange(of:checkInBackground) { _, enabled in
                        UserDefaults.standard.set(enabled, forKey:"check." + target.pin)
                        FolderRefresh.schedule()
                    }
                if checkInBackground && unavailable {
                    Text("Could not check in the background. Select Preview to try again.").font(.caption)
                }
            }
            Button("Preview changes") { refresh() }.disabled(operation != nil)
            Text(message)
            if let plan, !plan.changes.isEmpty {
                ForEach(plan.changes) { item in
                    Text(item.entry.name)
                    if item.entry.name != item.destination { Text("New copy · \(item.destination)").font(.caption) }
                }
                Button("Import changes") { refresh(approved:plan) }.disabled(operation != nil)
            }
            if let plan, plan.snapshot.canPropose==true, let bookmark=UserDefaults.standard.data(forKey:key) {
                ForEach(plan.outgoing) { item in
                    Button {
                        operation=Task {
                            defer {operation=nil}
                            do {
                                try await FolderAccess.propose(item,plan:plan,bookmark:bookmark,target:target)
                                message=String(localized:"Delivered. Select Copy to folder on the computer.")
                            }catch let error as DeliveryFailure {message=error.explanation}
                            catch {message=DeliveryFailure.offline.explanation}
                        }
                    } label:{Label(item.name,systemImage:"arrow.up.circle")}.disabled(operation != nil)
                }
            }
            if operation != nil { Button("Stop") { operation?.cancel() } }
            Button("Remove folder access", role:.destructive) {
                FolderRefresh.clear(target.pin)
                checkInBackground = false
                plan = nil
                message = String(localized:"Access removed")
            }.disabled(operation != nil)
        }.navigationTitle("Import from folder")
        .fileImporter(isPresented:$picking,allowedContentTypes:[.folder]) { result in
            do {
                let data = try FolderAccess.bookmark(result.get())
                UserDefaults.standard.set(data,forKey:key)
                plan = nil
                refresh()
            } catch { message = String(localized:"Couldn’t select the folder.") }
        }
        .onAppear {
            checkInBackground = UserDefaults.standard.bool(forKey:"check." + target.pin)
            refresh()
        }
        .onDisappear { operation?.cancel() }
        .onChange(of:scene) { _, phase in
            if phase == .active { refresh() } else { operation?.cancel() }
        }
    }
}
