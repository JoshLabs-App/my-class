package app.joshlabs.tingdao.model

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

data class LessonProgress(
    val position: Double = 0.0,
    val duration: Double = 0.0,
    val finished: Boolean = false,
    val lastPlayed: Long = System.currentTimeMillis(),
) {
    val fraction: Double get() = if (duration > 0) minOf(position / duration, 1.0) else 0.0
}

/** t：旧版长按文字版「整段收藏」记下的那段起始秒，从收藏打开就从这里播（2026-09-24）；整课收藏为 null。D-26 起新收藏按句记在 Mark 里，不再写 t */
data class Favorite(val lessonId: String, val at: Long, val t: Double? = null)
/**
 * 文字版里长按收藏的一句（D-26）：一课可以收藏很多句。s = 所在段的起始秒（从这里播），i = 段内第几句，
 * q = 这句的原文——「我的学习」里展示它，文字版里也靠它认是哪一句加亮（段落被修订、换音频版本后下标会变）。
 */
data class Mark(val lessonId: String, val s: Double, val i: Int, val q: String, val at: Long) {
    val key: String get() = "${Math.round(s * 10)}:$i"
}
private fun markId(lessonId: String, key: String) = "$lessonId\n$key"
data class Note(val id: String = UUID.randomUUID().toString(), val lessonId: String, val time: Double, val text: String, val created: Long)

private data class Snapshot(
    val progress: Map<String, LessonProgress> = emptyMap(),
    val favorites: List<Favorite> = emptyList(),
    val notes: List<Note> = emptyList(),
    /** 听完自动下一课：默认关（Josh 2026-09-18），播放页可以随时打开 */
    val autoNext: Boolean = false,
    val bigType: Boolean = false,
    /** 墓碑：取消收藏 / 删笔记的时间，同步时防止别的设备把删掉的「复活」 */
    val favRemoved: Map<String, Long> = emptyMap(),
    val noteDeleted: Map<String, Long> = emptyMap(),
    val marks: List<Mark> = emptyList(),
    /** 墓碑：取消收藏某一句的时间，键是「课 id + 换行 + Mark.key」 */
    val markRemoved: Map<String, Long> = emptyMap(),
)

/** 本地学习数据，对应 iOS Store.swift。存 filesDir/study.json；登录后由 Account 同步到云端 app_state */
class Store(context: Context) {
    private val file = File(context.filesDir, "study.json")
    private var s by mutableStateOf(load())

    /** 学习数据变了（Account 用来防抖上传） */
    var onChange: (() -> Unit)? = null
    private fun update(f: (Snapshot) -> Snapshot) { s = f(s); save(); onChange?.invoke() }

    var autoNext: Boolean
        get() = s.autoNext
        set(v) = update { it.copy(autoNext = v) }
    var bigType: Boolean
        get() = s.bigType
        set(v) = update { it.copy(bigType = v) }

    // 进度
    fun progress(id: String): LessonProgress? = s.progress[id]
    fun fraction(id: String): Double = s.progress[id]?.fraction ?: 0.0
    fun isFinished(id: String) = s.progress[id]?.finished ?: false
    fun record(id: String, position: Double, duration: Double) = update { snap ->
        val p = snap.progress[id] ?: LessonProgress()
        var n = p.copy(position = position, lastPlayed = System.currentTimeMillis())
        if (duration > 0) n = n.copy(duration = duration)
        if (duration > 0 && position / duration >= 0.90) n = n.copy(finished = true)
        snap.copy(progress = snap.progress + (id to n))
    }
    fun finish(id: String) = update { snap ->
        val p = snap.progress[id] ?: LessonProgress()
        snap.copy(progress = snap.progress + (id to p.copy(finished = true, position = 0.0, lastPlayed = System.currentTimeMillis())))
    }
    val history: List<Pair<String, LessonProgress>> get() = s.progress.entries.sortedByDescending { it.value.lastPlayed }.map { it.key to it.value }
    val finishedCount: Int get() = s.progress.values.count { it.finished }

    fun done(book: Book) = book.lessons.count { isFinished(it.id) }
    fun done(series: Series) = series.lessons.count { isFinished(it.id) }
    fun nextLesson(series: Series): Lesson? = series.lessons.firstOrNull { !isFinished(it.id) }
    fun lastPlayed(series: Series): Long? = series.lessons.mapNotNull { s.progress[it.id]?.lastPlayed }.maxOrNull()

