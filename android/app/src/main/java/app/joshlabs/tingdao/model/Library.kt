package app.joshlabs.tingdao.model

import android.content.Context
import android.icu.text.Transliterator
import android.os.Build
import org.json.JSONObject
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** 对应 ios/Tingdao/Model/Library.swift，逻辑保持一致 */
private val AUDIO_EXTS = listOf(".mp3", ".m4a", ".aac", ".wav", ".ogg")

fun audioStem(url: String?): String {
    if (url.isNullOrEmpty()) return ""
    val path = url.substringBefore('?').substringBefore('#')
    val file = path.substringAfterLast('/')
    // 用 Uri.decode 而不是 URLDecoder：后者会把 '+' 解成空格，和网页的 decodeURIComponent
    // 及 iOS 的 removingPercentEncoding 不一致，文件名里带 '+' 时三端 id 会对不上。
    val name = runCatching { android.net.Uri.decode(file) }.getOrDefault(file) ?: file
    val ext = AUDIO_EXTS.firstOrNull { name.endsWith(it, ignoreCase = true) }
    return if (ext != null) name.dropLast(ext.length) else name
}

/**
 * 2026-09-15 前的旧课 id =「完整 audioUrl + lesson + date + teacher」，那天改公式时没换算，
 * 云端和本地留着的笔记 / 收藏 / 进度都对不上课（笔记显示「已下架的课」）。把网址部分换成 audioStem。
 * 和网页 app.js 的 canonLessonId 同一规则；寇牧师的 .mp4 不去扩展名，和 audioStem 一致。
 */
private val OLD_LESSON_ID = Regex("""^(?:https?://|audio/)[^?#]*?\.(?:mp3|m4a|mp4|aac|wav|ogg)(?:#TRPLINKPROCESSED)?""", RegexOption.IGNORE_CASE)

fun canonLessonId(id: String): String {
    val m = OLD_LESSON_ID.find(id) ?: return id
    return audioStem(m.value) + id.substring(m.value.length)
}

/**
 * 同步格式（Store.exportSync + "learning"）拆开：[0] 是已经是新 id 的（笔记的 lessonId 顺手换掉），
 * 后面每层是旧 id 换成新 id 的。调用方按顺序逐层 mergeSync——新旧 id 撞同一课时交给各自的合并规则
 * （进度取最近、收藏取新、听过区间取并集）；两个旧 id 换出同一个新 id 就分到不同层。同 app.js splitOldLessonIds。
 */
fun splitOldLessonIds(state: JSONObject): List<JSONObject> {
    val fresh = JSONObject(state.toString())
    val layers = mutableListOf<JSONObject>()
    fun sub(o: JSONObject, path: List<String>): JSONObject = path.fold(o) { a, key -> a.optJSONObject(key) ?: JSONObject().also { a.put(key, it) } }
    for (path in listOf(listOf("progress"), listOf("favorites"))) {
        val src = path.fold<String, JSONObject?>(fresh) { a, key -> a?.optJSONObject(key) } ?: continue
        src.keys().asSequence().toList().forEach { k ->
            val c = canonLessonId(k)
            if (c == k) return@forEach
            val v = src.remove(k)
            val layer = layers.firstOrNull { !sub(it, path).has(c) } ?: JSONObject().also { layers += it }
            sub(layer, path).put(c, v)
        }
    }
    fresh.optJSONObject("notes")?.let { n ->
        n.keys().forEach { k -> n.optJSONObject(k)?.let { v -> if (v.has("lessonId")) v.put("lessonId", canonLessonId(v.getString("lessonId"))) } }
    }
    return listOf(fresh) + layers
}

/** 本地存的旧 id：先把旧条目从本地拿掉，再按新 id 并回来（启动时跑一次，没有旧 id 就什么都不做） */
fun migrateOldLessonIds(store: Store) {
    val parts = splitOldLessonIds(store.exportSync())
    if (parts.size == 1) return
    store.dropOldLessonIds()
    parts.drop(1).forEach { p -> store.mergeSync(p) }
}

