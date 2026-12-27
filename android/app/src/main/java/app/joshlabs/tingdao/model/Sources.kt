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

/** 原讲道：原题 / 讲员 / 日期 / 链接 */
data class OrigSermon(val title: String, val speaker: String, val date: String, val url: String)

/** 一课的来源声明（D-39）：text 是「听到重新生成的中文版、不是讲员本人」那段，下面是版权出处 */
data class SourceNotice(val text: String, val org: String, val site: String, val copyright: String, val intro: String?, val orig: OrigSermon?)

/**
 * 翻译配音课的来源声明 + 片头语音（D-39）。public/data/sources.json 由 scripts/build-sources.py 生成，网页 / iOS 读同一份。
 * 包里带一份（assets），启动后台拉线上那份存 filesDir——和 Albums 同一套。
 */
object Sources {
    private val REMOTE get() = Endpoints.data + "data/sources.json"
    private fun cached(context: Context) = File(context.filesDir, "sources.json")
    private var data by mutableStateOf<JSONObject?>(null)

    fun load(context: Context) {
        val f = cached(context)
        data = (if (f.exists()) runCatching { JSONObject(f.readText()) }.getOrNull() else null)
            ?: runCatching { JSONObject(context.assets.open("sources.json").bufferedReader().use { it.readText() }) }.getOrNull()
    }

    /** 不是翻译配音课返回 null */
    fun of(l: Lesson): SourceNotice? {
        val d = data ?: return null
        val key = d.optJSONObject("speakers")?.optString(l.speaker ?: return null).orEmpty().ifEmpty { return null }
        val s = d.optJSONObject("sources")?.optJSONObject(key) ?: return null
        val o = d.optJSONObject("lessons")?.optJSONObject(audioStem(l.audioUrl))
        return SourceNotice(
            text = d.optString("notice").replace("{org}", s.optString("orgZh")),
            org = s.optString("org"), site = s.optString("site"), copyright = s.optString("copyright"),
            intro = s.optString("intro").ifEmpty { null }?.let { Endpoints.audioUrl(it) },
            orig = o?.let { OrigSermon(it.optString("t"), it.optString("s"), it.optString("d"), it.optString("u")) },
        )
    }

    /** 片头语音；英文原声那版本来就是讲员本人，不放 */
    fun introUrl(l: Lesson, alt: AudioAlt?): String? = if (alt?.label == "英文原声") null else of(l)?.intro

    /** 线上那份和本地不一样（并且能解析）就存下来并换上，返回 true */
    suspend fun fetch(context: Context): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL(REMOTE).openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = 20_000 }
            try {
                if (conn.responseCode != 200) return@withContext false
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val parsed = JSONObject(body).takeIf { it.has("sources") } ?: return@withContext false
                val f = cached(context)
                if (f.exists() && f.readText() == body) return@withContext false
                f.writeText(body)
                withContext(Dispatchers.Main) { data = parsed }
                true
            } finally {
                conn.disconnect()
            }
        }.getOrDefault(false)
    }
}
