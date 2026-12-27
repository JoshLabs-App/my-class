package app.joshlabs.tingdao.model

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * 分享网址的数字编号（D-123，同网页版 shortIds）：`<站点>/12` 专辑 / 书卷、`<站点>/12/3` 第几课。
 * 线上 data/short-ids.json（scripts/assign-short-ids.mjs 追加，号码永不改），启动拉一次、存 filesDir；
 * 没拉到或新内容还没编号时，分享照旧用短码链接（?b= / ?l=）。
 */
object ShortIds {
    @Volatile private var books: Map<String, String> = emptyMap()
    @Volatile private var lessons: Map<String, String> = emptyMap()
    private fun file(context: Context) = File(context.filesDir, "short-ids.json")

    private fun parse(text: String): Boolean {
        val o = JSONObject(text)
        fun map(name: String) = o.optJSONObject(name)?.let { j -> j.keys().asSequence().associateWith { j.get(it).toString() } } ?: emptyMap()
        val b = map("b"); val l = map("l")
        if (b.isEmpty()) return false
        books = b; lessons = l
        return true
    }

    /** 书卷短码 → `<站点>/12`；没编号返回 null */
    fun book(key: String): String? = books[key]?.let { Endpoints.data + it }
    /** 课短码 → `<站点>/12/3`；没编号返回 null */
    fun lesson(key: String): String? = lessons[key]?.let { Endpoints.data + it }

    fun load(context: Context) {
        val f = file(context)
        if (f.exists()) runCatching { parse(f.readText()) }
    }

    suspend fun fetch(context: Context) = withContext(Dispatchers.IO) {
        val body = runCatching {
            val conn = (URL(Endpoints.data + "data/short-ids.json").openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = 20_000 }
            try { if (conn.responseCode == 200) conn.inputStream.bufferedReader().use { it.readText() } else null } finally { conn.disconnect() }
        }.getOrNull() ?: return@withContext
        if (runCatching { parse(body) }.getOrDefault(false)) file(context).writeText(body)
    }
}
