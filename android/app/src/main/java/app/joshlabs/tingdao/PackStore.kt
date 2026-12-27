// 用途：听到（Tingdao）Android 终极不死壳静态核托管与无感增量热更引擎
// 特性：三域名容灾 + 协议代际锁 + staging/active/previous 原子切包（运行期绝不原地删包）+ 6秒看门狗/连崩熔断回滚 + 灰度通道

package app.joshlabs.tingdao

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Executors

class PackStore(private val context: Context) : WebViewAssetLoader.PathHandler {
    companion object {
        const val SUPPORTED_HOST_PROTOCOL = PackStoreRules.SUPPORTED_SHELL_PROTOCOL
        const val SUPPORTED_SHELL_PROTOCOL = PackStoreRules.SUPPORTED_SHELL_PROTOCOL
        const val PROD_BASE = "https://td.askbible.me/v2/app-pack/"
        private const val CHECK_EVERY_MS = 15 * 60 * 1000L
        private const val PREFS_NAME = "tingdao_pack_store_v2"
        private const val KEY_CHANNEL = "channel"
        private const val KEY_QUARANTINED = "quarantined_ids"
        private const val KEY_LAST_BUILTIN = "last_builtin_id"
        private const val TAG = "TingdaoPackStore"

        private val MIME = mapOf(
            "html" to "text/html",
            "js" to "text/javascript",
            "mjs" to "text/javascript",
            "css" to "text/css",
            "json" to "application/json",
            "webmanifest" to "application/manifest+json",
            "svg" to "image/svg+xml",
            "png" to "image/png",
            "webp" to "image/webp",
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "ico" to "image/x-icon",
            "ttf" to "font/ttf",
            "woff2" to "font/woff2",
            "m4a" to "audio/mp4",
            "mp3" to "audio/mpeg",
            "txt" to "text/plain",
        )
        private val TEXT_EXTS = setOf("html", "js", "mjs", "css", "json", "webmanifest", "svg", "txt")
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val storeRoot = File(context.filesDir, "pack_store_v2").apply { mkdirs() }
    private val bundlesRoot = File(storeRoot, "bundles").apply { mkdirs() }
    private val stagingDir = File(storeRoot, "staging")
    private val stagingFile = File(storeRoot, "staging.json")
    private val activeFile = File(storeRoot, "active.json")
    private val lock = Any()

    private var webBuiltinId = "builtin"
    private var builtinId = "builtin"
    private var builtinBuiltAt = 0L

    @Volatile private var activeBundleId: String? = null
    @Volatile private var previousBundleId: String? = null
    @Volatile private var activeVerified: Boolean = true
    @Volatile private var activeBootAttempts: Int = 0
    @Volatile private var activeBuiltAt: Long = 0L
    @Volatile private var previousBuiltAt: Long = 0L
    @Volatile private var activeChannel: String = "stable"
    @Volatile private var pendingBundleId: String? = null
    @Volatile var currentBundleId: String = "builtin"
        private set
    @Volatile private var lastCheckMs: Long = 0L
    private val crashWindowMs = mutableListOf<Long>()

    var onSwapped: ((String) -> Unit)? = null

    init {
        bootstrap()
    }

    val isUsingUnverifiedActiveBundle: Boolean
        get() = synchronized(lock) { activeBundleId != null && !activeVerified }

    fun getChannel(): String = synchronized(lock) {
        if (prefs.getString(KEY_CHANNEL, "stable") == "preview") "preview" else "stable"
    }

    fun setChannel(raw: String): String = synchronized(lock) {
        val norm = if (raw.trim().lowercase() == "preview") "preview" else "stable"
        prefs.edit().putString(KEY_CHANNEL, norm).apply()
        norm
    }

    fun getQuarantinedCount(): Int = synchronized(lock) { readQuarantinedLocked().size }

    private fun readQuarantinedLocked(): Set<String> {
        val raw = prefs.getString(KEY_QUARANTINED, "[]") ?: "[]"
        val arr = runCatching { JSONArray(raw) }.getOrNull() ?: return emptySet()
        val out = HashSet<String>()
        for (i in 0 until arr.length()) {
            val id = arr.optString(i, "")
            if (PackStoreRules.isValidId(id)) out.add(id)
        }
        return out
    }

    private fun addQuarantinedLocked(bundleId: String) {
        if (!PackStoreRules.isValidId(bundleId) || bundleId == builtinId) return
        val next = readQuarantinedLocked().toMutableSet().apply { add(bundleId) }.sorted()
        prefs.edit().putString(KEY_QUARANTINED, JSONArray(next).toString()).apply()
    }

    private fun bootstrap() = synchronized(lock) {
        runCatching {
            val raw = context.assets.open("web/pack-manifest.json").use { it.readBytes().decodeToString() }
            val bm = JSONObject(raw)
            webBuiltinId = bm.optString("bundleId", "builtin")
            builtinBuiltAt = bm.optLong("builtAt", 0L)
        }
        val pi = runCatching {
            if (Build.VERSION.SDK_INT >= 33) {
                context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(context.packageName, 0)
            }
        }.getOrNull()
        val verName = pi?.versionName ?: "0"
        val verCode = if (pi == null) 0L else if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
        builtinId = "${webBuiltinId}_${verName}b${verCode}"
        currentBundleId = builtinId

        val lastBuiltin = prefs.getString(KEY_LAST_BUILTIN, null)
        if (lastBuiltin != null && lastBuiltin != builtinId) {
            trashDirectoryAsync(bundlesRoot)
            bundlesRoot.mkdirs()
            trashDirectoryAsync(stagingDir)
            stagingFile.delete()
            activeFile.delete()
            prefs.edit().remove(KEY_QUARANTINED).apply()
        }
        prefs.edit().putString(KEY_LAST_BUILTIN, builtinId).apply()

        if (activeFile.isFile) {
            val rec = runCatching { JSONObject(activeFile.readText()) }.getOrNull()
            val recId = rec?.optString("bundleId", "") ?: ""
            val recBuiltAt = rec?.optLong("builtAt", 0L) ?: 0L
            val recOnBuiltin = rec?.optString("installedOnBuiltinId", "") ?: ""
            if (rec != null && PackStoreRules.isValidId(recId)) {
                if (recId == webBuiltinId ||
                    PackStoreRules.shouldPurgeOldSandbox(recOnBuiltin, recId, builtinId, builtinBuiltAt, recBuiltAt) ||
                    !hasValidEntry(File(bundlesRoot, recId))
                ) {
                    activeFile.delete()
                    pruneUnusedBundlesLocked()
                } else {
                    activeBundleId = recId
                    previousBundleId = rec.optString("previousBundleId", "").takeIf { it.isNotEmpty() }
                    activeVerified = rec.optBoolean("verified", true)
                    activeBootAttempts = rec.optInt("bootAttempts", 0)
                    activeBuiltAt = recBuiltAt
                    previousBuiltAt = rec.optLong("previousBuiltAt", 0L)
                    activeChannel = rec.optString("channel", "stable")
                    currentBundleId = recId
                }
            }
        }

        if (stagingFile.isFile && hasValidEntry(stagingDir)) {
            val sRec = runCatching { JSONObject(stagingFile.readText()) }.getOrNull()
            pendingBundleId = sRec?.optString("bundleId", "")?.takeIf { PackStoreRules.isValidId(it) }
        }

        // 冷启动挂载 WebView 前，原子晋升就绪的 staging/
        promoteStagedIfReadyLocked(notify = false)
    }

    /** 在冷启动或切入后台（onStop）未播放音频时原子切换 staging -> active，并保留 previousBundleId 供懒分包与回滚兜底 */
    fun promoteStagedIfReady(): String? = synchronized(lock) {
        promoteStagedIfReadyLocked(notify = true)
    }

    private fun promoteStagedIfReadyLocked(notify: Boolean): String? {
        if (!stagingFile.isFile || !hasValidEntry(stagingDir)) return null
        val sRec = runCatching { JSONObject(stagingFile.readText()) }.getOrNull() ?: return null
        val targetId = sRec.optString("bundleId", "")
        val proto = sRec.optInt("effectiveProtocol", 1)
        if (!PackStoreRules.isValidId(targetId) || proto > SUPPORTED_SHELL_PROTOCOL || readQuarantinedLocked().contains(targetId)) {
            stagingDir.deleteRecursively()
            stagingFile.delete()
            pendingBundleId = null
            return null
        }

        val targetDir = File(bundlesRoot, targetId)
        val backupDir = if (targetDir.exists()) File(storeRoot, ".backup-${UUID.randomUUID()}") else null
        if (backupDir != null && !targetDir.renameTo(backupDir)) {
            trashDirectoryAsync(targetDir)
        }
        if (!stagingDir.renameTo(targetDir)) {
            val copied = runCatching { stagingDir.copyRecursively(targetDir, overwrite = true) }.getOrDefault(false)
            if (!copied || !hasValidEntry(targetDir)) {
                if (backupDir != null && backupDir.exists()) {
                    trashDirectoryAsync(targetDir)
                    backupDir.renameTo(targetDir)
                }
                return null
            }
            trashDirectoryAsync(stagingDir)
        }
        if (backupDir != null) trashDirectoryAsync(backupDir)
        stagingFile.delete()
        pendingBundleId = null

        val prevId = activeBundleId
        val prevBuilt = activeBuiltAt
        val builtAt = sRec.optLong("builtAt", System.currentTimeMillis())
        val channel = sRec.optString("channel", "stable")

        activeBundleId = targetId
        previousBundleId = prevId
        previousBuiltAt = prevBuilt
        activeVerified = false
        activeBootAttempts = 0
        activeBuiltAt = builtAt
        activeChannel = channel
        currentBundleId = targetId

        writeActiveRecordLocked()
        pruneUnusedBundlesLocked()
        Log.i(TAG, "promoted staged bundle=$targetId previous=$prevId")

        if (notify) {
            mainHandler.post { onSwapped?.invoke(targetId) }
        }
        return targetId
    }

    fun beginBootAttempt(): Boolean = synchronized(lock) {
        val bid = activeBundleId ?: return false
        if (activeVerified) return false
        if (PackStoreRules.nextBootAttemptExceedsLimit(activeBootAttempts, activeVerified)) {
            rollbackUnhealthyActiveBundleLocked("max_boot_attempts", notify = true)
            return true
        }
        activeBootAttempts += 1
        writeActiveRecordLocked()
        Log.d(TAG, "beginBootAttempt bundle=$bid attempt=$activeBootAttempts")
        return false
    }

    fun markBootHealthy() = synchronized(lock) {
        if (activeBundleId != null && !activeVerified) {
            activeVerified = true
            writeActiveRecordLocked()
            Log.i(TAG, "bootHealthy confirmed bundle=$activeBundleId")
        }
    }

    fun rollbackUnhealthyActiveBundle(reason: String) = synchronized(lock) {
        rollbackUnhealthyActiveBundleLocked(reason, notify = true)
    }

    private fun rollbackUnhealthyActiveBundleLocked(reason: String, notify: Boolean) {
        val badId = activeBundleId ?: return
        Log.e(TAG, "rollback unhealthy bundle=$badId reason=$reason")
        addQuarantinedLocked(badId)

        val prevId = previousBundleId
        val restoredBuiltAt = previousBuiltAt
        activeBundleId = null
        previousBundleId = null
        previousBuiltAt = 0L
        activeFile.delete()

        if (prevId != null && !readQuarantinedLocked().contains(prevId) && hasValidEntry(File(bundlesRoot, prevId))) {
            activeBundleId = prevId
            activeVerified = true
            activeBootAttempts = 0
            activeBuiltAt = if (restoredBuiltAt > 0L) restoredBuiltAt else System.currentTimeMillis()
            currentBundleId = prevId
            writeActiveRecordLocked()
        } else {
            activeVerified = true
            activeBootAttempts = 0
            activeBuiltAt = builtinBuiltAt
            currentBundleId = builtinId
        }

        pruneUnusedBundlesLocked()
        if (notify) {
            val nextId = currentBundleId
            mainHandler.post { onSwapped?.invoke(nextId) }
        }
    }

    fun recordRenderCrash(nowMs: Long = System.currentTimeMillis()): Boolean = synchronized(lock) {
        val updated = PackStoreRules.filterCrashWindow(crashWindowMs, nowMs)
        crashWindowMs.clear()
        crashWindowMs.addAll(updated)
        if (crashWindowMs.size >= 2 && activeBundleId != null) {
            crashWindowMs.clear()
            rollbackUnhealthyActiveBundleLocked("render_process_crash_loop", notify = true)
            return true
        }
        return false
    }

    override fun handle(path: String): WebResourceResponse? {
        var rel = path
        if (rel.isEmpty() || rel == "/" || rel == "index.html" || rel == "/web" || rel == "/web/" || rel == "/web/index.html") {
            rel = "app-shell.html"
        }
        while (rel.startsWith("/")) rel = rel.substring(1)
        if (rel == "index.html" || rel == "web" || rel == "web/" || rel == "web/index.html" || rel == "web/app-shell.html") {
            rel = "app-shell.html"
        }
        if (rel.endsWith("/")) rel += "index.html"
        if (rel.startsWith("api/") || rel == "mcp" || rel.startsWith("mcp/")) return null
        if (!PackStoreRules.isSafeRelPath(rel)) return null

        val actDir = synchronized(lock) { activeBundleId?.let { File(bundlesRoot, it) } }
        val prevDir = synchronized(lock) { previousBundleId?.let { File(bundlesRoot, it) } }
        val isCoreFile = rel in PackStoreRules.CORE_SHELL_FILES

        var resolvedRel = rel
        val stream: InputStream = if (actDir != null && isCoreFile) {
            openFromDir(actDir, rel)
                ?: (if (rel == "app-shell.html") openFromDir(actDir, "index.html") else null)
                ?: return null
        } else {
            openFromDir(actDir, rel)
                ?: openFromDir(prevDir, rel)
                ?: openFromBuiltin(rel)
                ?: (if (!rel.contains('.')) {
                    resolvedRel = "$rel.html"
                    openFromDir(actDir, resolvedRel) ?: openFromDir(prevDir, resolvedRel) ?: openFromBuiltin(resolvedRel)
                        ?: run {
                            resolvedRel = "$rel/index.html"
                            openFromDir(actDir, resolvedRel) ?: openFromDir(prevDir, resolvedRel) ?: openFromBuiltin(resolvedRel)
                        }
                } else null)
                ?: (if (rel == "app-shell.html") {
                    openFromDir(actDir, "index.html") ?: openFromDir(prevDir, "index.html") ?: openFromBuiltin("index.html")
                } else null)
                ?: return null
        }

        val ext = resolvedRel.substringAfterLast('.', "").lowercase()
        val mime = MIME[ext] ?: "application/octet-stream"
        val encoding = if (ext in TEXT_EXTS) "utf-8" else null
        // 本地拦截全部强制禁止 HTTP 缓存，杜绝跨热更版本资源错配
        return WebResourceResponse(
            mime,
            encoding,
            200,
            "OK",
            mapOf(
                "Cache-Control" to "no-store, no-cache",
                "Pragma" to "no-cache",
                "Access-Control-Allow-Origin" to "*",
            ),
            stream,
        )
    }

    fun maybeCheck(onResult: ((JSONObject) -> Unit)?) {
        if (System.currentTimeMillis() - lastCheckMs < CHECK_EVERY_MS) return
        check(manual = false, onResult = onResult)
    }

    fun check(manual: Boolean, onResult: ((JSONObject) -> Unit)?) {
        worker.execute {
            if (!manual && System.currentTimeMillis() - lastCheckMs < CHECK_EVERY_MS) return@execute
            val res = performUpdate(manual)
            if (onResult != null) {
                mainHandler.post { onResult(res) }
            }
        }
    }

    private fun performUpdate(manual: Boolean): JSONObject {
        val channel = getChannel()
        val manifestName = if (channel == "preview") "pack-manifest-preview.json" else "pack-manifest.json"
        val (curId, hasActiveHot, pendingId, quarantined) = synchronized(lock) {
            Tuple4(currentBundleId, activeBundleId != null, pendingBundleId, readQuarantinedLocked())
        }

        return try {
            var chosenBase: String? = null
            var manifestBytes: ByteArray? = null
            var remote: JSONObject? = null
            for (base in PackStoreRules.PROD_BASES) {
                val got = runCatching {
                    val b = fetchBytes("${base}$manifestName?t=${System.currentTimeMillis()}", 12_000)
                    b to JSONObject(b.decodeToString())
                }.getOrNull()
                if (got != null) {
                    chosenBase = base
                    manifestBytes = got.first
                    remote = got.second
                    break
                }
            }
            val base = chosenBase ?: throw IllegalStateException("network")
            val remoteObj = remote ?: throw IllegalStateException("network")
            val remoteManifestBytes = manifestBytes ?: throw IllegalStateException("network")
            lastCheckMs = System.currentTimeMillis()

            when (val dec = PackStoreRules.evaluateManifest(
                remote = remoteObj,
                currentBundleId = curId,
                pendingBundleId = pendingId,
                hasStagingDir = hasValidEntry(stagingDir),
                hasActiveHot = hasActiveHot,
                builtinBuiltAt = builtinBuiltAt,
                quarantined = quarantined,
            )) {
                is PackStoreRules.ManifestDecision.Invalid -> throw IllegalStateException(dec.reason)
                is PackStoreRules.ManifestDecision.Skip -> {
                    val st = if (dec.reason == "already_staged") "staged" else "latest"
                    val out = JSONObject().put("type", "update").put("channel", "pack")
                        .put("status", st).put("bundleId", if (st == "staged") pendingId else curId)
                        .put("manual", manual)
                    if (dec.hostUpgradeNeeded) out.put("hostUpgradeNeeded", true)
                    return out
                }
                is PackStoreRules.ManifestDecision.Proceed -> Unit
            }

            val remoteId = remoteObj.getString("bundleId")
            val files = remoteObj.getJSONArray("files")
            val rawPrefix = remoteObj.optString("objectPrefix", "").trim('/', ' ')
            val objPrefix = if (rawPrefix.isEmpty()) "" else "$rawPrefix/"

            val tmpStaging = File(storeRoot, "tmp-${UUID.randomUUID()}").apply { mkdirs() }
            try {
                var downloaded = 0
                var reused = 0
                val actDir = synchronized(lock) { activeBundleId?.let { File(bundlesRoot, it) } }
                val prevDir = synchronized(lock) { previousBundleId?.let { File(bundlesRoot, it) } }

                for (i in 0 until files.length()) {
                    val item = files.getJSONObject(i)
                    val rel = item.getString("path")
                    val expectedSha = item.getString("sha256").lowercase()
                    val size = item.getInt("size")
                    if (!PackStoreRules.isSafeRelPath(rel) || size < 0) throw IllegalStateException("非法路径: $rel")

                    val dest = File(tmpStaging, rel)
                    dest.parentFile?.mkdirs()

                    val localBytes = reusableBytes(rel, size, expectedSha, actDir, prevDir)
                    if (localBytes != null) {
                        dest.writeBytes(localBytes)
                        reused++
                    } else {
                        val q = expectedSha.take(8)
                        var dl: ByteArray? = null
                        val candidates = listOf(base) + PackStoreRules.PROD_BASES.filter { it != base }
                        for (cand in candidates) {
                            val bytes = runCatching { fetchBytes("$cand$objPrefix$rel?v=$q", 30_000) }.getOrNull()
                            if (bytes != null && bytes.size == size && sha256Hex(bytes) == expectedSha) {
                                dl = bytes
                                break
                            }
                        }
                        val validDl = dl ?: throw IllegalStateException("文件校验失败: $rel")
                        dest.writeBytes(validDl)
                        downloaded++
                    }
                }

                if (!hasValidEntry(tmpStaging)) throw IllegalStateException("核心入口文件缺失")
                File(tmpStaging, "pack-manifest.json").writeBytes(remoteManifestBytes)

                // 只写 staging/，运行期绝不覆盖 active/ 或删除 previous/
                synchronized(lock) {
                    if (stagingDir.exists()) stagingDir.deleteRecursively()
                    if (!tmpStaging.renameTo(stagingDir)) {
                        tmpStaging.copyRecursively(stagingDir, overwrite = true)
                        tmpStaging.deleteRecursively()
                    }
                    val proto = if (remoteObj.has("shellProtocolVersion")) remoteObj.optInt("shellProtocolVersion", 1) else remoteObj.optInt("hostProtocol", 1)
                    val sRec = JSONObject()
                        .put("bundleId", remoteId)
                        .put("builtAt", remoteObj.optLong("builtAt", System.currentTimeMillis()))
                        .put("channel", channel)
                        .put("effectiveProtocol", proto)
                    val tmpFile = File(storeRoot, "staging.json.tmp")
                    tmpFile.writeText(sRec.toString())
                    if (!tmpFile.renameTo(stagingFile)) {
                        stagingFile.writeText(sRec.toString())
                        tmpFile.delete()
                    }
                    pendingBundleId = remoteId
                }

                Log.i(TAG, "staged $remoteId (downloaded=$downloaded reused=$reused)")
                JSONObject().put("type", "update").put("channel", "pack")
                    .put("status", "staged").put("bundleId", remoteId)
                    .put("downloadedFiles", downloaded).put("reusedFiles", reused)
                    .put("manual", manual)
            } finally {
                if (tmpStaging.exists()) tmpStaging.deleteRecursively()
            }
        } catch (e: Exception) {
            Log.w(TAG, "pack update failed: ${e.message}")
            JSONObject().put("type", "update").put("channel", "pack")
                .put("status", "error").put("bundleId", curId)
                .put("message", e.message ?: "network").put("manual", manual)
        }
    }

    private fun writeActiveRecordLocked() {
        val bid = activeBundleId ?: return
        val rec = JSONObject()
            .put("bundleId", bid)
            .put("builtAt", activeBuiltAt)
            .put("installedOnBuiltinId", builtinId)
            .put("verified", activeVerified)
            .put("channel", activeChannel)
            .put("bootAttempts", activeBootAttempts)
        if (!previousBundleId.isNullOrEmpty()) {
            rec.put("previousBundleId", previousBundleId)
            if (previousBuiltAt > 0L) rec.put("previousBuiltAt", previousBuiltAt)
        }
        val tmp = File(storeRoot, "active.json.tmp")
        tmp.writeText(rec.toString())
        if (!tmp.renameTo(activeFile)) {
            activeFile.writeText(rec.toString())
            tmp.delete()
        }
    }

    private fun pruneUnusedBundlesLocked() {
        val keep = setOfNotNull(activeBundleId, previousBundleId)
        bundlesRoot.listFiles()?.forEach { dir ->
            if (dir.name !in keep) trashDirectoryAsync(dir)
        }
        storeRoot.listFiles()?.forEach { f ->
            if (f.name.startsWith(".trash-")) worker.execute { f.deleteRecursively() }
        }
    }

    private fun trashDirectoryAsync(dir: File) {
        if (!dir.exists()) return
        val trash = File(storeRoot, ".trash-${UUID.randomUUID()}")
        val target = if (dir.renameTo(trash)) trash else dir
        worker.execute { target.deleteRecursively() }
    }

    private fun hasValidEntry(dir: File): Boolean =
        (File(dir, "app-shell.html").isFile || File(dir, "index.html").isFile) && File(dir, "app.js").isFile

    private fun openFromDir(root: File?, rel: String): InputStream? {
        if (root == null) return null
        val rootCanon = runCatching { root.canonicalPath }.getOrNull() ?: return null
        val f = File(root, rel)
        val fCanon = runCatching { f.canonicalPath }.getOrNull() ?: return null
        if (!fCanon.startsWith(rootCanon + File.separator) || !f.isFile) return null
        return runCatching { FileInputStream(f) }.getOrNull()
    }

    private fun openFromBuiltin(rel: String): InputStream? =
        runCatching { context.assets.open("web/$rel") }.getOrNull()

    private fun reusableBytes(rel: String, size: Int, sha256: String, actDir: File?, prevDir: File?): ByteArray? {
        for (dir in listOfNotNull(actDir, prevDir)) {
            val f = File(dir, rel)
            if (f.isFile && f.length() == size.toLong()) {
                val b = runCatching { f.readBytes() }.getOrNull()
                if (b != null && sha256Hex(b) == sha256) return b
            }
        }
        val assetBytes = runCatching { context.assets.open("web/$rel").use { it.readBytes() } }.getOrNull()
        if (assetBytes != null && assetBytes.size == size && sha256Hex(assetBytes) == sha256) {
            return assetBytes
        }
        return null
    }

    private fun fetchBytes(url: String, readTimeoutMs: Int): ByteArray {
        var lastErr: Exception? = null
        for (attempt in 1..2) {
            var current = url
            try {
                var hops = 0
                while (true) {
                    val conn = URL(current).openConnection() as HttpURLConnection
                    conn.connectTimeout = 12_000
                    conn.readTimeout = readTimeoutMs
                    conn.useCaches = false
                    conn.instanceFollowRedirects = false
                    conn.setRequestProperty("Cache-Control", "no-cache")
                    val code = conn.responseCode
                    if (code in 300..399) {
                        val location = conn.getHeaderField("Location")
                        conn.disconnect()
                        if (location.isNullOrBlank() || hops >= 3) throw IllegalStateException("HTTP $code")
                        current = URL(URL(current), location).toString()
                        hops++
                        continue
                    }
                    if (code !in 200..299) throw IllegalStateException("HTTP $code")
                    val bytes = conn.inputStream.use { it.readBytes() }
                    conn.disconnect()
                    return bytes
                }
            } catch (e: Exception) {
                lastErr = e
            }
            if (attempt < 2) Thread.sleep(600)
        }
        throw lastErr ?: IllegalStateException("network")
    }

    private fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private data class Tuple4<A, B, C, D>(val a: A, val b: B, val c: C, val d: D)
}
