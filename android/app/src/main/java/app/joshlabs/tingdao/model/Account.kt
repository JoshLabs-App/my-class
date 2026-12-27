package app.joshlabs.tingdao.model

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 登录与云端同步（v2 Cloudflare Worker + D1 架构，对标 JoshBox SyncWorker）：
 * - 零第三方后端 SDK、无 anonKey、多设备独立长效会话令牌（存 account_v2）
 * - 行级 LWW 增量同步（POST /sync），绝不因整包覆盖丢失多端进度
 * - 只留邮箱登录（邮件确认链接；2026-12-01 去掉 Google；2026-12-02 发信带 link:true，邮件里不再有验证码）
 */
class Account(context: Context, private val store: Store) {
    data class Session(val token: String, val userId: String, val email: String?)

    private val prefs = context.getSharedPreferences("account_v2", Context.MODE_PRIVATE)
    private val appContext = context.applicationContext
    private fun appPrefs(name: String) = appContext.getSharedPreferences(name, Context.MODE_PRIVATE)
    private val appVersion = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull().orEmpty()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var pushJob: Job? = null

    var session by mutableStateOf(loadSession()); private set
    var syncing by mutableStateOf(false); private set
    var lastSync by mutableStateOf<Long?>(null); private set
    var error by mutableStateOf<String?>(null)

    private val deviceId: String
        get() {
            val p = appPrefs("visit")
            return p.getString("device", null) ?: java.util.UUID.randomUUID().toString().also { p.edit().putString("device", it).apply() }
        }

    init {
        store.onChange = { schedulePush() }
        scope.launch { sync() }
    }

    fun syncInBackground() { scope.launch { sync() } }

    // 登录
    /** 邮件确认登录：send-code 回来的两位配对数与等待号（JoshLabs 标准 2026-12-01） */
    var linkPick by mutableStateOf<Int?>(null); private set
    private var linkPendingId: String? = null

    suspend fun sendCode(email: String): Boolean {
        linkPick = null; linkPendingId = null
        return run {
            val resp = request("auth/send-code", JSONObject().put("email", email).put("platform", "android").put("link", true), null) as? JSONObject
            linkPendingId = resp?.optString("pendingId")?.ifEmpty { null }
            linkPick = resp?.optInt("pick", 0)?.takeIf { it > 0 }
        }
    }

    enum class LinkPoll { SignedIn, Pending, Expired }

    /** 原窗口每 2 秒问一次：邮件里点对数字后换到会话 */
    suspend fun pollEmailLink(): LinkPoll {
        val pid = linkPendingId ?: return LinkPoll.Expired
        return try {
            signedIn(request("auth/verify-code", JSONObject()
                .put("pendingId", pid).put("deviceId", deviceId).put("platform", "android"), null))
            linkPick = null; linkPendingId = null
            LinkPoll.SignedIn
        } catch (e: CancellationException) {
            throw e
        } catch (e: HttpFailure) {
            if (e.status == 401) { linkPick = null; linkPendingId = null; LinkPoll.Expired } else LinkPoll.Pending
        } catch (e: Exception) {
            LinkPoll.Pending
        }
    }

    suspend fun verify(email: String, code: String) = run {
        signedIn(request("auth/verify-code", JSONObject()
            .put("email", email).put("code", code)
            .put("deviceId", deviceId).put("platform", "android"), null))
    }

    fun signOut() {
        nickFor = null
        val token = session?.token
        saveSession(null); lastSync = null; myLikes = emptySet(); adminStats = null; clearFeedback()
        if (token != null) scope.launch { runCatching { request("auth/logout", JSONObject(), token) } }
    }

    /** 删除「听到」云端数据并登出；本机学习记录保留 */
    suspend fun deleteAccount(): Boolean {
        val ok = run { authed("account", method = "DELETE") }
        if (ok) { saveSession(null); lastSync = null; myLikes = emptySet(); adminStats = null; clearFeedback() }
        return ok
    }

