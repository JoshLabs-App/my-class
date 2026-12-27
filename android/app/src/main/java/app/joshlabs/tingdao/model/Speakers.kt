package app.joshlabs.tingdao.model

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * 讲员画像表（O-38）：线上 data/speakers.json（发布网页时从 app.js 的 SPEAKER_AVATAR 导出），
 * 启动拉一次、存 filesDir；新讲员只发网页，安卓不用发版。拉不到用 Components.kt 里的内置表。
 */
object Speakers {
    /** 讲员名（按 teacher 开头认）→ media 域相对路径，如 avatars/macarthur-v3.webp；顺序同线上，先匹配先用 */
    var table by mutableStateOf<List<Pair<String, String>>?>(null); private set
    /** 同一份 speakers.json 里的显示信息：全名 / 不加「牧师」/ 出处一行（2026-11-03 起新讲员不用发版） */
    var rows by mutableStateOf<List<Row>?>(null); private set

    data class Row(val name: String, val avatar: String, val full: String?, val noPastor: Boolean, val info: String?)
    private fun file(context: Context) = File(context.filesDir, "speakers.json")

    private fun parse(text: String): List<Row> {
        val arr = JSONObject(text).getJSONArray("speakers")
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val name = o.optString("name"); val avatar = o.optString("avatar")
            if (name.isEmpty() || avatar.isEmpty()) return@mapNotNull null
            Row(name, avatar, o.optString("full").ifEmpty { null }, o.optBoolean("noPastor"),
                o.optString("info").ifEmpty { null })
        }
    }

    /** 线上表里按短名精确找（和网页 SPEAKER_FULL 的键一致） */
    private fun row(n: String) = rows?.firstOrNull { it.name == n }
    fun full(n: String): String? = row(n)?.full
    fun noPastor(n: String): Boolean = rows?.any { it.name == n && it.noPastor } == true
    fun info(n: String): String? = row(n)?.info

    fun load(context: Context) {
        val f = file(context)
        if (f.exists()) runCatching { parse(f.readText()) }.getOrNull()?.takeIf { it.isNotEmpty() }?.let {
            table = it.map { r -> r.name to r.avatar }; rows = it
        }
    }

    suspend fun fetch(context: Context) = withContext(Dispatchers.IO) {
        val body = runCatching {
            val conn = (URL(Endpoints.data + "data/speakers.json").openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = 20_000 }
            try { if (conn.responseCode == 200) conn.inputStream.bufferedReader().use { it.readText() } else null } finally { conn.disconnect() }
        }.getOrNull() ?: return@withContext
        val parsed = runCatching { parse(body) }.getOrNull()?.takeIf { it.isNotEmpty() } ?: return@withContext
        file(context).writeText(body)
        withContext(Dispatchers.Main) { table = parsed.map { r -> r.name to r.avatar }; rows = parsed }
    }
}
