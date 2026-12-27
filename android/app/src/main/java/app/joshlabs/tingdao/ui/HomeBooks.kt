package app.joshlabs.tingdao.ui

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.joshlabs.tingdao.model.*

@Composable
fun HomeScreen() {
    val lib = LocalLib.current; val store = LocalStore.current; val player = LocalPlayer.current; val nav = LocalNav.current
    Page {
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(app.joshlabs.tingdao.R.drawable.home_wordmark), contentDescription = "听到", modifier = Modifier.height(34.dp))
            Spacer(Modifier.weight(1f))
            SearchButton()
        }
        Text("信道是从听道而来，听道是从神的话语而来 · 罗 10:17", style = T.sans(12), color = T.muted, maxLines = 1, softWrap = false, overflow = TextOverflow.Visible, modifier = Modifier.padding(bottom = 14.dp))
        val account = LocalAccount.current
        LaunchedEffect(Unit) { account.countVisit() }
        AdminStrip()
        DailyVerseCard()
        val h = store.history.firstOrNull()
        val r = h?.let { lib.ref(it.first) }
        if (h != null && r != null) {
            val inProgress = lib.books.flatMap { lib.series(it) }
                .filter { store.lastPlayed(it) != null && store.done(it) < it.lessons.size }
                .sortedByDescending { store.lastPlayed(it) ?: 0L }
            ContinueCard(r.book, r.lesson, h.second)
            ActivitySection()
            if (inProgress.isNotEmpty()) {
                SectionTitle("我在学的系列")
                Card {
                    inProgress.take(5).forEachIndexed { i, s ->
                        if (i > 0) RowDivider()
                        ListRow("${s.book.name} · ${s.teacher}",
                            caption = "已同行 ${store.done(s)} / ${s.lessons.size} 课" + (store.nextLesson(s)?.let { " · 下一课 ${it.title}" } ?: ""),
                            onClick = { nav.push(Route.Book(s.book.slug)) },
                            leading = { BookCover(s.book, 44.dp) },
                            trailing = { SeriesProgress(store.done(s), s.lessons.size); Chevron() })
                    }
                }
            }
            AlbumsSection()
            SermonNotesSection()
            HopeSection()
            SpeakersSection()
            Popular()
            lib.latestSunday?.let { (b, l) ->
                SectionTitle("本周主日")
                Card {
                    ListRow(l.title, caption = listOfNotNull(l.teacher, l.day).joinToString(" · "),
                        onClick = { nav.openLesson(l.id) },
                        leading = { Cover("主", 44.dp, category = "主日") },
                        trailing = { IconButton(onClick = { player.play(l, b) }) { Icon(Icons.Default.PlayArrow, "播放", tint = T.brown) } })
                }
            }
        } else FirstOpen()
    }
}

