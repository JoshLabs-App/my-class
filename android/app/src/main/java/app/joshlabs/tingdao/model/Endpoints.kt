package app.joshlabs.tingdao.model

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * 抗封域名方案（docs/DECISIONS.md 2026-09-17）：数据和代码里不写死单个域名。
 *
 * 第 1 步：books-final.json 的 audioUrl 存相对路径（`audio/xxx.m4a`），解析时在这里拼域名。
 * 第 2 / 3 步（本文件）：每个角色（音频 / 数据 / 图片 / 云同步入口）内置一组候选域，启动时并发探测，
 * 挑通的那个用上并缓存到 SharedPreferences；候选域列表本身从存活的数据域拉 endpoints.json 更新。
 * 封一个换一个，用户无感，不用发版。三端同一套（iOS Endpoints.swift / 网页 app.js）。
 */
object Endpoints {

    enum class Role(val key: String, val builtin: List<String>) {
        AUDIO("audio", listOf("https://td-audio.askbible.me/", "https://pub-ff971db7f0c74afb880d1d2737868c3b.r2.dev/")),
        DATA("data", listOf("https://td.askbible.me/")),
        MEDIA("media", listOf("https://td-media.askbible.me/", "https://pub-50301db842e946c68ba1a93f46a1fbe7.r2.dev/")),
        SYNC("sync", listOf("https://td.askbible.me/api/", "https://td-sync.askbible.me/api/"));
    }

    /** 探测用的小文件。取不到（404）不算失败，见 probe()。 */
    private const val PROBE_PATH = "healthz.txt"
    private const val PREFS = "endpoints"

    private val chosen = mutableMapOf<Role, String>()

    @Volatile var audio = Role.AUDIO.builtin[0]; private set
    @Volatile var data = Role.DATA.builtin[0]; private set
    @Volatile var media = Role.MEDIA.builtin[0]; private set
    @Volatile var sync = Role.SYNC.builtin[0]; private set

    /** 相对路径拼当前音频域；外站直链（CGNTV 等）原样返回 */
    fun audioUrl(path: String?): String? {
        val p = path?.trim().orEmpty()
        if (p.isEmpty()) return null
        if (p.startsWith("http://") || p.startsWith("https://")) return p
        return audio + p.trimStart('/')
    }

    /**
     * 进程启动时**同步**调一次：只读本地缓存，不联网（联网探测走 refresh()）。
     * 必须在第一次解析课程数据之前调用，否则首屏那批 audioUrl 会拼上旧域。
     */
    fun init(context: Context) {
        val p = prefs(context)
        for (r in Role.entries) {
            val h = p.getString(hostKey(r), null)
            if (!h.isNullOrEmpty()) chosen[r] = h
        }
        publish()
    }

    /**
     * 后台调一次：探测候选域、拉新的候选域列表。
     * 音频域换掉返回 true，调用方要重新解析一遍数据（TingdaoApplication.reloadLibrary()）。
     */
    suspend fun refresh(context: Context): Boolean {
        val before = audio
        pickAll(context)
        fetchList(context)     // 新列表可能引入更靠前的候选，再挑一次
        pickAll(context)
        return audio != before
    }

    private suspend fun pickAll(context: Context) = coroutineScope {
        Role.entries.map { r -> async { r to pick(context, r) } }.forEach { job ->
            val (r, host) = job.await()
            if (host != null) {
                chosen[r] = host
                prefs(context).edit().putString(hostKey(r), host).apply()
            }
        }
        publish()
    }

    /**
     * 并发探测该角色的全部候选域，取**列表里最靠前**的那个通的
     * （不是最快的：顺序稳定，不会每次启动换来换去）。全挂返回 null，保留原来的。
     */
    private suspend fun pick(context: Context, r: Role): String? = coroutineScope {
        val list = candidates(context, r)
        if (list.isEmpty()) return@coroutineScope null
        val results = list.map { h -> async { probe(h, r) } }.map { it.await() }
        list.indices.firstOrNull { results[it] }?.let { list[it] }
    }

    private suspend fun probe(host: String, role: Role): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            if (role == Role.SYNC) {
                val conn = (URL(host + "health").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 5_000; readTimeout = 5_000; useCaches = false
                }
                return@runCatching try {
                    if (conn.responseCode != 200) false
                    else JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).optBoolean("ok")
                } finally { conn.disconnect() }
            }
            val conn = (URL(host + PROBE_PATH).openConnection() as HttpURLConnection).apply {
                requestMethod = "HEAD"
                connectTimeout = 6_000; readTimeout = 6_000
                useCaches = false
            }
            try { conn.responseCode < 500 } finally { conn.disconnect() }
        }.getOrDefault(false)
    }

    /** 从当前数据域拉候选域列表，存下来下次启动就生效 */
    private suspend fun fetchList(context: Context) = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL(data + "endpoints.json").openConnection() as HttpURLConnection).apply {
                connectTimeout = 10_000; readTimeout = 10_000; useCaches = false
            }
            val body = try {
                if (conn.responseCode != 200) return@withContext
                conn.inputStream.bufferedReader().use { it.readText() }
            } finally { conn.disconnect() }
            val roles = JSONObject(body).getJSONObject("roles")
            for (r in Role.entries) {
                val arr = roles.optJSONObject(r.key)?.optJSONArray("candidates") ?: continue
                val list = (0 until arr.length()).map { normalized(arr.getString(it)) }.filter { it.isNotBlank() }
                // 存成换行分隔的字符串而不是 StringSet：候选域是**有序**的，Set 会把顺序丢掉
                if (list.isNotEmpty()) prefs(context).edit().putString(orderKey(r), list.joinToString("\n")).apply()
            }
        }
    }

    /** 候选顺序：线上列表（缓存下来的） → 内置，去重。线上列表写坏了也不至于把客户端锁死。 */
    private fun candidates(context: Context, r: Role): List<String> {
        val remote = prefs(context).getString(orderKey(r), null)
            ?.split("\n")?.filter { it.isNotBlank() } ?: emptyList()
        return (remote + r.builtin).map(::normalized).distinct()
    }

    private fun publish() {
        audio = chosen[Role.AUDIO] ?: Role.AUDIO.builtin[0]
        data = chosen[Role.DATA] ?: Role.DATA.builtin[0]
        media = chosen[Role.MEDIA] ?: Role.MEDIA.builtin[0]
        sync = chosen[Role.SYNC] ?: Role.SYNC.builtin[0]
    }

    private fun normalized(s: String) = s.trim().let { if (it.endsWith("/") || it.isEmpty()) it else "$it/" }
    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun hostKey(r: Role) = "host.${r.key}"
    private fun orderKey(r: Role) = "order.${r.key}"
}
