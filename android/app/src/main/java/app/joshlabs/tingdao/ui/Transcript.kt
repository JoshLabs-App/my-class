package app.joshlabs.tingdao.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.style.TextAlign
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Replay
import androidx.compose.foundation.clickable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.slideInVertically
import androidx.compose.ui.input.pointer.pointerInput
import app.joshlabs.tingdao.model.*

/**
 * 文字版整屏覆盖层：默认「跟读」开——跟着音频高亮当前段、自动滚到它、点段落跳播；
 * 关掉就是纯阅读（不显示时间、不高亮、点了不跳播）。
 * 长按一句 = 收藏这一句并加亮，一课可以收藏很多句，再长按取消；收藏的句子列在「我的学习 / 收藏」里，
 * 点一下从那段播（D-26，Josh 2026-10-01；原来是一课只记一段）。提示条上带「报错字」入口（Josh 2026-09-24）。
 * 报错字提交即生效，被改过的段下面写「某某 修订 · vN」（docs/DECISIONS.md 2026-09-24）。
 * 课详情页和播放页各有一个入口，都弹这一个（见 docs/DECISIONS.md 2026-09-18）；不自动弹（D-16）。
 * 底部常驻控制条：关闭 + 后退15 / 播放暂停 / 前进15 + 进度（Josh 2026-09-30，D-16）。
 * 控制条右侧「顶部」：一点回到最上面；跟读开着时先不自动滚，按钮变「当前」，再点回到正在播的那段（Josh 2026-10-01）。
 *
 * 不用 Dialog（D-21，Josh 2026-09-30「媒体栏过低，一部分超出屏幕」）：全屏 Dialog 是另开一个窗口，
 * 高度由系统按「屏幕高」估，和系统栏的避让对不上，贴底的控制条在三星上被切掉一截。
 * 改成画在 App 根上、和播放页同一层同一套 systemBarsPadding（播放页贴底的按钮一直是好的）。
 * 调用方写法不变：TranscriptDialog 只登记「要显示」，真正画的是 App.kt 里的 [TranscriptHost]。
 */
@Composable
fun TranscriptDialog(book: Book, lesson: Lesson, onNeedLogin: () -> Unit, onDismiss: () -> Unit) {
    val needLogin by rememberUpdatedState(onNeedLogin)
    val dismiss by rememberUpdatedState(onDismiss)
    DisposableEffect(lesson.id) {
        val req = TranscriptRequest(book, lesson, { needLogin() }, { dismiss() })
        transcriptRequest = req
        onDispose { if (transcriptRequest === req) transcriptRequest = null }
    }
}

/** 「顶部」按钮和列表之间传话：held = 点过「顶部」、先别自动滚；active = 正在播的那组（列表报上来的） */
private class TopJump { var held by mutableStateOf(false); var active by mutableStateOf(-1) }

private class TranscriptRequest(val book: Book, val lesson: Lesson, val onNeedLogin: () -> Unit, val onDismiss: () -> Unit)
private var transcriptRequest by mutableStateOf<TranscriptRequest?>(null)

/** 挂在 App 根上、播放页那层之后：盖住整屏（含底部 tab 和播放页） */
@Composable
fun TranscriptHost() {
    val req = transcriptRequest ?: return
    key(req) { TranscriptOverlay(req.book, req.lesson, req.onNeedLogin, req.onDismiss) }
}