/** 同网页 / iOS canonicalSpeaker：合并同一讲员的多种署名（如麦克阿瑟中文/官方中文/英文） */
private val MACARTHUR_ALIASES = setOf("麦克阿瑟", "约翰·麦克阿瑟", "麦克阿瑟（官方中文）", "麦克阿瑟英文")
fun canonicalSpeaker(n: String): String = if (n in MACARTHUR_ALIASES) "麦克阿瑟" else n

data class Lesson(
    val lesson: String,
    val date: String?,
    val teacher: String?,
    /** 数据里是相对路径（`audio/xxx.m4a`），加载时由 Endpoints 拼成完整地址；外站直链原样。见 Endpoints.kt */
    val audioUrl: String?,
    val fileUrl: String?,
    val videoUrl: String?,
    val displayLabel: String?,
    /** 教会官网原音频（audioUrl 是 R2 降噪版），播放页「切换线路」对比用 */
    val originalAudioUrl: String? = null,
    /** 所属讲员 id（kou / gaolu），数据里在书上 */
    val speaker: String? = null,
    /** 经文章节（scripts/build-chapters.py 写进数据），书卷页「按章」tab 用 */
    val refs: List<ScriptureRef> = emptyList(),
    /** 讲道正文起点（秒）：跳过开场祷告等片头。0 表示从头播 */
    val startSec: Double = 0.0,
    /** 讲员显示名，数据里在书上（`speakerName`）；新讲员靠它，不用发版 */
    val speakerLabel: String? = null,
    /** 同一课的其它音频版本（Hope：英文原声 / 中英交替，D-7）；默认版名字 audioLabel、时长 audioDur（秒） */
    val audioLabel: String = "中文",
    val audioDur: Double = 0.0,
    val audioAlts: List<AudioAlt> = emptyList(),
    /** 横版大封面（和 YouTube 同款，「听到」风格模板），media 域相对路径如 covers/xxx.jpg；有就在播放页代替文字封面 */
    val cover: String? = null,
    /** 听道笔记的编号（D-44，笔记卷里的课才有） */
    val noteId: String? = null,
) {
    /** 优先用数据带的显示名；老数据按 speaker 键查表，缺省算高路（同网页版 / iOS），并做讲员名归并 */
    val speakerName: String get() = canonicalSpeaker(speakerLabel ?: when (speaker) { "kou" -> "寇绍涵"; "macarthur" -> "麦克阿瑟"; "gty-en" -> "麦克阿瑟英文"; "hope" -> "罗比"; else -> "高路" })
    // 课程 id 用音频的「文件名去扩展名」，不用完整 audioUrl：换托管或换格式时 id 不变，
    // 云端的点赞 / 收藏 / 进度 / 笔记才不会整批失效。三端算法一致，见 docs/DECISIONS.md。
    val id: String = audioStem(audioUrl) + lesson + (date ?: "") + (teacher ?: "")
    val label: String get() = displayLabel ?: lesson
    val day: String? get() = if (date.isNullOrEmpty()) null else date
    /** 「高路 牧師」「高路牧师」统一成「高路牧师」 */
    val teacherName: String = (teacher ?: "").replace(" ", "").replace("牧師", "牧师").ifEmpty { "未署名" }
    /** 「第3课」→「第 3 课」 */
    val title: String = label.replace(Regex("^第(\\d+)课$"), "第 $1 课")
    val hasPDF: Boolean get() = !fileUrl.isNullOrEmpty()
    /** 2022–2024 及部分 2025 主日讲道网站只有聚会程序单（Bulletin），没有讲章 */
    val isBulletin: Boolean get() = (fileUrl ?: "").contains("bulletin", ignoreCase = true)
    val pdfLabel: String get() = if (isBulletin) "聚会程序单" else "讲章"
    val hasVideo: Boolean get() = !videoUrl.isNullOrEmpty()
    /** 分享 / 复制用的网页讲道链接（同网页版 lessonShareUrl）：有数字编号用 `<站点>/12/3`（D-123），
     *  没有退回 `<站点>/?l=<key>`。key = id 的 FNV-1a（按 UTF-16 码元，同 app.js hashKey）转 36 进制，三端必须一致 */
    val shareUrl: String get() = hashKey(id).let { ShortIds.lesson(it) ?: (Endpoints.data + "?l=" + it) }
}

