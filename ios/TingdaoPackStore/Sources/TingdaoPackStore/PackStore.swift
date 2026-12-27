// 用途：Apple（iOS / macOS）不死壳离线静态包托管与静默热更引擎
// 特性：三域名容灾 + 协议代际锁 + staging/active/previous 原子切包（运行期绝不原地删包）+ 核心入口隔离 + 6秒看门狗/连崩熔断回滚

import Foundation
import os

public final class PackStore: @unchecked Sendable {
    public static let shared = PackStore()
    public static let supportedShellProtocol = 1
    public static let prodBases = [
        "https://td.askbible.me/v2/app-pack/",
        "https://td-media.askbible.me/v2/app-pack/",
        "https://pub-50301db842e946c68ba1a93f46a1fbe7.r2.dev/v2/app-pack/",
    ]
    public static let didSwapNotification = Notification.Name("TingdaoPackStoreDidSwap")

    private static let checkInterval: TimeInterval = 15 * 60
    private static let channelDefaultsKey = "tingdao.packstore.channel"
    private static let quarantineDefaultsKey = "tingdao.packstore.quarantined"
    private static let lastBuiltinDefaultsKey = "tingdao.packstore.lastBuiltinId"

    public struct ManifestFile: Codable, Sendable {
        public let path: String
        public let sha256: String
        public let size: Int
    }

    public struct PackManifest: Codable, Sendable {
        public let schemaVersion: Int
        public let hostProtocol: Int?
        public let shellProtocolVersion: Int?
        public let channel: String?
        public let appVersion: String?
        public let bundleId: String
        public let builtAt: Int64?
        public let entry: String?
        public let objectPrefix: String?
        public let files: [ManifestFile]

        public var effectiveProtocol: Int { shellProtocolVersion ?? hostProtocol ?? 1 }
        public var effectiveEntry: String { (entry?.isEmpty == false) ? entry! : "app-shell.html" }
        public var effectiveObjectPrefix: String {
            let trimmed = (objectPrefix ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
            return trimmed.isEmpty ? "" : trimmed + "/"
        }
    }

    public struct ActiveRecord: Codable, Sendable {
        public let bundleId: String
        public let builtAt: Int64
        public let installedOnBuiltinId: String
        public var verified: Bool
        public let channel: String
        public let previousBundleId: String?
        public let previousBuiltAt: Int64?
        public var bootAttempts: Int
    }

    public struct StagedRecord: Codable, Sendable {
        public let bundleId: String
        public let builtAt: Int64
        public let channel: String
        public let effectiveProtocol: Int
    }

    public struct CheckResult: Sendable {
        public let status: String // "latest" | "staged" | "error"
        public let bundleId: String
        public let hostUpgradeNeeded: Bool
        public let downloadedFiles: Int
        public let reusedFiles: Int
        public let message: String?

        public func toDictionary(manual: Bool) -> [String: Any] {
            var d: [String: Any] = [
                "type": "update",
                "channel": "pack",
                "status": status,
                "bundleId": bundleId,
                "downloadedFiles": downloadedFiles,
                "reusedFiles": reusedFiles,
                "manual": manual,
            ]
            if hostUpgradeNeeded { d["hostUpgradeNeeded"] = true }
            if let message { d["message"] = message }
            return d
        }
    }

    public struct ShellTabSlot: Codable, Sendable {
        public let id: String
        public let mode: String?
        public let dock: String?
        public let reselect: String?
        public let allowPureHide: Bool?
        public let labels: [String: String]
        public let iconSvgPath: String
        public let iconSvgFill: Bool?
        public let route: String
    }

    public struct ShellTabsConfig: Codable, Sendable {
        public let schemaVersion: Int
        public let showLabel: Bool?
        public let slots: [ShellTabSlot]
    }

    private let log = Logger(subsystem: "app.joshlabs.tingdao", category: "packstore")
    private let lock = NSLock()
    private let workQueue = DispatchQueue(label: "app.joshlabs.tingdao.packstore", qos: .utility)

    private let storeRoot: URL
    private let activeDir: URL
    private let previousDir: URL
    private let stagingDir: URL
    private let activeFile: URL
    private let stagingFile: URL
    private let baseURLsOverride: [String]?
    private let builtinFingerprintOverride: String?
    private let defaults: UserDefaults
    private let session: URLSession