@Composable
private fun TranscriptOverlay(book: Book, lesson: Lesson, onNeedLogin: () -> Unit, onDismiss: () -> Unit) {
    // 默认开：有文字版就是为了边听边跟（Josh 2026-09-21）。想当文章读就自己关掉
    var follow by rememberSaveable { mutableStateOf(true) }
    // 长按报错：正在纠错的那一句
    var fixing by remember { mutableStateOf<TranscriptSeg?>(null) }
    // 报错模式（D-59）：开着时点一句 = 报这一句（不跳播、不收藏）；reporting = 弹层里那一句（段, 原文）
    var reportMode by remember { mutableStateOf(false) }
    var reporting by remember { mutableStateOf<Pair<TranscriptSeg, String>?>(null) }
    // 长按收藏 / 取消后的提示条：记着是哪一段（好从提示条进「报错字」）和这次是收藏还是取消
    var toast by remember { mutableStateOf<Pair<TranscriptSeg, Boolean>?>(null) }
    LaunchedEffect(toast) { if (toast != null) { kotlinx.coroutines.delay(3000); toast = null } }
    val store = LocalStore.current
    val haptic = androidx.compose.ui.platform.LocalHapticFeedback.current
    val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
    val account = LocalAccount.current
    // 键用文字版文件名：Hope 讲道切音频版本（中文 / 英文 / 中英交替）时换一份
    LaunchedEffect(Transcripts.keyFor(lesson)) { Transcripts.load(lesson) }
    LaunchedEffect(lesson.id) { Transcripts.loadEdits(lesson, account) }
    val segs = Transcripts.segments(lesson)
    val listState = rememberLazyListState()
    val top = remember { TopJump() }
    val scope = rememberCoroutineScope()

    // 返回键：先收纠错界面，再收文字版
    BackHandler { if (fixing != null) fixing = null else onDismiss() }
    val shown = remember { MutableTransitionState(false).apply { targetState = true } }
    AnimatedVisibility(shown, enter = slideInVertically { it }) {
      // 空的 pointerInput：挡住点击，不让它漏到下面的播放页 / 课详情
      Box(Modifier.fillMaxSize().background(T.cream).pointerInput(Unit) {}.systemBarsPadding()) {
        Column(Modifier.fillMaxSize().background(T.cream)) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onDismiss) { Icon(Icons.Default.Close, "收起", tint = T.brown) }
                Text("文字版", style = T.sans(17, FontWeight.SemiBold), color = T.brown, modifier = Modifier.weight(1f))
                TextButton(onClick = { reportMode = !reportMode }) {
                    Text(if (reportMode) "报错：开" else "报错", style = T.sans(15, if (reportMode) FontWeight.SemiBold else FontWeight.Normal), color = T.brown)
                }
                TextButton(onClick = { follow = !follow; top.held = false }) {
                    Text(if (follow) "跟读：开" else "跟读：关", style = T.sans(15), color = T.brown)
                }
            }
            Box(Modifier.weight(1f)) {
                when {
                    segs == null || Transcripts.isLoading(lesson) ->
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Text("正在取文字版…", style = T.sans(15), color = T.muted)
                        }
                    segs.isEmpty() ->
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Text("这一课还没有文字版。", style = T.sans(15), color = T.muted)
                        }
                    else -> TranscriptList(book, lesson, segs, follow, store.favorite(lesson.id)?.t, store.marksFor(lesson.id), listState, top,
                        onReport = if (reportMode) { seg, q -> reporting = seg to q } else null) { seg, i, q ->
                        val added = store.toggleMark(lesson.id, seg.s, i, q)
                        // 收藏的同时把这句复制走（Josh 2026-10-01「点收藏时也同时复制」）
                        if (added) clipboard.setText(androidx.compose.ui.text.AnnotatedString(q))
                        haptic.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress)
                        toast = seg to added
                    }
                }
                if (reportMode) Text("点有问题的那一句", style = T.sans(15, FontWeight.Medium), color = androidx.compose.ui.graphics.Color.White,
                    modifier = Modifier.align(Alignment.TopCenter).padding(top = 8.dp)
                        .background(T.brown.copy(alpha = 0.94f), RoundedCornerShape(50)).padding(horizontal = 16.dp, vertical = 8.dp))
                // 收藏提示条飘在列表底部，不压住控制条
                toast?.let { (seg, added) ->
                    Row(
                        Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp)
                            .background(T.brown.copy(alpha = 0.94f), RoundedCornerShape(50))
                            .padding(start = 18.dp, end = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(if (added) "♥ 已收藏并复制这一句" else "已取消收藏这一句", style = T.sans(15, FontWeight.Medium), color = androidx.compose.ui.graphics.Color.White)
                        TextButton(onClick = { toast = null; fixing = seg }) {
                            Text("报错字", style = T.sans(15, FontWeight.SemiBold), color = androidx.compose.ui.graphics.Color.White)
                        }
                    }
                }
            }
            TranscriptBar(book, lesson, onDismiss, if (segs.isNullOrEmpty()) null else if (top.held) "当前" else "顶部") {
                // 「当前」：放开自动滚，列表自己滚回正在播的那段
                if (top.held) top.held = false
                else {
                    top.held = follow && top.active >= 0
                    scope.launch { listState.animateScrollToItem(0) }
                }
            }
        }
        // 纠错界面做成同一层里的整屏覆盖，不用 ModalBottomSheet（它自己是另一个窗口，输入法避让容易错位）。
        fixing?.let { seg -> TranscriptFixOverlay(lesson, seg, onNeedLogin) { fixing = null } }
        reporting?.let { (seg, q) ->
            SpotReportSheet(lesson.id, seg.s, seg.s, q, Transcripts.keyFor(lesson),
                onEdit = { reporting = null; fixing = seg }) { reporting = null }
        }
      }
    }
}

