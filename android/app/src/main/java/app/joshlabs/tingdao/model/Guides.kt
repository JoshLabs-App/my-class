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

data class Guide(val lesson: String, val title: String, val caption: String, val md: String)

/**
 * 讲道后小组讨论（D-64）：教会发的查经问题，挂在对应讲道上。清单 public/data/guides.json（按课的 lesson 对应），
 * 正文 public/data/guides/<lesson>.md。同网页 guides；不打包进 App，启动拉线上的，存 filesDir 离线也能看。
 */
object Guides {
    var list by mutableStateOf<List<Guide>>(emptyList()); private set
    private fun dir(context: Context) = File(context.filesDir, "guides").apply { mkdirs() }

    private fun parse(text: String): List<Guide> {
        val arr = JSONObject(text).getJSONArray("guides")
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            Guide(o.optString("lesson"), o.optString("title").ifEmpty { "讲道后小组讨论" }, o.optString("caption").ifEmpty { "讨论问题与应用" }, o.optString("md"))
        }
    }

    fun load(context: Context) {
        val f = File(dir(context), "guides.json")
        if (f.exists()) runCatching { parse(f.readText()) }.getOrNull()?.let { list = it }
    }

    fun of(l: Lesson) = list.firstOrNull { it.lesson == l.lesson }

    private fun get(url: String): String? = runCatching {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = 20_000 }
        try { if (conn.responseCode == 200) conn.inputStream.bufferedReader().use { it.readText() } else null } finally { conn.disconnect() }
    }.getOrNull()

    suspend fun fetch(context: Context) = withContext(Dispatchers.IO) {
        val body = get(Endpoints.data + "data/guides.json") ?: return@withContext
        val parsed = runCatching { parse(body) }.getOrNull() ?: return@withContext
        File(dir(context), "guides.json").writeText(body)
        withContext(Dispatchers.Main) { list = parsed }
    }

    /** 正文：先拿线上的（会修订），拿不到用上次存的 */
    suspend fun text(context: Context, g: Guide): String? = withContext(Dispatchers.IO) {
        val f = File(dir(context), "${g.lesson}.md")
        get(Endpoints.data + g.md)?.also { f.writeText(it) } ?: f.takeIf { it.exists() }?.readText()
    }
}