    private var builtinRoot: URL?
    private var builtinId: String = "builtin"
    private var builtinBuiltAt: Int64 = 0
    private var activeRecord: ActiveRecord?
    private var stagedRecord: StagedRecord?
    private var lastCheckAt: Date = .distantPast
    private var isChecking = false
    private var configured = false
    private var crashTimestamps: [TimeInterval] = []

    public var currentBundleId: String {
        lock.lock()
        defer { lock.unlock() }
        return activeRecord?.bundleId ?? builtinId
    }

    public var isUsingUnverifiedActiveBundle: Bool {
        lock.lock()
        defer { lock.unlock() }
        return activeRecord.map { !$0.verified } ?? false
    }

    public var quarantinedCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return readQuarantinedLocked().count
    }

    public var hasStagedUpdate: Bool {
        lock.lock()
        defer { lock.unlock() }
        return stagedRecord != nil && FileManager.default.fileExists(atPath: stagingDir.path)
    }

    public init(
        storeRoot: URL? = nil,
        builtinRoot: URL? = nil,
        builtinFingerprintOverride: String? = nil,
        baseURLs: [String]? = nil,
        defaults: UserDefaults = .standard,
        session: URLSession = .shared
    ) {
        let fm = FileManager.default
        let resolvedRoot: URL
        if let storeRoot {
            resolvedRoot = storeRoot
            try? fm.createDirectory(at: resolvedRoot, withIntermediateDirectories: true)
        } else {
            let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            var root = appSupport.appendingPathComponent("Tingdao/PackStoreV2", isDirectory: true)
            try? fm.createDirectory(at: root, withIntermediateDirectories: true)
            var rv = URLResourceValues()
            rv.isExcludedFromBackup = true
            try? root.setResourceValues(rv)
            resolvedRoot = root
        }

        self.storeRoot = resolvedRoot
        self.activeDir = resolvedRoot.appendingPathComponent("active", isDirectory: true)
        self.previousDir = resolvedRoot.appendingPathComponent("previous", isDirectory: true)
        self.stagingDir = resolvedRoot.appendingPathComponent("staging", isDirectory: true)
        self.activeFile = resolvedRoot.appendingPathComponent("active.json")
        self.stagingFile = resolvedRoot.appendingPathComponent("staging.json")
        self.baseURLsOverride = baseURLs
        self.builtinFingerprintOverride = builtinFingerprintOverride
        self.defaults = defaults
        self.session = session

        if let builtinRoot {
            self.configured = true
            self.builtinRoot = builtinRoot
            bootstrapLocked(builtinRoot: builtinRoot)
        }
    }

    public func configure(builtinRoot: URL) {
        lock.lock()
        if configured {
            lock.unlock()
            return
        }
        configured = true
        self.builtinRoot = builtinRoot
        bootstrapLocked(builtinRoot: builtinRoot)
        lock.unlock()
    }

    public func getChannel() -> String {
        lock.lock()
        defer { lock.unlock() }
        return getChannelLocked()
    }

    @discardableResult
    public func setChannel(_ raw: String) -> String {
        let norm = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "preview" ? "preview" : "stable"
        lock.lock()
        defaults.set(norm, forKey: Self.channelDefaultsKey)
        lock.unlock()
        return norm
    }

    private func getChannelLocked() -> String {
        defaults.string(forKey: Self.channelDefaultsKey)?.lowercased() == "preview" ? "preview" : "stable"
    }

    private func readQuarantinedLocked() -> Set<String> {
        Set(defaults.stringArray(forKey: Self.quarantineDefaultsKey) ?? [])
    }

    private func addQuarantinedLocked(_ bundleId: String) {
        guard PackStoreHelpers.isValidId(bundleId), bundleId != builtinId else { return }
        var set = readQuarantinedLocked()
        set.insert(bundleId)
        defaults.set(Array(set).sorted(), forKey: Self.quarantineDefaultsKey)
    }

    private func trashAsync(_ dir: URL) {
        let fm = FileManager.default
        guard fm.fileExists(atPath: dir.path) else { return }
        let trashDir = storeRoot.appendingPathComponent(".trash-\(UUID().uuidString)", isDirectory: true)
        if (try? fm.moveItem(at: dir, to: trashDir)) != nil {
            workQueue.async { try? fm.removeItem(at: trashDir) }
        } else {
            try? fm.removeItem(at: dir)
        }
    }