    // 行级增量同步
    suspend fun sync() {
        val uid = session?.userId ?: return
        if (syncing) return
        syncing = true
        pushJob?.cancel()
        try {
            val since = prefs.getLong(KEY_CURSOR, 0L)
            val resp = authed("sync", body = store.buildD1Payload(since)) as? JSONObject ?: return
            store.mergeD1Sync(resp)
            resp.optJSONArray("likes")?.let { arr ->
                myLikes = (0 until arr.length()).mapNotNull { arr.optString(it).takeIf(String::isNotEmpty) }.toSet()
            }
            val serverNick = if (resp.isNull("nick")) null else resp.optString("nick").ifEmpty { null }
            if (serverNick != null) applyNick(serverNick)
            val serverTime = resp.optLong("serverTime", 0L)
            if (serverTime > 0L) prefs.edit().putLong(KEY_CURSOR, serverTime).apply()
            lastSync = System.currentTimeMillis()
            if (nickFor != uid) {
                nickFor = uid
                runCatching { ensureNick(serverNick, isNew = false) }
            }
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = message(e)
        } finally {
            syncing = false
        }
    }

    private fun schedulePush() {
        if (session == null) return
        pushJob?.cancel()
        pushJob = scope.launch {
            delay(3500)
            sync()
        }
    }

    // 点赞 / 热度 / 主题
    var myLikes by mutableStateOf<Set<String>>(emptySet()); private set
    private val likeCounts = mutableStateMapOf<String, Int>()
    var topLikes by mutableStateOf<List<Pair<String, Int>>>(emptyList()); private set
    private var topLoadedAt = 0L
    private val countAsked = mutableSetOf<String>()

    fun likeCount(id: String) = likeCounts[id] ?: 0

    private val topicClicks = mutableStateMapOf<String, Int>()
    private var topicLoadedAt = 0L

    fun loadTopicClicks() {
        if (System.currentTimeMillis() - topicLoadedAt < 600_000) return
        topicLoadedAt = System.currentTimeMillis()
        scope.launch {
            val o = runCatching { request("topics", null, null, method = "GET") as? JSONObject }.getOrNull() ?: return@launch
            val rows = o.optJSONArray("rows") ?: return@launch
            for (i in 0 until rows.length()) rows.getJSONObject(i).let { topicClicks[it.getString("word")] = it.getInt("clicks") }
        }
    }

    fun sortTopics(list: List<Pair<String, Int>>) = list.sortedByDescending { topicClicks[it.first] ?: 0 }

    private val lessonStats = mutableStateMapOf<String, Pair<Int, Int>>()
    private val statsAt = mutableMapOf<String, Long>()

    fun loadLessonStats(ids: List<String>) {
        val now = System.currentTimeMillis()
        val need = ids.filter { now - (statsAt[it] ?: 0L) > 600_000 }.take(100)
        if (need.isEmpty()) return
        need.forEach { statsAt[it] = now }
        scope.launch {
            val o = runCatching { request("stats/lessons", JSONObject().put("ids", JSONArray(need)), null) as? JSONObject }.getOrNull() ?: return@launch
            val rows = o.optJSONArray("rows") ?: return@launch
            for (i in 0 until rows.length()) rows.getJSONObject(i).let {
                val id = it.getString("lesson_id")
                val l = it.optInt("likes")
                val f = it.optInt("favs")
                lessonStats[id] = l to f
                likeCounts[id] = l
            }
        }
    }
    fun statsScore(id: String) = lessonStats[id]?.let { it.first + it.second } ?: 0
    fun statsLabel(id: String): String? {
        val (l, f) = lessonStats[id] ?: return null
        return listOfNotNull(if (l > 0) "$l 赞" else null, if (f > 0) "$f 收藏" else null).joinToString(" · ").ifEmpty { null }
    }

    private val hot = mutableStateMapOf<String, Pair<Int, Int>>()
    private var hotAt = 0L
    fun loadHot() {
        if (System.currentTimeMillis() - hotAt < 600_000) return
        hotAt = System.currentTimeMillis()
        scope.launch {
            val o = runCatching { request("stats/hot?days=30", null, null, method = "GET") as? JSONObject }.getOrNull() ?: run { hotAt = 0L; return@launch }
            val rows = o.optJSONArray("rows") ?: return@launch
            for (i in 0 until rows.length()) rows.getJSONObject(i).let { hot[it.getString("lesson_id")] = it.optInt("plays") to (it.optInt("likes") + it.optInt("favs")) }
        }
    }
    fun hotOf(book: Book): Pair<Int, Int> {
        var plays = 0; var liked = 0
        for (l in book.lessons) hot[l.id]?.let { plays += it.first; liked += it.second }
        return plays to liked
    }
    fun hotScore(book: Book): Int = hotOf(book).let { it.first + 3 * it.second }