    // 收藏
    val favorites: List<Favorite> get() = s.favorites.sortedByDescending { it.at }
    fun isFavorite(id: String) = s.favorites.any { it.lessonId == id }
    fun favorite(id: String) = s.favorites.firstOrNull { it.lessonId == id }
    fun toggleFavorite(id: String) = update { snap ->
        val now = System.currentTimeMillis()
        if (snap.favorites.any { it.lessonId == id }) snap.copy(favorites = snap.favorites.filter { it.lessonId != id }, favRemoved = snap.favRemoved + (id to now))
        else snap.copy(favorites = snap.favorites + Favorite(id, now), favRemoved = snap.favRemoved - id)
    }

    // 收藏的句子（D-26）
    /** 全部句子，新收藏的在前 */
    val marks: List<Mark> get() = s.marks.sortedByDescending { it.at }
    /** 这一课收藏的句子，按在课里的先后 */
    fun marksFor(id: String) = s.marks.filter { it.lessonId == id }.sortedWith(compareBy({ it.s }, { it.i }))
    /**
     * 长按文字版某一句：没收藏过就收藏（这一课也跟着进收藏），收藏过就取消。返回 true = 现在收藏着。
     * 认句子看「哪一段 + 原文」，不看下标。
     */
    fun toggleMark(id: String, segS: Double, i: Int, q: String): Boolean {
        val s10 = Math.round(segS * 10)
        val old = s.marks.firstOrNull { it.lessonId == id && Math.round(it.s * 10) == s10 && it.q == q }
        if (old != null) { removeMark(old); return false }
        val now = System.currentTimeMillis()
        val m = Mark(id, segS, i, q, now)
        update { snap ->
            // 旧版「整段收藏」记的 t 正好是这一段：换成按句的，旧记号拿掉
            val t = snap.favorites.firstOrNull { it.lessonId == id }?.t?.takeIf { Math.round(it * 10) != s10 }
            snap.copy(
                marks = snap.marks.filter { !(it.lessonId == id && it.key == m.key) } + m,
                markRemoved = snap.markRemoved - markId(id, m.key),
                favorites = snap.favorites.filter { it.lessonId != id } + Favorite(id, now, t),
                favRemoved = snap.favRemoved - id,
            )
        }
        return true
    }
    fun removeMark(m: Mark) = update { snap ->
        snap.copy(marks = snap.marks.filter { !(it.lessonId == m.lessonId && it.key == m.key) },
            markRemoved = snap.markRemoved + (markId(m.lessonId, m.key) to System.currentTimeMillis()))
    }

    // 笔记
    val notes: List<Note> get() = s.notes.sortedByDescending { it.created }
    fun notesFor(id: String) = s.notes.filter { it.lessonId == id }.sortedBy { it.time }
    fun addNote(lessonId: String, time: Double, text: String) {
        val t = text.trim()
        if (t.isEmpty()) return
        update { it.copy(notes = it.notes + Note(lessonId = lessonId, time = time, text = t, created = System.currentTimeMillis())) }
    }
    fun deleteNote(id: String) = update { snap -> snap.copy(notes = snap.notes.filter { it.id != id }, noteDeleted = snap.noteDeleted + (id.lowercase() to System.currentTimeMillis())) }
    /** 旧课 id（见 canonLessonId）：笔记直接改 lessonId；进度 / 收藏先拿掉，由 migrateOldLessonIds 按新 id 并回来 */
    fun dropOldLessonIds() = update { snap ->
        val isNew = { k: String -> canonLessonId(k) == k }
        snap.copy(
            progress = snap.progress.filterKeys(isNew),
            favorites = snap.favorites.filter { isNew(it.lessonId) },
            favRemoved = snap.favRemoved.filterKeys(isNew),
            notes = snap.notes.map { it.copy(lessonId = canonLessonId(it.lessonId)) },
        )
    }

    // 同步：格式与 iOS Store.exportSync 完全一致，时间一律毫秒
    fun exportSync(): JSONObject {
        val snap = s
        val progress = JSONObject()
        snap.progress.forEach { (k, p) -> progress.put(k, JSONObject().put("position", p.position).put("duration", p.duration).put("finished", p.finished).put("lastPlayed", p.lastPlayed)) }
        val favs = JSONObject()
        snap.favRemoved.forEach { (k, t) -> favs.put(k, JSONObject().put("at", t).put("removed", true)) }
        snap.favorites.forEach { f -> favs.put(f.lessonId, JSONObject().put("at", f.at).put("removed", false).also { o -> f.t?.let { o.put("t", it) } }) }
        val notes = JSONObject()
        snap.notes.forEach { notes.put(it.id.lowercase(), JSONObject().put("lessonId", it.lessonId).put("time", it.time).put("text", it.text).put("created", it.created)) }
        snap.noteDeleted.forEach { (k, t) -> notes.put(k, JSONObject().put("deleted", t)) }
        // marks: {课id: {"段起始秒×10:句下标": {at, s, i, q} 或 {at, removed:true}}}，三端同一格式（D-26）
        val marks = JSONObject()
        val ofLesson = { id: String -> marks.optJSONObject(id) ?: JSONObject().also { marks.put(id, it) } }
        snap.markRemoved.forEach { (k, t) ->
            val p = k.split("\n", limit = 2)
            if (p.size == 2) ofLesson(p[0]).put(p[1], JSONObject().put("at", t).put("removed", true))
        }
        snap.marks.forEach { m -> ofLesson(m.lessonId).put(m.key, JSONObject().put("at", m.at).put("s", m.s).put("i", m.i).put("q", m.q)) }
        return JSONObject().put("progress", progress).put("favorites", favs).put("notes", notes).put("marks", marks)
    }

