import BackgroundTasks
import BridgeKit
import Foundation

enum FolderRefresh {
    static let identifier = (Bundle.main.bundleIdentifier ?? "org.example.bridge") + ".folders"

    private static func selectedDevice() -> Target? {
        let defaults = UserDefaults.standard
        guard let data = defaults.data(forKey: "devices"),
              let devices = try? JSONDecoder().decode([Target].self, from: data),
              let device = devices.first,
              defaults.bool(forKey: "check." + device.pin),
              defaults.data(forKey: "folder." + device.pin) != nil else { return nil }
        return device
    }

    static func schedule() {
        let scheduler = BGTaskScheduler.shared
        scheduler.cancel(taskRequestWithIdentifier: identifier)
        guard selectedDevice() != nil else { return }
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        do {
            try scheduler.submit(request)
        } catch {
            UserDefaults.standard.set(true, forKey: "folderCheckUnavailable")
        }
    }

    static func check() async {
        guard let device = selectedDevice() else { return }
        schedule()
        do {
            let client = try Client(device)
            defer { client.close() }
            let response = try await client.command("hello")
            try Task.checkCancellation()
            guard selectedDevice() == device,
                  let revision = response["folderChange"] as? String, UUID(uuidString: revision) != nil,
                  let grants = response["permissions"] as? [String], grants.contains("folder")
            else { return }
            let defaults = UserDefaults.standard
            defaults.set(revision, forKey: "hint." + device.pin)
            defaults.set(false, forKey: "folderCheckUnavailable")
        } catch {
            guard !Task.isCancelled, selectedDevice() == device else { return }
            UserDefaults.standard.set(true, forKey: "folderCheckUnavailable")
        }
    }

    static func clear(_ pin: String) {
        for prefix in ["folder.", "check.", "hint.", "seen."] {
            UserDefaults.standard.removeObject(forKey: prefix + pin)
        }
        schedule()
    }
}
