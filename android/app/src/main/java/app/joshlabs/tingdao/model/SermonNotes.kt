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

data class SermonNote(
    val id: String, val title: String, val speaker: String, val date: String, val series: String,
    val summary: String, val md: String, val audio: String?, val dur: Double, val added: String,
    /** 中文原声 / 英文原声（GTY 官方音频直链，build-notes-orig-audio.py）；没有就空 */
    val alts: List<AudioAlt> = emptyList(),
)

/**
 * 听道笔记专栏（D-40）：讲道要点笔记 + 男声朗读。清单 public/data/notes.json、正文 public/data/notes/<编号>.md，
 * 都由 scripts/build-notes.py 生成；不打包进 App，启动拉线上的，存 filesDir 离线也能看。
 */
object SermonNotes {
    var list by mutableStateOf<List<SermonNote>>(emptyList()); private set
    private fun dir(context: Context) = File(context.filesDir, "sermon-notes").apply { mkdirs() }

    private fun parse(text: String): List<SermonNote> {
        val arr = JSONObject(text).getJSONArray("notes")
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            SermonNote(o.optString("id"), o.optString("title"), o.optString("speaker"), o.optString("date"), o.optString("series"),
                o.optString("summary"), o.optString("md"), o.optString("audio").ifEmpty { null }, o.optDouble("dur", 0.0), o.optString("added"), alts(o))
        }
    }

    private fun alts(o: JSONObject): List<AudioAlt> {
        val a = o.optJSONArray("alts") ?: return emptyList()
        return (0 until a.length()).mapNotNull { k ->
            val x = a.optJSONObject(k) ?: return@mapNotNull null
            val url = Endpoints.audioUrl(x.optString("audioUrl").ifEmpty { null }) ?: return@mapNotNull null
            AudioAlt(x.optString("label").ifEmpty { return@mapNotNull null }, url, x.optDouble("dur", 0.0))
        }
    }

    fun load(context: Context) {
        val f = File(dir(context), "notes.json")
        if (f.exists()) runCatching { parse(f.readText()) }.getOrNull()?.let { list = it }
    }

    fun byId(id: String) = list.firstOrNull { it.id == id }

    /**
     * D-44：笔记按系列拼成「笔记专辑」卷（category 笔记，不进讲道的专辑列表），每篇是一课，播放 / 跟读走讲道那套。
     * 音频 audio/notes/<编号>.m4a?v=<哈希>，文字版 reading/<编号>.json（scripts/notes-tts.py 出时间点）。同网页 sermonNotes.books()
     */
    fun books(): List<Book> = list.filter { it.audio != null }.groupBy { it.series.ifEmpty { "听道笔记" } }.map { (series, ns) ->
        val ls = ns.sortedBy { it.id }
        val dates = ls.mapNotNull { it.date.ifEmpty { null } }.sorted()
        Book(
            title = series, slug = "/笔记/$series/", category = "笔记", lessonCount = ls.size,
            latestDate = dates.lastOrNull(), earliestDate = dates.firstOrNull(),
            lessons = ls.map { n ->
                Lesson(n.id, n.date.ifEmpty { null }, n.speaker, Endpoints.audioUrl(n.audio), null, null, n.title,
                    speaker = "notes", speakerLabel = n.speaker, audioDur = n.dur, noteId = n.id,
                    audioLabel = if (n.alts.isEmpty()) "中文" else "笔记朗读", audioAlts = n.alts)
            },
        )
    }

    private fun get(url: String): String? = runCatching {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = 20_000 }
        try { if (conn.responseCode == 200) conn.inputStream.bufferedReader().use { it.readText() } else null } finally { conn.disconnect() }
    }.getOrNull()

    /** 返回清单有没有变：变了调用方要重建课程库（笔记卷在库里） */
    suspend fun fetch(context: Context): Boolean = withContext(Dispatchers.IO) {
        val body = get(Endpoints.data + "data/notes.json") ?: return@withContext false
        val parsed = runCatching { parse(body) }.getOrNull() ?: return@withContext false
        val f = File(dir(context), "notes.json")
        if (f.exists() && f.readText() == body) return@withContext false
        f.writeText(body)
        withContext(Dispatchers.Main) { list = parsed }
        true
    }

    /** 正文：先拿线上的（笔记会修订），拿不到用上次存的 */
    suspend fun text(context: Context, n: SermonNote): String? = withContext(Dispatchers.IO) {
        val f = File(dir(context), "${n.id}.md")
        get(Endpoints.data + n.md)?.also { f.writeText(it) } ?: f.takeIf { it.exists() }?.readText()
    }
}