    /** 并入云端：进度取最近播放的（听完不撤销），收藏取时间新的，笔记删除优先 */
    fun mergeSync(remote: JSONObject) = update { snap ->
        val progress = snap.progress.toMutableMap()
        remote.optJSONObject("progress")?.let { o -> o.keys().forEach { k ->
            val v = o.getJSONObject(k)
            val r = LessonProgress(v.optDouble("position", 0.0), v.optDouble("duration", 0.0), v.optBoolean("finished"), v.optLong("lastPlayed"))
            val l = progress[k]
            progress[k] = if (l == null) r else (if (r.lastPlayed > l.lastPlayed) r else l).copy(finished = l.finished || r.finished)
        } }
        val favorites = snap.favorites.toMutableList(); val favRemoved = snap.favRemoved.toMutableMap()
        remote.optJSONObject("favorites")?.let { o -> o.keys().forEach { k ->
            val v = o.getJSONObject(k); val at = v.optLong("at"); val removed = v.optBoolean("removed")
            val localAt = favorites.firstOrNull { it.lessonId == k }?.at ?: favRemoved[k] ?: Long.MIN_VALUE
            if (at > localAt) {
                favorites.removeAll { it.lessonId == k }
                if (removed) favRemoved[k] = at else { favorites += Favorite(k, at, if (v.has("t")) v.optDouble("t") else null); favRemoved.remove(k) }
            }
        } }
        val notes = snap.notes.toMutableList(); val noteDeleted = snap.noteDeleted.toMutableMap()
        remote.optJSONObject("notes")?.let { o -> o.keys().forEach { k ->
            val v = o.getJSONObject(k)
            if (v.has("deleted")) { noteDeleted[k] = v.optLong("deleted"); notes.removeAll { it.id.lowercase() == k } }
            else if (k !in noteDeleted && notes.none { it.id.lowercase() == k } && v.has("lessonId") && v.has("text"))
                notes += Note(k, v.getString("lessonId"), v.optDouble("time", 0.0), v.getString("text"), v.optLong("created"))
        } }
        // 收藏的句子：逐句取时间新的（收藏和取消都算一次改动）
        val marks = snap.marks.toMutableList(); val markRemoved = snap.markRemoved.toMutableMap()
        remote.optJSONObject("marks")?.let { all -> all.keys().forEach { id ->
            val o = all.optJSONObject(id) ?: return@forEach
            o.keys().forEach { key ->
                val v = o.optJSONObject(key)
                val at = v?.optLong("at") ?: 0L
                val localAt = marks.firstOrNull { it.lessonId == id && it.key == key }?.at ?: markRemoved[markId(id, key)] ?: Long.MIN_VALUE
                if (v != null && at > localAt) {
                    marks.removeAll { it.lessonId == id && it.key == key }
                    if (v.optBoolean("removed")) markRemoved[markId(id, key)] = at
                    else if (v.optString("q").isNotEmpty()) {
                        val s10 = key.substringBefore(':').toLongOrNull() ?: 0L
                        marks += Mark(id, v.optDouble("s", s10 / 10.0), v.optInt("i", key.substringAfter(':').toIntOrNull() ?: 0), v.getString("q"), at)
                        markRemoved.remove(markId(id, key))
                    }
                }
            }
        } }
        snap.copy(progress = progress, favorites = favorites, favRemoved = favRemoved, notes = notes, noteDeleted = noteDeleted, marks = marks, markRemoved = markRemoved)
    }