    fun hitPlay(id: String) {
        val day = java.time.LocalDate.now().toString()
        val p = appPrefs("play_counted")
        if (p.getString(id, null) == day) return
        if (p.getString("_day", null) != day) p.edit().clear().putString("_day", day).apply()
        p.edit().putString(id, day).apply()
        scope.launch { runCatching { request("play", JSONObject().put("lessonId", id), null) } }
    }

    // ---------- 公开名字 ----------
    private val profile = appContext.getSharedPreferences("tingdao-profile", Context.MODE_PRIVATE)
    var nick by mutableStateOf(profile.getString("displayName", "").orEmpty()); private set
    var askName by mutableStateOf(false)
    private var nickFor: String? = null

    private fun applyNick(n: String) { nick = n; profile.edit().putString("displayName", n).apply() }

    private suspend fun ensureNick(serverNick: String?, isNew: Boolean) {
        if (!serverNick.isNullOrEmpty()) return applyNick(serverNick)
        val own = nick.trim()
        val keep = own.isNotEmpty() && own != session?.email.orEmpty().substringBefore('@')
        val auto = if (keep) own else pickNames(1).firstOrNull() ?: return
        if (!setNick(auto)) return
        if (isNew && !keep) askName = true
        else if (!keep) android.widget.Toast.makeText(appContext, "给你起了个名字「$auto」，可在「我的」改", android.widget.Toast.LENGTH_LONG).show()
    }

    suspend fun setNick(n: String): Boolean {
        val v = n.trim().take(16)
        if (v.isEmpty()) return false
        return runCatching { authed("nick", body = JSONObject().put("nick", v)) }.isSuccess.also { if (it) applyNick(v) }
    }

    suspend fun pickNames(n: Int, avoid: Collection<String> = emptyList()): List<String> {
        val c = Nickname.candidates(appContext, n, avoid)
        val taken = runCatching {
            val o = request("nick/check", JSONObject().put("names", JSONArray(c)), null) as? JSONObject
            val arr = o?.optJSONArray("taken")
            (0 until (arr?.length() ?: 0)).map { arr!!.getString(it).lowercase() }.toSet()
        }.getOrDefault(emptySet())
        return (c.filter { it.lowercase() !in taken } + c.filter { it.lowercase() in taken }).take(n)
    }

    // ---------- 首页「听友动态」----------
    data class ActivityEvent(val kind: String, val lessonId: String?, val s: Double?, val q: String?, val who: String?, val at: Long)
    var activity by mutableStateOf<List<ActivityEvent>>(emptyList()); private set
    private var activityAt = 0L
    fun loadActivity() {
        if (System.currentTimeMillis() - activityAt < 120_000) return
        activityAt = System.currentTimeMillis()
        scope.launch {
            val o = runCatching { request("activity?limit=40", null, null, method = "GET") as? JSONObject }.getOrNull() ?: run { activityAt = 0L; return@launch }
            val rows = o.optJSONArray("events") ?: return@launch
            val cutoff = System.currentTimeMillis() - 7L * 86_400_000L
            activity = (0 until rows.length()).mapNotNull { i ->
                val r = rows.getJSONObject(i)
                val kind = r.optString("kind")
                if (kind == "week" || kind.isEmpty()) return@mapNotNull null
                val at = r.optLong("at", 0L)
                if (at < cutoff) return@mapNotNull null
                ActivityEvent(kind, r.optString("lesson_id").ifEmpty { null }, if (r.isNull("s")) null else r.optDouble("s"),
                    r.optString("q").takeIf { !r.isNull("q") && it.isNotEmpty() }, r.optString("who").takeIf { !r.isNull("who") && it.isNotEmpty() }, at)
            }
        }
    }