/** FNV-1a（按 UTF-16 码元）转 36 进制，同 app.js hashKey——分享链接里的短码，三端必须一致 */
fun hashKey(s: String): String {
    var h = 0x811c9dc5.toInt()
    for (c in s) h = (h xor c.code) * 16777619
    return (h.toLong() and 0xffffffffL).toString(36)
}

/** 一条经文引用：约翰福音 8-10 章。跨章的课会同时挂在 8/9/10 章下（同网页版 / iOS） */
data class ScriptureRef(val book: String, val start: Int, val end: Int, val verse: String = "")

/** 某一章下的一条课：ref 为 null = 概论（本卷里没抓到章号的课）；from = 这课原本属于哪一卷（主日会跨卷） */
data class ChapterItem(val lesson: Lesson, val ref: ScriptureRef?, val from: Book)

data class Book(
    val title: String,
    val slug: String,
    val category: String,
    val lessonCount: Int,
    val latestDate: String?,
    val earliestDate: String?,
    val lessons: List<Lesson>,
) {
    /** 「诗篇 – 橡城华人希望教会」→「诗篇」 */
    val name: String = title.split(" – ").first().replace(" ", "")
    /** 分享 / 复制用的网页链接（同网页版 bookShareUrl）：有数字编号用 `<站点>/12`（D-123），没有退回 `<站点>/?b=<key>`（D-56）。
     *  key = 「分类|卷名」的 hashKey（合卷就按这个合，三端一致） */
    val shareUrl: String get() = hashKey("$category|$name").let { ShortIds.book(it) ?: (Endpoints.data + "?b=" + it) }
    /// 年份卷（2026 这类专题）返回完整四位，封面拆成「20 / 26」两行；其余取首字。
    /// 两端一致，iOS 见 Book.initial。
    val initial: String get() =
        if (name.length >= 4 && name.take(4).all { it.isDigit() }) name.take(4) else name.take(1)
    /** 最近三周有新课 → 更新中 */
    val isUpdating: Boolean
        get() = runCatching { ChronoUnit.DAYS.between(LocalDate.parse(latestDate), LocalDate.now()) < 21 }.getOrDefault(false)
}

/** 系列 = 某讲员讲某卷书的一轮（V1 按讲员分组） */
data class Series(val book: Book, val teacher: String, val lessons: List<Lesson>, val flat: Boolean = false) {
    val id: String get() = book.slug + "|" + teacher
    val shortTeacher: String get() = teacher.replace("牧师", "")
}

data class LessonRef(val book: Book, val series: Series, val lesson: Lesson)

private val EP = Regex("第\\s*(\\d+)\\s*场")
/** 「凡火：特会开幕信息 · 第1场」→ 1；没有场次返回 null（同网页 epOf） */
fun epOf(l: Lesson): Int? = EP.find(l.label)?.groupValues?.get(1)?.toIntOrNull()

/** 专辑的封面 / 介绍 / 排列顺序（D-31，public/data/albums.json）；name = 书卷名 */
/** added = 上架日期（yyyy-MM-dd，可空），首页「新上架」按它排（D-32） */
data class AlbumMeta(val name: String, val cover: String?, val desc: String?, val rank: Int, val added: String? = null)

/** 讲员页（D-11）：一位讲员名下的系列 / 课 / 卷名 / 最新日期，同网页 lib.speakerStats */
data class SpeakerStat(val name: String, val series: List<Series>, val lessons: List<Lesson>, val books: List<String>, val latest: String?)

/** 「新」：21 天内上线，和书卷「更新中」同一口径 */
fun isFresh(day: String?): Boolean =
    day != null && runCatching { ChronoUnit.DAYS.between(LocalDate.parse(day), LocalDate.now()) < 21 }.getOrDefault(false)