    private func bootstrapLocked(builtinRoot: URL) {
        let fm = FileManager.default
        let bmURL = builtinRoot.appendingPathComponent("pack-manifest.json")
        var webBuiltinId = "builtin"
        if let data = try? Data(contentsOf: bmURL),
           let bm = try? JSONDecoder().decode(PackManifest.self, from: data) {
            webBuiltinId = bm.bundleId
            builtinBuiltAt = bm.builtAt ?? 0
        }
        let nativeVer = (Bundle.main.infoDictionary?["CFBundleVersion"] as? String) ?? "0"
        let nativeTag = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "0"
        builtinId = builtinFingerprintOverride ?? "\(webBuiltinId)_\(nativeTag)b\(nativeVer)"

        let prevBuiltin = defaults.string(forKey: Self.lastBuiltinDefaultsKey)
        if let prevBuiltin, prevBuiltin != builtinId {
            trashAsync(activeDir)
            trashAsync(previousDir)
            trashAsync(stagingDir)
            try? fm.removeItem(at: activeFile)
            try? fm.removeItem(at: stagingFile)
            defaults.removeObject(forKey: Self.quarantineDefaultsKey)
        }
        defaults.set(builtinId, forKey: Self.lastBuiltinDefaultsKey)

        if let data = try? Data(contentsOf: activeFile),
           let rec = try? JSONDecoder().decode(ActiveRecord.self, from: data),
           PackStoreHelpers.isValidId(rec.bundleId) {
            if rec.installedOnBuiltinId != builtinId || rec.bundleId == webBuiltinId || !PackStoreHelpers.hasValidEntry(dir: activeDir) {
                try? fm.removeItem(at: activeFile)
                trashAsync(activeDir)
                activeRecord = nil
            } else {
                activeRecord = rec
            }
        }

        if let sData = try? Data(contentsOf: stagingFile),
           let sRec = try? JSONDecoder().decode(StagedRecord.self, from: sData),
           PackStoreHelpers.isValidId(sRec.bundleId),
           PackStoreHelpers.hasValidEntry(dir: stagingDir) {
            stagedRecord = sRec
        } else {
            stagedRecord = nil
        }

        _ = promoteStagedIfReadyLocked(notify: false)
    }

    @discardableResult
    public func promoteStagedIfReady() -> String? {
        lock.lock()
        let swapped = promoteStagedIfReadyLocked(notify: true)
        lock.unlock()
        return swapped
    }

