package app.joshlabs.tingdao.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.ThumbUp
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.joshlabs.tingdao.model.*

fun openUrl(ctx: android.content.Context, url: String) {
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
}

/** 课详情：一课 = 学习单元。没有数据的资料行直接不显示 */
@Composable
fun LessonScreen(lessonId: String) {
    val lib = LocalLib.current; val store = LocalStore.current; val player = LocalPlayer.current; val nav = LocalNav.current
    val ctx = LocalContext.current
    val r = lib.ref(lessonId) ?: return
    val l = r.lesson; val s = r.series
    val idx = s.lessons.indexOf(l) + 1
    val p = store.progress(l.id)
    val notes = store.notesFor(l.id)
    var showTranscript by remember(l.id) { mutableStateOf(false) }
    LaunchedEffect(Transcripts.keyFor(l)) { Transcripts.load(l) }
    val hasTranscript = Transcripts.has(l)
    if (showTranscript) TranscriptDialog(r.book, l, onNeedLogin = { nav.push(Route.Login) }) { showTranscript = false }

    val account = LocalAccount.current
    LaunchedEffect(l.id) { account.ensureLikeCount(l.id) }
    Page(title = r.book.name, actions = {
        TextButton(onClick = { if (!account.toggleLike(l.id)) nav.push(Route.Login) }) {
            Icon(if (l.id in account.myLikes) Icons.Filled.ThumbUp else Icons.Outlined.ThumbUp, "点赞", tint = T.brown)
            if (account.likeCount(l.id) > 0) Text(" ${account.likeCount(l.id)}", style = T.sans(13), color = T.brown)
        }
        IconButton(onClick = { store.toggleFavorite(l.id) }) {
            Icon(if (store.isFavorite(l.id)) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder, "收藏", tint = T.brown)
        }
        LessonShareButton(l)
    }) {
        if (l.cover != null) Box(Modifier.padding(top = 8.dp)) { WideCover(l.cover) { } }
        Text(fullTitle(r.book, l), style = T.serif(28), color = T.brown, modifier = Modifier.padding(top = 8.dp))
        Text(listOfNotNull(l.day, p?.duration?.takeIf { it > 0 }?.let { "${(it / 60).toInt()} 分钟" }, if (p?.finished == true) "已听完" else null).joinToString(" · "),
            style = T.sans(15), color = T.muted, modifier = Modifier.padding(top = 4.dp))
        val title = when {
            player.isCurrent(l) -> "正在播放 · 打开播放页"
            p == null -> "播放"
            p.finished -> "再听一遍"
            p.position > 5 -> "接着听 · 从 ${clock(p.position)}"
            else -> "播放"
        }
        PrimaryButton(title, Modifier.padding(top = 16.dp), enabled = l.audioUrl != null) {
            if (player.isCurrent(l)) { if (!player.isPlaying) player.resume() } else player.play(l, r.book)
            nav.openPlayer()
        }

        val guide = app.joshlabs.tingdao.model.Guides.of(l)
        if (l.hasPDF || l.hasVideo || notes.isNotEmpty() || hasTranscript || guide != null) {
            SectionTitle("本课资料")
            Card {
                if (guide != null) {
                    ListRow(guide.title, caption = guide.caption, onClick = { nav.push(Route.Guide(l.id)) },
                        leading = { RowIcon(Icons.Outlined.Description) }, trailing = { Chevron() })
                    if (hasTranscript || l.hasPDF || l.hasVideo || notes.isNotEmpty()) RowDivider()
                }
                if (hasTranscript) {
                    ListRow("文字版", caption = "本课内容的文字整理，可边听边读", onClick = { showTranscript = true },
                        leading = { RowIcon(Icons.Outlined.Notes) }, trailing = { Chevron() })
                    if (l.hasPDF || l.hasVideo || notes.isNotEmpty()) RowDivider()
                }
                if (l.hasPDF) {
                    val name = runCatching { Uri.decode(Uri.parse(l.fileUrl).lastPathSegment) }.getOrNull()
                    ListRow("${l.pdfLabel} PDF", caption = name, onClick = { openUrl(ctx, l.fileUrl!!) }, leading = { RowIcon(Icons.Outlined.Description) }, trailing = { Chevron() })
                }
                if (l.hasVideo) {
                    if (l.hasPDF) RowDivider()
                    ListRow("视频", caption = "在 YouTube 观看", onClick = { if (player.isPlaying) player.pause(); openUrl(ctx, l.videoUrl!!) },
                        leading = { RowIcon(Icons.Outlined.SmartDisplay) }, trailing = { Chevron() })
                }
                if (notes.isNotEmpty()) {
                    if (l.hasPDF || l.hasVideo) RowDivider()
                    ListRow("我的笔记", caption = "${notes.size} 条", onClick = { nav.push(Route.Notes) }, leading = { RowIcon(Icons.Outlined.Edit) }, trailing = { Chevron() })
                }
            }
        }
        lib.next(l.id)?.let { n ->
            SectionTitle("下一课")
            Card {
                ListRow(fullTitle(r.book, n), caption = n.day, onClick = { nav.openLesson(n.id) },
                    leading = { Text("${idx + 1}", style = T.sans(15), color = T.muted, modifier = Modifier.width(30.dp)) }, trailing = { Chevron() })
            }
        }
        // 讲员名可点，进讲员页（D-11）；所属系列 / 第几课放最下面（D-65）
        Row(Modifier.padding(top = 20.dp)) {
            Text(s.teacher, style = T.sans(15, FontWeight.Medium), color = T.brown, modifier = Modifier.clickable { nav.push(Route.Speaker(l.speakerName)) })
            Text(" · ${r.book.name} · 第 $idx / ${s.lessons.size} 课", style = T.sans(15), color = T.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        // 版权 / 来源说明一律放最下面（D-57）
        SourceNote(l, Modifier.padding(top = 12.dp))
    }
}

@Composable
private fun RowIcon(icon: ImageVector) = Box(Modifier.width(30.dp), contentAlignment = Alignment.Center) { Icon(icon, null, tint = T.brown) }

/** 搜索：书卷名、课次、讲员、日期；结果先书卷后课；简繁互通 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SearchScreen() {
    val lib = LocalLib.current; val nav = LocalNav.current
    var q by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    val (books, found) = remember(q) { lib.search(q) }
    // 主题标签搜出来的课按「点赞 + 收藏」排，一样多保持书卷顺序（稳定排序）；手动输入的搜索不重排
    val account = LocalAccount.current
    val topic = remember(q) { lib.topics.any { it.first == q.trim() } }
    LaunchedEffect(q) { if (topic) account.loadLessonStats(found.map { it.second.id }) }
    val lessons = if (topic) found.sortedByDescending { account.statsScore(it.second.id) } else found

    Page(title = "搜索") {
        Row(Modifier.padding(top = 4.dp).fillMaxWidth().heightIn(min = 44.dp).background(T.soft, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Default.Search, null, tint = T.muted)
            Box(Modifier.weight(1f)) {
                if (q.isEmpty()) Text("书卷、讲员、日期、课次", style = T.sans(17), color = T.muted)
                BasicTextField(q, { q = it }, Modifier.fillMaxWidth().focusRequester(focus), textStyle = T.sans(17).copy(color = T.ink), singleLine = true,
                    cursorBrush = SolidColor(T.brown), keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions {})
            }
            if (q.isNotEmpty()) Icon(Icons.Default.Cancel, "清除", tint = T.muted, modifier = Modifier.clickable { q = "" })
        }
        if (q.isEmpty()) {
            LaunchedEffect(Unit) { account.loadTopicClicks() }
            val topics = account.sortTopics(lib.topics)
            if (topics.isNotEmpty()) {
                SectionTitle("主题排行")
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    topics.forEach { (w, n) ->
                        Row(Modifier.height(36.dp).background(T.surface, CircleShape).border(1.dp, T.line, CircleShape)
                            .clickable { account.hitTopic(w); q = w }.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(w, style = T.sans(15), color = T.ink)
                            Text(" $n", style = T.sans(15), color = T.muted)
                        }
                    }
                }
            }
            SectionTitle("也可以搜")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("高路牧师", lib.latestSunday?.second?.day ?: "2026-09-06", "第 3 课").forEach { s ->
                    Text(s, style = T.sans(15), color = T.ink, modifier = Modifier.height(36.dp).background(T.surface, CircleShape).border(1.dp, T.line, CircleShape)
                        .clickable { q = s }.padding(horizontal = 14.dp).wrapContentHeight())
                }
            }
        } else {
            if (books.isNotEmpty()) {
                SectionTitle("书卷")
                Card {
                    books.forEachIndexed { i, b ->
                        if (i > 0) RowDivider()
                        ListRow(b.name, caption = lib.series(b).joinToString(" · ") { "${it.teacher} ${it.lessons.size} 课" }, onClick = { nav.push(Route.Book(b.slug)) },
                            leading = { BookCover(b, 44.dp) }, trailing = { Chevron() })
                    }
                }
            }
            if (lessons.isNotEmpty()) {
                SectionTitle("课程")
                Card {
                    lessons.forEachIndexed { i, (b, l) ->
                        if (i > 0) RowDivider()
                        ListRow(fullTitle(b, l), caption = listOfNotNull(l.teacherName, b.name, l.day, if (topic) account.statsLabel(l.id) else null).joinToString(" · "), onClick = { nav.openLesson(l.id) }, trailing = { Chevron() })
                    }
                }
            }
            if (books.isEmpty() && lessons.isEmpty()) Empty("没有找到「$q」")
        }
    }
}

/**
 * 我的：个人收听统计、笔记、收藏、收听记录、设置、账号同步与更多同系 App（已彻底移除等级、XP、印章与奖牌体系）。
 */
@Composable
fun StudyScreen() {
    val lib = LocalLib.current; val store = LocalStore.current; val nav = LocalNav.current; val player = LocalPlayer.current
    val allSeries = lib.books.flatMap { lib.series(it) }
    val inProgress = allSeries.count { store.lastPlayed(it) != null && store.done(it) < it.lessons.size }
    val ctx = androidx.compose.ui.platform.LocalContext.current
    Page(title = "我的", onRefresh = { refreshLibraryNow(ctx) }) {
        Row(Modifier.padding(bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Stat(store.finishedCount, "已听完课"); Stat(inProgress, "在学系列"); Stat(store.favorites.size + store.marks.size, "收藏与金句")
        }
        SectionTitle("笔记")
        Card {
            val notes = store.notes.take(3)
            if (notes.isEmpty()) ListRow("笔记", onClick = { nav.push(Route.Notes) }, leading = { RowIcon(Icons.Outlined.Edit) },
                trailing = { Text("0", style = T.sans(15), color = T.muted); Chevron() })
            else {
                notes.forEach { n ->
                    val r = lib.ref(n.lessonId)
                    ListRow(n.text, caption = (r?.let { fullTitle(it.book, it.lesson) } ?: "已下架的课") + " · " + clock(n.time),
                        onClick = { nav.push(Route.Notes) }, leading = { RowIcon(Icons.Outlined.Edit) }, trailing = { Chevron() })
                    RowDivider()
                }
                MoreRow(store.notes.size) { nav.push(Route.Notes) }
            }
        }
        SectionTitle("收藏")
        Card {
            val favs = store.favorites.take(3).mapNotNull { f -> lib.ref(f.lessonId)?.let { it to f } }
            // 文字版里长按收藏的句子（D-26）：最近 3 句，原文直接展示，点一下从那段播
            val marks = store.marks.mapNotNull { m -> lib.ref(m.lessonId)?.let { it to m } }
            if (favs.isEmpty() && marks.isEmpty()) ListRow("收藏", onClick = { nav.push(Route.Favorites) }, leading = { RowIcon(Icons.Outlined.FavoriteBorder) },
                trailing = { Text("0", style = T.sans(15), color = T.muted); Chevron() })
            else {
                marks.take(3).forEach { (r, m) ->
                    MarkRow(m, "${fullTitle(r.book, r.lesson)} · ${clock(m.s)}") { player.play(r.lesson, r.book, m.s); nav.openPlayer() }
                    RowDivider()
                }
                favs.forEach { (r, f) ->
                    ListRow(fullTitle(r.book, r.lesson), caption = favCaption(r.book, r.lesson, f),
                        onClick = { openFavorite(r.book, r.lesson, f, player, nav) },
                        leading = { Cover(if (r.book.category == "主日") "主" else r.book.initial, 44.dp, category = r.book.category) },
                        trailing = { Chevron() })
                    RowDivider()
                }
                MoreRow(store.favorites.size + marks.size) { nav.push(Route.Favorites) }
            }
        }
        SectionTitle("收听")
        Card {
            val recent = store.history.take(3).mapNotNull { h -> lib.ref(h.first)?.let { it to h.second } }
            if (recent.isEmpty()) ListRow("收听记录", onClick = { nav.push(Route.History) }, leading = { RowIcon(Icons.Outlined.Schedule) }, trailing = { Chevron() })
            else {
                recent.forEach { (r, p) ->
                    ListRow(fullTitle(r.book, r.lesson), caption = "${r.lesson.teacherName} · " + if (p.finished) "已听完" else "听到 ${(p.fraction * 100).toInt()}%",
                        onClick = { nav.openLesson(r.lesson.id) },
                        leading = { BookCover(r.book, 44.dp) },
                        trailing = { Text(monthDay(p.lastPlayed), style = T.sans(13), color = T.muted) })
                    RowDivider()
                }
                MoreRow(store.history.size) { nav.push(Route.History) }
            }
        }
        SectionTitle("设置")
        Card {
            ListRow("自动连播下一课", caption = "本课结束后自动播放同系列下一课",
                onClick = { store.autoNext = !store.autoNext },
                trailing = { BrownSwitch(store.autoNext) { store.autoNext = it } })
            RowDivider()
            ListRow("大字模式", onClick = { store.bigType = !store.bigType }, trailing = { BrownSwitch(store.bigType) { store.bigType = it } })
            RowDivider()
            EnglishRow()
            RowDivider()
            UpdateRow()
        }
        AccountSection()
        SiblingAppsSection()
        AppVersionLine()
    }
}

/** 页面底部小字「版本 0.2.6 (8) · 9月24日」：日期是这台手机上次装/更新的时间，排查问题时先看这一行 */
@Composable
private fun AppVersionLine() {
    val context = LocalContext.current
    val text = remember {
        runCatching {
            val pi = context.packageManager.getPackageInfo(context.packageName, 0)
            val code = if (android.os.Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
            val day = java.text.SimpleDateFormat("M月d日", java.util.Locale.CHINA).format(java.util.Date(pi.lastUpdateTime))
            "版本 ${pi.versionName} ($code) · $day"
        }.getOrDefault("")
    }
    Text(text, style = T.sans(12), color = T.muted, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
}

/** 「查看全部 N 条」，接在各分区最近 3 条后面 */
@Composable
private fun MoreRow(count: Int, onClick: () -> Unit) =
    ListRow("查看全部 $count 条", onClick = onClick, trailing = { Chevron() })

@Composable
private fun BrownSwitch(v: Boolean, set: (Boolean) -> Unit) = Switch(v, set, colors = SwitchDefaults.colors(
    checkedTrackColor = T.brown, checkedThumbColor = T.cream, uncheckedTrackColor = T.track, uncheckedThumbColor = T.surface, uncheckedBorderColor = T.line))

@Composable
private fun RowScope.Stat(n: Int, label: String) {
    Column(Modifier.weight(1f).background(T.surface, RoundedCornerShape(T.rCard)).border(1.dp, T.line, RoundedCornerShape(T.rCard)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text("$n", style = T.sans(22, FontWeight.Bold), color = T.brown)
        Text(label, style = T.sans(13), color = T.muted)
    }
}

/** 左滑删除行（对应 iOS swipeActions） */
@Composable
private fun SwipeRow(label: String, onDelete: () -> Unit, content: @Composable () -> Unit) {
    val state = rememberSwipeToDismissBoxState(confirmValueChange = { if (it == SwipeToDismissBoxValue.EndToStart) { onDelete(); true } else false })
    SwipeToDismissBox(state, enableDismissFromStartToEnd = false, backgroundContent = {
        if (state.dismissDirection == SwipeToDismissBoxValue.EndToStart) Box(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color(0xFFC0392B)).padding(horizontal = 16.dp), contentAlignment = Alignment.CenterEnd) {
            Text(label, style = T.sans(15, FontWeight.SemiBold), color = androidx.compose.ui.graphics.Color.White)
        }
    }) { Box(Modifier.background(T.surface)) { content() } }
}

private fun favCaption(book: Book, lesson: Lesson, f: Favorite) =
    "${lesson.teacherName} · " + (lesson.day ?: book.name) + (f.t?.let { " · 从 ${clock(it)} 听" } ?: "")

/** 整课收藏点进课详情；长按文字版收藏的（有 t）直接从那一段播（2026-09-24）；文字版不再自动弹（D-16），点「文字版」进去跟读会滚到这段 */
private fun openFavorite(book: Book, lesson: Lesson, f: Favorite, player: Player, nav: Nav) {
    val t = f.t
    if (t == null) nav.openLesson(lesson.id) else { player.play(lesson, book, t); nav.openPlayer() }
}

/** 收藏的一句（D-26）：原文带荧光笔底色，下面一行小字（哪一课 / 时间），点一下从那段播 */
@Composable
private fun MarkRow(m: Mark, caption: String, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(m.q, style = T.serif(16, FontWeight.Normal).copy(lineHeight = 26.sp, background = T.mark), color = T.ink, maxLines = 4, overflow = TextOverflow.Ellipsis)
        Text("▶ $caption", style = T.sans(13), color = T.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * 收藏：上面是文字版里长按收藏的句子（D-26），按课分组、最近收藏过的课在前，点一句从那段播，左滑取消；
 * 下面是收藏的课，按收藏时间倒序，行尾 ▶︎ 直接播放，点行进课详情（旧版段落收藏直接从那段播），左滑取消。
 */
@Composable
fun FavoritesScreen() {
    val lib = LocalLib.current; val store = LocalStore.current; val player = LocalPlayer.current; val nav = LocalNav.current
    Page(title = "收藏") {
        val favs = store.favorites.mapNotNull { f -> lib.ref(f.lessonId)?.let { it to f } }
        val groups = store.marks.groupBy { it.lessonId }.mapNotNull { (id, ms) -> lib.ref(id)?.let { it to ms.sortedWith(compareBy<Mark>({ it.s }, { it.i })) } }
        if (favs.isEmpty() && groups.isEmpty()) Empty("在课详情或播放页点 ♡ 收藏；在文字版里长按一句，可以收藏那一句", Modifier.padding(top = 80.dp))
        groups.forEach { (r, ms) ->
            SectionTitle("${fullTitle(r.book, r.lesson)} · ${r.lesson.teacherName}")
            Card {
                ms.forEachIndexed { i, m ->
                    if (i > 0) RowDivider()
                    key(m.key) {
                        SwipeRow("取消收藏", { store.removeMark(m) }) {
                            MarkRow(m, clock(m.s)) { player.play(r.lesson, r.book, m.s); nav.openPlayer() }
                        }
                    }
                }
            }
        }
        if (favs.isNotEmpty() && groups.isNotEmpty()) SectionTitle("收藏的课")
        if (favs.isNotEmpty()) Card {
            favs.forEachIndexed { i, (r, f) ->
                if (i > 0) RowDivider()
                key(r.lesson.id) {
                    SwipeRow("取消收藏", { store.toggleFavorite(r.lesson.id) }) {
                        val sunday = r.book.category == "主日"
                        ListRow(fullTitle(r.book, r.lesson), caption = favCaption(r.book, r.lesson, f),
                            onClick = { openFavorite(r.book, r.lesson, f, player, nav) },
                            leading = { Cover(if (sunday) "主" else r.book.initial, 44.dp, category = r.book.category) },
                            trailing = { IconButton(onClick = { player.play(r.lesson, r.book, f.t) }) { Icon(Icons.Default.PlayArrow, "播放", tint = T.brown) } })
                    }
                }
            }
        }
    }
}

/** 笔记：按课分组，点时间胶囊从该时间点开始播放 */
@Composable
fun NotesScreen() {
    val lib = LocalLib.current; val store = LocalStore.current; val player = LocalPlayer.current
    Page(title = "笔记") {
        val groups = store.notes.groupBy { it.lessonId }.entries.sortedByDescending { e -> e.value.maxOf { it.created } }
        if (groups.isEmpty()) Empty("在播放页点「记一句」，会自动带上时间点", Modifier.padding(top = 80.dp))
        var confirm by remember { mutableStateOf<Note?>(null) }
        groups.forEach { (id, notes) ->
            // 课找不到（下架了）也照样列出来，至少能看、能删；时间胶囊只显示不能点
            val r = lib.ref(id)
            SectionTitle(if (r != null) "${fullTitle(r.book, r.lesson)} · ${r.lesson.teacherName}" else "已下架的课")
            Card {
                notes.sortedBy { it.time }.forEachIndexed { i, n ->
                    if (i > 0) RowDivider()
                    key(n.id) {
                        SwipeRow("删除", { store.deleteNote(n.id) }) {
                            Column(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(clock(n.time), style = T.sans(13, FontWeight.SemiBold).copy(fontFeatureSettings = "tnum"), color = if (r != null) T.brown else T.muted,
                                        modifier = Modifier.background(T.soft, CircleShape).then(if (r != null) Modifier.clickable { player.play(r.lesson, r.book, n.time) } else Modifier).padding(horizontal = 10.dp, vertical = 6.dp))
                                    Spacer(Modifier.weight(1f))
                                    Text(monthDay(n.created), style = T.sans(13), color = T.muted)
                                    // 左滑删除不好发现，和网页一样在日期旁放一个看得见的「删除」（先确认）
                                    Text("删除", style = T.sans(13), color = T.muted,
                                        modifier = Modifier.padding(start = 4.dp).clip(CircleShape).clickable { confirm = n }.padding(horizontal = 8.dp, vertical = 6.dp))
                                }
                                Text(n.text, style = T.serif(17, FontWeight.Normal), color = T.ink)
                            }
                        }
                    }
                }
            }
        }
        confirm?.let { n ->
            AlertDialog(
                onDismissRequest = { confirm = null },
                title = { Text("删除这条笔记？") },
                text = { Text(n.text, maxLines = 3, overflow = TextOverflow.Ellipsis) },
                confirmButton = { TextButton({ store.deleteNote(n.id); confirm = null }) { Text("删除", color = Color(0xFFC0392B)) } },
                dismissButton = { TextButton({ confirm = null }) { Text("取消", color = T.brown) } },
                containerColor = T.surface,
            )
        }
    }
}

@Composable
fun HistoryScreen() {
    val lib = LocalLib.current; val store = LocalStore.current; val nav = LocalNav.current
    Page(title = "收听记录") {
        val items = store.history.take(100).mapNotNull { h -> lib.ref(h.first)?.let { it to h.second } }
        if (items.isEmpty()) Empty("还没有收听记录", Modifier.padding(top = 80.dp))
        else Card {
            items.forEachIndexed { i, (r, p) ->
                if (i > 0) RowDivider()
                ListRow(fullTitle(r.book, r.lesson), caption = "${r.lesson.teacherName} · " + if (p.finished) "已听完" else "听到 ${(p.fraction * 100).toInt()}%",
                    onClick = { nav.openLesson(r.lesson.id) }, leading = { BookCover(r.book, 44.dp) },
                    trailing = { Text(monthDay(p.lastPlayed), style = T.sans(13), color = T.muted) })
            }
        }
    }
}


/**
 * 设置里的「英文讲道」开关（默认关，见 docs/DECISIONS.md）。
 * 打开时先拉一次课程表（约 2MB，不在安装包里），拿到再重建 Library，「英文」分类才出现。
 */
@Composable
private fun EnglishRow() {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val application = ctx.applicationContext as app.joshlabs.tingdao.TingdaoApplication
    var on by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(app.joshlabs.tingdao.model.EnglishSermons.enabled(ctx)) }
    var loading by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    var error by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<String?>(null) }
    fun set(v: Boolean) {
        if (loading) return
        on = v
        error = null
        app.joshlabs.tingdao.model.EnglishSermons.setEnabled(ctx, v)
        if (v && !app.joshlabs.tingdao.model.EnglishSermons.downloaded(ctx)) {
            loading = true
            scope.launch {
                val ok = app.joshlabs.tingdao.model.EnglishSermons.fetch(ctx)
                loading = false
                if (ok) application.reloadLibrary() else error = "英文课程表下载失败，检查网络后再打开"
            }
        } else {
            application.reloadLibrary()
        }
    }
    val caption = when {
        loading -> "正在下载课程表…"
        error != null -> error!!
        else -> "John MacArthur 英文原声，打开后在「英文」分类里"
    }
    ListRow("英文讲道", caption = caption, onClick = { set(!on) },
        trailing = {
            if (loading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = T.brown)
            BrownSwitch(on) { set(it) }
        })
}

/** 设置里的「检查更新」：点了立刻拉线上课程数据，拿到新的当场换掉（见 docs/DECISIONS.md） */
@Composable
private fun UpdateRow() {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    var checking by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    val stamp = app.joshlabs.tingdao.model.LibraryUpdate.lastUpdated(ctx)
    val caption = if (stamp == 0L) "课程数据用的是安装时那份"
        else "上次检查 " + java.text.SimpleDateFormat("M月d日 HH:mm", java.util.Locale.CHINA).format(java.util.Date(stamp))
    ListRow("检查更新", caption = caption, onClick = {
        if (!checking) {
            checking = true
            (ctx as? android.app.Activity)?.let { app.joshlabs.tingdao.UpdateChecker.check(it, manual = true) }
            scope.launch { refreshLibraryNow(ctx); checking = false }
        }
    }, trailing = { if (checking) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = T.brown) else Chevron() })
}