/** 专辑一格：方形封面 + 名字 + 「讲员 · N 课」（D-31，同网页 albumTile） */
@Composable
internal fun AlbumTile(b: Book, modifier: Modifier = Modifier, kind: String? = null) {
    val lib = LocalLib.current; val nav = LocalNav.current; val account = LocalAccount.current
    val s = lib.series(b)
    val flat = s.firstOrNull()?.flat == true
    val unit = if (flat) "场" else "课"
    val who = if (s.size == 1 && !flat) spName(s[0].lessons.firstOrNull()?.speakerName ?: "") else "多位讲员"
    // 「最近火的」有数就写数，「新上架」写上架日期，其余写「讲员 · N 课」
    val hot = if (kind == "hot") account.hotOf(b).let { (plays, liked) ->
        listOfNotNull(if (plays > 0) "$plays 次播放" else null, if (liked > 0) "$liked 人喜欢" else null).joinToString(" · ").ifEmpty { null }
    } else null
    val added = if (kind == "new") lib.album(b)?.added?.let { d -> Regex("^\\d{4}-(\\d\\d)-(\\d\\d)").find(d)?.let { "${it.groupValues[1].toInt()} 月 ${it.groupValues[2].toInt()} 日上架 · ${b.lessonCount} $unit" } } else null
    val caption = if (b.category == "笔记") "$who · ${b.lessonCount} 篇笔记" else hot ?: added ?: "$who · ${b.lessonCount} $unit"
    Column(modifier.clickable { nav.push(Route.Book(b.slug)) }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        BoxWithConstraints(Modifier.fillMaxWidth()) { BookCover(b, maxWidth) }
        Text(b.name, style = T.sans(15, FontWeight.SemiBold), color = T.brown, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 6.dp))
        Text(caption, style = T.sans(12), color = T.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** 专辑页当前的排序 tab（hot / new / all）；首页「看更多」点哪一排就先落在哪个 tab */
private var albumTab by mutableStateOf("all")

/** 首页专辑推荐（D-32）：「最近火的专辑」「新上架」各一排（最多 6 张），右上角「看更多」进专辑页对应的 tab */
@Composable
private fun AlbumShelf(title: String, kind: String) {
    val lib = LocalLib.current; val nav = LocalNav.current; val account = LocalAccount.current
    // 「新上架」只放写了上架日期的专辑，老专辑不冒充新的
    val list = lib.albumsSorted(kind, account::hotScore).filter { kind != "new" || lib.album(it)?.added != null }.take(6)
    if (list.isEmpty()) return
    Row(Modifier.fillMaxWidth().padding(top = 22.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = T.sans(15, FontWeight.SemiBold), color = T.muted)
        Spacer(Modifier.weight(1f))
        Text("看更多", style = T.sans(13), color = T.muted, modifier = Modifier.clickable { albumTab = kind; nav.push(Route.Albums) })
    }
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        list.forEach { AlbumTile(it, Modifier.width(132.dp), kind) }
    }
}

@Composable
private fun AlbumsSection() {
    val account = LocalAccount.current
    LaunchedEffect(Unit) { account.loadHot() }
    AlbumShelf("最近火的专辑", "hot")
    AlbumShelf("新上架", "new")
}

/** 专辑封面格子：两列 */
@Composable
internal fun AlbumGrid(list: List<Book>, kind: String? = null) {
    Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
        list.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                pair.forEach { AlbumTile(it, Modifier.weight(1f), kind) }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
fun AlbumsScreen() {
    val lib = LocalLib.current; val account = LocalAccount.current
    LaunchedEffect(Unit) { account.loadHot() }
    Page(title = "专辑", actions = { SearchButton() }) {
        Row(Modifier.padding(bottom = 14.dp).fillMaxWidth().background(T.soft, RoundedCornerShape(10.dp)).padding(2.dp)) {
            listOf("hot" to "最近火的", "new" to "新上架", "all" to "全部").forEach { (v, label) ->
                val sel = v == albumTab
                Box(Modifier.weight(1f).height(34.dp).background(if (sel) T.surface else T.soft, RoundedCornerShape(8.dp)).clickable { albumTab = v },
                    contentAlignment = Alignment.Center) {
                    Text(label, style = T.sans(14, if (sel) FontWeight.SemiBold else FontWeight.Normal), color = T.ink)
                }
            }
        }
        AlbumGrid(lib.albumsSorted(albumTab, account::hotScore), albumTab.takeIf { it != "all" })
    }
}

/** 首页「讲员」：每位讲员一行，点进讲员页（D-11，同网页 speakersSection） */
@Composable
private fun SpeakersSection() {
    val lib = LocalLib.current; val nav = LocalNav.current
    val list = lib.speakerStats
    if (list.size < 2) return
    SectionTitle("讲员")
    Card {
        list.forEachIndexed { i, s ->
            if (i > 0) RowDivider()
            val books = if (s.books.size > 3) "${s.books.take(3).joinToString("、")} 等 ${s.books.size} 卷" else s.books.joinToString("、")
            ListRow(spName(s.name), caption = "$books · ${s.lessons.size} 课", badge = if (isFresh(s.latest)) "新" else null,
                onClick = { nav.push(Route.Speaker(s.name)) }, leading = { Box(Modifier.padding(vertical = 8.dp)) { SpeakerMark(s.name, 64.dp) } }, trailing = { Chevron() })
        }
    }
}

/**
 * 显示用全名（Josh 2026-09-30「原来的也用全名写上」，D-18，同网页 SPEAKER_FULL）。
 * 数据里的 speakerName 仍是短名，画像 / 排序 / 筛选 / 讲员页路由都按短名，只在显示处换；新讲员数据里直接写全名。
 */
private val SPEAKER_FULL = mapOf("麦克阿瑟" to "约翰·麦克阿瑟", "麦克阿瑟英文" to "约翰·麦克阿瑟（英文）", "罗比" to "罗比·西蒙斯", "卡尔" to "卡尔·惠廷斯托尔", "欧文" to "欧文·库尔维茨")
fun spName(n: String): String = app.joshlabs.tingdao.model.Speakers.full(n) ?: SPEAKER_FULL[n] ?: n
/** 讲员页标题后面不加「牧师」的（不是牧师） */
private val NOT_PASTOR = setOf("贾斯汀·彼得斯")

/** 讲员页头部的一行出处；没写的只显示课数（同网页 SPEAKER_INFO） */
private val SPEAKER_INFO = mapOf(
    "罗比" to "Robbie Symons · Hope Bible Church 希望圣经教会 · 中文配音",
    "卡尔" to "Karl Whittingstall · Hope Bible Church 希望圣经教会 · 中文配音",
    "麦克阿瑟" to "John MacArthur · 约翰福音逐章讲解",
    "高路" to "Luke Gao · 橡城华人希望教会 主任牧师",
    "寇绍涵" to "晨星之光事工 · CGN 中文台研经系列",
)

/** 讲员页（D-11）：头部 + 最新上线（有日期、总课数 >3 才显示）+ 全部课程（按分类、按书卷系列） */
@Composable
fun SpeakerScreen(name: String) {
    val lib = LocalLib.current; val player = LocalPlayer.current; val nav = LocalNav.current
    val store = LocalStore.current
    val st = lib.speakerStats.firstOrNull { it.name == name } ?: return
    var expanded by rememberSaveable(name) { mutableStateOf(setOf<String>()) }
    // 列表里只写名字，讲员页（介绍）写全「××牧师」（Josh 2026-09-30）
    val full = if (name.endsWith("牧师") || app.joshlabs.tingdao.model.Speakers.noPastor(name) || spName(name) in NOT_PASTOR) spName(name) else spName(name) + "牧师"
    Page(title = full) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            SpeakerMark(name, 140.dp)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(full, style = T.serif(28), color = T.brown)
                (app.joshlabs.tingdao.model.Speakers.info(name) ?: SPEAKER_INFO[name])?.let { Text(it, style = T.sans(15), color = T.muted) }
                Text(listOfNotNull("${st.books.size} 卷", "${st.lessons.size} 课", st.latest?.let { "最新 $it" }).joinToString(" · "), style = T.sans(13), color = T.muted)
            }
        }
        // 课少的讲员下面本来就全列出来，不再重复一遍
        val recent = st.lessons.filter { it.day != null }.sortedByDescending { it.day }.take(3)
        if (recent.isNotEmpty() && st.lessons.size > 3) {
            SectionTitle("最新上线")
            Card {
                recent.forEachIndexed { i, l ->
                    val b = lib.ref(l.id)?.book ?: return@forEachIndexed
                    if (i > 0) RowDivider()
                    ListRow(l.title, caption = listOfNotNull(b.name, l.day).joinToString(" · "), badge = if (isFresh(l.day)) "新" else null,
                        onClick = { nav.openLesson(l.id) },
                        leading = { BookCover(b, 44.dp) },
                        trailing = { IconButton(onClick = { player.play(l, b) }) { Icon(Icons.Default.PlayArrow, "播放", tint = T.brown) } })
                }
            }
        }
        // 有讲道后小组讨论的课单独列一节（JOSHUA 2026-10-22，同网页 pageSpeaker；D-142）
        val withGuide = st.lessons.filter { app.joshlabs.tingdao.model.Guides.of(it) != null }.sortedByDescending { it.day ?: "" }
        if (withGuide.isNotEmpty()) {
            SectionTitle("讲道后小组讨论")
            Card {
                withGuide.forEachIndexed { i, l ->
                    val b = lib.ref(l.id)?.book ?: return@forEachIndexed
                    val g = app.joshlabs.tingdao.model.Guides.of(l) ?: return@forEachIndexed
                    if (i > 0) RowDivider()
                    ListRow(app.joshlabs.tingdao.model.fullTitle(b, l), caption = listOfNotNull(g.caption, l.day).joinToString(" · "),
                        onClick = { nav.push(Route.Guide(l.id)) }, trailing = { Chevron() })
                }
            }
        }
        // 系列少（≤3）直接展开全部课；多的每个系列一行，点开看课
        val open = st.series.size <= 3
        st.series.groupBy { it.book.category }.forEach { (cat, ss) ->
            SectionTitle("${if (cat == "系列") "专辑" else cat} · ${ss.sumOf { it.lessons.size }} 课")
            Card {
                ss.forEachIndexed { i, s ->
                    val sub = if (s.flat) "" else s.teacher.replace(name, "").removePrefix("牧师").trimStart('·', '・', ' ')
                    val title = if (sub.isEmpty()) s.book.name else "${s.book.name} · $sub"
                    val isOpen = open || s.id in expanded
                    if (i > 0) RowDivider()
                    if (open) Text("$title · ${s.lessons.size} 课", style = T.sans(13, FontWeight.SemiBold), color = T.muted, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp))
                    else {
                        val done = s.lessons.count { store.isFinished(it.id) }
                        val caption = listOfNotNull("${s.lessons.size} 课", if (done > 0) "已听完 $done" else null, if (s.lessons.any { isFresh(it.day) }) "有新课" else null).joinToString(" · ")
                        ListRow(title, caption = caption, onClick = { expanded = if (isOpen) expanded - s.id else expanded + s.id },
                            leading = { BookCover(s.book, 44.dp) },
                            trailing = { Chevron(Modifier.rotate(if (isOpen) 90f else 0f)) })
                    }
                    if (isOpen) s.lessons.forEachIndexed { j, l -> if (!open || j > 0) RowDivider(); LessonRow(l, j + 1) }
                }
            }
        }
    }
}