    // ---------- 管理员数据条 ----------
    data class AdminStats(val visitorsToday: Int, val visitors7d: Int, val playsToday: Int, val plays7d: Int, val playsTotal: Int,
                          val usersTotal: Int, val usersNew7d: Int, val usersActive7d: Int, val reportsOpen: Int, val edits7d: Int)
    var adminStats by mutableStateOf<AdminStats?>(null); private set
    private var adminAt = 0L
    fun loadAdminStats() {
        if (!isAdmin) { adminStats = null; return }
        if (System.currentTimeMillis() - adminAt < 120_000) return
        adminAt = System.currentTimeMillis()
        scope.launch {
            val resp = runCatching { authed("admin/stats", method = "GET") as? JSONObject }.getOrNull() ?: return@launch
            val o = resp.optJSONObject("stats") ?: return@launch
            adminStats = AdminStats(o.optInt("visitors_today"), o.optInt("visitors_7d"), o.optInt("plays_today"), o.optInt("plays_7d"),
                o.optInt("plays_total"), o.optInt("users_total"), o.optInt("users_new_7d"), o.optInt("users_active_7d"),
                o.optInt("reports_open"), o.optInt("edits_7d"))
        }
    }

    fun countVisit() {
        val day = java.time.LocalDate.now().toString()
        val p = appPrefs("visit")
        if (p.getString("day", null) == day) return
        scope.launch {
            runCatching { request("visit", JSONObject().put("device", deviceId).put("platform", "android"), null) }
                .onSuccess { p.edit().putString("day", day).apply() }
        }
    }

    fun hitTopic(w: String) {
        val day = java.time.LocalDate.now().toString()
        val key = "topicClicked:$w"
        if (prefs.getString(key, null) == day) return
        prefs.edit().putString(key, day).apply()
        scope.launch { runCatching { request("topics/click", JSONObject().put("word", w), null) } }
    }

    fun loadTopLikes() {
        if (System.currentTimeMillis() - topLoadedAt < 600_000) return
        topLoadedAt = System.currentTimeMillis()
        scope.launch {
            val o = runCatching { request("stats/top-likes?limit=10&days=7", null, null, method = "GET") as? JSONObject }.getOrNull() ?: return@launch
            val rows = o.optJSONArray("rows") ?: return@launch
            topLikes = (0 until rows.length()).map { i -> rows.getJSONObject(i).let { it.getString("lesson_id") to it.getInt("likes") } }
            topLikes.forEach { (id, n) -> likeCounts[id] = n }
        }
    }

    fun ensureLikeCount(id: String) {
        if (!countAsked.add(id)) return
        scope.launch {
            val o = runCatching { request("stats/lessons", JSONObject().put("ids", JSONArray().put(id)), null) as? JSONObject }.getOrNull() ?: return@launch
            val rows = o.optJSONArray("rows") ?: return@launch
            likeCounts[id] = rows.optJSONObject(0)?.optInt("likes") ?: 0
        }
    }

    fun toggleLike(id: String): Boolean {
        if (session == null) return false
        val on = id !in myLikes
        applyLike(id, on)
        topLoadedAt = 0
        scope.launch {
            try {
                val resp = authed("like", body = JSONObject().put("lessonId", id).put("on", on)) as? JSONObject
                if (resp != null && resp.has("likes")) likeCounts[id] = resp.optInt("likes")
            } catch (e: Exception) { applyLike(id, !on); error = "点赞没成功，稍后再试" }
        }
        return true
    }

    private fun clearFeedback() { myFeedback.clear(); feedbackSummary = emptyList() }

    private fun applyLike(id: String, on: Boolean) {
        myLikes = if (on) myLikes + id else myLikes - id
        likeCounts[id] = maxOf(0, likeCount(id) + if (on) 1 else -1)
    }

    // ---------- 反馈与文字版修订 ----------

