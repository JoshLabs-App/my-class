package app.joshlabs.tingdao.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.media3.common.MediaItem
import androidx.media3.common.Player as MPlayer
import androidx.media3.exoplayer.ExoPlayer
import app.joshlabs.tingdao.model.Endpoints
import app.joshlabs.tingdao.model.SermonNote
import app.joshlabs.tingdao.model.SermonNotes
import app.joshlabs.tingdao.model.clock
import app.joshlabs.tingdao.model.fullTitle
import kotlinx.coroutines.delay

// 听道笔记专栏（D-40）：首页一栏、全部列表、阅读页（朗读播放条 + 正文 + 出处）

// D-44：首页一栏 / 列表页改成「笔记专辑」封面（一个讲道系列一张），点进去和讲道专辑一样列课、播放、跟读

@Composable
fun SermonNotesSection() {
    val list = LocalLib.current.booksIn("笔记")
    if (list.isEmpty()) return
    val nav = LocalNav.current
    Row(Modifier.fillMaxWidth().padding(top = 22.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("听道笔记", style = T.sans(15, FontWeight.SemiBold), color = T.muted)
        Spacer(Modifier.weight(1f))
        if (list.size > 6) Text("看更多", style = T.sans(13), color = T.muted, modifier = Modifier.clickable { nav.push(Route.SermonNotes) })
    }
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        list.take(6).forEach { AlbumTile(it, Modifier.width(132.dp)) }
    }
}

@Composable
fun SermonNotesScreen() {
    Page(title = "听道笔记") {
        Text("讲道的要点笔记，配男声朗读，可以边听边看。按原讲道提炼，不是讲员本人的讲话。", style = T.sans(14), color = T.muted, modifier = Modifier.padding(bottom = 12.dp))
        AlbumGrid(LocalLib.current.booksIn("笔记"))
    }
}

@Composable
fun SermonNoteScreen(id: String) {
    val ctx = LocalContext.current
    val n = SermonNotes.byId(id)
    // 旧入口（D-40）：笔记已经是专辑里的一课（D-44），有朗读的直接换成那一课
    val lib = LocalLib.current; val nav = LocalNav.current
    val l = remember(id, lib) { lib.booksIn("笔记").flatMap { it.lessons }.firstOrNull { it.noteId == id } }
    if (l != null) { LaunchedEffect(l.id) { nav.pop(); nav.push(Route.Lesson(l.id)) }; return }
    var md by remember(id) { mutableStateOf<String?>(null) }
    var failed by remember(id) { mutableStateOf(false) }
    LaunchedEffect(id, n) { if (n != null) { md = SermonNotes.text(ctx, n); failed = md == null } }
    Page(title = "听道笔记", scroll = false) {
        if (n == null) { Text("这篇笔记暂时打不开", style = T.sans(15), color = T.muted, modifier = Modifier.padding(16.dp)); return@Page }
        n.audio?.let { NoteAudioBar(Endpoints.audioUrl(it) ?: return@let, n.dur) }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 40.dp)) {
            when {
                md != null -> MarkdownBody(md!!)
                failed -> Text("笔记暂时打不开，稍后再试", style = T.sans(15), color = T.muted, modifier = Modifier.padding(top = 16.dp))
                else -> Text("正在取笔记…", style = T.sans(15), color = T.muted, modifier = Modifier.padding(top = 16.dp))
            }
        }
    }
}

/** 讲道后小组讨论（D-64）：阅读页，底部「回到讲道」 */
@Composable
fun GuideScreen(lessonId: String) {
    val ctx = LocalContext.current
    val nav = LocalNav.current
    val r = LocalLib.current.ref(lessonId)
    val g = r?.let { app.joshlabs.tingdao.model.Guides.of(it.lesson) }
    var md by remember(lessonId) { mutableStateOf<String?>(null) }
    var failed by remember(lessonId) { mutableStateOf(false) }
    LaunchedEffect(lessonId, g) { if (g != null) { md = app.joshlabs.tingdao.model.Guides.text(ctx, g); failed = md == null } }
    Page(title = g?.title ?: "小组讨论", scroll = false) {
        if (r == null || g == null) { Text("这份资料暂时打不开", style = T.sans(15), color = T.muted, modifier = Modifier.padding(16.dp)); return@Page }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 40.dp)) {
            // 顶上：讲道信息 + 播放 / 打开播放页 / 复制链接（JOSHUA 2026-10-22，同网页 pageGuide；D-142）
            val player = LocalPlayer.current
            val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
            Text("讲道：" + fullTitle(r.book, r.lesson) + " · " + r.lesson.speakerName, style = T.sans(13), color = T.muted, modifier = Modifier.padding(top = 8.dp, bottom = 10.dp))
            if (r.lesson.audioUrl != null) {
                PrimaryButton("播放讲道音频") { if (!player.isCurrent(r.lesson)) player.play(r.lesson, r.book) else if (!player.isPlaying) player.resume() }
                Row(Modifier.padding(top = 10.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    PrimaryButton("打开播放页", Modifier.weight(1f), ghost = true) { nav.openLesson(r.lesson.id) }
                    PrimaryButton("复制链接", Modifier.weight(1f), ghost = true) {
                        clipboard.setText(AnnotatedString(Endpoints.data + "#/guide/" + app.joshlabs.tingdao.model.hashKey(r.lesson.id)))
                        android.widget.Toast.makeText(ctx, "链接已复制", android.widget.Toast.LENGTH_SHORT).show()
                    }
                }
            }
            when {
                md != null -> MarkdownBody(md!!)
                failed -> Text("资料暂时打不开，稍后再试", style = T.sans(15), color = T.muted, modifier = Modifier.padding(top = 16.dp))
                else -> Text("正在取资料…", style = T.sans(15), color = T.muted, modifier = Modifier.padding(top = 16.dp))
            }
            Card(Modifier.padding(top = 16.dp)) {
                ListRow("回到讲道", caption = fullTitle(r.book, r.lesson), onClick = { nav.openLesson(r.lesson.id) },
                    leading = { Icon(Icons.Default.PlayArrow, null, tint = T.brown) }, trailing = { Chevron() })
            }
        }
    }
}