    /** Cloudflare D1 行级增量上传负载（对标 JoshBox SyncWorker） */
    fun buildD1Payload(since: Long): JSONObject {
        val snap = s
        val cut = if (since == 0L) 0L else since - 5_000L
        val progress = JSONArray()
        snap.progress.forEach { (k, p) ->
            if (cut == 0L || p.lastPlayed >= cut) {
                progress.put(JSONObject().put("lessonId", k).put("position", p.position).put("duration", p.duration).put("finished", p.finished).put("lastPlayed", p.lastPlayed))
            }
        }
        val favs = JSONArray()
        snap.favorites.forEach { f ->
            if (cut == 0L || f.at >= cut) {
                favs.put(JSONObject().put("lessonId", f.lessonId).put("at", f.at).put("removed", false).also { o -> f.t?.let { o.put("t", it) } })
            }
        }
        snap.favRemoved.forEach { (k, at) ->
            if (snap.favorites.none { it.lessonId == k } && (cut == 0L || at >= cut)) {
                favs.put(JSONObject().put("lessonId", k).put("at", at).put("removed", true))
            }
        }
        val marks = JSONArray()
        snap.marks.forEach { m ->
            if (cut == 0L || m.at >= cut) {
                marks.put(JSONObject().put("lessonId", m.lessonId).put("key", m.key).put("s", m.s).put("i", m.i).put("q", m.q).put("at", m.at).put("removed", false))
            }
        }
        snap.markRemoved.forEach { (k, at) ->
            if (cut == 0L || at >= cut) {
                val p = k.split("\n", limit = 2)
                if (p.size == 2) marks.put(JSONObject().put("lessonId", p[0]).put("key", p[1]).put("at", at).put("removed", true))
            }
        }
        val notes = JSONArray()
        snap.notes.forEach { n ->
            if (cut == 0L || n.created >= cut) {
                notes.put(JSONObject().put("id", n.id.lowercase()).put("lessonId", n.lessonId).put("time", n.time).put("text", n.text).put("created", n.created))
            }
        }
        snap.noteDeleted.forEach { (k, at) ->
            if (cut == 0L || at >= cut) notes.put(JSONObject().put("id", k).put("deleted", at))
        }
        return JSONObject().put("since", since).put("progress", progress).put("favorites", favs).put("marks", marks).put("notes", notes)
    }

    /** 并入 Cloudflare D1 行级增量返回 */
    fun mergeD1Sync(resp: JSONObject) = update { snap ->
        val progress = snap.progress.toMutableMap()
        resp.optJSONArray("progress")?.let { arr ->
            for (idx in 0 until arr.length()) {
                val v = arr.optJSONObject(idx) ?: continue
                val k = canonLessonId(v.optString("lessonId"))
                if (k.isEmpty()) continue
                val r = LessonProgress(v.optDouble("position", 0.0), v.optDouble("duration", 0.0), v.optBoolean("finished"), v.optLong("lastPlayed"))
                val l = progress[k]
                progress[k] = if (l == null) r else (if (r.lastPlayed >= l.lastPlayed) r else l).copy(
                    duration = maxOf(l.duration, r.duration),
                    finished = l.finished || r.finished,
                )
            }
        }
        val favorites = snap.favorites.toMutableList(); val favRemoved = snap.favRemoved.toMutableMap()
        resp.optJSONArray("favorites")?.let { arr ->
            for (idx in 0 until arr.length()) {
                val v = arr.optJSONObject(idx) ?: continue
                val k = canonLessonId(v.optString("lessonId"))
                if (k.isEmpty()) continue
                val at = v.optLong("at"); val removed = v.optBoolean("removed")
                val localAt = favorites.firstOrNull { it.lessonId == k }?.at ?: favRemoved[k] ?: Long.MIN_VALUE
                if (at > localAt) {
                    favorites.removeAll { it.lessonId == k }
                    if (removed) favRemoved[k] = at else { favorites += Favorite(k, at, if (!v.isNull("t") && v.has("t")) v.optDouble("t") else null); favRemoved.remove(k) }
                }
            }
        }
        val marks = snap.marks.toMutableList(); val markRemoved = snap.markRemoved.toMutableMap()
        resp.optJSONArray("marks")?.let { arr ->
            for (idx in 0 until arr.length()) {
                val v = arr.optJSONObject(idx) ?: continue
                val id = canonLessonId(v.optString("lessonId"))
                val key = v.optString("key")
                if (id.isEmpty() || key.isEmpty()) continue
                val at = v.optLong("at")
                val localAt = marks.firstOrNull { it.lessonId == id && it.key == key }?.at ?: markRemoved[markId(id, key)] ?: Long.MIN_VALUE
                if (at > localAt) {
                    marks.removeAll { it.lessonId == id && it.key == key }
                    if (v.optBoolean("removed")) markRemoved[markId(id, key)] = at
                    else if (v.optString("q").isNotEmpty()) {
                        val s10 = key.substringBefore(':').toLongOrNull() ?: 0L
                        marks += Mark(id, v.optDouble("s", s10 / 10.0), v.optInt("i", key.substringAfter(':').toIntOrNull() ?: 0), v.getString("q"), at)
                        markRemoved.remove(markId(id, key))
                    }
                }
            }
        }
        val notes = snap.notes.toMutableList(); val noteDeleted = snap.noteDeleted.toMutableMap()
        resp.optJSONArray("notes")?.let { arr ->
            for (idx in 0 until arr.length()) {
                val v = arr.optJSONObject(idx) ?: continue
                val k = v.optString("id").lowercase()
                if (k.isEmpty()) continue
                if (v.has("deleted") && !v.isNull("deleted")) {
                    noteDeleted[k] = v.optLong("deleted")
                    notes.removeAll { it.id.lowercase() == k }
                } else if (k !in noteDeleted && notes.none { it.id.lowercase() == k } && v.optString("lessonId").isNotEmpty() && v.optString("text").isNotEmpty()) {
                    notes += Note(k, canonLessonId(v.getString("lessonId")), v.optDouble("time", 0.0), v.getString("text"), v.optLong("created"))
                }
            }
        }
        snap.copy(progress = progress, favorites = favorites, favRemoved = favRemoved, notes = notes, noteDeleted = noteDeleted, marks = marks, markRemoved = markRemoved)
    }