sealed class Entry(val key: String) {
    class BookEntry(val book: Book) : Entry(book.slug)
    class Placeholder(val name: String) : Entry("todo|$name")
}

class Library(val books: List<Book>, private val albums: Map<String, AlbumMeta> = emptyMap()) {
    /** 专辑（D-31）：category「系列」的卷就是专辑；albums.json 没列的照旧字标封面、排在后面 */
    fun album(b: Book): AlbumMeta? = if (b.category == "系列" || b.category == "笔记") albums[b.name] else null
    val albumBooks: List<Book> by lazy { booksIn("专辑").sortedBy { albums[it.name]?.rank ?: Int.MAX_VALUE } }
    /** hot = 按热度分（调用方给，近 30 天播放 + 点赞 / 收藏）；new = 上架日期新的在前、没写日期的排后面；并列保持清单顺序（sortedBy 是稳定排序） */
    fun albumsSorted(kind: String, score: (Book) -> Int = { 0 }): List<Book> = when (kind) {
        "hot" -> albumBooks.sortedByDescending { score(it) }
        "new" -> albumBooks.sortedByDescending { albums[it.name]?.added ?: "" }
        else -> albumBooks
    }

    /** 分类 tab：装了英文讲道才多一个「英文」（默认开，保留用户选择） */
    val categories: List<String> by lazy {
        if (books.any { it.category == "英文" }) baseCategories + "英文" else baseCategories
    }
    private val bookBySlug = books.associateBy { it.slug }
    private val seriesByBook = HashMap<String, List<Series>>()
    private val refByLesson = HashMap<String, Pair<Book, Series>>()

    init {
        for (b in books) {
            val groups = LinkedHashMap<String, MutableList<Lesson>>()
            for (l in b.lessons) groups.getOrPut(l.teacherName) { mutableListOf() }.add(l)
            // 多位讲员、每课带「第N场」的专辑（凡火特会）：整张专辑一个系列、按场次排，不按讲员拆（D-31）；连播也走场次顺序
            val flat = b.category == "系列" && groups.size > 1 && b.lessons.all { epOf(it) != null }
            val s = if (flat) listOf(Series(b, "多位讲员", b.lessons.sortedBy { epOf(it) }, flat = true))
                else groups.map { Series(b, it.key, it.value) }.sortedWith(compareBy<Series> { chapterOrder(it.teacher) }.thenByDescending { it.lessons.size })
            seriesByBook[b.slug] = s
            for (x in s) for (l in x.lessons) refByLesson[l.id] = b to x
        }
    }

    /**
     * 章节索引：书卷 slug → (章号 → 条目)。主日等别卷的课，只要 refs 指向本卷也挂进来。
     * 规则与网页版 lib.buildChapters() 一致，见 docs/DECISIONS.md 2026-09-17。
     */
    private val chaptersBySlug: Map<String, Map<Int, List<ChapterItem>>> by lazy {
        val targets = books.filter { it.category == "新约" || it.category == "旧约" }
        val cache = HashMap<String, Book?>()
        val out = HashMap<String, LinkedHashMap<Int, MutableList<ChapterItem>>>()
        for (b in books) for (l in b.lessons) for (r in l.refs) {
            if (r.book.isEmpty() || r.start < 1) continue
            val end = maxOf(r.start, r.end)
            if (end - r.start > 20) continue     // 脏数据（多半把节号当章号）
            val t = cache.getOrPut(r.book) { targets.firstOrNull { covers(it, r.book) } } ?: continue
            val m = out.getOrPut(t.slug) { LinkedHashMap() }
            for (n in r.start..end) {
                val arr = m.getOrPut(n) { mutableListOf() }
                if (arr.none { it.lesson.id == l.id }) arr.add(ChapterItem(l, r.copy(end = end), b))
            }
        }
        out.mapValues { (_, m) -> m.toSortedMap().mapValues { it.value.toList() } }
    }

