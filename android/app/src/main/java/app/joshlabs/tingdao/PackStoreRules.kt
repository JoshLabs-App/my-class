// 用途：Android 不死壳纯逻辑规则核心（零 Android 框架依赖，供 PackStore 与 JVM 单测共用）
package app.joshlabs.tingdao

import org.json.JSONObject

object PackStoreRules {
    const val SUPPORTED_SHELL_PROTOCOL = 1
    const val SUPPORTED_HOST_PROTOCOL = SUPPORTED_SHELL_PROTOCOL

    val CORE_SHELL_FILES = setOf(
        "app-shell.html",
        "index.html",
        "app.js",
        "styles.css",
        "install.js",
        "base-path.js",
        "api-static/shell-tabs.json",
    )

    val PROD_BASES = listOf(
        "https://td.askbible.me/v2/app-pack/",
        "https://td-media.askbible.me/v2/app-pack/",
        "https://pub-50301db842e946c68ba1a93f46a1fbe7.r2.dev/v2/app-pack/",
    )

    sealed class ManifestDecision {
        object Proceed : ManifestDecision()
        data class Skip(val reason: String, val hostUpgradeNeeded: Boolean = false) : ManifestDecision()
        data class Invalid(val reason: String) : ManifestDecision()
    }

    fun evaluateManifest(
        remote: JSONObject,
        currentBundleId: String,
        pendingBundleId: String?,
        hasStagingDir: Boolean,
        hasActiveHot: Boolean,
        builtinBuiltAt: Long,
        quarantined: Set<String>,
        supportedProtocol: Int = SUPPORTED_SHELL_PROTOCOL,
    ): ManifestDecision {
        val schema = remote.optInt("schemaVersion", 0)
        val remoteId = remote.optString("bundleId", "")
        val files = remote.optJSONArray("files")
        if (schema != 1 || !isValidId(remoteId) || files == null || files.length() == 0) {
            return ManifestDecision.Invalid("invalid_manifest")
        }
        val proto = if (remote.has("shellProtocolVersion")) {
            remote.optInt("shellProtocolVersion", 1)
        } else {
            remote.optInt("hostProtocol", 1)
        }
        if (proto > supportedProtocol) {
            return ManifestDecision.Skip("protocol_too_high", hostUpgradeNeeded = true)
        }
        if (quarantined.contains(remoteId)) {
            return ManifestDecision.Skip("quarantined")
        }
        if (remoteId == pendingBundleId && hasStagingDir) {
            return ManifestDecision.Skip("already_staged")
        }
        val remoteBuiltAt = remote.optLong("builtAt", 0L)
        if (remoteId == currentBundleId || (!hasActiveHot && remoteBuiltAt in 1 until builtinBuiltAt)) {
            return ManifestDecision.Skip("latest")
        }
        return ManifestDecision.Proceed
    }

    fun shouldPurgeOldSandbox(
        installedOnBuiltinId: String,
        recordBundleId: String,
        builtinId: String,
        builtinBuiltAt: Long,
        recordBuiltAt: Long,
    ): Boolean {
        if (recordBundleId == builtinId) return true
        if (installedOnBuiltinId != builtinId && builtinBuiltAt >= recordBuiltAt) return true
        return false
    }

    fun nextBootAttemptExceedsLimit(currentAttempts: Int, verified: Boolean): Boolean {
        if (verified) return false
        return (currentAttempts + 1) > 2
    }

    fun filterCrashWindow(timestamps: List<Long>, nowMs: Long, windowMs: Long = 30_000L): List<Long> {
        return timestamps.filter { nowMs - it in 0..windowMs } + nowMs
    }

    fun sanitizeDeepLinkRoute(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        if (trimmed.contains('\\') || trimmed.any { it.code < 0x20 || it.code == 0x7F }) return null
        if (trimmed.startsWith("#/")) return trimmed
        if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed
        return null
    }

    fun isValidShellTabsJson(raw: String): Boolean {
        return runCatching {
            val obj = JSONObject(raw)
            if (obj.optInt("schemaVersion", 0) != 1) return false
            val slots = obj.optJSONArray("slots") ?: return false
            if (slots.length() !in 1..7) return false
            val seen = HashSet<String>()
            for (i in 0 until slots.length()) {
                val item = slots.getJSONObject(i)
                val id = item.optString("id", "")
                val svg = item.optString("iconSvgPath", "")
                val route = item.optString("route", "").trim()
                val labels = item.optJSONObject("labels") ?: return false
                if (id.isEmpty() || !seen.add(id) || svg.isEmpty() || labels.length() == 0) return false
                val okRoute = route.startsWith("#/") ||
                    (route.startsWith("/") && !route.startsWith("//")) ||
                    route.startsWith("https://")
                if (!okRoute) return false
            }
            true
        }.getOrDefault(false)
    }

    fun isValidId(id: String): Boolean =
        id.isNotEmpty() && id.length <= 64 && id.all { it.isLetterOrDigit() || it == '-' || it == '_' }

    fun isSafeRelPath(rel: String): Boolean =
        rel.isNotEmpty() && !rel.startsWith("/") && !rel.contains("..") && !rel.contains("\\") && !rel.contains('\u0000')
}
