package app.joshlabs.tingdao.model

import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * 文字版（段落阅读，可选「跟读」）。见 docs/DECISIONS.md 2026-09-17 / 2026-09-18。
 *
 * 数据在 R2：`<音频域>/reading/<音频名去扩展名>.json`，`{dur, paras:[{s,t}]}`，约 50KB——
 * 由逐句字幕重排成段落（构建期跑 scripts/reading.py，纯规则不调模型）。
 * 按课按需拉，不进安装包、不预取全库。只有高路那 852 课有，没有的课不显示入口。
 * 措辞固定叫「文字版」，不写「AI」、不叫「讲章」、不出现「转写」「字幕」字样。
 * 报错字提交即生效：R2 原稿不动，打开时叠加 my_class_transcript_edits 里每段未撤销的最大版本，
 * 段落下写「某某 修订 · vN」（docs/DECISIONS.md 2026-09-24）。
 */
data class TranscriptSeg(val s: Double, val t: String, val by: String? = null, val v: Int? = null, val h: Boolean = false)

object Transcripts {
    /** key（音频名去扩展名）→ 段落。查过但没有的存空表，没查过是 null，两者要分开。 */
    private val cache = mutableStateMapOf<String, List<TranscriptSeg>>()
    private val loading = mutableStateMapOf<String, Boolean>()
    /** 课 id → 当前生效的修订（段起始秒 × 10 → 修订）。每次打开文字版重取一次 */
    private val edits = mutableStateMapOf<String, Map<Long, Account.TranscriptEdit>>()

    /** 多版本音频的课当前选的那一版地址（Player 启动时挂上）。读的是 Player.alt 这个 State，切版本后界面自动换文字版 */
    var altUrl: (Lesson) -> String? = { null }

    /**
     * 转写文件名 = 当前在听的那版音频文件名去扩展名。
     * 高路全部有；Hope 讲道（audio/hope/）和麦克阿瑟中文配音（audio/macarthur/）三版各有一份，
     * 中英交替版就是一句英文、一句中文（D-7 / D-10）。
     */
    fun keyFor(l: Lesson): String? {
        val u = l.audioUrl.orEmpty()
        // 带多版本音频（audioAlts）的课都配了三份文字版（D-7 / D-10 / D-18），以后新来源不用再改这里
        if (l.speakerName != "高路" && l.audioAlts.isEmpty() && !u.contains("audio/hope/") && !u.contains("audio/macarthur/") && !u.contains("audio/notes/")) return null
        // 笔记的中文 / 英文原声是 GTY 官方直链，没有对应文字版
        val cur = altUrl(l)
        if (cur != null && !cur.contains("/audio/")) return null
        return audioStem(cur ?: l.audioUrl).ifEmpty { null }
    }

    /** 已确认有文字版。入口只在这里为 true 时显示，免得转录只跑完一部分的期间到处是死入口。 */
    fun has(l: Lesson): Boolean = !segments(l).isNullOrEmpty()

    fun segments(l: Lesson): List<TranscriptSeg>? {
        val raw = keyFor(l)?.let { cache[it] } ?: return null
        val e = edits[l.id]
        if (e.isNullOrEmpty()) return raw
        return raw.map { seg -> e[Math.round(seg.s * 10)]?.let { seg.copy(t = it.body, by = it.by, v = it.version) } ?: seg }
    }

    /** 取这一课的修订并叠加到原稿上。打开文字版、提交修订、管理员改回来之后都调 */
    suspend fun loadEdits(l: Lesson, account: Account) {
        edits[l.id] = account.transcriptEdits(l.id).associateBy { Math.round(it.s * 10) }
    }

    fun isLoading(l: Lesson): Boolean = keyFor(l)?.let { loading[it] == true } ?: false

    suspend fun load(l: Lesson) {
        val k = keyFor(l) ?: return
        if (cache.containsKey(k) || loading[k] == true) return
        loading[k] = true
        val segs = withContext(Dispatchers.IO) {
            runCatching {
                val name = URLEncoder.encode(k, "UTF-8").replace("+", "%20")
                val conn = (URL(Endpoints.audio + "reading/" + name + ".json").openConnection() as HttpURLConnection).apply {
                    connectTimeout = 10_000; readTimeout = 15_000
                }
                val body = try {
                    if (conn.responseCode != 200) return@runCatching emptyList()
                    conn.inputStream.bufferedReader().use { it.readText() }
                } finally { conn.disconnect() }
                val arr = JSONObject(body).optJSONArray("paras") ?: return@runCatching emptyList()
                (0 until arr.length()).mapNotNull { i ->
                    val o = arr.optJSONObject(i) ?: return@mapNotNull null
                    val t = o.optString("t")
                    if (t.isBlank()) null else TranscriptSeg(o.optDouble("s", 0.0), t, h = o.optInt("h") == 1)
                }
            }.getOrDefault(emptyList())
        }
        cache[k] = segs
        loading[k] = false
    }
}