/** 大家都在听：近 7 天点赞最多的 5 课；没有数据就不显示 */
@Composable
private fun Popular() {
    val lib = LocalLib.current; val player = LocalPlayer.current; val nav = LocalNav.current; val account = LocalAccount.current
    LaunchedEffect(Unit) { account.loadTopLikes() }
    val top = account.topLikes.mapNotNull { (id, _) -> lib.ref(id) }.take(5)
    if (top.isEmpty()) return
    SectionTitle("大家都在听")
    Card {
        top.forEachIndexed { i, r ->
            if (i > 0) RowDivider()
            ListRow(app.joshlabs.tingdao.model.fullTitle(r.book, r.lesson), caption = "${r.lesson.teacher ?: ""} · ${account.likeCount(r.lesson.id)} 人点赞",
                onClick = { nav.openLesson(r.lesson.id) },
                leading = { BookCover(r.book, 44.dp) },
                trailing = { IconButton(onClick = { player.play(r.lesson, r.book) }) { Icon(Icons.Default.PlayArrow, "播放", tint = T.brown) } })
        }
    }
}

/** 每日一句：一年 366 条轮一圈，三端同一天同一句（算法见 model/DailyVerse.kt） */
@Composable
private fun DailyVerseCard() {
    val context = LocalContext.current
    val v = remember { DailyVerses.today(context) } ?: return
    Column(
        Modifier.fillMaxWidth().padding(bottom = 10.dp)
            .background(T.surface, RoundedCornerShape(T.rCard))
            .border(1.dp, T.line, RoundedCornerShape(T.rCard))
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("每日一句", style = T.sans(12, FontWeight.SemiBold), color = T.muted)
        Text(v.text, style = T.serif(17, FontWeight.Normal), color = T.ink, lineHeight = 28.sp)
        Text(v.ref, style = T.sans(13), color = T.muted, modifier = Modifier.fillMaxWidth().padding(top = 2.dp), textAlign = TextAlign.End)
    }
}