/** 底部常驻控制条（D-16）。打开的不是正在播的课（从课详情进来）时，播放键 = 从这课续听，±15 灰掉 */
@Composable
private fun TranscriptBar(book: Book, lesson: Lesson, onClose: () -> Unit, topLabel: String?, onTop: () -> Unit) {
    val player = LocalPlayer.current; val store = LocalStore.current
    val cur = player.isCurrent(lesson)
    val d = if (cur) player.duration else 0.0
    val v = if (d > 0) player.time / d else store.progress(lesson.id)?.fraction ?: 0.0
    Column(Modifier.fillMaxWidth().background(T.surface).drawBehind { drawRect(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.08f), size = androidx.compose.ui.geometry.Size(size.width, 1.dp.toPx())) }
        .padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.weight(1f)) { ProgressLine(v, height = 4.dp) }
            if (d > 0) Text("${clock(player.time)} / ${clock(d)}", style = T.sans(12).copy(fontFeatureSettings = "tnum"), color = T.muted, maxLines = 1)
        }
        Box(Modifier.fillMaxWidth().padding(top = 4.dp)) {
            OutlinedButton(onClick = onClose, modifier = Modifier.align(Alignment.CenterStart).heightIn(min = T.hit),
                border = androidx.compose.foundation.BorderStroke(1.dp, T.line), contentPadding = PaddingValues(horizontal = 14.dp)) {
                Text("关闭", style = T.sans(15, FontWeight.SemiBold), color = T.brown)
            }
            if (topLabel != null) OutlinedButton(onClick = onTop, modifier = Modifier.align(Alignment.CenterEnd).heightIn(min = T.hit),
                border = androidx.compose.foundation.BorderStroke(1.dp, T.line), contentPadding = PaddingValues(horizontal = 14.dp)) {
                Text(topLabel, style = T.sans(15, FontWeight.SemiBold), color = T.brown)
            }
            Transport(cur && player.isPlaying, { if (cur) player.toggle() else player.play(lesson, book) }, player::skip, skipEnabled = cur,
                modifier = Modifier.align(Alignment.Center))
        }
    }
}

