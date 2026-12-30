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
        let parts = relative.components(separatedBy: "/")
        for (index, part) in parts.enumerated() {
            file.appendPathComponent(part)
            let directory = index < parts.count - 1
            if FileManager.default.fileExists(atPath:file.path) {
                let values = try file.resourceValues(forKeys:[.isSymbolicLinkKey,.isDirectoryKey,.isRegularFileKey])
                guard values.isSymbolicLink != true, directory ? values.isDirectory == true : values.isRegularFile == true
                else { throw BridgeError.invalid }
            } else if directory && createParents {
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
            return ImportPlan(snapshot:snapshot,changes:changes)
        }
    }

    static func run(target: Target, bookmark: Data, approved: ImportPlan?) async throws -> ImportPlan {
        let client = try Client(target)
        defer { client.close() }
        let snapshot = try await client.folderSnapshot()
        let plan = try preview(snapshot,bookmark:bookmark)
        guard let approved else { return plan }
        guard plan == approved else { throw BridgeError.interrupted }
        for change in plan.changes {
            let temp = try await client.downloadEntry(change.entry,in:snapshot)
            defer { try? FileManager.default.removeItem(at:temp) }
            try Task.checkCancellation()
            try coordinate(bookmark,write:true) { root in
                let file = try resolve(change.destination,inside:root,createParents:true)
                // copyItem fails if a writer created the destination after review.
                try FileManager.default.copyItem(at:temp,to:file)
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
    private var key: String { "folder." + target.pin }

    private func refresh(approved: ImportPlan? = nil) {
        guard operation == nil, let data = UserDefaults.standard.data(forKey:key) else { return }
        message = approved == nil ? String(localized:"Karşılaştırılıyor…") : String(localized:"Alınıyor…")
        operation = Task {
            defer { operation = nil }
            do {
                let reviewed = try await FolderAccess.run(target:target,bookmark:data,approved:approved)
                try Task.checkCancellation()
                plan = reviewed
                message = reviewed.changes.isEmpty ? String(localized:"Değişiklik yok") : String(localized:"Önizlemeyi kontrol et.")
            } catch {
                plan = nil
                message = Task.isCancelled ? String(localized:"Durduruldu") : String(localized:"Ağı ve klasör iznini kontrol et. Gerekirse klasörü yeniden seç.")
            }
        }
    }

    var body: some View {
        List {
            Text("Yalnızca \(target.name) cihazından alır. Değişmiş dosyalar ayrı bir adla saklanır. Silme uygulanmaz.")
            Button("Hedef klasörü seç") { picking = true }.disabled(operation != nil)
            Button("Önizle") { refresh() }.disabled(operation != nil)
            Text(message)
            if let plan, !plan.changes.isEmpty {
                ForEach(plan.changes) { item in
                    Text(item.entry.name)
                    if item.entry.name != item.destination { Text("Yeni kopya · \(item.destination)").font(.caption) }
                }
                Button("Değişiklikleri al") { refresh(approved:plan) }.disabled(operation != nil)
            }
            if operation != nil { Button("Durdur") { operation?.cancel() } }
            Button("Klasör erişimini kaldır", role:.destructive) {
                UserDefaults.standard.removeObject(forKey:key)
                plan = nil
                message = String(localized:"Erişim kaldırıldı")
            }.disabled(operation != nil)
        }.navigationTitle("Klasörden al")
        .fileImporter(isPresented:$picking,allowedContentTypes:[.folder]) { result in
            do {
                let data = try FolderAccess.bookmark(result.get())
                UserDefaults.standard.set(data,forKey:key)
                plan = nil
                refresh()
            } catch { message = String(localized:"Klasör seçilemedi.") }
        }
        .onAppear { refresh() }
        .onDisappear { operation?.cancel() }
        .onChange(of:scene) { _, phase in
            if phase == .active { refresh() } else { operation?.cancel() }
        }
    }
}