@Composable
private fun Hero(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.padding(top = 6.dp).fillMaxWidth().background(T.brown, RoundedCornerShape(20.dp)).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp), content = content,
    )
}

@Composable
private fun ContinueCard(b: Book, l: Lesson, p: LessonProgress) {
    val player = LocalPlayer.current
    val curPlaying = player.isCurrent(l) && player.isPlaying
    val livePos = if (player.isCurrent(l) && player.duration > 0) player.time else p.position
    val liveDur = if (player.isCurrent(l) && player.duration > 0) player.duration else p.duration
    val pct = if (liveDur > 0) ((livePos / liveDur).coerceIn(0.0, 1.0) * 100).toInt() else 0
    val remainMin = if (liveDur > 0 && !p.finished) maxOf(1, ((liveDur - livePos) / 60).toInt()) else null
    val fillCol = if (androidx.compose.foundation.isSystemInDarkTheme()) T.hlBar else androidx.compose.ui.graphics.Color(0xFFFFD45E)
    Hero {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text(
                "继续上次听道",
                style = T.sans(11, FontWeight.SemiBold),
                color = T.cream,
                modifier = Modifier
                    .background(T.cream.copy(alpha = 0.14f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 9.dp, vertical = 3.dp),
            )
            Text(b.name, style = T.sans(12), color = T.heroSub)
        }
        Text(l.title, style = T.serif(24), color = T.cream, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 6.dp))
        Text(
            listOfNotNull("主讲：${l.teacherName}", l.day).joinToString(" · "),
            style = T.sans(13),
            color = T.heroSub,
            modifier = Modifier.padding(top = 2.dp),
        )
        Row(
            Modifier.fillMaxWidth().padding(top = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                ProgressLine(
                    if (liveDur > 0) (livePos / liveDur).coerceIn(0.0, 1.0) else 0.0,
                    height = 5.dp,
                    trackColor = T.cream.copy(alpha = 0.22f),
                    fillColor = fillCol,
                )
                val statusText = when {
                    p.finished -> "已听完 · 可随时重温"
                    remainMin != null -> "已听 $pct% · 剩余 $remainMin 分钟"
                    else -> "上次听到 ${clock(livePos)}"
                }
                Text(statusText, style = T.sans(11, FontWeight.Medium), color = T.heroSub)
            }
            Text(
                if (curPlaying) "❚❚ 暂停" else "▶ 续播",
                style = T.sans(13, FontWeight.Bold),
                color = T.brown,
                modifier = Modifier
                    .background(T.cream, RoundedCornerShape(999.dp))
                    .clickable { if (player.isCurrent(l)) player.toggle() else player.play(l, b) }
                    .padding(horizontal = 16.dp, vertical = 9.dp),
            )
        }
    }
}