@Composable
private fun TranscriptList(book: Book, lesson: Lesson, segs: List<TranscriptSeg>, follow: Boolean, favT: Double?, marks: List<Mark>, listState: androidx.compose.foundation.lazy.LazyListState, top: TopJump, onReport: ((TranscriptSeg, String) -> Unit)? = null, onMark: (TranscriptSeg, Int, String) -> Unit) {
    val player = LocalPlayer.current
    // 收藏着的句子：「段起始秒×10 + 原文」认句，不看下标（段落被修订、换音频版本后下标会变）
    val marked = remember(marks) { marks.map { Math.round(it.s * 10) to it.q }.toSet() }
    val mark by rememberUpdatedState(onMark)
    val report by rememberUpdatedState(onReport)
    val markBg = T.mark
    // 当前正在播的那一句：二分找最后一个起始秒 <= 当前时间的段
    val active = remember(segs, player.time, player.current) {
        if (!player.isCurrent(lesson)) -1
        else {
            var lo = 0; var hi = segs.size - 1; var r = -1
            while (lo <= hi) { val m = (lo + hi) / 2; if (segs[m].s <= player.time) { r = m; lo = m + 1 } else hi = m - 1 }
            r
        }
    }
    // 中英交替：一句英文 + 紧跟的中文算一组，高亮一起亮、整组一块底色（D-9）。别的课每句自成一组
    val groups = remember(segs) {
        val isEn = { t: String -> t.none { it in '\u4e00'..'\u9fff' } }
        val out = mutableListOf<IntRange>()
        var i = 0
        while (i < segs.size) {
            val pair = i + 1 < segs.size && isEn(segs[i].t) && !isEn(segs[i + 1].t)
            out += if (pair) i..i + 1 else i..i
            i += if (pair) 2 else 1
        }
        out
    }
    val activeGroup = remember(groups, active) { if (active < 0) -1 else groups.indexOfFirst { active in it } }
    SideEffect { top.active = activeGroup }
    LaunchedEffect(activeGroup, follow, top.held) {
        // 纯阅读时不要自动跳到播放位置，从头读；点过「顶部」也先不拉回去
        if (follow && !top.held && activeGroup >= 0) listState.animateScrollToItem(activeGroup)
    }
    LazyColumn(state = listState, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 40.dp)) {
        item {
            Column(Modifier.padding(bottom = 8.dp)) {
                Text(fullTitle(book, lesson), style = T.serif(22), color = T.brown)
                Text((if (book.category == "笔记") "听到编辑按原讲道整理的要点笔记，不是讲员本人的讲话，内容以原文为准" else "由本课录音整理，可能有个别字词出入") + "；长按一句可以收藏并加亮（能收藏很多句，同时复制这句，再长按取消），也可以从提示里报错字", style = T.sans(13), color = T.muted)
                SourceNote(lesson, Modifier.padding(top = 8.dp))
            }
        }
        itemsIndexed(groups) { g, range ->
            val on = g == activeGroup
            val hlBg = T.hlBg; val hlBar = T.hlBar
            Column(
                Modifier.fillMaxWidth()
                    .padding(vertical = if (follow) 2.dp else 6.dp)
                    .background(if (on) hlBg else androidx.compose.ui.graphics.Color.Transparent, RoundedCornerShape(10.dp))
                    .drawBehind { if (on) drawRect(hlBar, size = androidx.compose.ui.geometry.Size(3.dp.toPx(), size.height)) }
            ) {
                for (i in range) {
                    val seg = segs[i]
                    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
                    val sents = remember(seg.t) { splitSentences(seg.t) }
                    val s10 = Math.round(seg.s * 10)
                    val hit = sents.map { (s10 to seg.t.substring(it.first, it.last + 1).trim()) in marked }
                    // 长按要知道按在哪一句：手势挂在整段上，按下的位置换算到正文那个 Text 里再查字符下标
                    val box = remember { arrayOfNulls<androidx.compose.ui.layout.LayoutCoordinates>(2) }
                    val layout = remember { arrayOfNulls<androidx.compose.ui.text.TextLayoutResult>(1) }
                    Column(
                        Modifier.fillMaxWidth()
                            .onGloballyPositioned { box[0] = it }
                            .pointerInput(seg, follow, lesson.id, onReport != null) {
                                detectTapGestures(
                                    onTap = { pos ->
                                        // 原文链接：点中就用系统浏览器打开，不跳播
                                        val col = box[0]; val txt = box[1]; val l = layout[0]
                                        if (col != null && txt != null && l != null && col.isAttached && txt.isAttached) {
                                            val at = l.getOffsetForPosition(pos - col.localPositionOf(txt, androidx.compose.ui.geometry.Offset.Zero))
                                            val url = URL_RE.findAll(seg.t).firstOrNull { at in it.range }?.value
                                            if (url != null) { runCatching { uriHandler.openUri(url) }; return@detectTapGestures }
                                            // 报错模式：点到哪一句报哪一句
                                            report?.let { r ->
                                                val k = sents.indexOfFirst { at in it }.let { if (it < 0) sents.lastIndex else it }
                                                val q = sents.getOrNull(k)?.let { seg.t.substring(it.first, it.last + 1).trim() }.orEmpty()
                                                r(seg, q.ifEmpty { seg.t }); return@detectTapGestures
                                            }
                                        }
                                        report?.let { it(seg, seg.t); return@detectTapGestures }
                                        if (!follow) return@detectTapGestures // 纯阅读时点段落不跳播，免得误触
                                        top.held = false
                                        if (player.isCurrent(lesson)) {
                                            player.seek(seg.s)
                                            if (!player.isPlaying) player.resume()
                                        } else player.play(lesson, book, seg.s)
                                    },
                                    onLongPress = { pos ->
                                        val col = box[0]; val txt = box[1]; val l = layout[0]
                                        if (col == null || txt == null || l == null || !col.isAttached || !txt.isAttached) return@detectTapGestures
                                        val at = l.getOffsetForPosition(pos - col.localPositionOf(txt, androidx.compose.ui.geometry.Offset.Zero))
                                        val k = sents.indexOfFirst { at in it }.let { if (it < 0) sents.lastIndex else it }
                                        val q = sents.getOrNull(k)?.let { seg.t.substring(it.first, it.last + 1).trim() }.orEmpty()
                                        if (q.isNotEmpty()) mark(seg, k, q)
                                    },
                                )
                            }
                            .padding(horizontal = 10.dp, vertical = if (range.first == range.last) 6.dp else 4.dp)
                    ) {
                        // 时间只在「跟读」打开时露出来——一直显示就又变回字幕了；一组只在第一句标时间
                        val fav = favT == seg.s
                        val showAt = follow && i == range.first
                        if (showAt || fav) Row(Modifier.padding(bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            if (showAt) Text(clock(seg.s), style = T.sans(13, if (on) FontWeight.SemiBold else FontWeight.Normal), color = if (on) hlBar else T.muted)
                            if (fav) Text(" ♥", style = T.sans(13), color = T.brown)
                        }
                        // 中英交替里的英文句用无衬线，和中文一眼分开（D-9）
                        val en = seg.t.none { it in '\u4e00'..'\u9fff' }
                        val w = if (on && follow) FontWeight.SemiBold else FontWeight.Normal
                        // 收藏着的句子刷荧光笔底色（句尾的空白不刷）
                        val body = remember(seg.t, hit, markBg) {
                            androidx.compose.ui.text.buildAnnotatedString {
                                append(seg.t)
                                URL_RE.findAll(seg.t).forEach { m ->
                                    addStyle(androidx.compose.ui.text.SpanStyle(textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline), m.range.first, m.range.last + 1)
                                }
                                sents.forEachIndexed { k, r ->
                                    if (!hit[k]) return@forEachIndexed
                                    var a = r.first; var b = r.last + 1
                                    while (a < b && seg.t[a].isWhitespace()) a++
                                    while (b > a && seg.t[b - 1].isWhitespace()) b--
                                    if (a < b) addStyle(androidx.compose.ui.text.SpanStyle(background = markBg), a, b)
                                }
                            }
                        }
                        Text(
                            body,
                            // 听道笔记的小标题段（D-44，reading json 里 h:1）：加粗、大一号
                            style = (if (seg.h) T.serif(19, FontWeight.Bold) else if (en) T.sans(17, w) else T.serif(17, w))
                                .copy(lineHeight = if (en) 26.sp else 30.sp),
                            color = if (on && follow) T.brown else T.ink,
                            onTextLayout = { layout[0] = it },
                            modifier = Modifier.onGloballyPositioned { box[1] = it },
                        )
                        if (seg.by != null && seg.v != null) Text("${seg.by} 修订 · v${seg.v}", style = T.sans(12), color = T.muted)
                    }
                }
            }
        }
    }
}