    data class Feedback(
        val id: Int,
        val lessonId: String,
        val kind: Kind,
        val status: Status,
        val app: String?,
        val email: String?,
        val body: String,
        val createdAt: String,
    ) {
        enum class Kind(val label: String) {
            audio("音频有问题"), text("文字有错"), suggest("内容建议"), other("其它"),
            tscript("转写文字纠错"),
            repeat("重复"), split("断句"), translate("翻译错"), misread("念错");

            companion object {
                val manual = listOf(audio, text, suggest, other)
                val spot = listOf(repeat, split, translate, misread, other)
            }
        }

        enum class Status(val label: String) {
            new("待看"), doing("处理中"), done("已处理"), wontfix("不改");
            val isOpen get() = this == new || this == doing
        }

        val fix: TranscriptFix? get() {
            if (kind != Kind.tscript) return null
            return runCatching {
                val o = JSONObject(body)
                TranscriptFix(o.optString("key"), o.optDouble("s", 0.0),
                    o.optString("was"), o.optString("should").ifEmpty { return null })
            }.getOrNull()
        }
    }

    data class TranscriptFix(val key: String, val s: Double, val was: String, val should: String)
    data class FeedbackGroup(val lessonId: String, val total: Int, val open: Int)

    val myFeedback = mutableStateMapOf<String, List<Feedback>>()
    var feedbackSummary by mutableStateOf<List<FeedbackGroup>>(emptyList()); private set

    val isAdmin get() = (session?.email ?: "").lowercase() in ADMIN_EMAILS

    suspend fun submitFeedback(lessonId: String, kind: Feedback.Kind, body: String): Boolean {
        if (session == null) return false
        val text = body.trim()
        if (text.isEmpty()) return false
        error = null
        return try {
            authed("feedback", body = JSONObject()
                .put("lessonId", lessonId).put("kind", kind.name).put("note", text.take(500))
                .put("platform", "android").put("version", appVersion))
            loadMyFeedback(lessonId)
            true
        } catch (e: Exception) {
            val m = (e as? HttpFailure)?.text
            error = if (m != null && m.contains("每天最多")) m else "提交没成功，稍后再试"
            false
        }
    }

    suspend fun submitSpotReport(lessonId: String, kind: Feedback.Kind, note: String, at: Double,
                                 tkey: String?, segS: Double?, quote: String?): String? {
        val row = JSONObject().put("lessonId", lessonId).put("kind", kind.name).put("note", note.trim().take(500))
            .put("at", Math.round(at * 10) / 10.0).put("tkey", tkey ?: JSONObject.NULL)
            .put("segS", segS?.let { Math.round(it * 10) / 10.0 } ?: JSONObject.NULL)
            .put("quote", quote?.take(2000) ?: JSONObject.NULL)
            .put("platform", "android").put("version", appVersion)
        return try {
            request("feedback", row, session?.token)
            null
        } catch (e: Exception) {
            val m = (e as? HttpFailure)?.text
            if (m != null && (m.contains("很多了") || m.contains("每天最多"))) m else "没交上，稍后再试"
        }
    }

    data class TranscriptEdit(
        val id: Int, val lessonId: String, val s: Double, val was: String, val body: String,
        val version: Int, val by: String, val email: String? = null, val app: String? = null,
        val createdAt: String = "", val reverted: Boolean = false,
    )

    suspend fun transcriptEdits(lessonId: String): List<TranscriptEdit> {
        val o = runCatching {
            request("transcript-edits?lessonId=${esc(lessonId)}", null, null, method = "GET") as? JSONObject
        }.getOrNull() ?: return emptyList()
        val rows = o.optJSONArray("edits") ?: return emptyList()
        val latest = LinkedHashMap<Long, TranscriptEdit>()
        parseEdits(rows, lessonId).forEach { latest[Math.round(it.s * 10)] = it }
        return latest.values.toList()
    }

    suspend fun submitTranscriptEdit(lessonId: String, key: String, s: Double, was: String, body: String, name: String): Boolean {
        if (session == null) return false
        val fixed = body.trim()
        if (fixed.isEmpty() || fixed == was) return false
        error = null
        return try {
            authed("transcript-edits", body = JSONObject()
                .put("lessonId", lessonId).put("tkey", key).put("s", Math.round(s * 10) / 10.0)
                .put("was", was.take(2000)).put("body", fixed.take(2000))
                .put("name", name.trim()).put("platform", "android"))
            true
        } catch (e: Exception) {
            val m = (e as? HttpFailure)?.text
            error = if (m != null && m.contains("每天最多")) m else "提交没成功，稍后再试"
            false
        }
    }