@Composable
private fun ColumnScope.FirstOpen() {
    val lib = LocalLib.current; val player = LocalPlayer.current; val nav = LocalNav.current
    lib.bookNamed("诗篇")?.let { ps ->
        Hero {
            Text("正在更新 · 每周主日", style = T.sans(15), color = T.heroSub)
            Text(ps.name, style = T.serif(28), color = T.cream)
            Text("${ps.lessons.firstOrNull()?.teacher ?: ""} · 共 ${ps.lessonCount} 课 · 最新 ${ps.latestDate ?: ""}", style = T.sans(15), color = T.heroSub)
            PrimaryButton("从第 1 课开始", Modifier.padding(top = 12.dp), inverted = true) { ps.lessons.firstOrNull()?.let { player.play(it, ps) } }
        }
    }
    ActivitySection()
    AlbumsSection()
    SermonNotesSection()
    HopeSection()
    SpeakersSection()
    Popular()
    SectionTitle("从一卷书开始")
    Card {
        listOf("创世记", "约翰福音", "罗马书").mapNotNull(lib::bookNamed).forEachIndexed { i, b ->
            if (i > 0) RowDivider()
            ListRow(b.name, caption = "${lib.series(b).size} 个系列 · ${b.lessonCount} 课", onClick = { nav.push(Route.Book(b.slug)) },
                leading = { BookCover(b, 44.dp) }, trailing = { Chevron() })
        }
    }
    PrimaryButton("浏览全部书卷", Modifier.padding(top = 16.dp), ghost = true) { nav.push(Route.AllBooks) }
}

private val SPEAKER_ZH_CATS = listOf("旧约", "新约", "主日", "专辑", "笔记")

@Composable
fun BooksScreen() {
    val lib = LocalLib.current; val nav = LocalNav.current
    val store = LocalStore.current
    val ctx = LocalContext.current
    val prefs = remember { ctx.getSharedPreferences("ui", 0) }
    var category by rememberSaveable { mutableStateOf("新约") }
    var speakerLang by remember { mutableStateOf(if (prefs.getString("booksSpeakerLang", "zh") == "en") "en" else "zh") }
    // 旧版存的是「高路牧师」「潘立群」这类原始名，不在讲员列表里就当「全部讲员」
    var speaker by remember {
        mutableStateOf(
            prefs.getString("booksSpeaker", null)
                ?.let { canonicalSpeaker(it) }
                ?.takeIf { n -> lib.speakers.any { it.first == n } },
        )
    }
    fun setSpeaker(s: String?) { speaker = s; prefs.edit().putString("booksSpeaker", s).apply() }
    fun setSpeakerLang(lang: String) { speakerLang = lang; prefs.edit().putString("booksSpeakerLang", lang).apply() }

    Page(title = "书卷", actions = { SearchButton() }, onRefresh = { refreshLibraryNow(ctx) }) {
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip("全部讲员", speaker == null) { setSpeaker(null) }
            lib.speakers.forEach { (n, _) -> Chip(spName(n), speaker == n) { setSpeaker(n) } }
        }
        val activeCategory: String
        if (speaker != null) {
            val sp = speaker!!
            Card(Modifier.padding(bottom = 12.dp)) {
                ListRow("${spName(sp)} 的全部课程", caption = "他讲过的书卷和全部课程", onClick = { nav.push(Route.Speaker(sp)) },
                    leading = { SpeakerMark(sp, 40.dp) }, trailing = { Chevron() })
            }
            val zhCats = SPEAKER_ZH_CATS.filter { lib.booksIn(it, sp).isNotEmpty() }
            val hasZh = zhCats.isNotEmpty()
            val hasEn = "英文" in lib.categories && lib.booksIn("英文", sp).isNotEmpty()
            val lang = when {
                hasZh && hasEn -> speakerLang
                hasEn && !hasZh -> "en"
                else -> "zh"
            }
            if (hasZh && hasEn) {
                Row(Modifier.padding(bottom = if (lang == "zh" && zhCats.size > 1) 10.dp else 14.dp).fillMaxWidth().background(T.soft, RoundedCornerShape(10.dp)).padding(2.dp)) {
                    listOf("zh" to "中文", "en" to "英文").forEach { (v, label) ->
                        val sel = v == lang
                        Box(Modifier.weight(1f).height(34.dp).background(if (sel) T.surface else T.soft, RoundedCornerShape(8.dp)).clickable { setSpeakerLang(v) },
                            contentAlignment = Alignment.Center) {
                            Text(label, style = T.sans(14, if (sel) FontWeight.SemiBold else FontWeight.Normal), color = T.ink)
                        }
                    }
                }
            }
            activeCategory = if (lang == "en") {
                "英文"
            } else {
                val chosen = if (category in zhCats) category else zhCats.firstOrNull() ?: "新约"
                if (chosen != category) category = chosen
                if (zhCats.size > 1) {
                    if (hasEn) {
                        Row(Modifier.horizontalScroll(rememberScrollState()).padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            zhCats.forEach { c -> Chip(c, chosen == c) { category = c } }
                        }
                    } else {
                        Row(Modifier.padding(bottom = 14.dp).fillMaxWidth().background(T.soft, RoundedCornerShape(10.dp)).padding(2.dp)) {
                            zhCats.forEach { c ->
                                val sel = c == chosen
                                Box(Modifier.weight(1f).height(34.dp).background(if (sel) T.surface else T.soft, RoundedCornerShape(8.dp)).clickable { category = c },
                                    contentAlignment = Alignment.Center) {
                                    Text(c, style = T.sans(14, if (sel) FontWeight.SemiBold else FontWeight.Normal), color = T.ink)
                                }
                            }
                        }
                    }
                }
                chosen
            }
        } else {
            val cats = lib.categories
            val chosen = if (category in cats) category else cats.firstOrNull() ?: "新约"
            if (chosen != category) category = chosen
            Row(Modifier.padding(bottom = 14.dp).fillMaxWidth().background(T.soft, RoundedCornerShape(10.dp)).padding(2.dp)) {
                cats.forEach { c ->
                    val sel = c == chosen
                    Box(Modifier.weight(1f).height(34.dp).background(if (sel) T.surface else T.soft, RoundedCornerShape(8.dp)).clickable { category = c },
                        contentAlignment = Alignment.Center) {
                        Text(c, style = T.sans(14, if (sel) FontWeight.SemiBold else FontWeight.Normal), color = T.ink)
                    }
                }
            }
            activeCategory = chosen
        }
        // 专辑与听道笔记用封面格子（选了讲员时只剩他的几张）
        if (activeCategory == "专辑" || activeCategory == "笔记") AlbumGrid(if (speaker == null && activeCategory == "专辑") lib.albumBooks else lib.booksIn(activeCategory, speaker))
        else if (activeCategory == "主日") SundayColumnsCard(speaker)  // D-145：年份卷收进高牧师专栏
        else Card {
            lib.canonEntries(activeCategory, lib.booksIn(activeCategory, speaker)).filter { it !is Entry.Placeholder }.forEachIndexed { i, e ->
                if (i > 0) RowDivider()
                when (e) {
                    is Entry.BookEntry -> {
                        val b = e.book
                        val s = lib.series(b).filter { speaker == null || it.lessons.any { l -> l.speakerName == speaker } }
                        // 选了讲员只数他的课，不数同名合卷里别人的（罗马书 = 高路 + 罗比）
                        val n = if (speaker == null) b.lessonCount else s.sumOf { it.lessons.size }
                        val base = if (s.size > 1) s.joinToString(" · ") { "${it.shortTeacher} ${it.lessons.size}" } else "$n 课"
                        val done = store.done(b)
                        val caption = if (done == 0) base else "已听完 $done / $n 课 · $base"
                        ListRow(
                            b.name,
                            caption = caption,
                            badge = if (b.isUpdating) "更新中" else null,
                            onClick = { nav.push(Route.Book(b.slug)) },
                            leading = { BookCover(b, 44.dp) },
                            trailing = {
                                if (done > 0 && n > 0) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        SeriesProgress(done, n)
                                        Chevron()
                                    }
                                } else {
                                    Chevron()
                                }
                            },
                        )
                    }
                    is Entry.Placeholder -> ListRow(e.name, caption = "待补充", modifier = Modifier.alpha(0.45f),
                        leading = { Cover(e.name.take(1), 44.dp, light = true) })
                }
            }
        }
    }
}