/** 朗读播放条：页内自己的播放器，离开页面就停；开始放时把主播放器停掉，同时只响一个 */
@Composable
private fun NoteAudioBar(url: String, dur: Double) {
    val ctx = LocalContext.current
    val main = LocalPlayer.current
    val exo = remember(url) { ExoPlayer.Builder(ctx).build().apply { setMediaItem(MediaItem.fromUri(Uri.parse(url))); prepare() } }
    var playing by remember { mutableStateOf(false) }
    var pos by remember { mutableStateOf(0.0) }
    var total by remember { mutableStateOf(dur) }
    DisposableEffect(exo) {
        val l = object : MPlayer.Listener { override fun onIsPlayingChanged(isPlaying: Boolean) { playing = isPlaying } }
        exo.addListener(l)
        onDispose { exo.removeListener(l); exo.release() }
    }
    LaunchedEffect(exo) {
        while (true) {
            pos = exo.currentPosition / 1000.0
            exo.duration.takeIf { it > 0 }?.let { total = it / 1000.0 }
            delay(500)
        }
    }
    Row(Modifier.padding(horizontal = 16.dp, vertical = 6.dp).fillMaxWidth().background(T.surface, RoundedCornerShape(14.dp))
        .border(1.dp, T.line, RoundedCornerShape(14.dp)).padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Transport(playing, {
            if (exo.isPlaying) exo.pause() else { if (main.isPlaying) main.pause(); if (exo.playbackState == MPlayer.STATE_ENDED) exo.seekTo(0); exo.play() }
        }, back = 0.0, fwd = 0.0)
        Column(Modifier.weight(1f).padding(start = 10.dp)) {
            Text("朗读", style = T.sans(12), color = T.muted)
            Scrubber(pos, total, playing) { exo.seekTo((it * 1000).toLong()); pos = it }
        }
    }
}

/** 笔记用的极简 Markdown：# 标题、---、（嵌套）列表、**加粗**、网址可点；段内换行保留 */
@Composable
internal fun MarkdownBody(md: String) {
    val uri = LocalUriHandler.current
    val accent = T.brown
    fun inline(t: String): AnnotatedString = buildAnnotatedString {
        var rest = t
        while (true) {
            val i = rest.indexOf("**"); val j = if (i >= 0) rest.indexOf("**", i + 2) else -1
            if (i < 0 || j < 0) { append(rest); break }
            append(rest.substring(0, i))
            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = accent)) { append(rest.substring(i + 2, j)) }
            rest = rest.substring(j + 2)
        }
    }
    val para = mutableListOf<String>()
    var afterH1 = false
    @Composable fun flush() {
        if (para.isEmpty()) return
        val text = para.joinToString("\n"); para.clear()
        val link = Regex("https?://\\S+").find(text)?.value
        Text(inline(text), style = if (afterH1) T.sans(14) else T.sans(17).copy(lineHeight = androidx.compose.ui.unit.TextUnit(28f, androidx.compose.ui.unit.TextUnitType.Sp)),
            color = if (afterH1) T.muted else T.ink,
            modifier = Modifier.padding(bottom = 12.dp).then(if (link != null) Modifier.clickable { runCatching { uri.openUri(link) } } else Modifier))
        afterH1 = false
    }
    md.lines().forEach { raw ->
        val line = raw.trimEnd()
        val li = Regex("^(\\s*)([-*]|\\d+\\.)\\s+(.*)$").find(line)
        val h = Regex("^(#{1,4})\\s+(.*)$").find(line)
        when {
            li != null -> {
                flush()
                val depth = li.groupValues[1].length / 2
                val mark = li.groupValues[2].let { if (it == "-" || it == "*") "•" else it }
                Row(Modifier.padding(start = (depth * 18).dp, bottom = 6.dp)) {
                    Text(mark, style = T.sans(17), color = T.brown, modifier = Modifier.widthIn(min = 22.dp))
                    Text(inline(li.groupValues[3]), style = T.sans(17).copy(lineHeight = androidx.compose.ui.unit.TextUnit(28f, androidx.compose.ui.unit.TextUnitType.Sp)), color = T.ink)
                }
            }
            line.isBlank() -> flush()
            line == "---" -> { flush(); Box(Modifier.padding(vertical = 14.dp).fillMaxWidth().height(1.dp).background(T.line)) }
            h != null -> {
                flush()
                val lv = h.groupValues[1].length
                Text(inline(h.groupValues[2]), style = if (lv == 1) T.serif(24) else T.sans(if (lv == 2) 19 else if (lv == 3) 17 else 16, FontWeight.SemiBold), color = T.brown,
                    modifier = Modifier.padding(top = if (lv == 1) 8.dp else if (lv == 2) 22.dp else 14.dp, bottom = 8.dp))
                afterH1 = lv == 1
            }
            else -> para += line
        }
    }
    flush()
}