    suspend fun recentTranscriptEdits(): List<TranscriptEdit> {
        if (!isAdmin) return emptyList()
        val o = runCatching { authed("admin/transcript-edits", method = "GET") as? JSONObject }.getOrNull() ?: return emptyList()
        return parseEdits(o.optJSONArray("edits") ?: return emptyList(), "")
    }

    suspend fun revertTranscriptEdit(id: Int): Boolean {
        if (!isAdmin) return false
        return try { authed("admin/transcript-edits/revert", body = JSONObject().put("id", id)); true }
        catch (e: Exception) { error = "没改回来，稍后再试"; false }
    }

    private fun formatEpoch(o: JSONObject, key: String, dateOnly: Boolean): String {
        val ms = o.optLong(key, 0L)
        if (ms > 0L) {
            val fmt = SimpleDateFormat(if (dateOnly) "yyyy-MM-dd" else "yyyy-MM-dd HH:mm", Locale.US)
            return fmt.format(Date(ms))
        }
        val s = o.optString(key)
        return if (dateOnly) s.take(10) else s.take(16).replace("T", " ")
    }

    private fun parseEdits(rows: JSONArray, fallbackLessonId: String): List<TranscriptEdit> = (0 until rows.length()).mapNotNull { i ->
        val o = rows.optJSONObject(i) ?: return@mapNotNull null
        val body = o.optString("body").ifEmpty { return@mapNotNull null }
        TranscriptEdit(
            id = o.optInt("id"), lessonId = o.optString("lesson_id").ifEmpty { fallbackLessonId }, s = o.optDouble("s", 0.0),
            was = o.optString("was"), body = body, version = o.optInt("version", 1),
            by = o.optString("editor_name").ifEmpty { "听友" },
            email = if (o.isNull("email")) null else o.optString("email").ifEmpty { null },
            app = if (o.isNull("app")) null else o.optString("app").ifEmpty { null },
            createdAt = formatEpoch(o, "created_at", dateOnly = false),
            reverted = o.has("reverted_at") && !o.isNull("reverted_at"),
        )
    }

    suspend fun loadMyFeedback(lessonId: String) {
        if (session == null) return
        val o = runCatching { authed("feedback?lessonId=${esc(lessonId)}", method = "GET") as? JSONObject }.getOrNull() ?: return
        myFeedback[lessonId] = parseFeedback(o.optJSONArray("rows") ?: return)
    }

    suspend fun loadFeedbackSummary() {
        if (!isAdmin) return
        val o = runCatching { authed("admin/feedback-summary?onlyOpen=1", method = "GET") as? JSONObject }.getOrNull() ?: return
        val rows = o.optJSONArray("rows") ?: return
        feedbackSummary = (0 until rows.length()).mapNotNull { i ->
            val r = rows.optJSONObject(i) ?: return@mapNotNull null
            val id = r.optString("lesson_id").ifEmpty { return@mapNotNull null }
            FeedbackGroup(id, r.optInt("total"), r.optInt("open_count"))
        }
    }

    suspend fun loadFeedback(lessonId: String): List<Feedback> {
        if (!isAdmin) return emptyList()
        val o = runCatching { authed("feedback?lessonId=${esc(lessonId)}&all=1", method = "GET") as? JSONObject }.getOrNull() ?: return emptyList()
        return parseFeedback(o.optJSONArray("rows") ?: return emptyList())
    }

    suspend fun setFeedbackStatus(id: Int, status: Feedback.Status): Boolean {
        if (!isAdmin) return false
        return try {
            authed("admin/feedback-status", body = JSONObject().put("id", id).put("status", status.name))
            loadFeedbackSummary()
            true
        } catch (e: Exception) { error = "改状态没成功，稍后再试"; false }
    }