@Composable
private fun Chip(title: String, selected: Boolean, onClick: () -> Unit) {
    Text(title, style = T.sans(14, if (selected) FontWeight.SemiBold else FontWeight.Normal), color = if (selected) T.coverCream else T.ink,
        modifier = Modifier.background(if (selected) T.coverBrown else T.soft, CircleShape).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 7.dp))
}

fun shareText(ctx: android.content.Context, text: String) {
    ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null))
}

/** 课的分享按钮（JOSHUA 2026-12-08「分享改成一键复制 MP3 在前 + 网址备用」，同网页 src/share-text.ts）：
 *  国内微信里网站可能打不开，MP3 直链点开就能听，所以整段文字里 MP3 放第一行，课程网址作备用。 */
@Composable
fun LessonShareButton(lesson: Lesson, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current; val player = LocalPlayer.current; val lib = LocalLib.current
    val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
    var open by remember { mutableStateOf(false) }
    fun text(): String {
        val title = lib.ref(lesson.id)?.let { fullTitle(it.book, lesson) } ?: lesson.title
        // 编码中文和空格，保留 URL 分隔符及已有 %xx，微信才能识别完整地址。
        val audio = player.audioAddress(lesson)?.let { android.net.Uri.encode(it, ":/?#[]@!$&'()*+,;=%") }
        return listOfNotNull("《$title》 — ${lesson.speakerName}", audio?.let { "点开直接听：$it" }, "完整课程（文字稿 / 笔记）：${lesson.shareUrl}").joinToString("\n")
    }
    Box {
        IconButton(onClick = { open = true }, modifier) { Icon(Icons.Outlined.Share, "分享", tint = T.brown) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(text = { Text("复制分享文字", style = T.sans(15)) }, onClick = {
                open = false
                clipboard.setText(androidx.compose.ui.text.AnnotatedString(text()))
                android.widget.Toast.makeText(ctx, "已复制，粘贴到微信发给朋友", android.widget.Toast.LENGTH_SHORT).show()
            })
            DropdownMenuItem(text = { Text("分享…", style = T.sans(15)) }, onClick = { open = false; shareText(ctx, text()) })
        }
    }
}