    /** 返回 (章号→课) 和 intro（本卷里没抓到章号的课，网格里排最前、默认选中） */
    fun chaptersOf(book: Book): Pair<List<Pair<Int, List<ChapterItem>>>, List<Lesson>> {
        val m = chaptersBySlug[book.slug] ?: emptyMap()
        val chapters = m.entries.sortedBy { it.key }.map { it.key to it.value }
        val covered = chapters.flatMap { it.second }.filter { it.from.slug == book.slug }.map { it.lesson.id }.toSet()
        return chapters to book.lessons.filter { it.id !in covered }
    }

    fun booksIn(category: String): List<Book> {
        val key = if (category == "专辑" || category == "专题") "系列" else category
        return books.filter { it.category == key }
    }

    /** 讲员入口固定顺序：麦克阿瑟 → 寇绍涵 → 高路（Josh 2026-09-17）；名单外的排在后面、按课数，同网页版 / iOS */
    val speakers: List<Pair<String, Int>> by lazy {
        val c = HashMap<String, Int>()
        for (b in books) for (l in b.lessons) c[l.speakerName] = (c[l.speakerName] ?: 0) + 1
        fun rank(n: String) = SPEAKER_ORDER.indexOf(n).let { if (it < 0) SPEAKER_ORDER.size else it }
        c.entries.sortedWith(compareBy<Map.Entry<String, Int>> { rank(it.key) }.thenByDescending { it.value }).map { it.key to it.value }
    }

    fun booksIn(category: String, speaker: String?): List<Book> =
        booksIn(category).filter { b -> speaker == null || b.lessons.any { it.speakerName == speaker } }

    /** 一位讲员名下的系列：按分类（旧约 → 新约 → 主日 → 专题）、分类内按正典顺序；只留他本人的课（D-11） */
    // 听道笔记（D-131）也算讲员名下的内容，同网页 speakerSeries（派博只有笔记，没算进来时讲员页是 0 课）
    fun speakerSeries(name: String): List<Series> = (categories + "笔记").flatMap { c ->
        canonEntries(c, booksIn(c, name)).filterIsInstance<Entry.BookEntry>().flatMap { e ->
            series(e.book).mapNotNull { s ->
                val ls = s.lessons.filter { it.speakerName == name }
                when { ls.isEmpty() -> null; ls.size == s.lessons.size -> s; else -> s.copy(lessons = ls) }
            }
        }
    }

    val speakerStats: List<SpeakerStat> by lazy {
        speakers.map { (name, _) ->
            val ss = speakerSeries(name)
            val ls = ss.flatMap { it.lessons }
            SpeakerStat(name, ss, ls, ss.map { it.book.name }.distinct(), ls.mapNotNull { it.day }.maxOrNull())
        }
    }

    /** 旧约/新约按正典顺序列满，没内容的给占位；合卷只占一行 */
    fun canonEntries(category: String, list: List<Book>): List<Entry> {
        val canon = when (category) { "新约" -> NEW_TESTAMENT; "旧约" -> OLD_TESTAMENT; else -> emptyList() }
        if (canon.isEmpty()) return list.map { Entry.BookEntry(it) }
        val used = HashSet<String>()
        val out = mutableListOf<Entry>()
        for (n in canon) {
            val b = list.firstOrNull { covers(it, n) }
            if (b != null) { if (used.add(b.slug)) out.add(Entry.BookEntry(b)) } else out.add(Entry.Placeholder(n))
        }
        return out + list.filter { it.slug !in used }.map { Entry.BookEntry(it) }
    }

