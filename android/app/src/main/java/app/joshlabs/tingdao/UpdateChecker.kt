package app.joshlabs.tingdao

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * 启动时读 R2 上的 version.json，versionCode 比本机大就弹窗；点「立即更新」在 App 里下载 APK，
 * 校验包内 versionCode 后调起系统安装界面（安卓不允许静默安装，用户点一次「安装」）。
 * 每个新版本「以后再说」只提示一次。下载失败退回打开官网下载页。
 */
object UpdateChecker {
    private const val VERSION_URL = "https://td-media.askbible.me/version.json"
    private const val PREFS = "update_check"
    private const val KEY_SKIPPED = "skipped_code"
    private const val APK_DIR = "apk" // 对应 res/xml/file_paths.xml 的 cache-path
    private const val MIN_INTERVAL_MS = 6 * 3600_000L

    /** 上次检查的时间（只记在进程内存里：冷启动一定查一次） */
    @Volatile private var lastCheck = 0L

    /**
     * onResume 调：冷启动马上查，之后回到前台最多每 6 小时查一次。
     * 以前只在冷启动查，App 常驻后台的人几天都收不到提示（OPEN-ITEMS O-6）。
     */
    fun checkThrottled(activity: Activity) {
        val now = System.currentTimeMillis()
        if (now - lastCheck < MIN_INTERVAL_MS) return
        lastCheck = now
        check(activity)
    }

    fun check(activity: Activity, manual: Boolean = false) {
        Thread {
            val url = if (manual) "$VERSION_URL?t=${System.currentTimeMillis()}" else VERSION_URL
            val info = runCatching {
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 8000
                c.readTimeout = 8000
                c.useCaches = false
                try { JSONObject(c.inputStream.bufferedReader().readText()) } finally { c.disconnect() }
            }.getOrNull()
            if (info == null) {
                if (manual) activity.runOnUiThread {
                    if (!activity.isFinishing && !activity.isDestroyed) {
                        android.widget.Toast.makeText(activity, "检查更新失败，请检查网络后再试", android.widget.Toast.LENGTH_SHORT).show()
                    }
                }
                return@Thread
            }

            val latest = info.optLong("versionCode", 0)
            val prefs = activity.getSharedPreferences(PREFS, Activity.MODE_PRIVATE)
            if (latest <= currentCode(activity)) {
                // 已经是最新：上次下载的安装包装完就没用了，删掉
                File(activity.cacheDir, APK_DIR).deleteRecursively()
                if (manual) activity.runOnUiThread {
                    if (!activity.isFinishing && !activity.isDestroyed) {
                        val verName = runCatching { activity.packageManager.getPackageInfo(activity.packageName, 0).versionName }.getOrNull() ?: ""
                        android.widget.Toast.makeText(activity, "当前已是最新版本 v$verName，讲道目录已同步", android.widget.Toast.LENGTH_SHORT).show()
                    }
                }
                return@Thread
            }
            if (!manual) return@Thread
            val version = info.optString("version")
            val notes = info.optString("notes")
            val page = info.optString("downloadUrl")
            val apk = info.optString("apkUrl")
            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                AlertDialog.Builder(activity)
                    .setTitle("有新版本 v$version")
                    .setMessage((if (notes.isBlank()) "" else "$notes\n\n") + "直接覆盖升级，收听记录和笔记都不会丢。")
                    .setPositiveButton("立即更新") { _, _ ->
                        if (apk.isBlank()) openPage(activity, page) else download(activity, apk, latest, page)
                    }
                    .setNegativeButton("以后再说") { _, _ ->
                        prefs.edit().putLong(KEY_SKIPPED, latest).apply()
                    }
                    .show()
            }
        }.start()
    }

    private fun download(activity: Activity, apkUrl: String, code: Long, page: String) {
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply { max = 100; isIndeterminate = true }
        val label = TextView(activity).apply { text = "正在下载…" }
        val pad = (20 * activity.resources.displayMetrics.density).toInt()
        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
            addView(bar); addView(label)
        }
        val cancel = java.util.concurrent.atomic.AtomicBoolean(false)
        val dialog = AlertDialog.Builder(activity)
            .setTitle("下载新版本")
            .setView(box)
            .setCancelable(false)
            .setNegativeButton("取消") { _, _ -> cancel.set(true) }
            .show()

        Thread {
            val dir = File(activity.cacheDir, APK_DIR).apply { deleteRecursively(); mkdirs() }
            val file = File(dir, "tingdao-$code.apk")
            val ok = runCatching {
                // 带上版本号，避开 CDN 缓存住旧的 tingdao-latest.apk
                val sep = if ('?' in apkUrl) '&' else '?'
                val c = URL("$apkUrl${sep}v=$code").openConnection() as HttpURLConnection
                c.connectTimeout = 10000
                c.readTimeout = 20000
                c.useCaches = false
                try {
                    val total = c.contentLengthLong
                    var done = 0L
                    var lastPct = -1
                    c.inputStream.use { input ->
                        file.outputStream().use { out ->
                            val buf = ByteArray(64 * 1024)
                            while (true) {
                                if (cancel.get()) return@runCatching false
                                val n = input.read(buf)
                                if (n < 0) break
                                out.write(buf, 0, n)
                                done += n
                                val pct = if (total > 0) (done * 100 / total).toInt() else -1
                                if (pct != lastPct) {
                                    lastPct = pct
                                    activity.runOnUiThread {
                                        if (pct >= 0) { bar.isIndeterminate = false; bar.progress = pct }
                                        label.text = "%.1f MB".format(done / 1048576.0) +
                                            (if (total > 0) " / %.1f MB".format(total / 1048576.0) else "")
                                    }
                                }
                            }
                        }
                    }
                    total <= 0 || done == total
                } finally { c.disconnect() }
            }.getOrDefault(false) && archiveCode(activity, file) >= code

            activity.runOnUiThread {
                runCatching { dialog.dismiss() }
                if (cancel.get() || activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                if (ok) install(activity, file)
                else {
                    file.delete()
                    AlertDialog.Builder(activity)
                        .setTitle("下载没有成功")
                        .setMessage("可能是网络不稳定。可以稍后重新打开 App 再试，或者去官网下载页手动安装。")
                        .setPositiveButton("去官网下载") { _, _ -> openPage(activity, page) }
                        .setNegativeButton("关闭", null)
                        .show()
                }
            }
        }.start()
    }

    /** 交给系统安装器；第一次会被系统要求在设置里允许「听到」安装应用，打开开关返回即可继续 */
    private fun install(activity: Activity, file: File) {
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
        val i = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { activity.startActivity(i) }
    }

    private fun openPage(activity: Activity, url: String) {
        if (url.isBlank()) return
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme != "http" && scheme != "https") return
        runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, uri)) }
    }

    /** 读下载下来的安装包里的 versionCode；读不出来（下坏了）返回 0 */
    private fun archiveCode(activity: Activity, file: File): Long {
        val pi = activity.packageManager.getPackageArchiveInfo(file.path, 0) ?: return 0
        if (pi.packageName != activity.packageName) return 0
        return if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
    }

    private fun currentCode(activity: Activity): Long {
        val pi = activity.packageManager.getPackageInfo(activity.packageName, 0)
        return if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
    }
}