@Composable
fun BookScreen(slug: String) {
    val lib = LocalLib.current; val player = LocalPlayer.current
    val store = LocalStore.current
    val ctx = LocalContext.current
    val book = lib.book(slug) ?: return
    val series = lib.series(book).sortedByDescending { store.lastPlayed(it) ?: 0L }
    var expanded by rememberSaveable { mutableStateOf(setOf<String>()) }
    // 双 tab：默认「按章」，只有经卷（新约/旧约）且有章节数据时才显示；选择记在 prefs（同网页版 localStorage）
    val prefs = remember { ctx.getSharedPreferences("ui", 0) }
    val scripture = book.category == "新约" || book.category == "旧约"
    val (chapters, intro) = remember(book.slug) {
        if (scripture) lib.chaptersOf(book) else emptyList<Pair<Int, List<ChapterItem>>>() to emptyList<Lesson>()
    }
    val hasChapters = chapters.isNotEmpty()
    var byChapter by remember { mutableStateOf(prefs.getString("bookTab", "chapter") != "speaker") }
    // 概论排最前、默认选中（Josh 2026-09-17）
    var chapter by rememberSaveable(book.slug) { mutableStateOf(if (intro.isNotEmpty()) INTRO else chapters.firstOrNull()?.first ?: INTRO) }

    Page(title = "", actions = {
        IconButton(onClick = { shareText(ctx, book.shareUrl) }) { Icon(Icons.Outlined.Share, "分享", tint = T.brown) }
    }) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            if (lib.album(book)?.cover != null) BookCover(book, 112.dp) else Cover(book.initial, 88.dp, category = book.category)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(book.name, style = T.serif(28), color = T.brown)
                if (series.size == 1) {
                    val s = series[0]
                    Text("${s.teacher} · ${if (book.category == "系列") "专辑" else book.category}" + if (book.isUpdating) " · 每周更新" else "", style = T.sans(15), color = T.muted)
                    Text(listOfNotNull(book.earliestDate?.takeIf { it.isNotEmpty() }?.let { "$it 起" }, "共 ${book.lessonCount} ${if (s.flat) "场" else "课"}").joinToString(" · "), style = T.sans(13), color = T.muted)
                } else Text("${series.size} 个系列 · ${book.lessonCount} 课", style = T.sans(15), color = T.muted)
            }
        }
        lib.album(book)?.desc?.let { Text(it, style = T.sans(15), color = T.muted, modifier = Modifier.padding(top = 14.dp)) }
        if (hasChapters) {
            Row(Modifier.padding(top = 16.dp, bottom = 14.dp).fillMaxWidth().background(T.soft, RoundedCornerShape(10.dp)).padding(2.dp)) {
                listOf(true to "按章", false to "按讲员").forEach { (v, label) ->
                    val sel = v == byChapter
                    Box(Modifier.weight(1f).height(34.dp).background(if (sel) T.surface else T.soft, RoundedCornerShape(8.dp))
                        .clickable { byChapter = v; prefs.edit().putString("bookTab", if (v) "chapter" else "speaker").apply() },
                        contentAlignment = Alignment.Center) {
                        Text(label, style = T.sans(14, if (sel) FontWeight.SemiBold else FontWeight.Normal), color = T.ink)
                    }
                }
            }
        }
        if (hasChapters && byChapter) {
            ChapterGrid(chapters, intro, chapter) { chapter = it }
            val items = if (chapter == INTRO) intro.map { ChapterItem(it, null, book) }
                        else chapters.firstOrNull { it.first == chapter }?.second.orEmpty()
            SectionTitle(if (chapter == INTRO) "概论 / 绪论 · ${items.size} 课" else "第 $chapter 章 · ${items.size} 课")
            if (chapter == INTRO) Text("这些课还没解析出章号，暂时放在这里", style = T.sans(13), color = T.muted, modifier = Modifier.padding(bottom = 8.dp))
            Card {
                var first = true
                items.groupBy { lib.ref(it.lesson.id)?.series?.id ?: it.from.slug + "|" + it.lesson.teacherName }.forEach { (_, xs) ->
                    val r = lib.ref(xs[0].lesson.id)
                    val head = if (r == null) xs[0].lesson.teacherName
                               else r.series.teacher + (if (r.book.slug == book.slug) "" else " · ${r.book.name}")
                    if (!first) RowDivider()
                    first = false
                    Text(head, style = T.sans(13, FontWeight.SemiBold), color = T.muted, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp))
                    xs.forEach { x ->
                        val rr = lib.ref(x.lesson.id)
                        val idx = rr?.series?.lessons?.indexOf(x.lesson)?.plus(1) ?: 1
                        val badge = x.ref?.takeIf { it.end > it.start }?.let { "含 ${it.start}-${it.end} 章" }
                        LessonRow(x.lesson, idx, badge)
                    }
                }
            }
        } else if (series.size == 1) {
            val s = series[0]
            val done = store.done(s)
            val started = store.lastPlayed(s) != null
            if (done > 0 || started) {
                Column(Modifier.padding(top = 18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row {
                        Text("已同行 $done / ${s.lessons.size} 课", style = T.sans(15), color = T.muted)
                        Spacer(Modifier.weight(1f))
                        store.nextLesson(s)?.let { Text("下一课 ${it.title}", style = T.sans(15), color = T.muted) }
                    }
                    ProgressLine(done.toDouble() / maxOf(s.lessons.size, 1), height = 6.dp)
                }
            }
            store.nextLesson(s)?.let { n ->
                PrimaryButton((if (started) "接着听 " else "从 ") + n.title + (if (started) "" else " 开始"), Modifier.padding(top = 14.dp)) { player.play(n, s.book) }
            }
            SectionTitle("全部课程")
            Card { s.lessons.forEachIndexed { i, l -> if (i > 0) RowDivider(); LessonRow(l, i + 1) } }
        } else series.forEach { s ->
            val done = store.done(s)
            val started = store.lastPlayed(s) != null
            val nextIdx = store.nextLesson(s)?.let { s.lessons.indexOf(it) } ?: 0
            val all = s.id in expanded
            val shown = s.lessons.withIndex().toList().let { if (all) it else it.drop(nextIdx).take(2) }
            Row(Modifier.padding(top = 24.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                SpeakerMark(s.teacher, 52.dp)
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("${s.teacher} · ${s.book.name}", style = T.sans(20, FontWeight.SemiBold), color = T.ink)
                    Text(if (started) "已同行 $done / ${s.lessons.size} 课" + (store.nextLesson(s)?.let { " · 下一课 ${it.title}" } ?: "") else "${s.lessons.size} 课 · 未开始",
                        style = T.sans(13), color = T.muted)
                }
            }
            Card {
                shown.forEachIndexed { i, (idx, l) -> if (i > 0) RowDivider(); LessonRow(l, idx + 1) }
                if (!all && s.lessons.size > shown.size) {
                    RowDivider()
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { expanded = expanded + s.id }, verticalAlignment = Alignment.CenterVertically) {
                        Text("全部 ${s.lessons.size} 课", style = T.sans(15), color = T.muted); Spacer(Modifier.weight(1f)); Chevron()
                    }
                }
            }
        }
    }
}