    fun bookNamed(n: String): Book? = books.firstOrNull { it.name == n }
    /** 圣经 66 卷里叫这个名字的那一卷（合卷如「彼得前后书」会被两个名字同时命中）；同 iOS canonBook */
    fun canonBook(n: String): Book? = books.firstOrNull { (it.category == "旧约" || it.category == "新约") && covers(it, n) }
    fun book(slug: String): Book? = bookBySlug[slug]
    fun series(book: Book): List<Series> = seriesByBook[book.slug] ?: emptyList()
    fun ref(lessonId: String): LessonRef? {
        val (b, s) = refByLesson[lessonId] ?: return null
        val l = s.lessons.firstOrNull { it.id == lessonId } ?: return null
        return LessonRef(b, s, l)
    }
    fun next(after: String): Lesson? {
        val r = ref(after) ?: return null
        val i = r.series.lessons.indexOf(r.lesson)
        return r.series.lessons.getOrNull(i + 1)
    }

    /** 本周主日：主日类里日期最新的一课 */
    val latestSunday: Pair<Book, Lesson>? by lazy {
        booksIn("主日").flatMap { b -> b.lessons.map { b to it } }.maxByOrNull { it.second.day ?: "" }
    }

    /** 简繁互通搜索：结果先书卷后课 */
    fun search(q: String): Pair<List<Book>, List<Pair<Book, Lesson>>> {
        val k = norm(q.trim())
        if (k.isEmpty()) return emptyList<Book>() to emptyList()
        val bs = books.filter { norm(it.name).contains(k) }
        val ls = mutableListOf<Pair<Book, Lesson>>()
        for (b in books) for (l in b.lessons) {
            if (norm("${b.name} ${l.label} ${l.teacherName} ${l.day ?: ""} ${l.title}").contains(k)) {
                ls.add(b to l); if (ls.size >= 60) return bs to ls
            }
        }
        return bs to ls
    }

    /** 搜索页「主题排行」：只数课名，头三个固定，其余按课数从多到少。见 docs/DECISIONS.md 2026-09-25。 */
    val topics: List<Pair<String, Int>> by lazy {
        val titles = books.flatMap { b -> b.lessons.map { norm(it.title) } }
        fun n(w: String) = titles.count { it.contains(w) }
        val pinned = pinnedTopics.map { it to n(it) }.filter { it.second > 0 }
        val rest = topicWords.map { it to n(it) }.filter { it.second >= 2 }.sortedByDescending { it.second }
        pinned + rest.take(21)
    }

