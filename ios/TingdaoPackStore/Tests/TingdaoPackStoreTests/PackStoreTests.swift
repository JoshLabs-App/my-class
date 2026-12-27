import CryptoKit
import Foundation
import XCTest
@testable import TingdaoPackStore

private final class MockURLProtocol: URLProtocol {
    static var handler: ((URLRequest) -> (Int, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let h = Self.handler else {
            client?.urlProtocol(self, didFailWithError: NSError(domain: "mock", code: -1))
            return
        }
        let (code, data) = h(request)
        let resp = HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: ["Cache-Control": "no-store"])!
        client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class PackStoreTests: XCTestCase {
    private var tmpDir: URL!
    private var builtinDir: URL!
    private var storeRoot: URL!
    private var defaults: UserDefaults!
    private var suiteName: String!

    override func setUpWithError() throws {
        tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test-\(UUID().uuidString)", isDirectory: true)
        builtinDir = tmpDir.appendingPathComponent("builtin", isDirectory: true)
        storeRoot = tmpDir.appendingPathComponent("store", isDirectory: true)
        try FileManager.default.createDirectory(at: builtinDir, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: storeRoot, withIntermediateDirectories: true)
        suiteName = "test.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)!

        try writeBuiltin(bundleId: "builtin_v1", html: "<html>builtin</html>", js: "console.log('builtin')", extraChunk: "export const c=1;")
    }

    override func tearDownWithError() throws {
        MockURLProtocol.handler = nil
        defaults.removePersistentDomain(forName: suiteName)
        try? FileManager.default.removeItem(at: tmpDir)
    }

    private func sha(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func writeBuiltin(bundleId: String, html: String, js: String, extraChunk: String? = nil) throws {
        let fm = FileManager.default
        let appSub = builtinDir.appendingPathComponent("app", isDirectory: true)
        let apiSub = builtinDir.appendingPathComponent("api-static", isDirectory: true)
        try fm.createDirectory(at: appSub, withIntermediateDirectories: true)
        try fm.createDirectory(at: apiSub, withIntermediateDirectories: true)

        var files: [[String: Any]] = []
        let hData = Data(html.utf8)
        try hData.write(to: builtinDir.appendingPathComponent("app-shell.html"))
        files.append(["path": "app-shell.html", "size": hData.count, "sha256": sha(hData)])

        let jData = Data(js.utf8)
        try jData.write(to: builtinDir.appendingPathComponent("app.js"))
        files.append(["path": "app.js", "size": jData.count, "sha256": sha(jData)])

        if let extraChunk {
            let cData = Data(extraChunk.utf8)
            try cData.write(to: appSub.appendingPathComponent("chunk-old.js"))
            files.append(["path": "app/chunk-old.js", "size": cData.count, "sha256": sha(cData)])
        }

        let tabs = Data("""
        {"schemaVersion":1,"showLabel":false,"slots":[{"id":"home","labels":{"zh-Hans":"听道"},"iconSvgPath":"M3 10h18","route":"#/"}]}
        """.utf8)
        try tabs.write(to: apiSub.appendingPathComponent("shell-tabs.json"))
        files.append(["path": "api-static/shell-tabs.json", "size": tabs.count, "sha256": sha(tabs)])

        let manifest: [String: Any] = [
            "schemaVersion": 1,
            "shellProtocolVersion": 1,
            "bundleId": bundleId,
            "builtAt": 1000,
            "entry": "app-shell.html",
            "files": files,
        ]
        try JSONSerialization.data(withJSONObject: manifest).write(to: builtinDir.appendingPathComponent("pack-manifest.json"))
    }

    private func makeSession() -> URLSession {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [MockURLProtocol.self]
        return URLSession(configuration: cfg)
    }

    private func makeManifestData(bundleId: String, proto: Int = 1, htmlData: Data, jsData: Data, chunkName: String = "app/chunk-v2.js", chunkData: Data = Data("v2".utf8)) -> Data {
        let obj: [String: Any] = [
            "schemaVersion": 1,
            "shellProtocolVersion": proto,
            "bundleId": bundleId,
            "builtAt": 2000,
            "entry": "app-shell.html",
            "objectPrefix": "bundles/\(bundleId)/",
            "files": [
                ["path": "app-shell.html", "size": htmlData.count, "sha256": sha(htmlData)],
                ["path": "app.js", "size": jsData.count, "sha256": sha(jsData)],
                ["path": chunkName, "size": chunkData.count, "sha256": sha(chunkData)],
            ],
        ]
        return try! JSONSerialization.data(withJSONObject: obj)
    }

    func testStagedUpdateDoesNotDeleteActiveAndKeepsPreviousOnPromote() throws {
        let newHtml = Data("<html>hot_v2</html>".utf8)
        let sameJs = Data("console.log('builtin')".utf8)
        let newChunk = Data("export const v=2;".utf8)
        let mData = makeManifestData(bundleId: "bundle_v2", htmlData: newHtml, jsData: sameJs, chunkData: newChunk)

        MockURLProtocol.handler = { req in
            let s = req.url!.absoluteString
            if s.contains("pack-manifest.json") { return (200, mData) }
            if s.contains("app-shell.html") { return (200, newHtml) }
            if s.contains("chunk-v2.js") { return (200, newChunk) }
            return (404, Data())
        }

        let ps = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, builtinFingerprintOverride: "builtin_v1", baseURLs: ["https://mock.local/v2/app-pack/"], defaults: defaults, session: makeSession())
        let exp = expectation(description: "check")
        ps.checkForUpdate(manual: true) { res in
            XCTAssertEqual(res.status, "staged")
            XCTAssertEqual(res.bundleId, "bundle_v2")
            XCTAssertEqual(res.reusedFiles, 1, "未变 app.js 应直接本地复用")
            XCTAssertEqual(res.downloadedFiles, 2)
            exp.fulfill()
        }
        wait(for: [exp], timeout: 5)

        // 运行期尚未 promote 前，resolveFile 仍服务旧 builtin 内容
        XCTAssertEqual(String(data: ps.resolveFile(relativePath: "/")!.0, encoding: .utf8), "<html>builtin</html>")
        XCTAssertTrue(ps.hasStagedUpdate)

        // 切后台晋升后，新包生效且 old chunk 仍在（builtin/previous 兜底）
        let promoted = ps.promoteStagedIfReady()
        XCTAssertEqual(promoted, "bundle_v2")
        XCTAssertEqual(String(data: ps.resolveFile(relativePath: "/")!.0, encoding: .utf8), "<html>hot_v2</html>")
        XCTAssertNotNil(ps.resolveFile(relativePath: "app/chunk-old.js"))
    }

    func testHigherProtocolVersionIsSafelySkipped() {
        let html = Data("<html>future</html>".utf8)
        let js = Data("console.log('future')".utf8)
        let mData = makeManifestData(bundleId: "bundle_future", proto: 99, htmlData: html, jsData: js)
        MockURLProtocol.handler = { req in
            if req.url!.absoluteString.contains("pack-manifest.json") { return (200, mData) }
            return (404, Data())
        }

        let ps = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, builtinFingerprintOverride: "builtin_v1", baseURLs: ["https://mock.local/v2/app-pack/"], defaults: defaults, session: makeSession())
        let exp = expectation(description: "proto")
        ps.checkForUpdate(manual: true) { res in
            XCTAssertEqual(res.status, "latest")
            XCTAssertTrue(res.hostUpgradeNeeded)
            XCTAssertEqual(ps.currentBundleId, "builtin_v1")
            exp.fulfill()
        }
        wait(for: [exp], timeout: 5)
    }

    func testUnhealthyRollbackQuarantinesAndRestoresPreviousOrBuiltin() throws {
        let v2Html = Data("<html>v2_bad</html>".utf8)
        let js = Data("console.log('builtin')".utf8)
        let mData = makeManifestData(bundleId: "bundle_bad", htmlData: v2Html, jsData: js)

        MockURLProtocol.handler = { req in
            let s = req.url!.absoluteString
            if s.contains("pack-manifest.json") { return (200, mData) }
            if s.contains("app-shell.html") { return (200, v2Html) }
            if s.contains("chunk-v2.js") { return (200, Data("v2".utf8)) }
            return (404, Data())
        }

        let ps = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, builtinFingerprintOverride: "builtin_v1", baseURLs: ["https://mock.local/v2/app-pack/"], defaults: defaults, session: makeSession())
        let exp1 = expectation(description: "stage")
        ps.checkForUpdate(manual: true) { _ in exp1.fulfill() }
        wait(for: [exp1], timeout: 5)
        ps.promoteStagedIfReady()
        XCTAssertEqual(ps.currentBundleId, "bundle_bad")
        XCTAssertTrue(ps.isUsingUnverifiedActiveBundle)

        // 触发熔断回滚
        ps.rollbackUnhealthyActiveBundle(reason: "watchdog_timeout")
        XCTAssertEqual(ps.currentBundleId, "builtin_v1")
        XCTAssertEqual(ps.quarantinedCount, 1)
        XCTAssertEqual(String(data: ps.resolveFile(relativePath: "/")!.0, encoding: .utf8), "<html>builtin</html>")

        // 拉黑后再次检查更新应跳过坏包
        let exp2 = expectation(description: "skip_quarantined")
        ps.checkForUpdate(manual: true) { res in
            XCTAssertEqual(res.status, "latest")
            XCTAssertEqual(res.message, "quarantined")
            exp2.fulfill()
        }
        wait(for: [exp2], timeout: 5)
    }

