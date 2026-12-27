// 用途：听到（Tingdao）macOS 不死壳宿主（复用共用 TingdaoPackStore + tingdao-pack:// 离线热更 + 6 秒看门狗熔断）

import AppKit
import Foundation
import TingdaoPackStore
import WebKit

private let APP_VERSION = "2.1.0"
private let APP_BUILD = 64
private let PRIMARY_LOCAL_URL = URL(string: "tingdao-pack://app/app-shell.html")!
private let PRIMARY_WEB_URL = URL(string: "https://td.askbible.me/app-shell.html")!
private let VERSION_JSON_URL = "https://td-media.askbible.me/version.json"
private let MAC_SESSION_KEY = "tingdao.mac.session.v1"

private enum ShellColors {
    static let lightBg = NSColor(srgbRed: 0xFE / 255.0, green: 0xF8 / 255.0, blue: 0xE9 / 255.0, alpha: 1.0)
    static let darkBg = NSColor(srgbRed: 0x16 / 255.0, green: 0x10 / 255.0, blue: 0x0B / 255.0, alpha: 1.0)
}

private let ALLOWED_HOSTS: Set<String> = [
    "td.askbible.me",
]

private final class MacSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "tingdao-pack"

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(NSError(domain: "TingdaoMacScheme", code: 400))
            return
        }
        if let (data, mime) = PackStore.shared.resolveFile(relativePath: url.path) {
            let headers: [String: String] = [
                "Content-Type": mime,
                "Content-Length": "\(data.count)",
                "Cache-Control": "no-store, no-cache",
                "Pragma": "no-cache",
                "Access-Control-Allow-Origin": "*",
            ]
            if let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
                urlSchemeTask.didReceive(resp)
                urlSchemeTask.didReceive(data)
                urlSchemeTask.didFinish()
                return
            }
        }
        let headers = [
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store, no-cache",
            "Access-Control-Allow-Origin": "*",
        ]
        if let resp = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: headers) {
            urlSchemeTask.didReceive(resp)
            urlSchemeTask.didReceive(Data("Not found".utf8))
            urlSchemeTask.didFinish()
        } else {
            urlSchemeTask.didFailWithError(NSError(domain: "TingdaoMacScheme", code: 404))
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var triedFallback = false
    private var periodicTimer: Timer?
    private var watchdogTimer: Timer?
    private var pendingReloadOnActive = false

    private var activeSheetWindow: NSWindow? {
        guard let w = window, w.isVisible, w.attachedSheet == nil else { return nil }
        return w
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()

        if let builtinWeb = Bundle.main.url(forResource: "web", withExtension: nil) {
            PackStore.shared.configure(builtinRoot: builtinWeb)
        } else {
            // 桌面端独立打包未内置 web 目录时，使用 AppSupport 空目录作为基座，首次启动自动拉取热更包落盘
            let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? FileManager.default.temporaryDirectory
            let placeholder = appSupport.appendingPathComponent("Tingdao/EmptyBuiltin", isDirectory: true)
            try? FileManager.default.createDirectory(at: placeholder, withIntermediateDirectories: true)
            PackStore.shared.configure(builtinRoot: placeholder)
        }

        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(MacSchemeHandler(), forURLScheme: MacSchemeHandler.scheme)
        cfg.websiteDataStore = .default()
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.applicationNameForUserAgent = "Version/18.0 Safari/605.1.15 Tingdao/macOS"
        cfg.userContentController.add(self, name: "tingdao")

        webView = WKWebView(frame: .zero, configuration: cfg)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.setValue(false, forKey: "drawsBackground")

        let rect = NSRect(x: 0, y: 0, width: 480, height: 840)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "听到"
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 380, height: 620)
        window.backgroundColor = ShellColors.lightBg
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("TingdaoMainWindow")
        window.makeKeyAndOrderFront(nil)

        NSApp.activate(ignoringOtherApps: true)
        loadCurrentEntry()

        triggerSilentPackCheck(manual: false)
        periodicTimer = Timer.scheduledTimer(withTimeInterval: 30 * 60, repeats: true) { [weak self] _ in
            self?.triggerSilentPackCheck(manual: false)
        }
    }

    private func buildBridgeInitScript() -> String {
        let bid = Self.jsonQuote(PackStore.shared.currentBundleId)
        let ch = Self.jsonQuote(PackStore.shared.getChannel())
        let sessRaw = UserDefaults.standard.string(forKey: MAC_SESSION_KEY)
        let sessLit = sessRaw.map { Self.jsonQuote($0) } ?? "null"
        return """
        (function(){
          try {
            var applyAttrs = function() {
              var r = document.documentElement;
              if (!r) return;
              r.setAttribute('data-native-shell', '1');
              r.setAttribute('data-pure-web-shell', '1');
            };
            applyAttrs();
            if (!document.documentElement) document.addEventListener('DOMContentLoaded', applyAttrs, { once: true });
            localStorage.setItem('tingdao-install-dismissed-v1', String(Date.now() + 315360000000));
            localStorage.setItem('sermon-install-dismiss-v2', String(Date.now() + 315360000000));
            var initialSess = \(sessLit);
            var post = function(type, extra) {
              try {
                window.webkit.messageHandlers.tingdao.postMessage(Object.assign({ type: type }, extra || {}));
              } catch (e) {}
            };
            window.__TINGDAO_NATIVE__ = {
              platform: 'macos',
              hostProtocol: \(PackStore.supportedShellProtocol),
              shellProtocolVersion: \(PackStore.supportedShellProtocol),
              packStore: true,
              capabilities: ['packStore','session','haptic','theme','shareText','shareImage','openExternal','jsDialogs'],
              bundleId: \(bid),
              channel: \(ch),
              endpoints: {
                audio: 'https://td-audio.askbible.me/',
                media: 'https://td-media.askbible.me/',
                api: 'https://td.askbible.me/api/'
              },
              bootHealthy: function() { post('bootHealthy'); },
              bootFailed: function(reason) { post('bootFailed', { reason: String(reason || '') }); },
              checkPackUpdate: function(manual) { post('checkPackUpdate', { manual: !!manual }); },
              getChannel: function() { return window.__TINGDAO_NATIVE__.channel; },
              setChannel: function(c) {
                var norm = c === 'preview' ? 'preview' : 'stable';
                window.__TINGDAO_NATIVE__.channel = norm;
                post('setChannel', { channel: norm });
              },
              haptic: function(kind) { post('haptic', { kind: kind || 'light' }); },
              shareText: function(text) { post('shareText', { text: String(text || '') }); },
              shareImage: function(dataUrl, filename) {
                post('shareImage', { dataUrl: String(dataUrl || ''), filename: String(filename || 'tingdao-share.png') });
              },
              setTheme: function(dark, mode) { post('setTheme', { dark: !!dark, mode: mode || (dark ? 'dark' : 'light') }); },
              getSession: function() { return initialSess; },
              setSession: function(json) { initialSess = json; post('setSession', { sessionJson: String(json || '') }); },
              clearSession: function() { initialSess = null; post('clearSession'); },
              openExternal: function(url) { post('openExternal', { url: String(url || '') }); }
            };
          } catch (e) {}
        })();
        """
    }

    private func syncUserScript() {
        let ucc = webView.configuration.userContentController
        ucc.removeAllUserScripts()
        ucc.addUserScript(
            WKUserScript(source: buildBridgeInitScript(), injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
    }

    private func openSafeExternal(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(),
              ["http", "https", "mailto", "tel"].contains(scheme) else { return }
        NSWorkspace.shared.open(url)
    }

    private func loadCurrentEntry(routeHash: String? = nil) {
        _ = PackStore.shared.beginBootAttempt()
        armBootWatchdog()
        syncUserScript()
        if PackStore.shared.resolveFile(relativePath: "app-shell.html") != nil {
            if let routeHash, !routeHash.isEmpty, var comps = URLComponents(url: PRIMARY_LOCAL_URL, resolvingAgainstBaseURL: false) {
                if routeHash.hasPrefix("#/") { comps.fragment = String(routeHash.dropFirst()) }
                else if routeHash.hasPrefix("/") { comps.queryItems = [URLQueryItem(name: "route", value: routeHash)] }
                if let u = comps.url {
                    webView.load(URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData))
                    return
                }
            }
            webView.load(URLRequest(url: PRIMARY_LOCAL_URL, cachePolicy: .reloadIgnoringLocalCacheData))
        } else {
            webView.load(URLRequest(url: PRIMARY_WEB_URL, cachePolicy: .reloadIgnoringLocalCacheData))
        }
    }

    private func armBootWatchdog() {
        watchdogTimer?.invalidate()
        guard PackStore.shared.isUsingUnverifiedActiveBundle else { return }
        watchdogTimer = Timer.scheduledTimer(withTimeInterval: 6.0, repeats: false) { [weak self] _ in
            DispatchQueue.main.async {
                PackStore.shared.rollbackUnhealthyActiveBundle(reason: "watchdog_6s_timeout")
                self?.loadCurrentEntry()
            }
        }
    }

    private func disarmBootWatchdog() {
        watchdogTimer?.invalidate()
        watchdogTimer = nil
    }

    func applicationDidResignActive(_ notification: Notification) {
        disarmBootWatchdog()
        let playCheckJs = "Boolean((window.__TINGDAO_IS_PLAYING__ && window.__TINGDAO_IS_PLAYING__()) || Array.from(document.querySelectorAll('audio,video')).some(function(m){return !m.paused && !m.ended;}))"
        webView?.evaluateJavaScript(playCheckJs) { [weak self] val, _ in
            DispatchQueue.main.async {
                let isPlaying = (val as? Bool) ?? false
                guard !isPlaying else { return }
                if PackStore.shared.promoteStagedIfReady() != nil {
                    self?.pendingReloadOnActive = true
                }
            }
        }
    }

    private func isMainShellURL(_ url: URL?) -> Bool {
        guard let url else { return false }
        let s = url.scheme?.lowercased() ?? ""
        guard s == MacSchemeHandler.scheme || (s == "https" && url.host?.lowercased() == "td.askbible.me") else {
            return false
        }
        return url.path == "/app-shell.html" || url.path == "/" || url.path == "/index.html"
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        if pendingReloadOnActive {
            pendingReloadOnActive = false
            loadCurrentEntry()
        } else {
            if PackStore.shared.isUsingUnverifiedActiveBundle && isMainShellURL(webView?.url) {
                armBootWatchdog()
            }
            triggerSilentPackCheck(manual: false)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    // MARK: - NativeBridge Message Handler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "tingdao",
              let body = message.body as? [String: Any],
              let type = body["type"] as? String else { return }

        switch type {
        case "bootHealthy":
            disarmBootWatchdog()
            PackStore.shared.markBootHealthy()
        case "bootFailed":
            disarmBootWatchdog()
            let reason = (body["reason"] as? String) ?? "js_boot_failed"
            PackStore.shared.rollbackUnhealthyActiveBundle(reason: reason)
            loadCurrentEntry()
        case "checkPackUpdate":
            triggerSilentPackCheck(manual: (body["manual"] as? Bool) ?? false)
        case "setChannel":
            let ch = (body["channel"] as? String) ?? "stable"
            _ = PackStore.shared.setChannel(ch)
            syncUserScript()
        case "haptic":
            NSHapticFeedbackManager.defaultPerformer.perform(.generic, performanceTime: .default)
        case "shareText":
            if let text = body["text"] as? String, !text.isEmpty {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(text, forType: .string)
            }
        case "shareImage":
            if let dataUrl = body["dataUrl"] as? String, !dataUrl.isEmpty {
                let rawB64 = dataUrl.components(separatedBy: ",").last ?? dataUrl
                if let imgData = Data(base64Encoded: rawB64), let img = NSImage(data: imgData) {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.writeObjects([img])
                    let rawName = (body["filename"] as? String) ?? "tingdao-share.png"
                    let safeName = rawName.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
                    let panel = NSSavePanel()
                    panel.nameFieldStringValue = safeName.isEmpty ? "tingdao-share.png" : safeName
                    if let w = activeSheetWindow {
                        panel.beginSheetModal(for: w) { resp in
                            if resp == .OK, let dst = panel.url {
                                try? imgData.write(to: dst)
                            }
                        }
                    } else {
                        NSApp.activate(ignoringOtherApps: true)
                        if panel.runModal() == .OK, let dst = panel.url {
                            try? imgData.write(to: dst)
                        }
                    }
                }
            }
        case "setTheme":
            let mode = (body["mode"] as? String) ?? ((body["dark"] as? Bool) == true ? "dark" : "light")
            if mode == "system" {
                window?.appearance = nil
                let sysDark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                window?.backgroundColor = sysDark ? ShellColors.darkBg : ShellColors.lightBg
            } else {
                let dark = (mode == "dark")
                window?.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
                window?.backgroundColor = dark ? ShellColors.darkBg : ShellColors.lightBg
            }
        case "setSession":
            if let raw = body["sessionJson"] as? String {
                UserDefaults.standard.set(raw, forKey: MAC_SESSION_KEY)
                syncUserScript()
            }
        case "clearSession":
            UserDefaults.standard.removeObject(forKey: MAC_SESSION_KEY)
            syncUserScript()
        case "openExternal":
            if let s = body["url"] as? String, let u = URL(string: s) {
                openSafeExternal(u)
            }
        default:
            break
        }
    }

    private func triggerSilentPackCheck(manual: Bool) {
        PackStore.shared.checkForUpdate(manual: manual) { [weak self] res in
            DispatchQueue.main.async {
                guard let self else { return }
                // 若当前尚未落盘本地包而刚拉取到首次热更包，先检查音频播放状态，未播放再切入本地不死壳
                if res.status == "staged", PackStore.shared.resolveFile(relativePath: "app-shell.html") == nil {
                    let playCheckJs = "Boolean((window.__TINGDAO_IS_PLAYING__ && window.__TINGDAO_IS_PLAYING__()) || Array.from(document.querySelectorAll('audio,video')).some(function(m){return !m.paused && !m.ended;}))"
                    self.webView?.evaluateJavaScript(playCheckJs) { [weak self] val, _ in
                        DispatchQueue.main.async {
                            let isPlaying = (val as? Bool) ?? false
                            if !isPlaying, PackStore.shared.promoteStagedIfReady() != nil {
                                self?.loadCurrentEntry()
                            }
                        }
                    }
                }
                let dict = res.toDictionary(manual: manual)
                if let data = try? JSONSerialization.data(withJSONObject: dict),
                   let json = String(data: data, encoding: .utf8) {
                    self.webView?.evaluateJavaScript(
                        "window.dispatchEvent(new CustomEvent('tingdao:pack-update', { detail: \(json) }));",
                        completionHandler: nil
                    )
                }
            }
        }
    }

    // MARK: - Navigation & External Links

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "mailto" || scheme == "tel" {
            openSafeExternal(url)
            decisionHandler(.cancel)
            return
        }
        if scheme == MacSchemeHandler.scheme {
            if PackStore.shared.resolveFile(relativePath: url.path) == nil,
               let remote = URL(string: "https://td.askbible.me" + url.path + (url.query.map { "?\($0)" } ?? "") + (url.fragment.map { "#\($0)" } ?? "")) {
                disarmBootWatchdog()
                decisionHandler(.cancel)
                webView.load(URLRequest(url: remote))
                return
            }
            if !isMainShellURL(url) { disarmBootWatchdog() }
            decisionHandler(.allow)
            return
        }
        if navigationAction.targetFrame == nil {
            openSafeExternal(url)
            decisionHandler(.cancel)
            return
        }
        if let target = navigationAction.targetFrame, !target.isMainFrame {
            let subHost = url.host?.lowercased() ?? ""
            let okSubframe = scheme == "about"
                || ALLOWED_HOSTS.contains(subHost)
                || subHost == "youtube-nocookie.com" || subHost.hasSuffix(".youtube-nocookie.com")
                || subHost == "youtube.com" || subHost.hasSuffix(".youtube.com")
            decisionHandler(okSubframe ? .allow : .cancel)
            return
        }
        if scheme == "http" || scheme == "https" {
            let host = url.host?.lowercased() ?? ""
            if !ALLOWED_HOSTS.contains(host) || url.pathExtension.lowercased() == "pdf" {
                openSafeExternal(url)
                decisionHandler(.cancel)
                return
            }
            if (url.path == "/" || url.path == "/index.html" || url.path == "/web" || url.path == "/web/"),
               PackStore.shared.resolveFile(relativePath: "app-shell.html") != nil {
                decisionHandler(.cancel)
                loadCurrentEntry(routeHash: url.fragment.flatMap { $0.isEmpty ? nil : "#\($0)" })
                return
            }
            if !isMainShellURL(url) { disarmBootWatchdog() }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            openSafeExternal(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "好")
        if let w = activeSheetWindow {
            alert.beginSheetModal(for: w) { _ in completionHandler() }
        } else {
            NSApp.activate(ignoringOtherApps: true)
            alert.runModal()
            completionHandler()
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        if let w = activeSheetWindow {
            alert.beginSheetModal(for: w) { resp in
                completionHandler(resp == .alertFirstButtonReturn)
            }
        } else {
            NSApp.activate(ignoringOtherApps: true)
            completionHandler(alert.runModal() == .alertFirstButtonReturn)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        disarmBootWatchdog()
        if PackStore.shared.isUsingUnverifiedActiveBundle {
            PackStore.shared.rollbackUnhealthyActiveBundle(reason: "navigation_failed")
            loadCurrentEntry()
            return
        }
        if !triedFallback {
            triedFallback = true
            webView.load(URLRequest(url: PRIMARY_WEB_URL, cachePolicy: .reloadIgnoringLocalCacheData))
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        disarmBootWatchdog()
        _ = PackStore.shared.recordWebProcessCrash()
        loadCurrentEntry()
    }

    // MARK: - Menu & Manual Update Check

    @objc private func reloadPage() {
        loadCurrentEntry()
    }

    @objc private func checkUpdateMenuClicked() {
        triggerSilentPackCheck(manual: true)
        checkDesktopUpdate(manual: true)
    }

    private func checkDesktopUpdate(manual: Bool) {
        let urlStr = manual ? "\(VERSION_JSON_URL)?t=\(Int(Date().timeIntervalSince1970))" : VERSION_JSON_URL
        guard let url = URL(string: urlStr) else { return }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        req.httpMethod = "GET"

        URLSession.shared.dataTask(with: req) { data, _, err in
            guard err == nil,
                  let data = data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                if manual {
                    DispatchQueue.main.async {
                        self.showAlert(title: "检查更新失败", message: "请检查网络连接后再试。")
                    }
                }
                return
            }

            let latestMacBuild = (json["macBuild"] as? Int) ?? 0
            let latestMacVer = (json["macVersion"] as? String) ?? (json["version"] as? String) ?? APP_VERSION
            let macUrlStr = (json["macUrl"] as? String) ?? ""
            let notes = (json["notes"] as? String) ?? ""

            DispatchQueue.main.async {
                guard manual else { return }
                if latestMacBuild > APP_BUILD,
                   let dlUrl = URL(string: macUrlStr),
                   dlUrl.scheme?.lowercased() == "https" {
                    let alert = NSAlert()
                    alert.messageText = "发现新版本 v\(latestMacVer)"
                    alert.informativeText = notes.isEmpty ? "下载最新安装包拖入「应用程序」覆盖即可，收听记录与登录状态完整保留。" : "\(notes)\n\n下载后拖入「应用程序」覆盖即可，收听记录完整保留。"
                    alert.addButton(withTitle: "立即下载更新")
                    alert.addButton(withTitle: "以后再说")
                    if alert.runModal() == .alertFirstButtonReturn {
                        NSWorkspace.shared.open(dlUrl)
                    }
                } else {
                    self.showAlert(title: "当前已是最新版本", message: "听到 macOS 客户端 v\(APP_VERSION) 已是最新，讲道目录与界面包已静默同步。")
                }
            }
        }.resume()
    }

    private func showAlert(title: String, message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        alert.runModal()
    }

    @objc private func showAbout() {
        NSApp.orderFrontStandardAboutPanel(options: [
            .applicationName: "听到",
            .applicationVersion: APP_VERSION,
            .version: "\(APP_BUILD)",
            .credits: NSAttributedString(
                string: "信道是从听道来的，听道是从基督的话来的。（罗马书 10:17）",
                attributes: [
                    .font: NSFont.systemFont(ofSize: 12),
                    .foregroundColor: NSColor.secondaryLabelColor,
                ]
            ),
        ])
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于听到", action: #selector(showAbout), keyEquivalent: "")
        appMenu.addItem(withTitle: "检查更新…", action: #selector(checkUpdateMenuClicked), keyEquivalent: "u")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "重新载入", action: #selector(reloadPage), keyEquivalent: "r")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "隐藏听到", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "全部显示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "退出听到", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "窗口")
        windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenuItem.submenu = windowMenu
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = mainMenu
    }

    private static func jsonQuote(_ str: String) -> String {
        guard let data = try? JSONEncoder().encode(str),
              let out = String(data: data, encoding: .utf8) else { return "\"\"" }
        return out
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