/**
 * 长按某一段报错字：只改这一段，提交即生效、所有人马上看到（署名 + 版本号），
 * 管理员可以在反馈箱「文字修订」里改回来。见 docs/DECISIONS.md 2026-09-24。
 */
@Composable
private fun TranscriptFixOverlay(lesson: Lesson, seg: TranscriptSeg, onNeedLogin: () -> Unit, onDismiss: () -> Unit) {
    val account = LocalAccount.current
    // 不能在这里读 LocalNav：播放页是画在 tab 内容之外的全屏覆盖层，不在
    // CompositionLocalProvider(LocalNav provides nav) 里面，读它会直接抛 error("no nav") 闪退
    // （Josh 2026-09-21 报的「长按纠错直接闪退」）。改由调用方传「去登录」怎么走。
    val scope = rememberCoroutineScope()
    var text by remember(seg) { mutableStateOf(seg.t) }
    var busy by remember { mutableStateOf(false) }
    val ctx = androidx.compose.ui.platform.LocalContext.current
    LaunchedEffect(seg) { account.error = null }

    // 没改动就别提交
    val changed = text.isNotBlank() && text.trim() != seg.t

    Column(Modifier.fillMaxSize().background(T.cream).imePadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onDismiss) { Text("关闭", style = T.sans(17), color = T.brown) }
            Text("报错字", style = T.sans(17, FontWeight.SemiBold), color = T.ink,
                textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
            TextButton(
                enabled = !busy && changed,
                onClick = {
                    if (account.session == null) { onDismiss(); onNeedLogin(); return@TextButton }
                    val key = Transcripts.keyFor(lesson) ?: return@TextButton
                    busy = true
                    scope.launch {
                        val ok = account.submitTranscriptEdit(lesson.id, key, seg.s, seg.t, text, savedDisplayName(ctx))
                        if (ok) Transcripts.loadEdits(lesson, account)
                        busy = false
                        if (ok) onDismiss()
                    }
                },
            ) { Text("提交", style = T.sans(17, FontWeight.Bold), color = T.brown.copy(alpha = if (!busy && changed) 1f else 0.4f)) }
        }
        Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("这段话是：", style = T.sans(15), color = T.muted)
            Box(Modifier.fillMaxWidth().background(T.surface, RoundedCornerShape(12.dp)).padding(12.dp)) {
                Text(seg.t, style = T.serif(17, FontWeight.Normal), color = T.muted)
            }
            Text("改成正确的：", style = T.sans(15), color = T.muted)
            Box(Modifier.fillMaxWidth().heightIn(min = 90.dp).background(T.surface, RoundedCornerShape(12.dp))
                .border(1.dp, T.line, RoundedCornerShape(12.dp)).padding(12.dp)) {
                BasicTextField(text, { if (it.length <= 2000) text = it }, Modifier.fillMaxWidth(),
                    textStyle = T.serif(17, FontWeight.Normal).copy(color = T.ink), cursorBrush = SolidColor(T.brown))
            }
            Text("提交后马上生效，大家看到的这一段会换成你改的，并在下面写上你的名字和版本号。只改这一段，别的地方不受影响。", style = T.sans(13), color = T.muted)
            account.error?.let { Text(it, style = T.sans(13), color = T.brown) }
        }
    }
}

private val URL_RE = Regex("https?://[^\\s]+")
