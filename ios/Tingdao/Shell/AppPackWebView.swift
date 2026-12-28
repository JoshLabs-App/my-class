// 用途：听到（Tingdao）iOS A1 零业务 UI 不死壳 WebView 宿主
// 职责：全屏承载同源 tingdao-pack://app/app-shell.html、后台音频会话、6 秒看门狗自愈、30 秒连崩熔断、安全深链与切后台无感热切

import AVFoundation
import SwiftUI
import TingdaoPackStore
import UIKit
import WebKit

enum ShellColors {
    static let lightUI = UIColor(red: 0xFE / 255.0, green: 0xF8 / 255.0, blue: 0xE9 / 255.0, alpha: 1.0)
    static let darkUI = UIColor(red: 0x16 / 255.0, green: 0x10 / 255.0, blue: 0x0B / 255.0, alpha: 1.0)
    static let lightSwiftUI = Color(lightUI)
    static let darkSwiftUI = Color(darkUI)
}

@MainActor
final class AppPackShellController: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    static let shared = AppPackShellController()
    static let entryURL = URL(string: "tingdao-pack://app/app-shell.html")!
    private static let prodOrigin = "https://td.askbible.me"
    private static let internalHosts: Set<String> = ["td.askbible.me"]

    @Published var preferredDark: Bool? = nil

    private(set) var webView: WKWebView?
    private var watchdogTimer: Timer?
    private var pendingReloadOnForeground = false
    private var lastLoadedInitial = false
    private var pendingDeepLinkRoute: String?
    private var isWebBootReady = false
    private var lastSafeAreaInsets = UIEdgeInsets.zero
    private var notificationTokens: [NSObjectProtocol] = []

    private override init() {
        super.init()
        configureAudioSession()
        configurePackStore()
        let token = NotificationCenter.default.addObserver(
            forName: PackStore.didSwapNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.onPackSwapped() }
        }
        notificationTokens.append(token)
    }

    private func configureAudioSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .spokenAudio, options: [.allowAirPlay, .allowBluetoothA2DP])
        let intToken = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: session,
            queue: .main
        ) { [weak self] note in
            let info = note.userInfo
            let typeRaw = info?[AVAudioSessionInterruptionTypeKey] as? UInt
            let optRaw = (info?[AVAudioSessionInterruptionOptionKey] as? UInt) ?? 0
            Task { @MainActor in
                self?.handleAudioInterruption(typeRaw: typeRaw, optionsRaw: optRaw)
            }
        }
        let routeToken = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: session,
            queue: .main
        ) { [weak self] note in
            let reasonRaw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            Task { @MainActor in
                self?.handleAudioRouteChange(reasonRaw: reasonRaw)
            }
        }
        notificationTokens.append(contentsOf: [intToken, routeToken])
    }

    private func handleAudioInterruption(typeRaw: UInt?, optionsRaw: UInt) {
        guard let typeRaw, let type = AVAudioSession.InterruptionType(rawValue: typeRaw) else { return }
        if type == .began {
            webView?.evaluateJavaScript(
                "window.dispatchEvent(new CustomEvent('tingdao:media-action',{detail:{action:'interrupt-began'}}));",
                completionHandler: nil
            )
        } else if type == .ended {
            if AVAudioSession.InterruptionOptions(rawValue: optionsRaw).contains(.shouldResume) {
                try? AVAudioSession.sharedInstance().setActive(true)
                webView?.evaluateJavaScript(
                    "window.dispatchEvent(new CustomEvent('tingdao:media-action',{detail:{action:'resume-if-interrupted'}}));",
                    completionHandler: nil
                )
            }
        }
    }

    private func handleAudioRouteChange(reasonRaw: UInt?) {
        guard reasonRaw == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
        webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tingdao:media-action',{detail:{action:'pause'}}));",
            completionHandler: nil
        )
    }

    private func configurePackStore() {
        if let builtinWeb = Bundle.main.url(forResource: "web", withExtension: nil) {
            PackStore.shared.configure(builtinRoot: builtinWeb)
        }
    }

    func makeWebView() -> WKWebView {
        if let existing = webView { return existing }

        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(TingdaoSchemeHandler(), forURLScheme: TingdaoSchemeHandler.scheme)
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.websiteDataStore = .default()
        cfg.userContentController.add(self, name: "tingdao")

        let wv = WKWebView(frame: .zero, configuration: cfg)
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.allowsBackForwardNavigationGestures = true
        wv.isOpaque = false
        wv.backgroundColor = ShellColors.lightUI
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        self.webView = wv

        if !lastLoadedInitial {
            lastLoadedInitial = true
            let initialRoute = pendingDeepLinkRoute
            pendingDeepLinkRoute = nil
            loadEntry(routeHash: initialRoute)
            PackStore.shared.checkForUpdate(manual: false)
        }
        return wv
    }

    private func syncUserScript() {
        guard let ucc = webView?.configuration.userContentController else { return }
        ucc.removeAllUserScripts()
        ucc.addUserScript(
            WKUserScript(source: buildBridgeInitScript(), injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
    }

    private func openSafeExternal(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(),
              ["http", "https", "mailto", "tel"].contains(scheme) else { return }
        UIApplication.shared.open(url)
    }

    private func buildBridgeInitScript() -> String {
        let bid = Self.jsonQuote(PackStore.shared.currentBundleId)
        let ch = Self.jsonQuote(PackStore.shared.getChannel())
        let sessRaw = SharedSessionBridge.readSessionJson()
        let sessLiteral = sessRaw.map { Self.jsonQuote($0) } ?? "null"

        return """
        (function(){
          try {
            var applyAttrs = function() {
              var r = document.documentElement;
              if (!r) return;
              r.setAttribute('data-native-shell', '1');
              r.setAttribute('data-pure-web-shell', '1');
              r.style.setProperty('--tingdao-safe-top', '\(Int(lastSafeAreaInsets.top))px');
              r.style.setProperty('--tingdao-safe-bottom', '\(Int(lastSafeAreaInsets.bottom))px');
            };
            applyAttrs();
            if (!document.documentElement) document.addEventListener('DOMContentLoaded', applyAttrs, { once: true });
            localStorage.setItem('tingdao-install-dismissed-v1', String(Date.now() + 315360000000));
            localStorage.setItem('sermon-install-dismiss-v2', String(Date.now() + 315360000000));
            var initialSess = \(sessLiteral);
            var post = function(type, extra) {
              try {
                window.webkit.messageHandlers.tingdao.postMessage(Object.assign({ type: type }, extra || {}));
              } catch (e) {}
            };
            window.__TINGDAO_NATIVE__ = {
              platform: 'ios',
              hostProtocol: \(PackStore.supportedShellProtocol),
              shellProtocolVersion: \(PackStore.supportedShellProtocol),
              packStore: true,
              capabilities: ['packStore','session','haptic','theme','shareText','shareImage','openExternal','mediaControl','jsDialogs'],
              bundleId: \(bid),
              appVersion: \(Self.jsonQuote(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "")),
              appBuild: \(Self.jsonQuote(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "")),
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
              _syncSession: function(json) { initialSess = json || null; },
              openExternal: function(url) { post('openExternal', { url: String(url || '') }); }
            };
          } catch (e) {}
        })();
        """
    }

    func updateSafeAreaInsets(_ insets: UIEdgeInsets) {
        // 存最新 insets 并刷新 atDocumentStart 脚本：只 evaluateJavaScript 写当前文档的话，
        // 整页跳到课程包等新文档后变量丢失、env() 在全屏 WKWebView 为 0，
        // 顶栏返回键被刘海/灵动岛挡住（2026-12-27 女性专题事故）。
        let changed = insets != lastSafeAreaInsets
        lastSafeAreaInsets = insets
        let js = "document.documentElement.style.setProperty('--tingdao-safe-top','\(Int(insets.top))px');document.documentElement.style.setProperty('--tingdao-safe-bottom','\(Int(insets.bottom))px');"
        webView?.evaluateJavaScript(js, completionHandler: nil)
        if changed { syncUserScript() }
    }

    func loadEntry(routeHash: String? = nil) {
        isWebBootReady = false
        _ = PackStore.shared.beginBootAttempt()
        armBootWatchdog()
        syncUserScript()
        if let routeHash, !routeHash.isEmpty, var comps = URLComponents(url: Self.entryURL, resolvingAgainstBaseURL: false) {
            if routeHash.hasPrefix("#/") {
                comps.fragment = String(routeHash.dropFirst())
            } else if routeHash.hasPrefix("/") {
                comps.queryItems = [URLQueryItem(name: "route", value: routeHash)]
            }
            if let target = comps.url {
                webView?.load(URLRequest(url: target, cachePolicy: .reloadIgnoringLocalCacheData))
                return
            }
        }
        webView?.load(URLRequest(url: Self.entryURL, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    private func armBootWatchdog() {
        watchdogTimer?.invalidate()
        guard PackStore.shared.isUsingUnverifiedActiveBundle else { return }
        watchdogTimer = Timer.scheduledTimer(withTimeInterval: 6.0, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                PackStore.shared.rollbackUnhealthyActiveBundle(reason: "watchdog_6s_timeout")
                self.loadEntry()
            }
        }
    }

    private func disarmBootWatchdog() {
        watchdogTimer?.invalidate()
        watchdogTimer = nil
    }

    func handleScenePhase(_ phase: ScenePhase) {
        switch phase {
        case .background:
            disarmBootWatchdog()
            guard let wv = webView else { return }
            let bgBox = BackgroundTaskHolder()
            bgBox.id = UIApplication.shared.beginBackgroundTask(withName: "TingdaoPackPromote") {
                DispatchQueue.main.async { bgBox.end() }
            }
            let playCheckJs = "Boolean((window.__TINGDAO_IS_PLAYING__ && window.__TINGDAO_IS_PLAYING__()) || Array.from(document.querySelectorAll('audio,video')).some(function(m){return !m.paused && !m.ended;}))"
            wv.evaluateJavaScript(playCheckJs) { [weak self] val, _ in
                Task { @MainActor in
                    defer { bgBox.end() }
                    let isPlaying = (val as? Bool) ?? false
                    guard !isPlaying else { return }
                    if PackStore.shared.promoteStagedIfReady() != nil {
                        self?.pendingReloadOnForeground = true
                    }
                }
            }
        case .active:
            syncSessionToWebView()
            if pendingReloadOnForeground {
                pendingReloadOnForeground = false
                let nextRoute = pendingDeepLinkRoute
                pendingDeepLinkRoute = nil
                loadEntry(routeHash: nextRoute)
            } else {
                if PackStore.shared.isUsingUnverifiedActiveBundle && isMainShellURL(webView?.url) {
                    armBootWatchdog()
                }
                PackStore.shared.checkForUpdate(manual: false)
            }
        default:
            break
        }
    }

    private func syncSessionToWebView() {
        syncUserScript()
        guard let wv = webView else { return }
        let sessLit = SharedSessionBridge.readSessionJson().map { Self.jsonQuote($0) } ?? "null"
        wv.evaluateJavaScript("if(window.__TINGDAO_NATIVE__&&window.__TINGDAO_NATIVE__._syncSession){window.__TINGDAO_NATIVE__._syncSession(\(sessLit));}window.dispatchEvent(new CustomEvent('tingdao:session-sync'));", completionHandler: nil)
    }

    private func isMainShellURL(_ url: URL?) -> Bool {
        guard let url else { return false }
        let s = url.scheme?.lowercased() ?? ""
        guard s == TingdaoSchemeHandler.scheme || (s == "https" && Self.internalHosts.contains(url.host?.lowercased() ?? "")) else {
            return false
        }
        return url.path == "/app-shell.html" || url.path == "/" || url.path == "/index.html"
    }

    private func dispatchNavigate(_ safeRoute: String) {
        let q = Self.jsonQuote(safeRoute)
        webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tingdao:navigate',{detail:{route:\(q)}}));", completionHandler: nil)
    }

    func handleDeepLink(_ url: URL) {
        let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
        var targetRoute: String?

        if url.scheme?.lowercased() == "tingdao" {
            let items = comps?.queryItems ?? []
            if let r = items.first(where: { $0.name == "route" })?.value {
                targetRoute = PackStore.sanitizeDeepLinkRoute(r)
            } else if let l = items.first(where: { $0.name == "l" })?.value, !l.isEmpty {
                let encoded = l.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? l
                targetRoute = "#/lesson/\(encoded)"
            } else if let b = items.first(where: { $0.name == "b" })?.value, !b.isEmpty {
                let encoded = b.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? b
                targetRoute = "#/book/\(encoded)"
            }
        } else if let host = url.host?.lowercased(), Self.internalHosts.contains(host) {
            let pathPlusQuery = url.path + (url.query.map { "?\($0)" } ?? "") + (url.fragment.map { "#\($0)" } ?? "")
            targetRoute = PackStore.sanitizeDeepLinkRoute(pathPlusQuery)
        }

        guard let safeRoute = targetRoute else { return }
        if !pendingReloadOnForeground, webView != nil, isWebBootReady, isMainShellURL(webView?.url) {
            dispatchNavigate(safeRoute)
        } else if !pendingReloadOnForeground, let cur = webView?.url, !isMainShellURL(cur) {
            loadEntry(routeHash: safeRoute)
        } else {
            pendingDeepLinkRoute = safeRoute
        }
    }

    @objc private func onPackSwapped() {
        syncUserScript()
        let bid = Self.jsonQuote(PackStore.shared.currentBundleId)
        webView?.evaluateJavaScript("if(window.__TINGDAO_NATIVE__){window.__TINGDAO_NATIVE__.bundleId=\(bid);}", completionHandler: nil)
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "tingdao",
              let body = message.body as? [String: Any],
              let type = body["type"] as? String else { return }

        switch type {
        case "bootHealthy":
            disarmBootWatchdog()
            PackStore.shared.markBootHealthy()
            isWebBootReady = true
            if let pending = pendingDeepLinkRoute {
                pendingDeepLinkRoute = nil
                dispatchNavigate(pending)
            }
        case "bootFailed":
            disarmBootWatchdog()
            let reason = (body["reason"] as? String) ?? "js_boot_failed"
            PackStore.shared.rollbackUnhealthyActiveBundle(reason: reason)
            loadEntry()
        case "checkPackUpdate":
            let manual = (body["manual"] as? Bool) ?? false
            PackStore.shared.checkForUpdate(manual: manual) { [weak self] res in
                Task { @MainActor in
                    let dict = res.toDictionary(manual: manual)
                    if let data = try? JSONSerialization.data(withJSONObject: dict),
                       let json = String(data: data, encoding: .utf8) {
                        self?.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tingdao:pack-update',{detail:\(json)}));", completionHandler: nil)
                    }
                }
            }
        case "setChannel":
            let ch = (body["channel"] as? String) ?? "stable"
            _ = PackStore.shared.setChannel(ch)
            syncUserScript()
        case "haptic":
            let kind = (body["kind"] as? String) ?? "light"
            let gen = UIImpactFeedbackGenerator(style: kind == "heavy" ? .medium : .light)
            gen.impactOccurred()
        case "shareText":
            guard let text = body["text"] as? String, !text.isEmpty else { return }
            presentShareItems([text])
        case "shareImage":
            guard let dataUrl = body["dataUrl"] as? String, !dataUrl.isEmpty else { return }
            let rawB64 = dataUrl.components(separatedBy: ",").last ?? dataUrl
            if let imgData = Data(base64Encoded: rawB64, options: .ignoreUnknownCharacters), let img = UIImage(data: imgData) {
                presentShareItems([img])
            }
        case "setTheme":
            let mode = (body["mode"] as? String) ?? ((body["dark"] as? Bool) == true ? "dark" : "light")
            if mode == "system" {
                preferredDark = nil
                let sysDark = UIScreen.main.traitCollection.userInterfaceStyle == .dark
                webView?.backgroundColor = sysDark ? ShellColors.darkUI : ShellColors.lightUI
            } else {
                let dark = (mode == "dark")
                preferredDark = dark
                webView?.backgroundColor = dark ? ShellColors.darkUI : ShellColors.lightUI
            }
        case "setSession":
            if let raw = body["sessionJson"] as? String {
                SharedSessionBridge.writeSessionJson(raw)
                syncUserScript()
            }
        case "clearSession":
            SharedSessionBridge.clearSession()
            syncUserScript()
        case "openExternal":
            if let s = body["url"] as? String, let u = URL(string: s) {
                openSafeExternal(u)
            }
        default:
            break
        }
    }

    private func presentShareItems(_ items: [Any]) {
        guard let root = activePresenter() else { return }
        let av = UIActivityViewController(activityItems: items, applicationActivities: nil)
        if let pop = av.popoverPresentationController {
            pop.sourceView = root.view
            pop.sourceRect = CGRect(x: root.view.bounds.midX, y: root.view.bounds.midY, width: 1, height: 1)
        }
        root.present(av, animated: true)
    }

    private func activePresenter() -> UIViewController? {
        let windows = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
        let targetWin = windows.first(where: { $0.isKeyWindow && !$0.isHidden })
            ?? windows.first(where: { !$0.isHidden })
        var vc = targetWin?.rootViewController
        while let presented = vc?.presentedViewController {
            if presented.isBeingDismissed { break }
            vc = presented
        }
        if let v = vc, (v.isBeingPresented || v.isBeingDismissed) { return nil }
        return vc
    }

    // MARK: - WKNavigationDelegate & WKUIDelegate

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
        if scheme == "tingdao" {
            handleDeepLink(url)
            decisionHandler(.cancel)
            return
        }
        if scheme == TingdaoSchemeHandler.scheme {
            // 若精简热更包里没有的页面，自动平滑切往官方站内浏览
            if PackStore.shared.resolveFile(relativePath: url.path) == nil,
               let remote = URL(string: Self.prodOrigin + url.path + (url.query.map { "?\($0)" } ?? "") + (url.fragment.map { "#\($0)" } ?? "")) {
                isWebBootReady = false
                disarmBootWatchdog()
                decisionHandler(.cancel)
                webView.load(URLRequest(url: remote))
                return
            }
            if !isMainShellURL(url) {
                isWebBootReady = false
                disarmBootWatchdog()
            }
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
                || Self.internalHosts.contains(subHost)
                || subHost == "youtube-nocookie.com" || subHost.hasSuffix(".youtube-nocookie.com")
                || subHost == "youtube.com" || subHost.hasSuffix(".youtube.com")
            decisionHandler(okSubframe ? .allow : .cancel)
            return
        }
        if scheme == "http" || scheme == "https" {
            let host = url.host?.lowercased() ?? ""
            if !Self.internalHosts.contains(host) || url.pathExtension.lowercased() == "pdf" {
                openSafeExternal(url)
                decisionHandler(.cancel)
                return
            }
            // 从专题子站点击「返回」回主站根路径或 /#/extra 时，无缝切回本地 0ms 壳
            if url.path == "/" || url.path == "/index.html" || url.path == "/web" || url.path == "/web/" {
                decisionHandler(.cancel)
                loadEntry(routeHash: url.fragment.flatMap { $0.isEmpty ? nil : "#\($0)" })
                return
            }
            isWebBootReady = false
            disarmBootWatchdog()
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { openSafeExternal(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard let root = activePresenter(), root.presentedViewController == nil else {
            completionHandler()
            return
        }
        let ac = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
        root.present(ac, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard let root = activePresenter(), root.presentedViewController == nil else {
            completionHandler(false)
            return
        }
        let ac = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        ac.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        root.present(ac, animated: true)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        isWebBootReady = false
        disarmBootWatchdog()
        _ = PackStore.shared.recordWebProcessCrash()
        loadEntry()
    }

    private static func jsonQuote(_ str: String) -> String {
        guard let data = try? JSONEncoder().encode(str),
              let out = String(data: data, encoding: .utf8) else { return "\"\"" }
        return out
    }
}

private final class SafeAreaContainerView: UIView {
    private let webView: WKWebView
    private let onSafeAreaChange: (UIEdgeInsets) -> Void

    init(webView: WKWebView, onSafeAreaChange: @escaping (UIEdgeInsets) -> Void) {
        self.webView = webView
        self.onSafeAreaChange = onSafeAreaChange
        super.init(frame: .zero)
        addSubview(webView)
        webView.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: topAnchor),
            webView.bottomAnchor.constraint(equalTo: bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: trailingAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        onSafeAreaChange(safeAreaInsets)
    }
}

struct AppPackWebView: UIViewRepresentable {
    @ObservedObject var controller: AppPackShellController

    func makeUIView(context: Context) -> UIView {
        let wv = controller.makeWebView()
        return SafeAreaContainerView(webView: wv) { insets in
            controller.updateSafeAreaInsets(insets)
        }
    }

    func updateUIView(_ uiView: UIView, context: Context) {}
}

private final class BackgroundTaskHolder {
    var id: UIBackgroundTaskIdentifier = .invalid
    func end() {
        if id != .invalid {
            let cur = id
            id = .invalid
            UIApplication.shared.endBackgroundTask(cur)
        }
    }
}