    private fun load(): Snapshot = runCatching {
        val o = JSONObject(file.readText())
        val po = o.optJSONObject("progress") ?: JSONObject()
        val progress = po.keys().asSequence().associateWith { k ->
            val p = po.getJSONObject(k)
            LessonProgress(p.optDouble("position"), p.optDouble("duration"), p.optBoolean("finished"), p.optLong("lastPlayed"))
        }
        val fa = o.optJSONArray("favorites") ?: JSONArray()
        val na = o.optJSONArray("notes") ?: JSONArray()
        Snapshot(
            progress,
            (0 until fa.length()).map { fa.getJSONObject(it).let { f -> Favorite(f.getString("lessonId"), f.optLong("at"), if (f.has("t")) f.optDouble("t") else null) } },
            (0 until na.length()).map { na.getJSONObject(it).let { n -> Note(n.getString("id"), canonLessonId(n.getString("lessonId")), n.optDouble("time"), n.getString("text"), n.optLong("created")) } },
            o.optBoolean("autoNext", false),
            o.optBoolean("bigType", false),
            o.optJSONObject("favRemoved").longMap(),
            o.optJSONObject("noteDeleted").longMap(),
            (o.optJSONArray("marks") ?: JSONArray()).let { ma ->
                (0 until ma.length()).map { ma.getJSONObject(it).let { m -> Mark(m.getString("lessonId"), m.optDouble("s"), m.optInt("i"), m.getString("q"), m.optLong("at")) } }
            },
            o.optJSONObject("markRemoved").longMap(),
        )
    }.getOrDefault(Snapshot())

    private fun save() {
        val snap = s
        val o = JSONObject()
        o.put("progress", JSONObject().also { po ->
            snap.progress.forEach { (k, p) -> po.put(k, JSONObject().put("position", p.position).put("duration", p.duration).put("finished", p.finished).put("lastPlayed", p.lastPlayed)) }
        })
        o.put("favorites", JSONArray().also { a -> snap.favorites.forEach { a.put(JSONObject().put("lessonId", it.lessonId).put("at", it.at).also { o -> it.t?.let { t -> o.put("t", t) } }) } })
        o.put("notes", JSONArray().also { a -> snap.notes.forEach { a.put(JSONObject().put("id", it.id).put("lessonId", it.lessonId).put("time", it.time).put("text", it.text).put("created", it.created)) } })
        o.put("autoNext", snap.autoNext).put("bigType", snap.bigType)
        o.put("favRemoved", JSONObject(snap.favRemoved)).put("noteDeleted", JSONObject(snap.noteDeleted))
        o.put("marks", JSONArray().also { a -> snap.marks.forEach { a.put(JSONObject().put("lessonId", it.lessonId).put("s", it.s).put("i", it.i).put("q", it.q).put("at", it.at)) } })
        o.put("markRemoved", JSONObject(snap.markRemoved))
        val tmp = File(file.parentFile, "study.json.tmp")
        tmp.writeText(o.toString())
        tmp.renameTo(file)
    }
}

private fun JSONObject?.longMap(): Map<String, Long> = this?.let { o -> o.keys().asSequence().associateWith { o.optLong(it) } } ?: emptyMap()