    private fun parseFeedback(rows: JSONArray): List<Feedback> = (0 until rows.length()).mapNotNull { i ->
        val o = rows.optJSONObject(i) ?: return@mapNotNull null
        val kind = Feedback.Kind.entries.firstOrNull { it.name == o.optString("kind") } ?: return@mapNotNull null
        val lesson = o.optString("lesson_id").ifEmpty { return@mapNotNull null }
        val body = o.optString("body")
        Feedback(
            id = o.optInt("id"),
            lessonId = lesson,
            kind = kind,
            status = Feedback.Status.entries.firstOrNull { it.name == o.optString("status") } ?: Feedback.Status.new,
            app = if (o.isNull("app")) null else o.optString("app").ifEmpty { null },
            email = if (o.isNull("email")) null else o.optString("email").ifEmpty { null },
            body = body,
            createdAt = formatEpoch(o, "created_at", dateOnly = true),
        )
    }

    private fun esc(s: String) = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    // 内部请求封装
    private suspend fun signedIn(json: Any?) {
        val o = json as? JSONObject ?: throw Failure("登录失败")
        val token = o.optString("token").ifEmpty { throw Failure("登录失败") }
        val user = o.optJSONObject("user") ?: throw Failure("登录失败")
        val uid = user.getString("id")
        val email = if (user.isNull("email")) null else user.optString("email").ifEmpty { null }
        val serverNick = if (user.isNull("nick")) null else user.optString("nick").ifEmpty { null }
        val isNew = o.optBoolean("isNewUser", false)
        prefs.edit().putLong(KEY_CURSOR, 0L).apply()
        saveSession(Session(token, uid, email))
        if (serverNick != null) applyNick(serverNick)
        nickFor = uid
        sync()
        runCatching { ensureNick(serverNick, isNew = isNew) }
    }

    private suspend fun run(work: suspend () -> Unit): Boolean {
        error = null
        return try { work(); true } catch (e: Exception) { error = message(e); false }
    }

    private suspend fun authed(path: String, method: String = "POST", body: JSONObject? = null): Any? {
        val s = session ?: throw Failure("未登录")
        return try {
            request(path, body, s.token, method)
        } catch (e: HttpFailure) {
            if (e.status == 401) { saveSession(null); throw Failure("登录已失效，请重新登录") }
            throw e
        }
    }

    private suspend fun request(path: String, body: JSONObject?, token: String?, method: String = "POST"): Any? = withContext(Dispatchers.IO) {
        val clean = path.trimStart('/')
        val c = URL("$SYNC_BASE_URL/$clean").openConnection() as HttpURLConnection
        c.requestMethod = method
        c.connectTimeout = 15000; c.readTimeout = 20000
        if (!token.isNullOrEmpty()) c.setRequestProperty("Authorization", "Bearer $token")
        if (body != null && method != "GET") {
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toString().toByteArray()) }
        }
        val status = c.responseCode
        val text = (if (status in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() }.orEmpty()
        c.disconnect()
        val json: Any? = text.trim().let { t -> when { t.startsWith("{") -> JSONObject(t); t.startsWith("[") -> JSONArray(t); else -> null } }
        if (status !in 200..299) {
            val o = json as? JSONObject
            throw HttpFailure(status, o?.optString("error")?.ifEmpty { null } ?: o?.optString("message").orEmpty())
        }
        json
    }

    private fun message(e: Exception) = when (e) {
        is Failure -> e.message ?: ""
        is HttpFailure -> when {
            e.text.isNotEmpty() -> e.text
            e.status == 429 -> "请求太频繁，稍等一分钟再试"
            else -> "服务器错误（${e.status}）"
        }
        else -> "网络连接失败"
    }

    private fun saveSession(s: Session?) {
        session = s
        prefs.edit().apply {
            if (s == null) clear()
            else putString("token", s.token).putString("uid", s.userId).putString("email", s.email)
        }.apply()
    }

    private fun loadSession(): Session? {
        val uid = prefs.getString("uid", null) ?: return null
        val token = prefs.getString("token", null) ?: return null
        return Session(token, uid, prefs.getString("email", null))
    }

    class Failure(msg: String) : Exception(msg)
    class HttpFailure(val status: Int, val text: String) : Exception("HTTP $status $text")

    companion object {
        private const val KEY_CURSOR = "sync_cursor"
        val SYNC_BASE_URL: String get() = Endpoints.sync.trimEnd('/')
        val ADMIN_EMAILS = setOf("hello@askbible.me")
    }
}