/** 章号网格：概论排最前、占两格；其余按章号 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChapterGrid(chapters: List<Pair<Int, List<ChapterItem>>>, intro: List<Lesson>, selected: Int, onSelect: (Int) -> Unit) {
    val cells = buildList {
        if (intro.isNotEmpty()) add(INTRO to intro.size)
        chapters.forEach { add(it.first to it.second.size) }
    }
    FlowRow(Modifier.fillMaxWidth().padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        cells.forEach { (v, n) ->
            val sel = v == selected
            Column(Modifier.width(if (v == INTRO) 116.dp else 54.dp).height(48.dp)
                .background(if (sel) T.coverBrown else T.soft, RoundedCornerShape(10.dp))
                .clickable { onSelect(v) }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Text(if (v == INTRO) "概论" else "$v", style = T.sans(16, FontWeight.SemiBold), color = if (sel) T.coverCream else T.ink)
                Text("$n", style = T.sans(11), color = if (sel) T.coverCream.copy(alpha = 0.75f) else T.muted)
            }
        }
    }
}

/** 概论格子的「章号」哨兵值 */
private const val INTRO = -1

@Composable
fun LessonRow(lesson: Lesson, index: Int, badge: String? = null) {
    val store = LocalStore.current; val player = LocalPlayer.current; val nav = LocalNav.current
    val finished = store.isFinished(lesson.id)
    val frac = store.fraction(lesson.id)
    val now = player.isCurrent(lesson) || (!finished && frac > 0)
    val flat = LocalLib.current.ref(lesson.id)?.series?.flat == true
    val parts = listOfNotNull(if (flat) spName(lesson.speakerName) else null, lesson.day).toMutableList()
    if (now && frac > 0) parts.add("听到 ${(frac * 100).toInt()}%")
    else { if (lesson.hasPDF) parts.add(lesson.pdfLabel); if (lesson.hasVideo) parts.add("视频") }
    ListRow(lesson.title, caption = parts.takeIf { it.isNotEmpty() }?.joinToString(" · "), emphasized = now, badge = badge,
        enabled = lesson.audioUrl != null, onClick = { nav.openLesson(lesson.id) },
        leading = {
            Box(Modifier.width(30.dp), contentAlignment = Alignment.Center) {
                when {
                    finished -> Icon(Icons.Default.Check, "已听完", tint = T.done)
                    now -> Icon(if (player.isCurrent(lesson) && player.isPlaying) Icons.AutoMirrored.Filled.VolumeUp else Icons.Default.PlayArrow, null, tint = T.brown)
                    else -> Text("${if (flat) epOf(lesson) ?: index else index}", style = T.sans(15), color = T.muted)
                }
            }
        },
        trailing = { if (now && frac > 0) ProgressLine(frac, Modifier.width(40.dp)); Chevron() })
}
