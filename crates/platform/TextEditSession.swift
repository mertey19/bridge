import AppKit
import ApplicationServices

// One visible session can insert plain text only at a caret in TextEdit.
final class TextEditSession: NSObject {
    private let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 370, height: 74),
                                styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
    private var lastRequest = ProcessInfo.processInfo.systemUptime
    private var approvedTextArea: AXUIElement?
    private let workspace = NSWorkspace.shared

    @objc func stop() {
        panel.orderOut(nil)
        NSApp.terminate(nil)
    }
    func start() {
        guard AXIsProcessTrusted() else {
            let message = NSAlert()
            message.messageText = "Bridge · TextEdit"
            message.informativeText = "Accessibility permission required."
            message.runModal()
            stop()
            return
        }
        panel.title = "Bridge · TextEdit · " + (CommandLine.arguments.dropFirst().first ?? "")
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isMovable = true
        let button = NSButton(title: "Stop control", target: self, action: #selector(stop))
        button.frame = NSRect(x: 10, y: 15, width: 350, height: 42)
        panel.contentView?.addSubview(button)
        panel.center()
        panel.orderFrontRegardless()
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification,
                     NSWorkspace.sessionDidResignActiveNotification] {
            workspace.notificationCenter.addObserver(self, selector: #selector(endSession(_:)), name: name, object: nil)
        }
        DistributedNotificationCenter.default().addObserver(self, selector: #selector(endSession(_:)),
            name: Notification.Name("com.apple.screenIsLocked"), object: nil)
        Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
            guard let self else { return }
            if !self.panel.isVisible || ProcessInfo.processInfo.systemUptime - self.lastRequest > 3.2 ||
                (self.approvedTextArea != nil && !self.isTextEditActive()) { self.stop() }
        }
        reply("ready")
        DispatchQueue.global().async {
            while let line = readLine() {
                DispatchQueue.main.sync { self.handleCommand(line) }
            }
            DispatchQueue.main.async { self.stop() }
        }
    }
    @objc func endSession(_ notification: Notification) { stop() }
    private func reply(_ value: String) {
        FileHandle.standardOutput.write(Data((value + "\n").utf8))
    }
    private func isTextEditActive() -> Bool {
        guard let app = workspace.frontmostApplication else { return false }
        return app.bundleIdentifier == "com.apple.TextEdit" && app.isActive &&
            app.bundleURL?.standardizedFileURL.path == "/System/Applications/TextEdit.app"
    }
    private func attribute(_ key: String, on element: AXUIElement) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
        return value
    }
    private func insertAtCaret(_ text: String) -> Bool {
        guard AXIsProcessTrusted(), isTextEditActive(), panel.isVisible,
              let app = workspace.frontmostApplication,
              let element = attribute(kAXFocusedUIElementAttribute,
                                      on: AXUIElementCreateApplication(app.processIdentifier)),
              CFGetTypeID(element) == AXUIElementGetTypeID() else { return false }
        let focused = element as! AXUIElement
        guard approvedTextArea.map({ CFEqual($0, focused) }) ?? true,
              attribute(kAXRoleAttribute, on: focused) as? String == kAXTextAreaRole,
              let selection = attribute(kAXSelectedTextRangeAttribute, on: focused),
              CFGetTypeID(selection) == AXValueGetTypeID() else { return false }
        var range = CFRange(location: 0, length: 0)
        guard AXValueGetValue(selection as! AXValue, .cfRange, &range), range.length == 0,
              isTextEditActive() else { return false }
        approvedTextArea = focused
        return AXUIElementSetAttributeValue(focused, kAXSelectedTextAttribute as CFString, text as CFString) == .success
    }
    private func handleCommand(_ line: String) {
        let now = ProcessInfo.processInfo.systemUptime
        guard panel.isVisible, now - lastRequest <= 3.2, line != "stop" else { stop(); return }
        lastRequest = now
        if line == "heartbeat" { reply("ok"); return }
        guard line.hasPrefix("text "), let bytes = Data(base64Encoded: String(line.dropFirst(5))),
              let text = String(data: bytes, encoding: .utf8), (1...128).contains(text.utf16.count),
              text.rangeOfCharacter(from: .controlCharacters) == nil, insertAtCaret(text)
        else { reply("denied"); stop(); return }
        reply("ok")
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let session = TextEditSession()
DispatchQueue.main.async { session.start() }
app.run()
