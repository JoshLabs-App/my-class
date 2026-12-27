package app.joshlabs.tingdao.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.text.withStyle
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.ThumbUp
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.automirrored.outlined.PlaylistPlay
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.joshlabs.tingdao.model.Transcripts
import app.joshlabs.tingdao.model.clock
import app.joshlabs.tingdao.model.fullTitle

/** 播放页：播放键 88dp，±15 秒 64dp；深色跟随系统 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlayerScreen(onClose: () -> Unit, onOpenRoute: (Route) -> Unit) {
    val lib = LocalLib.current; val store = LocalStore.current; val player = LocalPlayer.current
    val ctx = LocalContext.current
    val (book, lesson) = player.current ?: return
    val s = lib.ref(lesson.id)?.series
    // 听道笔记（D-44）：朗读就是读这篇笔记，打开播放页就直接盖上文字版跟着高亮
    var showTranscript by remember(lesson.id) { mutableStateOf(book.category == "笔记") }
    // 切音频版本后文字版跟着换（Hope D-7）。文字版不自动弹，要看自己点「文字版 · 边听边读」
    // （Josh 2026-09-30，D-16；原 2026-09-21 自动弹已作废）
    LaunchedEffect(Transcripts.keyFor(lesson)) { Transcripts.load(lesson) }
    if (showTranscript) TranscriptDialog(book, lesson, onNeedLogin = { showTranscript = false; onOpenRoute(Route.Login) }) { showTranscript = false }
    val idx = (s?.lessons?.indexOf(lesson) ?: 0) + 1
    val account = LocalAccount.current
    LaunchedEffect(lesson.id) { account.ensureLikeCount(lesson.id) }
    var noting by remember { mutableStateOf(false) }
    // 报错（D-59）：点下去那一刻的时间点；不用登录
    var reportAt by remember { mutableStateOf<Double?>(null) }
    var noteText by remember { mutableStateOf("") }
    var noteAt by remember { mutableDoubleStateOf(0.0) }

    val hasTs = Transcripts.has(lesson)

    Column(Modifier.fillMaxSize().padding(horizontal = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onClose, Modifier.size(T.hit)) { Icon(Icons.Default.KeyboardArrowDown, "收起", tint = T.brown, modifier = Modifier.size(30.dp)) }
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                if (hasTs) {
                    Row(
                        Modifier
                            .background(T.soft, RoundedCornerShape(999.dp))
                            .border(1.dp, T.line, RoundedCornerShape(999.dp))
                            .padding(3.dp),
                    ) {
                        Text(
                            "播放器",
                            style = T.sans(13, FontWeight.SemiBold),
                            color = T.cream,
                            modifier = Modifier
                                .background(T.brown, RoundedCornerShape(999.dp))
                                .padding(horizontal = 14.dp, vertical = 5.dp),
                        )
                        Text(
                            "文稿同屏",
                            style = T.sans(13, FontWeight.Medium),
                            color = T.muted,
                            modifier = Modifier
                                .clickable { showTranscript = true }
                                .padding(horizontal = 14.dp, vertical = 5.dp),
                        )
                    }
                } else {
                    Text("${book.name} · $idx / ${s?.lessons?.size ?: 1}", style = T.sans(15, FontWeight.SemiBold), color = T.muted, textAlign = TextAlign.Center)
                }
            }
            LessonShareButton(lesson, Modifier.size(T.hit))
        }
        Spacer(Modifier.weight(1f).heightIn(min = 10.dp))
        if (lesson.cover != null) WideCover(lesson.cover) { Cover(book.initial, 216.dp, category = book.category, title = book.name) }
        else Cover(book.initial, 216.dp, category = book.category, title = book.name)
        Spacer(Modifier.weight(1f).heightIn(min = 10.dp))
        Text(fullTitle(book, lesson), style = T.serif(25), color = T.brown, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(listOfNotNull("${book.name} · $idx/${s?.lessons?.size ?: 1}", lesson.teacher, lesson.day).joinToString(" · "), style = T.sans(14), color = T.muted, modifier = Modifier.padding(top = 6.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        // 来源声明只留一行（D-41），点了打开文字版看完整说明
        app.joshlabs.tingdao.model.Sources.of(lesson)?.let { n ->
            Text("合成配音，非讲员本人 · 原讲道 © ${n.org}", style = T.sans(12), color = T.muted.copy(alpha = 0.85f),
                modifier = Modifier.padding(top = 4.dp).clickable { showTranscript = true }.padding(horizontal = 8.dp, vertical = 2.dp))
        }
        Box(Modifier.padding(top = 24.dp)) { Scrubber(player.time, player.duration, playing = player.isPlaying) { player.seek(it) } }

        Transport(player.isPlaying, player::toggle, player::skip, TransportStyle.Full, fwd = 30.0, modifier = Modifier.padding(top = 10.dp))

        Row(Modifier.padding(top = 20.dp).fillMaxWidth()) {
            val r = player.rate
            Tool(label = { Text(if (r == 1f || r == 1.5f) "%.1f×".format(r) else "%.2f×".format(r), style = T.sans(17, FontWeight.SemiBold), color = T.brown) }, caption = "倍速") { player.cycleRate() }
            Tool(Icons.Outlined.EditNote, "记一句") { noteAt = player.noteTimestamp; noteText = ""; noting = true }
            Tool(if (lesson.id in account.myLikes) Icons.Filled.ThumbUp else Icons.Outlined.ThumbUp,
                if (account.likeCount(lesson.id) > 0) "${account.likeCount(lesson.id)}" else "点赞") { if (!account.toggleLike(lesson.id)) onOpenRoute(Route.Login) }
            Tool(if (store.isFavorite(lesson.id)) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder, "收藏") {
                store.toggleFavorite(lesson.id)
            }
            Tool(Icons.Default.SkipNext, "下一课", enabled = player.nextLesson != null) { player.playNext() }
        }

        // 第二排图标（D-41）：文字版 / 连播 / 线路 / 报错，和上一排同款；每格和上排同宽、居中
        val hasTs = Transcripts.has(lesson)
        val n2 = 2 + (if (hasTs) 1 else 0) + (if (lesson.originalAudioUrl != null) 1 else 0)
        Row(Modifier.padding(top = 6.dp).fillMaxWidth(n2 / 5f)) {
            if (hasTs) Tool(Icons.Outlined.Article, "文字版") { showTranscript = true }
            Tool(Icons.AutoMirrored.Outlined.PlaylistPlay, if (store.autoNext) "连播 开" else "连播 关", dim = !store.autoNext) { store.autoNext = !store.autoNext }
            if (lesson.originalAudioUrl != null) Tool(Icons.Outlined.GraphicEq, if (player.useOriginal) "官网原音频" else "降噪版") { player.switchLine() }
            Tool(Icons.Outlined.Feedback, "报错") { reportAt = player.time }
        }
        if (lesson.audioAlts.isNotEmpty()) {
            // 音频版本：中文 / 英文原声 / 中英交替（D-7），当前那个实心
            val cur = player.altOf(lesson)?.label ?: lesson.audioLabel
            Row(
                Modifier.padding(top = 14.dp)
                    .border(1.dp, T.muted.copy(alpha = 0.35f), androidx.compose.foundation.shape.RoundedCornerShape(50))
                    .padding(3.dp),
            ) {
                (listOf(lesson.audioLabel) + lesson.audioAlts.map { it.label }).forEach { n ->
                    val on = n == cur
                    Text(
                        n, style = T.sans(13, if (on) FontWeight.SemiBold else FontWeight.Normal),
                        color = if (on) T.surface else T.muted,
                        modifier = Modifier
                            .background(if (on) T.brown else androidx.compose.ui.graphics.Color.Transparent, androidx.compose.foundation.shape.RoundedCornerShape(50))
                            .clickable { player.switchAlt(n) }
                            .padding(horizontal = 14.dp, vertical = 6.dp),
                    )
                }
            }
        }
        val next = player.nextLesson
        when {
            player.loadFailed -> Text("这课音频暂时打不开，稍后再试", style = T.sans(15, FontWeight.Medium), color = T.brown, modifier = Modifier.padding(top = 14.dp))
            player.inIntro -> Text("正在播放来源声明，随后开始本课（拖动或快进可跳过）", style = T.sans(13), color = T.muted, modifier = Modifier.padding(top = 14.dp))
            next != null && store.autoNext -> Text("听完自动播放 ${next.title}", style = T.sans(13), color = T.muted, modifier = Modifier.padding(top = 14.dp))
        }
        // 本课学习（D-65）：小组讨论 / PDF / 视频 / 我的笔记，一排小按钮；点了收起播放页，音频照放。文字版在第二排图标里
        val guide = app.joshlabs.tingdao.model.Guides.of(lesson)
        val myNotes = store.notesFor(lesson.id)
        if (guide != null || lesson.hasPDF || lesson.hasVideo || myNotes.isNotEmpty()) {
            Row(Modifier.padding(top = 14.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("本课学习", style = T.sans(13), color = T.muted)
                if (guide != null) StudyPill("小组讨论") { onOpenRoute(Route.Guide(lesson.id)) }
                if (lesson.hasPDF) StudyPill("${lesson.pdfLabel} PDF") { openUrl(ctx, lesson.fileUrl!!) }
                if (lesson.hasVideo) StudyPill("视频") { if (player.isPlaying) player.pause(); openUrl(ctx, lesson.videoUrl!!) }
                if (myNotes.isNotEmpty()) StudyPill("我的笔记 ${myNotes.size}") { onOpenRoute(Route.Notes) }
            }
        }
        Spacer(Modifier.weight(1f).heightIn(min = 16.dp))
    }

    reportAt?.let { at ->
        // 报的是「刚才听到的」：往回让 3 秒找那一段；文字版没加载就只带时间点
        val seg = remember(at) { Transcripts.segments(lesson)?.lastOrNull { it.s <= maxOf(0.0, at - 3) } }
        SpotReportSheet(lesson.id, at, seg?.s, seg?.t, Transcripts.keyFor(lesson)) { reportAt = null }
    }

    if (noting) {
        // 记一句：不暂停音频；时间点已回退 5 秒
        ModalBottomSheet(onDismissRequest = { noting = false }, containerColor = T.cream, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
            val focus = remember { FocusRequester() }
            LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
            Column(Modifier.padding(horizontal = 20.dp).padding(bottom = 24.dp).imePadding(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { noting = false }) { Text("取消", style = T.sans(17), color = T.brown) }
                    Text("记一句 · ${clock(noteAt)}", style = T.sans(17, FontWeight.SemiBold), color = T.ink, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                    TextButton(onClick = { store.addNote(lesson.id, noteAt, noteText); noting = false }, enabled = noteText.isNotBlank()) {
                        Text("保存", style = T.sans(17, FontWeight.Bold), color = T.brown.copy(alpha = if (noteText.isNotBlank()) 1f else 0.4f))
                    }
                }
                Box(Modifier.fillMaxWidth().heightIn(min = 110.dp).background(T.surface, RoundedCornerShape(12.dp)).border(1.dp, T.line, RoundedCornerShape(12.dp)).padding(12.dp)) {
                    if (noteText.isEmpty()) Text("说一句或写一句", style = T.sans(17, FontWeight.Normal), color = T.muted)
                    BasicTextField(noteText, { noteText = it }, Modifier.fillMaxWidth().focusRequester(focus), textStyle = T.sans(17, FontWeight.Normal).copy(color = T.ink), cursorBrush = SolidColor(T.brown))
                }
                Text("以后从 ${clock(noteAt)} 开始播放 · 可用键盘语音输入 · 音频不暂停", style = T.sans(13), color = T.muted)
            }
        }
    }
}

@Composable
private fun StudyPill(label: String, onClick: () -> Unit) =
    Text(label, style = T.sans(14, FontWeight.Medium), color = T.brown,
        modifier = Modifier.border(1.dp, T.brown.copy(alpha = 0.4f), RoundedCornerShape(50)).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 8.dp))

/** 「后退 15 秒」图标水平翻转当「前进 15 秒」用；播放页和迷你条共用 */
internal fun Modifier.graphicsFlip() = this.then(Modifier.graphicsLayer { scaleX = -1f })

@Composable
private fun RowScope.Tool(icon: ImageVector, caption: String, enabled: Boolean = true, dim: Boolean = false, onClick: () -> Unit) =
    Tool(label = { Icon(icon, null, tint = if (dim) T.muted else T.brown, modifier = Modifier.size(24.dp)) }, caption = caption, enabled = enabled, dim = dim, onClick = onClick)

@Composable
private fun RowScope.Tool(label: @Composable () -> Unit, caption: String, enabled: Boolean = true, dim: Boolean = false, onClick: () -> Unit) {
    Column(Modifier.weight(1f).heightIn(min = 56.dp).alpha(if (enabled) 1f else 0.4f).clickable(enabled = enabled, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Box(Modifier.height(26.dp), contentAlignment = Alignment.Center) { label() }
        Text(caption, style = T.sans(13), color = if (dim) T.muted else T.brown, modifier = Modifier.padding(top = 4.dp))
    }
}