    companion object {
        val pinnedTopics = listOf("信心", "祷告", "苦难")
        /** 太泛的词（生命、基督、教会、福音）不放 */
        val topicWords = listOf("爱", "得救", "真理", "永生", "复活", "恩典", "盼望", "祝福", "门徒", "属灵", "得胜", "安息",
            "圣灵", "罪", "敬拜", "应许", "圣诞", "重生", "救恩", "成长", "喜乐", "见证", "自由", "父亲",
            "母亲", "智慧", "带领", "呼召", "警醒", "荣耀", "敬畏", "患难", "审判", "天国", "圣洁", "儿女",
            "使命", "家庭", "婚姻", "饶恕", "平安", "感恩")
        val baseCategories = listOf("旧约", "新约", "主日", "专辑")

        private val hantHans: Transliterator? by lazy {
            if (Build.VERSION.SDK_INT >= 29) runCatching { Transliterator.getInstance("Hant-Hans") }.getOrNull() else null
        }
        fun norm(s: String): String = (if (Build.VERSION.SDK_INT >= 29) hantHans?.transliterate(s) ?: s else s).lowercase()

        fun load(context: Context): Library {
            val raw = parseBooks(LibraryUpdate.text(context)) +
                // 英文讲道：开关开着、而且本地已经下过课程表时才加载
                (if (EnglishSermons.enabled(context)) EnglishSermons.text(context)?.let { parseBooks(it) } ?: emptyList() else emptyList()) +
                // 听道笔记卷（D-44）
                SermonNotes.books()
            return Library(mergeSameName(raw).map(::renumber), Albums.load(context))
        }

        private fun audioAlts(l: JSONObject): List<AudioAlt> {
            val a = l.optJSONArray("audioAlts") ?: return emptyList()
            return (0 until a.length()).mapNotNull { k ->
                val x = a.optJSONObject(k) ?: return@mapNotNull null
                val url = Endpoints.audioUrl(x.str("audioUrl")) ?: return@mapNotNull null
                AudioAlt(x.str("label") ?: return@mapNotNull null, url, x.optDouble("dur", 0.0).let { if (it.isNaN()) 0.0 else it })
            }
        }

        private fun parseBooks(text: String): List<Book> {
            val arr = JSONObject(text).getJSONArray("books")
            return (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                val la = o.optJSONArray("lessons")
                Book(
                    title = o.getString("title"), slug = o.getString("slug"), category = o.getString("category"),
                    lessonCount = o.optInt("lessonCount"), latestDate = o.str("latestDate"), earliestDate = o.str("earliestDate"),
                    lessons = if (la == null) emptyList() else (0 until la.length()).map { j ->
                        val l = la.getJSONObject(j)
                        Lesson(l.optString("lesson"), l.str("date"), l.str("teacher"), Endpoints.audioUrl(l.str("audioUrl")), l.str("fileUrl"), l.str("videoUrl"), l.str("displayLabel"), l.str("originalAudioUrl"), l.str("speaker") ?: o.str("speaker"), refs(l), l.optDouble("startSec", 0.0).let { if (it.isNaN()) 0.0 else it }, l.str("speakerName") ?: o.str("speakerName"),
                            l.str("audioLabel") ?: "中文", l.optDouble("audioDur", 0.0).let { if (it.isNaN()) 0.0 else it }, audioAlts(l), l.str("cover"))
                    },
                )
            }
        }

        private fun JSONObject.str(k: String): String? = if (isNull(k)) null else optString(k)

        private fun refs(l: JSONObject): List<ScriptureRef> {
            val a = l.optJSONArray("refs") ?: return emptyList()
            return (0 until a.length()).mapNotNull { i ->
                val r = a.optJSONObject(i) ?: return@mapNotNull null
                val b = r.optString("book"); val st = r.optInt("start")
                if (b.isEmpty() || st < 1) null else ScriptureRef(b, st, maxOf(st, r.optInt("end", st)), r.optString("verse"))
            }
        }

        /** 课号不分上下：系列里出现「上1…下1」「第10课上/下」时按顺序统一改成「第 1…n 课」（同 iOS renumber） */
        /** 这几卷同一轮课传了两遍（简体/繁体文件名），课号编完又从 1 重来；只留第一遍（同 iOS）。提摩太前后书、耶利米书不是重复，别加 */
        private val duplicatedRounds = setOf("彼得前后书", "使徒行传")
        private fun dropRepeatedRound(lessons: List<Lesson>): List<Lesson> {
            var last = 0; val out = mutableListOf<Lesson>()
            for (l in lessons) {
                val n = Regex("^第(\\d+)课").find(l.label)?.groupValues?.get(1)?.toInt()
                if (n != null && n < last) break
                if (n != null) last = n
                out += l
            }
            return out
        }
        private fun renumber(b0: Book): Book {
            var b = b0
            if (b.name in duplicatedRounds) {
                val kept = b.lessons.groupBy { it.teacherName }.mapValues { (_, v) -> dropRepeatedRound(v).map { it.id }.toSet() }
                val ls = b.lessons.filter { kept[it.teacherName]?.contains(it.id) ?: true }
                b = b.copy(lessons = ls, lessonCount = ls.size)
            }
            val numbered = Regex("^([上下]\\s*\\d+|第\\d+课.*)$")
            val redo = b.lessons.groupBy { it.teacherName }.filter { (_, ls) ->
                ls.all { numbered.matches(it.label) } && (ls.any { "上" in it.label || "下" in it.label } || dropRepeatedRound(ls).size < ls.size)
            }.keys
            if (redo.isEmpty()) return b
            val n = HashMap<String, Int>()
            return b.copy(lessons = b.lessons.map { l ->
                if (l.teacherName !in redo) l else {
                    val k = (n[l.teacherName] ?: 0) + 1; n[l.teacherName] = k
                    l.copy(displayLabel = "第${k}课")
                }
            })
        }

        /** 数据里同一卷书按来源分成多条，App 里合成一卷、按讲员分系列；保留第一条的 slug */
        private fun mergeSameName(raw: List<Book>): List<Book> {
            val groups = LinkedHashMap<String, MutableList<Book>>()
            for (b in raw) groups.getOrPut(b.category + "|" + b.name) { mutableListOf() }.add(b)
            return groups.values.map { g ->
                if (g.size == 1) g[0] else {
                    val f = g[0]
                    Book(f.title, f.slug, f.category, g.sumOf { it.lessonCount },
                        g.mapNotNull { it.latestDate }.filter { it.isNotEmpty() }.maxOrNull(),
                        g.mapNotNull { it.earliestDate }.filter { it.isNotEmpty() }.minOrNull(),
                        g.flatMap { it.lessons })
                }
            }
        }

        fun covers(b: Book, n: String): Boolean {
            val t = b.name
            if (t.contains(n)) return true
            if ((n.endsWith("前书") || n.endsWith("后书")) && t.contains(n.dropLast(2) + "前后书")) return true
            if ((n.endsWith("上") || n.endsWith("下")) && t.contains(n.dropLast(1))) return true
            if (n.startsWith("约翰")) {
                val d = listOf("一", "二", "三").firstOrNull { n == "约翰${it}书" }
                if (d != null && t.startsWith("约翰") && t.contains(d) && t.endsWith("书")) return true
            }
            return false
        }

        val NEW_TESTAMENT = listOf("马太福音", "马可福音", "路加福音", "约翰福音", "使徒行传", "罗马书", "哥林多前书", "哥林多后书", "加拉太书", "以弗所书", "腓立比书", "歌罗西书", "帖撒罗尼迦前书", "帖撒罗尼迦后书", "提摩太前书", "提摩太后书", "提多书", "腓利门书", "希伯来书", "雅各书", "彼得前书", "彼得后书", "约翰一书", "约翰二书", "约翰三书", "犹大书", "启示录")
        val OLD_TESTAMENT = listOf("创世记", "出埃及记", "利未记", "民数记", "申命记", "约书亚记", "士师记", "路得记", "撒母耳记上", "撒母耳记下", "列王纪上", "列王纪下", "历代志上", "历代志下", "以斯拉记", "尼希米记", "以斯帖记", "约伯记", "诗篇", "箴言", "传道书", "雅歌", "以赛亚书", "耶利米书", "耶利米哀歌", "以西结书", "但以理书", "何西阿书", "约珥书", "阿摩司书", "俄巴底亚书", "约拿书", "弥迦书", "那鸿书", "哈巴谷书", "西番雅书", "哈该书", "撒迦利亚书", "玛拉基书")
    }
}

