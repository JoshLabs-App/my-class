package app.joshlabs.tingdao.model

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * 课程数据联网更新（同 iOS LibraryData，见 docs/DECISIONS.md）。
 * 「先显示、后台更新」：启动零等待读本地那份，后台带 ETag 问一次线上，没变服务器回 304（几十字节）。
 * 拿到新数据写进 filesDir，默认下次启动生效；「检查更新」当场换掉。
 */
object LibraryUpdate {
    private val REMOTE get() = Endpoints.data + "data/books-final.json"
    private const val PREFS = "library_update"
    private const val KEY_ETAG = "etag"
    private const val KEY_STAMP = "updatedAt"
    private const val KEY_APP_VER = "appVersionCode"

    private fun cached(context: Context) = File(context.filesDir, "books-final.json")
    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun appVersion(context: Context): Long {
        val pi = context.packageManager.getPackageInfo(context.packageName, 0)
        return if (android.os.Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
    }

    /** 当前该用哪份：下载过且能解析就用下载的，否则用 assets 里打包那份。
     *  App 升级后下载版一律作废（连 ETag 一起清，不然线上回 304 换不回来）：下载版可能比新安装包里带的还旧，
     *  2026-09-27 三星装了 0.2.10 仍在用 9/26 的下载版，罗比牧师两讲的课 id 是加日期前的，分享链接打开落回首页。 */
    fun text(context: Context): String {
        val f = cached(context)
        val ver = runCatching { appVersion(context) }.getOrDefault(0L)
        if (prefs(context).getLong(KEY_APP_VER, -1L) != ver) {
            f.delete()
            prefs(context).edit().remove(KEY_ETAG).putLong(KEY_APP_VER, ver).apply()
        }
        if (f.exists()) {
            val t = runCatching { f.readText() }.getOrNull()
            if (t != null && runCatching { JSONObject(t).getJSONArray("books").length() > 0 }.getOrDefault(false)) return t
        }
        return context.assets.open("books-final.json").bufferedReader().use { it.readText() }
    }

    /** 上次检查时间（毫秒），从没查过是 0 */
    fun lastUpdated(context: Context): Long = prefs(context).getLong(KEY_STAMP, 0L)

    /** 下载成功并存下新数据返回 true；线上没变（304）或失败返回 false */
    suspend fun fetch(context: Context): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL(REMOTE).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15_000; readTimeout = 20_000
                prefs(context).getString(KEY_ETAG, null)?.let { setRequestProperty("If-None-Match", it) }
            }
            try {
                val code = conn.responseCode
                prefs(context).edit().putLong(KEY_STAMP, System.currentTimeMillis()).apply()
                if (code != 200) return@withContext false
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                // 半截 / 出错的响应不覆盖本地
                if (JSONObject(body).getJSONArray("books").length() == 0) return@withContext false
                cached(context).writeText(body)
                conn.getHeaderField("ETag")?.let { prefs(context).edit().putString(KEY_ETAG, it).apply() }
                true
            } finally {
                conn.disconnect()
            }
        }.getOrDefault(false)
    }
}

/**
 * 英文讲道课程表（gty.org 麦克阿瑟原声，同 iOS EnglishData）。
 * 约 2MB，**不打进安装包**：默认开启时后台拉一次，存 filesDir，之后启动直接读本地。
 * 关掉不删文件，只是不加载——再打开时不用重下。
 */
object EnglishSermons {
    // 2MB，不进 git、不经 Pages，直接放 R2（docs/DECISIONS.md 2026-09-18）
    private val REMOTE get() = Endpoints.media + "data/books-english.json"
    private const val PREFS = "english_sermons"
    private const val KEY_ON = "enabled"
    private const val KEY_ETAG = "etag"

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun cached(context: Context) = File(context.filesDir, "books-english.json")

    /** 默认开，保留用户明确保存的关闭选择 */
    fun enabled(context: Context): Boolean = prefs(context).getBoolean(KEY_ON, true)
    fun setEnabled(context: Context, on: Boolean) = prefs(context).edit().putBoolean(KEY_ON, on).apply()
    fun downloaded(context: Context): Boolean = cached(context).exists()

    /** 本地那份；没下过返回 null（Library.load 就只装中文） */
    fun text(context: Context): String? {
        val f = cached(context)
        if (!f.exists()) return null
        val t = runCatching { f.readText() }.getOrNull() ?: return null
        return if (runCatching { JSONObject(t).getJSONArray("books").length() > 0 }.getOrDefault(false)) t else null
    }

    /** 下到新数据返回 true；304 / 失败返回 false */
    suspend fun fetch(context: Context): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL(REMOTE).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15_000; readTimeout = 60_000
                prefs(context).getString(KEY_ETAG, null)?.let { setRequestProperty("If-None-Match", it) }
            }
            try {
                if (conn.responseCode != 200) return@withContext false
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                if (JSONObject(body).getJSONArray("books").length() == 0) return@withContext false
                cached(context).writeText(body)
                conn.getHeaderField("ETag")?.let { prefs(context).edit().putString(KEY_ETAG, it).apply() }
                true
            } finally {
                conn.disconnect()
            }
        }.getOrDefault(false)
    }
}

/**
 * 专辑清单（D-31）：封面 / 介绍 / 排列顺序。包里带一份（assets），启动后台拉线上那份存 filesDir；
 * 文件很小（1KB 上下），不带 ETag，内容变了才算「有更新」。
 */
object Albums {
    private val REMOTE get() = Endpoints.data + "data/albums.json"
    private fun cached(context: Context) = File(context.filesDir, "albums.json")

    private fun parse(text: String): Map<String, AlbumMeta> {
        val arr = JSONObject(text).getJSONArray("albums")
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val name = o.optString("name").ifEmpty { return@mapNotNull null }
            name to AlbumMeta(name, o.optString("cover").ifEmpty { null }, o.optString("desc").ifEmpty { null }, i, o.optString("added").ifEmpty { null })
        }.toMap()
    }

    fun load(context: Context): Map<String, AlbumMeta> {
        val f = cached(context)
        if (f.exists()) runCatching { parse(f.readText()) }.getOrNull()?.takeIf { it.isNotEmpty() }?.let { return it }
        return runCatching { parse(context.assets.open("albums.json").bufferedReader().use { it.readText() }) }.getOrDefault(emptyMap())
    }

    /** 线上那份和本地不一样（并且能解析）就存下来，返回 true */
    suspend fun fetch(context: Context): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL(REMOTE).openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = 20_000 }
            try {
                if (conn.responseCode != 200) return@withContext false
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                if (parse(body).isEmpty()) return@withContext false
                val f = cached(context)
                val old = if (f.exists()) f.readText() else context.assets.open("albums.json").bufferedReader().use { it.readText() }
                if (old == body) return@withContext false
                f.writeText(body)
                true
            } finally {
                conn.disconnect()
            }
        }.getOrDefault(false)
    }
}
