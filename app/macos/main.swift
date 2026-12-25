import AppKit
import UserNotifications
import WebKit
import PDFKit

struct Task: Decodable { let id: String; let status: String; let prompt: String }
struct Chat: Decodable { let id: String; let status: String; let name: String; let waiting: Bool }
struct Job: Decodable { let id: String; let name: String; let status: String; let at: Double }
struct Snapshot: Decodable { let tasks: [Task]; let chats: [Chat]?; let busy: Bool?; let jobs: [Job]?; let keep: Bool? }

// The strip beside the window's buttons: the page is drawn under it, but it moves the window as a title bar does.
final class TitleStrip: NSView {
    // Also when another app is in front: the first press already moves the window.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 { TitleStrip.doubleClick(window) } else { window?.performDrag(with: event) }
    }
    static func doubleClick(_ window: NSWindow?) {
        switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
        case "Minimize": window?.performMiniaturize(nil)
        case "None": break
        default: window?.performZoom(nil)
        }
    }
}
final class App: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate, WKUIDelegate, NSWindowDelegate, WKScriptMessageHandler {
    let endpoint = URL(string: "http://127.0.0.1:4280")!
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    var previous: [String: String] = [:]
    var chatsBefore: [String: Chat] = [:]
    var initialized = false
    var starting = false
    var busy = false
    // A scheduled job is on and you asked to keep Plaindesk in the menu bar for it.
    var keep = false
    var jobsBefore: [String: Job] = [:]
    var stopConfirmed = false
    var timer: Timer?
    var window: NSWindow?
    var pdfWindow: NSWindow?