    private func promoteStagedIfReadyLocked(notify: Bool) -> String? {
        guard let staged = stagedRecord,
              staged.effectiveProtocol <= Self.supportedShellProtocol,
              !readQuarantinedLocked().contains(staged.bundleId),
              PackStoreHelpers.hasValidEntry(dir: stagingDir) else {
            clearStagingLocked()
            return nil
        }

        let fm = FileManager.default
        let prevRecord = activeRecord
        let backupDir = storeRoot.appendingPathComponent(".backup-active-\(UUID().uuidString)", isDirectory: true)
        var hadActiveBackup = false

        if fm.fileExists(atPath: activeDir.path) {
            do {
                try fm.moveItem(at: activeDir, to: backupDir)
                hadActiveBackup = true
            } catch {
                log.error("backup active failed: \(error.localizedDescription)")
                return nil
            }
        }

        do {
            try fm.moveItem(at: stagingDir, to: activeDir)
        } catch {
            // 若新包晋升失败，完整恢复原 activeDir，绝不留白屏无包状态
            if hadActiveBackup {
                try? fm.moveItem(at: backupDir, to: activeDir)
            }
            log.error("promote staging->active 失败: \(error.localizedDescription)")
            return nil
        }

        if hadActiveBackup {
            trashAsync(previousDir)
            try? fm.moveItem(at: backupDir, to: previousDir)
        }

        try? fm.removeItem(at: stagingFile)
        stagedRecord = nil

        let rec = ActiveRecord(
            bundleId: staged.bundleId,
            builtAt: staged.builtAt,
            installedOnBuiltinId: builtinId,
            verified: false,
            channel: staged.channel,
            previousBundleId: prevRecord?.bundleId,
            previousBuiltAt: prevRecord?.builtAt,
            bootAttempts: 0
        )
        writeActiveRecordLocked(rec)
        activeRecord = rec

        if notify {
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: Self.didSwapNotification, object: self, userInfo: ["bundleId": rec.bundleId])
            }
        }
        return rec.bundleId
    }

    @discardableResult
    public func beginBootAttempt() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard var rec = activeRecord, !rec.verified else { return false }
        rec.bootAttempts += 1
        if rec.bootAttempts > 2 {
            rollbackUnhealthyActiveBundleLocked(reason: "max_boot_attempts", notify: true)
            return true
        }
        writeActiveRecordLocked(rec)
        activeRecord = rec
        return false
    }

    public func markBootHealthy() {
        lock.lock()
        defer { lock.unlock() }
        guard var rec = activeRecord, !rec.verified else { return }
        rec.verified = true
        writeActiveRecordLocked(rec)
        activeRecord = rec
    }

    public func rollbackUnhealthyActiveBundle(reason: String) {
        lock.lock()
        rollbackUnhealthyActiveBundleLocked(reason: reason, notify: true)
        lock.unlock()
    }

    private func rollbackUnhealthyActiveBundleLocked(reason: String, notify: Bool) {
        guard let bad = activeRecord else { return }
        log.error("熔断回滚热更包 \(bad.bundleId) reason=\(reason)")
        addQuarantinedLocked(bad.bundleId)

        let fm = FileManager.default
        trashAsync(activeDir)
        try? fm.removeItem(at: activeFile)
        activeRecord = nil

        if let prevId = bad.previousBundleId,
           !readQuarantinedLocked().contains(prevId),
           PackStoreHelpers.hasValidEntry(dir: previousDir) {
            do {
                try fm.moveItem(at: previousDir, to: activeDir)
                let restored = ActiveRecord(
                    bundleId: prevId,
                    builtAt: bad.previousBuiltAt ?? 0,
                    installedOnBuiltinId: builtinId,
                    verified: true,
                    channel: bad.channel,
                    previousBundleId: nil,
                    previousBuiltAt: nil,
                    bootAttempts: 0
                )
                writeActiveRecordLocked(restored)
                activeRecord = restored
            } catch {
                trashAsync(activeDir)
            }
        } else {
            trashAsync(previousDir)
        }

        if notify {
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: Self.didSwapNotification, object: self, userInfo: ["rollbackFrom": bad.bundleId])
            }
        }
    }

    @discardableResult
    public func recordWebProcessCrash(now: TimeInterval = Date().timeIntervalSince1970) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        crashTimestamps = crashTimestamps.filter { now - $0 <= 30.0 }
        crashTimestamps.append(now)
        if crashTimestamps.count >= 2, activeRecord != nil {
            crashTimestamps.removeAll()
            rollbackUnhealthyActiveBundleLocked(reason: "web_process_crash_loop", notify: true)
            return true
        }
        return false
    }

    public func checkForUpdate(manual: Bool, completion: (@Sendable (CheckResult) -> Void)? = nil) {
        workQueue.async { [weak self] in
            guard let self else { return }
            self.lock.lock()
            if self.isChecking {
                let bid = self.activeRecord?.bundleId ?? self.builtinId
                self.lock.unlock()
                completion?(CheckResult(status: "latest", bundleId: bid, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: nil))
                return
            }
            if !manual && Date().timeIntervalSince(self.lastCheckAt) < Self.checkInterval {
                let bid = self.activeRecord?.bundleId ?? self.builtinId
                self.lock.unlock()
                completion?(CheckResult(status: "latest", bundleId: bid, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: nil))
                return
            }
            self.isChecking = true
            let channel = self.getChannelLocked()
            let curId = self.activeRecord?.bundleId ?? self.builtinId
            let curBuiltAt = self.activeRecord?.builtAt ?? self.builtinBuiltAt
            let hasActiveHot = self.activeRecord != nil
            let quarantined = self.readQuarantinedLocked()
            let pendingId = self.stagedRecord?.bundleId
            let bases = self.baseURLsOverride ?? Self.prodBases
            let bRoot = self.builtinRoot
            self.lock.unlock()

            let res = self.performCheckSync(
                bases: bases, channel: channel, curId: curId, curBuiltAt: curBuiltAt,
                hasActiveHot: hasActiveHot, quarantined: quarantined, pendingId: pendingId, builtinRoot: bRoot
            )

            self.lock.lock()
            self.isChecking = false
            if res.status != "error" { self.lastCheckAt = Date() }
            self.lock.unlock()
            completion?(res)
        }
    }

    private func performCheckSync(
        bases: [String], channel: String, curId: String, curBuiltAt: Int64,
        hasActiveHot: Bool, quarantined: Set<String>, pendingId: String?, builtinRoot: URL?
    ) -> CheckResult {
        let manifestName = channel == "preview" ? "pack-manifest-preview.json" : "pack-manifest.json"
        var chosenBase: String?
        var remoteManifest: PackManifest?

        for base in bases {
            let norm = base.hasSuffix("/") ? base : base + "/"
            guard let url = URL(string: norm + manifestName + "?t=\(Int(Date().timeIntervalSince1970))"),
                  let data = fetchSync(url: url, timeout: 12),
                  let parsed = try? JSONDecoder().decode(PackManifest.self, from: data) else { continue }
            chosenBase = norm
            remoteManifest = parsed
            break
        }

        guard let base = chosenBase, let remote = remoteManifest else {
            return CheckResult(status: "error", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: "network")
        }
        guard remote.schemaVersion == 1, PackStoreHelpers.isValidId(remote.bundleId), !remote.files.isEmpty else {
            return CheckResult(status: "error", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: "invalid_manifest")
        }
        if remote.effectiveProtocol > Self.supportedShellProtocol {
            return CheckResult(status: "latest", bundleId: curId, hostUpgradeNeeded: true, downloadedFiles: 0, reusedFiles: 0, message: nil)
        }
        if quarantined.contains(remote.bundleId) {
            return CheckResult(status: "latest", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: "quarantined")
        }
        if remote.bundleId == pendingId && FileManager.default.fileExists(atPath: stagingDir.path) {
            return CheckResult(status: "staged", bundleId: remote.bundleId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: remote.files.count, message: nil)
        }
        let remoteBuiltAt = remote.builtAt ?? 0
        if remote.bundleId == curId || (!hasActiveHot && remoteBuiltAt > 0 && curBuiltAt > 0 && remoteBuiltAt < curBuiltAt) {
            return CheckResult(status: "latest", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: nil)
        }

        let fm = FileManager.default
        let tmpDir = storeRoot.appendingPathComponent("tmp-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: tmpDir) }
        guard (try? fm.createDirectory(at: tmpDir, withIntermediateDirectories: true)) != nil else {
            return CheckResult(status: "error", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: "mkdir_failed")
        }

        var downloaded = 0
        var reused = 0
        let objPrefix = remote.effectiveObjectPrefix

        for item in remote.files {
            guard PackStoreHelpers.isSafeRelPath(item.path), item.size >= 0 else {
                return CheckResult(status: "error", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: "unsafe_path")
            }
            let expectedSha = item.sha256.lowercased()
            let dest = tmpDir.appendingPathComponent(item.path)
            try? fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)

            if let localData = findReusableBytes(rel: item.path, size: item.size, sha256: expectedSha, builtinRoot: builtinRoot) {
                if (try? localData.write(to: dest, options: .atomic)) != nil {
                    reused += 1
                    continue
                }
            }

            let q = String(expectedSha.prefix(8))
            var fetched: Data?
            let candidates = [base] + bases.map { $0.hasSuffix("/") ? $0 : $0 + "/" }.filter { $0 != base }
            for cand in candidates {
                guard let fileUrl = URL(string: "\(cand)\(objPrefix)\(item.path)?v=\(q)"),
                      let bytes = fetchSync(url: fileUrl, timeout: 30),
                      bytes.count == item.size,
                      PackStoreHelpers.sha256Hex(bytes) == expectedSha else { continue }
                fetched = bytes
                break
            }
            guard let dl = fetched else {
                return CheckResult(status: "error", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: "download_failed:\(item.path)")
            }
            do {
                try dl.write(to: dest, options: .atomic)
                downloaded += 1
            } catch {
                return CheckResult(status: "error", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: "write_failed")
            }
        }

        guard PackStoreHelpers.hasValidEntry(dir: tmpDir) else {
            return CheckResult(status: "error", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: "missing_entry")
        }
        if let encoded = try? JSONEncoder().encode(remote) {
            try? encoded.write(to: tmpDir.appendingPathComponent("pack-manifest.json"), options: .atomic)
        }

        lock.lock()
        trashAsync(stagingDir)
        do {
            try fm.moveItem(at: tmpDir, to: stagingDir)
            let sRec = StagedRecord(
                bundleId: remote.bundleId,
                builtAt: remoteBuiltAt > 0 ? remoteBuiltAt : Int64(Date().timeIntervalSince1970 * 1000),
                channel: channel,
                effectiveProtocol: remote.effectiveProtocol
            )
            if let sData = try? JSONEncoder().encode(sRec) {
                try sData.write(to: stagingFile, options: .atomic)
            }
            stagedRecord = sRec
            lock.unlock()
            return CheckResult(status: "staged", bundleId: remote.bundleId, hostUpgradeNeeded: false, downloadedFiles: downloaded, reusedFiles: reused, message: nil)
        } catch {
            lock.unlock()
            return CheckResult(status: "error", bundleId: curId, hostUpgradeNeeded: false, downloadedFiles: 0, reusedFiles: 0, message: "stage_commit_failed")
        }
    }

    public func resolveFile(relativePath rawPath: String) -> (Data, String)? {
        var rel = rawPath
        while rel.hasPrefix("/") { rel.removeFirst() }
        if rel.isEmpty || rel == "index.html" || rel == "web" || rel == "web/" || rel == "web/index.html" {
            rel = "app-shell.html"
        }
        if rel.hasSuffix("/") { rel += "index.html" }
        guard PackStoreHelpers.isSafeRelPath(rel) else { return nil }

        lock.lock()
        let activeExists = activeRecord != nil
        let bRoot = builtinRoot
        lock.unlock()

        let isCoreFile = PackStoreHelpers.coreShellFiles.contains(rel)
        // 核心壳文件严禁跨版本降级混载；非核心懒分包允许 active -> previous -> builtin 兜底
        let roots: [URL] = isCoreFile
            ? [activeExists ? activeDir : bRoot].compactMap { $0 }
            : [activeExists ? activeDir : nil, previousDir, bRoot].compactMap { $0 }

        let candidates: [String] = {
            var list = [rel]
            if !rel.contains(".") {
                list.append("\(rel).html")
                list.append("\(rel)/index.html")
            }
            if rel == "app-shell.html" { list.append("index.html") }
            return list
        }()

        // 先遍历包版本根再遍历候选路径，彻底消除跨版本混用风险
        for root in roots {
            let canonRoot = root.standardizedFileURL.path
            for candidate in candidates {
                let fileUrl = root.appendingPathComponent(candidate)
                let canonFile = fileUrl.standardizedFileURL.path
                guard canonFile.hasPrefix(canonRoot + "/") || canonFile == canonRoot else { continue }
                if let data = try? Data(contentsOf: fileUrl) {
                    let ext = (candidate as NSString).pathExtension.lowercased()
                    return (data, PackStoreHelpers.mimeTypes[ext] ?? "application/octet-stream")
                }
            }
        }
        return nil
    }

    public func loadShellTabsConfig() -> ShellTabsConfig? {
        guard let (data, _) = resolveFile(relativePath: "api-static/shell-tabs.json"),
              let cfg = try? JSONDecoder().decode(ShellTabsConfig.self, from: data),
              cfg.schemaVersion == 1,
              (1...7).contains(cfg.slots.count) else { return nil }
        var seen = Set<String>()
        for slot in cfg.slots {
            if slot.id.isEmpty || !seen.insert(slot.id).inserted { return nil }
            if slot.iconSvgPath.isEmpty || slot.labels.isEmpty { return nil }
            let r = slot.route.trimmingCharacters(in: .whitespacesAndNewlines)
            guard r.hasPrefix("#/") || (r.hasPrefix("/") && !r.hasPrefix("//")) || r.hasPrefix("https://") else { return nil }
        }
        return cfg
    }

    public static func sanitizeDeepLinkRoute(_ raw: String?) -> String? {
        PackStoreHelpers.sanitizeDeepLinkRoute(raw)
    }

    private func findReusableBytes(rel: String, size: Int, sha256: String, builtinRoot: URL?) -> Data? {
        for root in [activeDir, previousDir, builtinRoot].compactMap({ $0 }) {
            if let data = try? Data(contentsOf: root.appendingPathComponent(rel)),
               data.count == size,
               PackStoreHelpers.sha256Hex(data) == sha256 {
                return data
            }
        }
        return nil
    }

    private func clearStagingLocked() {
        trashAsync(stagingDir)
        try? FileManager.default.removeItem(at: stagingFile)
        stagedRecord = nil
    }

    private func writeActiveRecordLocked(_ rec: ActiveRecord) {
        if let data = try? JSONEncoder().encode(rec) {
            try? data.write(to: activeFile, options: .atomic)
        }
    }

    private func fetchSync(url: URL, timeout: TimeInterval) -> Data? {
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        let sem = DispatchSemaphore(value: 0)
        var out: Data?
        session.dataTask(with: req) { data, resp, err in
            if err == nil, let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) { out = data }
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + timeout + 2)
        return out
    }
}