    func testCrashLoop30sTriggersRollback() throws {
        let v2Html = Data("<html>v2_crash</html>".utf8)
        let js = Data("console.log('builtin')".utf8)
        let mData = makeManifestData(bundleId: "bundle_crash", htmlData: v2Html, jsData: js)
        MockURLProtocol.handler = { req in
            let s = req.url!.absoluteString
            if s.contains("pack-manifest.json") { return (200, mData) }
            if s.contains("app-shell.html") { return (200, v2Html) }
            if s.contains("chunk-v2.js") { return (200, Data("v2".utf8)) }
            return (404, Data())
        }

        let ps = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, builtinFingerprintOverride: "builtin_v1", baseURLs: ["https://mock.local/v2/app-pack/"], defaults: defaults, session: makeSession())
        let exp = expectation(description: "stage")
        ps.checkForUpdate(manual: true) { _ in exp.fulfill() }
        wait(for: [exp], timeout: 5)
        ps.promoteStagedIfReady()

        XCTAssertFalse(ps.recordWebProcessCrash(now: 1000))
        XCTAssertTrue(ps.recordWebProcessCrash(now: 1010))
        XCTAssertEqual(ps.currentBundleId, "builtin_v1")
    }

    func testBuiltinUpgradePurgesOldSandbox() throws {
        let v2Html = Data("<html>v2</html>".utf8)
        let js = Data("console.log('builtin')".utf8)
        let mData = makeManifestData(bundleId: "bundle_old_hot", htmlData: v2Html, jsData: js)
        MockURLProtocol.handler = { req in
            let s = req.url!.absoluteString
            if s.contains("pack-manifest.json") { return (200, mData) }
            if s.contains("app-shell.html") { return (200, v2Html) }
            if s.contains("chunk-v2.js") { return (200, Data("v2".utf8)) }
            return (404, Data())
        }
        let ps1 = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, builtinFingerprintOverride: "builtin_v1_n1", baseURLs: ["https://mock.local/v2/app-pack/"], defaults: defaults, session: makeSession())
        let exp = expectation(description: "stage")
        ps1.checkForUpdate(manual: true) { _ in exp.fulfill() }
        wait(for: [exp], timeout: 5)
        ps1.promoteStagedIfReady()
        ps1.markBootHealthy()
        XCTAssertEqual(ps1.currentBundleId, "bundle_old_hot")

        // 模拟安装新版本原生安装包 builtin_v2（或仅原生版本号升级）
        try writeBuiltin(bundleId: "builtin_v2", html: "<html>new_builtin</html>", js: "console.log('new')")
        let ps2 = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, builtinFingerprintOverride: "builtin_v2_n2", baseURLs: ["https://mock.local/v2/app-pack/"], defaults: defaults, session: makeSession())
        XCTAssertEqual(ps2.currentBundleId, "builtin_v2_n2")
        XCTAssertEqual(String(data: ps2.resolveFile(relativePath: "/")!.0, encoding: .utf8), "<html>new_builtin</html>")
    }

    func testMultiDomainFailoverAndPreviewChannel() {
        let previewHtml = Data("<html>preview</html>".utf8)
        let js = Data("console.log('builtin')".utf8)
        let mData = makeManifestData(bundleId: "bundle_prev", htmlData: previewHtml, jsData: js)

        MockURLProtocol.handler = { req in
            let s = req.url!.absoluteString
            if s.hasPrefix("https://dead.local/") { return (503, Data()) }
            if s.contains("pack-manifest-preview.json") { return (200, mData) }
            if s.contains("app-shell.html") { return (200, previewHtml) }
            if s.contains("chunk-v2.js") { return (200, Data("v2".utf8)) }
            return (404, Data())
        }

        let ps = PackStore(
            storeRoot: storeRoot,
            builtinRoot: builtinDir,
            baseURLs: ["https://dead.local/v2/app-pack/", "https://alive.local/v2/app-pack/"],
            defaults: defaults,
            session: makeSession()
        )
        XCTAssertEqual(ps.setChannel("preview"), "preview")
        let exp = expectation(description: "preview")
        ps.checkForUpdate(manual: true) { res in
            XCTAssertEqual(res.status, "staged")
            XCTAssertEqual(res.bundleId, "bundle_prev")
            exp.fulfill()
        }
        wait(for: [exp], timeout: 5)
    }

    func testSafetyGuardsAndShellTabsFallback() throws {
        let ps = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, defaults: defaults, session: makeSession())
        XCTAssertNil(ps.resolveFile(relativePath: "../secret.txt"))
        XCTAssertNil(ps.resolveFile(relativePath: "a\\b.txt"))

        XCTAssertEqual(PackStore.sanitizeDeepLinkRoute("/52/1"), "/52/1")
        XCTAssertEqual(PackStore.sanitizeDeepLinkRoute("#/books"), "#/books")
        XCTAssertNil(PackStore.sanitizeDeepLinkRoute("//evil.com/phish"))
        XCTAssertNil(PackStore.sanitizeDeepLinkRoute("https://evil.com"))
        XCTAssertNil(PackStore.sanitizeDeepLinkRoute("\\bad\\path"))
        XCTAssertNil(PackStore.sanitizeDeepLinkRoute("/bad\nroute"))

        // 正常读取 shell-tabs.json
        XCTAssertEqual(ps.loadShellTabsConfig()?.slots.count, 1)

        // 写入损坏 JSON 自动强降级返回 nil
        try Data("{bad json".utf8).write(to: builtinDir.appendingPathComponent("api-static/shell-tabs.json"))
        XCTAssertNil(ps.loadShellTabsConfig())
    }

    func testBeginBootAttemptExceedingTwoTriggersRollback() {
        let v2Html = Data("<html>v2_hang</html>".utf8)
        let js = Data("console.log('builtin')".utf8)
        let mData = makeManifestData(bundleId: "bundle_hang", htmlData: v2Html, jsData: js)
        MockURLProtocol.handler = { req in
            let s = req.url!.absoluteString
            if s.contains("pack-manifest.json") { return (200, mData) }
            if s.contains("app-shell.html") { return (200, v2Html) }
            if s.contains("chunk-v2.js") { return (200, Data("v2".utf8)) }
            return (404, Data())
        }

        let ps = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, builtinFingerprintOverride: "builtin_v1", baseURLs: ["https://mock.local/v2/app-pack/"], defaults: defaults, session: makeSession())
        let exp = expectation(description: "stage")
        ps.checkForUpdate(manual: true) { _ in exp.fulfill() }
        wait(for: [exp], timeout: 5)
        ps.promoteStagedIfReady()

        XCTAssertFalse(ps.beginBootAttempt())
        XCTAssertFalse(ps.beginBootAttempt())
        XCTAssertTrue(ps.beginBootAttempt(), "第 3 次未验证启动必须触发自动熔断回滚")
        XCTAssertEqual(ps.currentBundleId, "builtin_v1")
        XCTAssertEqual(ps.quarantinedCount, 1)
    }

    func testRollbackRestoresPreviousHotBundleBeforeBuiltin() {
        let v2Html = Data("<html>v2_good</html>".utf8)
        let v3Html = Data("<html>v3_bad</html>".utf8)
        let js = Data("console.log('builtin')".utf8)
        let m2 = makeManifestData(bundleId: "bundle_v2_good", htmlData: v2Html, jsData: js)
        let m3 = makeManifestData(bundleId: "bundle_v3_bad", htmlData: v3Html, jsData: js)

        var phase = 2
        MockURLProtocol.handler = { req in
            let s = req.url!.absoluteString
            if s.contains("pack-manifest.json") { return (200, phase == 2 ? m2 : m3) }
            if s.contains("app-shell.html") { return (200, phase == 2 ? v2Html : v3Html) }
            if s.contains("chunk-v2.js") { return (200, Data("v2".utf8)) }
            return (404, Data())
        }

        let ps = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, builtinFingerprintOverride: "builtin_v1", baseURLs: ["https://mock.local/v2/app-pack/"], defaults: defaults, session: makeSession())
        let e2 = expectation(description: "v2")
        ps.checkForUpdate(manual: true) { _ in e2.fulfill() }
        wait(for: [e2], timeout: 5)
        ps.promoteStagedIfReady()
        ps.markBootHealthy()
        XCTAssertEqual(ps.currentBundleId, "bundle_v2_good")

        phase = 3
        let e3 = expectation(description: "v3")
        ps.checkForUpdate(manual: true) { _ in e3.fulfill() }
        wait(for: [e3], timeout: 5)
        ps.promoteStagedIfReady()
        XCTAssertEqual(ps.currentBundleId, "bundle_v3_bad")

        ps.rollbackUnhealthyActiveBundle(reason: "render_error")
        XCTAssertEqual(ps.currentBundleId, "bundle_v2_good", "熔断应优先精准回滚到 previous 已验证热更包")
        XCTAssertEqual(String(data: ps.resolveFile(relativePath: "/")!.0, encoding: .utf8), "<html>v2_good</html>")
        XCTAssertEqual(ps.quarantinedCount, 1)
    }

    func testCoreShellFilesNeverFallbackToPreviousOrBuiltin() throws {
        // v2 包含 app-shell.html + app.js，但不包含 install.js（模拟损坏残缺热更包）
        let v2Html = Data("<html>v2_partial</html>".utf8)
        let v2Js = Data("console.log('v2')".utf8)
        let manifest: [String: Any] = [
            "schemaVersion": 1,
            "shellProtocolVersion": 1,
            "bundleId": "bundle_partial",
            "builtAt": 2500,
            "entry": "app-shell.html",
            "objectPrefix": "bundles/bundle_partial/",
            "files": [
                ["path": "app-shell.html", "size": v2Html.count, "sha256": sha(v2Html)],
                ["path": "app.js", "size": v2Js.count, "sha256": sha(v2Js)],
            ],
        ]
        let mData = try JSONSerialization.data(withJSONObject: manifest)
        try Data("old-install".utf8).write(to: builtinDir.appendingPathComponent("install.js"))

        MockURLProtocol.handler = { req in
            let s = req.url!.absoluteString
            if s.contains("pack-manifest.json") { return (200, mData) }
            if s.contains("app-shell.html") { return (200, v2Html) }
            if s.contains("app.js") { return (200, v2Js) }
            return (404, Data())
        }

        let ps = PackStore(storeRoot: storeRoot, builtinRoot: builtinDir, builtinFingerprintOverride: "builtin_v1", baseURLs: ["https://mock.local/v2/app-pack/"], defaults: defaults, session: makeSession())
        let exp = expectation(description: "partial")
        ps.checkForUpdate(manual: true) { _ in exp.fulfill() }
        wait(for: [exp], timeout: 5)
        ps.promoteStagedIfReady()

        XCTAssertEqual(ps.currentBundleId, "bundle_partial")
        XCTAssertNil(ps.resolveFile(relativePath: "install.js"), "核心壳文件缺失时严禁回落旧包或内置包")
        XCTAssertNotNil(ps.resolveFile(relativePath: "app/chunk-old.js"), "历史懒分片允许安全回落旧包")
    }
}