fun fullTitle(b: Book, l: Lesson): String = if (l.title.startsWith("第")) "${b.name} ${l.title}" else l.title

fun clock(s: Double): String {
    if (!s.isFinite()) return "--:--"
    val t = s.coerceAtLeast(0.0).toInt()
    return if (t >= 3600) "%d:%02d:%02d".format(t / 3600, t / 60 % 60, t % 60) else "%d:%02d".format(t / 60, t % 60)
}

fun monthDay(ms: Long): String {
    val d = java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault())
    return "${d.monthValue}月${d.dayOfMonth}日"
}

/** 讲员入口固定顺序（Josh 2026-09-17） */
private val SPEAKER_ORDER = listOf("麦克阿瑟", "寇绍涵", "高路")

/** 麦克阿瑟按章分系列（teacher「麦克阿瑟牧师·第N章」），排在书里最前、按章号；其余走课数排序（同网页版 / iOS） */
fun chapterOrder(t: String): Int =
    if (t.startsWith("麦克阿瑟")) Regex("第(\\d+)章").find(t)?.groupValues?.get(1)?.toInt() ?: 1_000_000 else 1_000_000

/** 课的另一个音频版本（D-7）：播放页可切，课 id 仍按默认版 audioUrl 算 */
data class AudioAlt(val label: String, val url: String, val dur: Double)