    // Only the local app's main frame may open a document. Never accept a URL or file path.
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        // The empty top of the page moves the window, but only while the mouse button is really down.
        if message.name == "moveWindow", message.webView === web, message.frameInfo.isMainFrame, origin.host == endpoint.host, origin.port == endpoint.port {
            if message.body as? String == "double" { TitleStrip.doubleClick(window) }
            else if message.body as? String == "drag", NSEvent.pressedMouseButtons & 1 == 1, let w = window,
                    let press = NSEvent.mouseEvent(with: .leftMouseDown, location: w.mouseLocationOutsideOfEventStream, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                        windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) { w.performDrag(with: press) }
            return
        }
        guard message.name == "previewPDF", message.webView === web, message.frameInfo.isMainFrame,
              origin.protocol == "http", origin.host == endpoint.host, origin.port == endpoint.port,
              let encoded = message.body as? String, encoded.utf8.count <= 28_000_000,
              let data = Data(base64Encoded: encoded), data.count <= 20 * 1024 * 1024,
              data.starts(with: Data("%PDF-".utf8)) else { return }
        guard let document = PDFDocument(data: data), !document.isLocked, document.pageCount > 0 else {
            let alert = NSAlert()
            alert.messageText = "This PDF is locked or unreadable."
            alert.runModal()
            return
        }
        let panel = pdfWindow ?? NSWindow(contentRect: NSRect(x: 0, y: 0, width: 720, height: 780),
            styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        let viewer = PDFView(frame: NSRect(origin: .zero, size: panel.contentLayoutRect.size))
        viewer.document = document
        viewer.autoScales = true
        panel.contentView = viewer
        panel.title = "PDF preview"
        panel.isReleasedWhenClosed = false
        panel.delegate = self
        if pdfWindow == nil { panel.center() }
        pdfWindow = panel
        panel.makeKeyAndOrderFront(nil)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // One menu app at a time: the login keep-alive and a copy opened by hand must not both run.
        let me = ProcessInfo.processInfo.processIdentifier
        if NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "").contains(where: { $0.processIdentifier != me }) {
            exit(0)
        }
        item.button?.title = "◉ Plaindesk"
        UNUserNotificationCenter.current().delegate = self
        if NSWorkspace.shared.runningApplications.allSatisfy({ $0.bundleIdentifier != "com.electron.ollama" }), let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.electron.ollama") {
            NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration()) { _, _ in }
        }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
        // The menu bar shown while the dashboard window is open: it is what makes Cmd+R, Cmd+C and Cmd+W work.
        let menu = NSMenu()
        let appMenu = NSMenu(title: "Plaindesk")
        menu.addItem(withTitle: "Plaindesk", action: nil, keyEquivalent: "").submenu = appMenu
        appMenu.addItem(withTitle: "Hide Plaindesk", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Plaindesk", action: #selector(quit), keyEquivalent: "q").target = self
        let edit = NSMenu(title: "Edit")
        menu.addItem(withTitle: "Edit", action: nil, keyEquivalent: "").submenu = edit
        for (name, key, selector) in [("Undo","z","undo:"),("Redo","Z","redo:"),("Cut","x","cut:"),("Copy","c","copy:"),("Paste","v","paste:"),("Select All","a","selectAll:")] {
            edit.addItem(withTitle: name, action: NSSelectorFromString(selector), keyEquivalent: key)
        }
        let view = NSMenu(title: "View")
        menu.addItem(withTitle: "View", action: nil, keyEquivalent: "").submenu = view
        view.addItem(withTitle: "Reload", action: #selector(reloadPage), keyEquivalent: "r").target = self
        view.addItem(withTitle: "Back", action: #selector(goBack), keyEquivalent: "[").target = self
        view.addItem(withTitle: "Forward", action: #selector(goForward), keyEquivalent: "]").target = self
        let windowMenu = NSMenu(title: "Window")
        menu.addItem(withTitle: "Window", action: nil, keyEquivalent: "").submenu = windowMenu
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.mainMenu = menu
        NSApp.windowsMenu = windowMenu
        // Opening the app starts fresh: a server left from before is stopped first, unless an AI is working in it.
        let begin: () -> Void = { [weak self] in
            self?.refresh()
            self?.timer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.refresh() }
        }
        guard let stop = stopServer() else { begin(); return }
        stop.terminationHandler = { _ in DispatchQueue.main.async { begin() } }
        do { try stop.run() } catch { begin() }
    }
    // `node stop.js` in Plaindesk's `app` folder: stops the running server and waits until it has saved and ended.
    func stopServer(force: Bool = false) -> Process? {
        guard let root = Bundle.main.object(forInfoDictionaryKey: "PlaindeskRoot") as? String,
              let node = Bundle.main.object(forInfoDictionaryKey: "PlaindeskNode") as? String else { return nil }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.currentDirectoryURL = URL(fileURLWithPath: root)
        process.arguments = [root + "/stop.js"] + (force ? ["--force"] : [])
        var env = ProcessInfo.processInfo.environment
        env["PORT"] = endpoint.port.map(String.init)
        process.environment = env
        return process
    }
    func refresh() {
        var request = URLRequest(url: endpoint.appendingPathComponent("api/alerts"), timeoutInterval: 2)
        request.setValue("1", forHTTPHeaderField: "X-Plaindesk")
        URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            guard let self = self else { return }
            guard (response as? HTTPURLResponse)?.statusCode == 200, let data = data,
                  let snapshot = try? JSONDecoder().decode(Snapshot.self, from: data) else {
                DispatchQueue.main.async { self.busy = false; self.showUnavailable(); self.startServer() }; return
            }
            DispatchQueue.main.async { self.busy = snapshot.busy ?? false; self.keep = snapshot.keep ?? false; self.notifyChats(snapshot.chats ?? []); self.notifyJobs(snapshot.jobs ?? []); self.render(snapshot.tasks) }
        }.resume()
    }
    func startServer() {
        guard !starting, let root = Bundle.main.object(forInfoDictionaryKey: "PlaindeskRoot") as? String,
              let node = Bundle.main.object(forInfoDictionaryKey: "PlaindeskNode") as? String else { return }
        starting = true
        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.currentDirectoryURL = URL(fileURLWithPath: root)
        process.arguments = [root + "/server.js"]
        var env = ProcessInfo.processInfo.environment
        env["PORT"] = endpoint.port.map(String.init)
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" + (env["PATH"] ?? "")
        if env["PLAINDESK_PROJECTS"] == nil, let extra = Bundle.main.object(forInfoDictionaryKey: "PlaindeskExtraProject") as? String,
           !extra.isEmpty, FileManager.default.fileExists(atPath: extra) {
            process.arguments?.append(extra)
        }
        process.environment = env
        do { try process.run() } catch { NSLog("Plaindesk server could not start: %@", error.localizedDescription) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { self.starting = false }
    }
    // A chat reply finished, failed, or an agent is waiting for your yes: say so, unless you are looking at the window.
    func notifyChats(_ chats: [Chat]) {
        let looking = NSApp.isActive && window?.isKeyWindow == true
        if initialized && !looking {
            for chat in chats {
                guard let old = chatsBefore[chat.id] else { continue }
                var title: String?
                if chat.waiting && !old.waiting { title = "Waiting for you" }
                else if old.status == "running" && chat.status == "ready" { title = "Reply ready" }
                else if old.status == "running" && chat.status == "failed" { title = "No answer" }
                guard let title = title else { continue }
                let content = UNMutableNotificationContent()
                content.title = title
                content.body = chat.name
                content.sound = .default
                content.userInfo = ["chat": chat.id]
                UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
            }
        }
        chatsBefore = Dictionary(chats.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    }
    // A scheduled job ended: say so, also while the window is open, because nobody was waiting for it.
    func notifyJobs(_ jobs: [Job]) {
        if initialized {
            for job in jobs {
                guard let old = jobsBefore[job.id], old.status != job.status || old.at != job.at, !["", "Running", "Stopped"].contains(job.status) else { continue }
                let content = UNMutableNotificationContent()
                content.title = job.status == "Done" ? "Scheduled job done" : job.status == "Missed" ? "Scheduled job missed" : "Scheduled job did not work"
                content.body = job.name
                UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
            }
        }
        jobsBefore = Dictionary(jobs.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    }
    func showUnavailable() { makeMenu(["Server unavailable"], active: 0) }
    func render(_ tasks: [Task]) {
        let terminal = Set(["completed", "failed", "cancelled", "review"])
        for task in tasks {
            if initialized, previous[task.id] != task.status, terminal.contains(task.status) {
                let content = UNMutableNotificationContent()
                content.title = task.status == "review" ? "Changes ready for review" : "Task \(task.status)"
                content.body = task.status == "review" ? "Open Plaindesk to approve or reject the diff." : "Open Plaindesk to view the result."
                UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
            }
        }
        previous = Dictionary(tasks.map { ($0.id, $0.status) }, uniquingKeysWith: { _, last in last })
        if !initialized { openDashboard() }
        initialized = true
        makeMenu(tasks.isEmpty ? ["No tasks"] : tasks.prefix(12).map { "\($0.status.capitalized) — \(String($0.prompt.prefix(60)))" }, active: tasks.filter { ["queued", "running", "waiting", "review"].contains($0.status) }.count)
    }
    func makeMenu(_ lines: [String], active: Int) {
        item.button?.title = active > 0 ? "◉ Plaindesk (\(active))" : "◉ Plaindesk"
        let menu = NSMenu()
        menu.addItem(withTitle: "Open Dashboard", action: #selector(openDashboard), keyEquivalent: "o").target = self
        menu.addItem(withTitle: "Reload Dashboard", action: #selector(reloadDashboard), keyEquivalent: "r").target = self
        menu.addItem(withTitle: "Open in Browser", action: #selector(openBrowser), keyEquivalent: "b").target = self
        menu.addItem(.separator())
        for line in lines { let row = NSMenuItem(title: line, action: nil, keyEquivalent: ""); row.isEnabled = false; menu.addItem(row) }
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit", action: #selector(quit), keyEquivalent: "q").target = self
        item.menu = menu
    }
    @objc func reloadDashboard() { openDashboard() }
    var web: WKWebView? { window?.contentView as? WKWebView }
    @objc func reloadPage() { web?.reloadFromOrigin() }
    @objc func goBack() { web?.goBack() }
    @objc func goForward() { web?.goForward() }
    // Questions are attached to the window: a box of its own can end up hidden, and then the app can be neither used nor quit.
    func ask(_ title: String, _ info: String = "", _ yes: String, _ no: String, then: @escaping (Bool?) -> Void) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = info
        alert.addButton(withTitle: yes)
        alert.addButton(withTitle: no)
        alert.window.preventsApplicationTerminationWhenModal = false
        guard let window = window else {
            NSApp.activate(ignoringOtherApps: true)
            return then(alert.runModal() == .alertFirstButtonReturn)
        }
        // One question at a time: a newer one takes the place of one without an answer, which then gives nil.
        if let open = window.attachedSheet { window.endSheet(open, returnCode: .cancel) }
        NSApp.setActivationPolicy(.regular)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        alert.beginSheetModal(for: window) { then($0 == .alertFirstButtonReturn ? true : $0 == .alertSecondButtonReturn ? false : nil) }
    }
    // Closing the window closes Plaindesk, so opening it again starts fresh. While an AI works you can let it finish.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if sender === pdfWindow { return true }
        if !busy && keep { return true }
        if !busy { DispatchQueue.main.async { NSApp.terminate(nil) }; return false }
        ask("An AI is still working", "It can finish in the background and tell you when it is done, or you can stop it now.", "Let it finish", "Stop and close") { finish in
            guard let finish = finish else { return }
            if finish { sender.close(); return }
            self.stopConfirmed = true
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
        return false
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if !busy || stopConfirmed { return .terminateNow }
        ask("An AI is still working", "Quitting stops it.", "Stop and quit", "Cancel") { stop in
            guard stop == true else { return }
            self.stopConfirmed = true
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
        // Not .terminateLater: the app would stand still until the answer. "Stop and quit" quits again.
        return .terminateCancel
    }
    // The server ends with the app and saves your work first. Work that began after the last check is not cut off.
    func applicationWillTerminate(_ notification: Notification) {
        timer?.invalidate()
        guard let stop = stopServer(force: stopConfirmed) else { return }
        do { try stop.run(); stop.waitUntilExit() } catch { NSLog("Plaindesk server could not stop: %@", error.localizedDescription) }
    }
    // Back to a menu bar-only app once the window is closed and an AI finishes its work.
    func windowWillClose(_ notification: Notification) {
        if let closing = notification.object as? NSWindow, closing === pdfWindow {
            pdfWindow = nil
            return
        }
        pdfWindow?.close()
        // A closed page must not keep asking the server for news.
        web?.loadHTMLString("", baseURL: nil)
        window = nil
        NSApp.setActivationPolicy(.accessory)
    }
    @objc func openBrowser() { NSWorkspace.shared.open(endpoint) }
    @objc func openDashboard() { showDashboard(chat: nil) }
    func showDashboard(chat: String?) {
        let safe = chat.flatMap { $0.range(of: "^[0-9A-Za-z-]{8,64}$", options: .regularExpression) != nil ? $0 : nil }
        let page = URL(string: safe.map { "/#chat?open=" + $0 } ?? "/#chat", relativeTo: endpoint)!
        if window == nil {
            // The page draws up under the title bar; it leaves room when it sees this name.
            let setup = WKWebViewConfiguration()
            setup.applicationNameForUserAgent = "PlaindeskMac"
            let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1160, height: 780), configuration: setup)
            web.uiDelegate = self
            web.configuration.userContentController.add(self, name: "previewPDF")
            web.configuration.userContentController.add(self, name: "moveWindow")
            let w = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
            w.title = "Plaindesk"
            w.titlebarAppearsTransparent = true
            w.titleVisibility = .hidden
            w.contentView = web
            let strip = TitleStrip(frame: NSRect(x: 0, y: web.isFlipped ? 0 : web.bounds.height - 28, width: web.bounds.width, height: 28))
            strip.autoresizingMask = [.width, web.isFlipped ? .maxYMargin : .minYMargin]
            web.addSubview(strip)
            w.center()
            w.isReleasedWhenClosed = false
            w.delegate = self
            w.setFrameAutosaveName("PlaindeskDashboard")
            w.minSize = NSSize(width: 720, height: 480)
            window = w
            web.load(URLRequest(url: page))
        } else if safe != nil {
            (window?.contentView as? WKWebView)?.load(URLRequest(url: page))
        } else {
            // Reload on every open so the window always shows the newest version of the page.
            (window?.contentView as? WKWebView)?.reloadFromOrigin()
        }
        // A normal app (Dock icon and menu bar) while the window is open, so it really comes to the front
        // and keys like Cmd+R go to it, not to the app that was in front before.
        NSApp.setActivationPolicy(.regular)
        window?.makeKeyAndOrderFront(nil)
        if #available(macOS 14.0, *) { NSApp.activate() } else { NSApp.activate(ignoringOtherApps: true) }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        ask(message, "", "OK", "Cancel") { completionHandler($0 ?? false) }
    }
    // "Add a picture" and "Add text from a file": without this the web view shows nothing at all.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        // Only for Plaindesk itself, not for a page shown in the preview.
        guard let window = window, window.attachedSheet == nil, frame.isMainFrame else { return completionHandler(nil) }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.preventsApplicationTerminationWhenModal = false
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }
    // Links that ask for a new window open in your browser. Only ones Plaindesk itself shows: a previewed page cannot.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame, let url = action.request.url, ["http", "https"].contains(url.scheme ?? "") {
            NSWorkspace.shared.open(url)
        }
        return nil
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        // A chat notification opens that chat; others open the dashboard.
        let chat = response.notification.request.content.userInfo["chat"] as? String
        DispatchQueue.main.async { self.showDashboard(chat: chat); completionHandler() }
    }
    // A click on the Dock icon brings the window back as it was. Only a closed one is loaded again.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        guard let window = window, window.isVisible || window.isMiniaturized else { openDashboard(); return false }
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        return false
    }
    @objc func quit() { NSApplication.shared.terminate(nil) }
}
let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
