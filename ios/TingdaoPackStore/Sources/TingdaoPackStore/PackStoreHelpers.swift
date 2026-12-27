// 用途：Apple TingdaoPackStore 辅助工具（MIME 表、路径/深链安全校验、软配置底栏解析与默认颜色令牌）
import CryptoKit
import Foundation

public enum PackStoreHelpers {
    public static let coreShellFiles: Set<String> = [
        "app-shell.html",
        "index.html",
        "app.js",
        "styles.css",
        "install.js",
        "base-path.js",
        "api-static/shell-tabs.json",
    ]

    public static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "json": "application/json; charset=utf-8",
        "webmanifest": "application/manifest+json; charset=utf-8",
        "svg": "image/svg+xml",
        "png": "image/png",
        "webp": "image/webp",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "ico": "image/x-icon",
        "ttf": "font/ttf",
        "woff2": "font/woff2",
        "m4a": "audio/mp4",
        "mp3": "audio/mpeg",
        "md": "text/markdown; charset=utf-8",
        "txt": "text/plain; charset=utf-8",
    ]

    public static func isValidId(_ id: String) -> Bool {
        !id.isEmpty && id.count <= 64 && id.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
    }

    public static func isSafeRelPath(_ rel: String) -> Bool {
        !rel.isEmpty && !rel.hasPrefix("/") && !rel.contains("..") && !rel.contains("\\") && !rel.contains("\0")
    }

    /// 通用安全深链路由校验：仅允许站内 `/...`（禁止 `//`、`/\` 与控制字符）或 `#/...`
    public static func sanitizeDeepLinkRoute(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              !trimmed.contains("\\"),
              !trimmed.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7F }) else {
            return nil
        }
        if trimmed.hasPrefix("#/") { return trimmed }
        if trimmed.hasPrefix("/") && !trimmed.hasPrefix("//") { return trimmed }
        return nil
    }

    public static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    public static func hasValidEntry(dir: URL) -> Bool {
        let fm = FileManager.default
        let hasHtml = fm.fileExists(atPath: dir.appendingPathComponent("app-shell.html").path)
            || fm.fileExists(atPath: dir.appendingPathComponent("index.html").path)
        let hasJs = fm.fileExists(atPath: dir.appendingPathComponent("app.js").path)
        return hasHtml && hasJs
    }
}
