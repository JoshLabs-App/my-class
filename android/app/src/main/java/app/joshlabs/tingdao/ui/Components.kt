package app.joshlabs.tingdao.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import app.joshlabs.tingdao.R
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults.Indicator
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.joshlabs.tingdao.model.clock

/** 大标题字体（D-20）：和 YouTube 封面同款思源宋体 700 子集（国标一级字 + 数据 / 界面里出现的字） */
val TitleFont = FontFamily(androidx.compose.ui.text.font.Font(R.font.tingdao_title_bold, FontWeight.Bold))

/** 书卷首字封面（压印纸张质感） */
val CoverFont = FontFamily(
    androidx.compose.ui.text.font.Font(R.font.tingdao_cover_bold, FontWeight.Bold),
    androidx.compose.ui.text.font.Font(R.font.tingdao_cover_regular, FontWeight.Normal),
)

/** 讲员画像（D-12）：R2 media 域 avatars/<名>.webp；认 teacher 开头（「罗比牧师·与肉体争战」也算罗比），同网页 SPEAKER_AVATAR。
 *  优先用线上表（O-38，model/Speakers.kt），这张内置表只在还没拉到线上表时兜底 */
private val SPEAKER_AVATAR = mapOf("麦克阿瑟" to "macarthur", "罗比" to "robbie", "卡尔" to "karl", "高路" to "gaolu", "寇绍涵" to "kou", "布兰登" to "brandon", "欧文" to "owen", "贾斯汀·彼得斯" to "peters",
    // 凡火特会（D-22）：gty 来的课 teacher 是「讲员全名·凡火特会」，麦克阿瑟也要按全名认
    "约翰·麦克阿瑟" to "macarthur", "琼妮·艾瑞克森·达达" to "joni", "R.C.史鲍尔" to "sproul", "康拉德·姆贝韦" to "mbewe",
    "汤姆·彭宁顿" to "pennington", "特会讲员小组" to "panel", "内森·布塞尼茨" to "busenitz", "菲尔·约翰逊" to "johnson", "约翰·派博" to "piper")
fun speakerAvatarUrl(teacher: String): String? =
    app.joshlabs.tingdao.model.Speakers.table?.let { t -> t.firstOrNull { teacher.startsWith(it.first) }?.let { app.joshlabs.tingdao.model.Endpoints.media + it.second } } ?:
    SPEAKER_AVATAR.entries.firstOrNull { teacher.startsWith(it.key) }?.let { app.joshlabs.tingdao.model.Endpoints.media + "avatars/" + it.value + "-v3.webp" }  // -v3 方形铺满版；换名才会绕过 MedalImage 的按文件名永久缓存

/** 讲员头像：有画像用画像（D-12），没有 / 还没下下来就是深棕圆底 + 姓氏字标 */
@Composable
fun SpeakerMark(teacher: String, size: Dp = 36.dp) {
    val fs = with(LocalDensity.current) { (size * 0.5f).toPx() / density / fontScale }.sp
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val url = speakerAvatarUrl(teacher)
    var image by remember(url) { mutableStateOf(url?.let { MedalImage.cached(ctx, it) }) }
    LaunchedEffect(url) { if (image == null && url != null) image = MedalImage.load(ctx, url) }
    // 圆角方块（D-12 v3）：方形铺满的画像不用裁圆，人物不偏
    Box(Modifier.size(size).clip(RoundedCornerShape(22)).background(T.coverBrown), contentAlignment = Alignment.Center) {
        val img = image
        if (img != null) Image(img, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else Text(teacher.take(1), fontFamily = CoverFont, fontWeight = FontWeight.Bold, fontSize = fs, color = T.coverCream)
    }
}

/** 横版大封面（16:9，和 YouTube 同款）：下好了就显示，没下好 / 失败显示 fallback（文字封面） */
@Composable
fun WideCover(path: String, fallback: @Composable () -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val url = app.joshlabs.tingdao.model.Endpoints.media + path
    var image by remember(url) { mutableStateOf(MedalImage.cached(ctx, url)) }
    LaunchedEffect(url) { if (image == null) image = MedalImage.load(ctx, url) }
    val img = image
    if (img == null) fallback()
    else Image(img, null, Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(14.dp)), contentScale = ContentScale.Crop)
}

/**
 * 这一课拿什么图代表（D-27，Josh 2026-10-01）：横版封面 → 讲员画像 → 没有（调用方退回 App 图 / 书卷字标）。
 * 分享预览、锁屏 / 系统媒体通知、迷你播放条都按这个顺序。
 */
fun lessonArtUrl(lesson: app.joshlabs.tingdao.model.Lesson): String? =
    lesson.cover?.let { app.joshlabs.tingdao.model.Endpoints.media + it } ?: speakerAvatarUrl(lesson.teacherName)

/** 迷你播放条左边那张小图（D-27）：有封面放 16:9 小封面，没有放讲员画像，都没有 / 还没下好放书卷字标 */
@Composable
fun LessonThumb(book: app.joshlabs.tingdao.model.Book, lesson: app.joshlabs.tingdao.model.Lesson, height: Dp = 48.dp) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val url = lessonArtUrl(lesson)
    var image by remember(url) { mutableStateOf(url?.let { MedalImage.cached(ctx, it) }) }
    LaunchedEffect(url) { if (image == null && url != null) image = MedalImage.load(ctx, url) }
    val img = image
    if (img == null) Cover(book.initial, height, category = book.category)
    else Image(img, null, Modifier.height(height).aspectRatio(if (lesson.cover != null) 16f / 9f else 1f).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Crop)
}

/** 书卷小封面：专辑有封面图就用图（D-31），没有 / 还没下好用字标 */
@Composable
fun BookCover(book: app.joshlabs.tingdao.model.Book, size: Dp = 44.dp) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val url = LocalLib.current.album(book)?.cover?.let { app.joshlabs.tingdao.model.Endpoints.media + it }
    var image by remember(url) { mutableStateOf(url?.let { MedalImage.cached(ctx, it) }) }
    LaunchedEffect(url) { if (image == null && url != null) image = MedalImage.load(ctx, url) }
    val img = image
    if (img == null) Cover(book.initial, size, category = book.category)
    else Image(img, null, Modifier.size(size).clip(RoundedCornerShape(if (size >= 100.dp) 14.dp else size * 0.21f)), contentScale = ContentScale.Crop)
}

/** 分类纸纹底（design/covers/bg-*）对应的图 */
fun coverRes(category: String): Int = when (category) {
    "新约" -> R.drawable.cover_new; "主日" -> R.drawable.cover_sunday
    "系列", "专题", "英文" -> R.drawable.cover_topic; else -> R.drawable.cover_old
}

/** 书卷封面：纸纹底 + 宋体首字；light = 待补充占位（无底纹）；≥160dp 显示书卷名 */
@Composable
fun Cover(char: String, size: Dp = 56.dp, light: Boolean = false, category: String = "旧约", title: String? = null) {
    val shape = RoundedCornerShape(size * 0.21f)
    val big = size >= 160.dp
    Box(
        Modifier.size(size).clip(shape)
            .background(T.soft)
            .border(1.dp, if (light) T.line else T.coverBrown.copy(alpha = 0.12f), shape),
        contentAlignment = Alignment.Center,
    ) {
        if (!light) Image(painterResource(coverRes(category)), null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
        // 封面字号固定，不随大字模式放大
        val d = LocalDensity.current
        fun fixed(dp: Dp) = with(d) { dp.toPx() / density / fontScale }.sp
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            // 年份（2026）拆成「20 / 26」两行，其余单行
            val year = char.length == 4 && char.all { it.isDigit() }
            val lines = if (year) listOf(char.take(2), char.takeLast(2)) else listOf(char)
            // 两行间距压紧，上下两行左右错位
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(-size * 0.15f)) {
                lines.forEachIndexed { i, line ->
                    Text(line, fontFamily = CoverFont, fontWeight = FontWeight.Bold,
                        fontSize = fixed(size * (if (big) 0.42f else 0.5f) * (if (line.length > 1) 0.72f else 1f)),
                        color = if (light) T.brown else T.coverBrown,
                        modifier = Modifier.offset(x = if (lines.size > 1) (if (i == 0) -size * 0.07f else size * 0.07f) else 0.dp))
                }
            }
            if (big && title != null) {
                Box(Modifier.padding(vertical = size * 0.03f).width(size * 0.16f).height(1.dp).background(T.coverBrown.copy(alpha = 0.5f)))
                Text(title, fontFamily = CoverFont, fontSize = fixed(size * 0.07f), color = T.coverBrown.copy(alpha = 0.85f), maxLines = 1)
            }
        }
    }
}

@Composable
fun ProgressLine(value: Double, modifier: Modifier = Modifier, height: Dp = 4.dp, trackColor: Color? = null, fillColor: Color? = null) {
    val track = trackColor ?: T.track; val fill = fillColor ?: T.brown
    Canvas(modifier.fillMaxWidth().height(height)) {
        val r = androidx.compose.ui.geometry.CornerRadius(size.height / 2)
        drawRoundRect(track, cornerRadius = r)
        drawRoundRect(fill, size = Size(size.width * value.coerceIn(0.0, 1.0).toFloat(), size.height), cornerRadius = r)
    }
}

/** 课少用分段点（≤8），课多用进度条 */
@Composable
fun SeriesProgress(done: Int, total: Int) {
    if (total <= 8) {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            repeat(total) { i -> Box(Modifier.size(7.dp).background(if (i < done) T.brown else T.track, CircleShape)) }
        }
    } else ProgressLine(if (total > 0) done.toDouble() / total else 0.0, Modifier.width(56.dp))
}

/** 可拖动进度条：和系统通知栏那张媒体卡片一样——平条 + 白圈圆点，播放时每帧平滑往前走（D-153）。
 *  那张卡片是 SystemUI 画的、拿不进 App；这里的条用官方 LinearProgressIndicator 画，圆点是自绘的。
 *  播放器一秒才报一次位置，所以按播放速度自己往前推——不然一秒跳一格，看着不动。 */
@Composable
fun Scrubber(time: Double, duration: Double, playing: Boolean = false, seek: (Double) -> Unit) {
    var drag by remember { mutableStateOf<Double?>(null) }
    var shown by remember { mutableDoubleStateOf(time) }
    var base by remember { mutableDoubleStateOf(time) }
    var baseAt by remember { mutableLongStateOf(0L) }
    LaunchedEffect(time, duration) {
        if (drag == null) {
            // 跳播 / 换课（差得多）直接跟；正常的一秒一次只重新对锚，不打断平滑
            if (kotlin.math.abs(time - shown) > 1.5) shown = time
            base = time
            baseAt = System.nanoTime()
        }
    }
    LaunchedEffect(playing, duration, drag) {
        if (!playing || duration <= 0 || drag != null) return@LaunchedEffect
        while (true) {
            withFrameNanos { now ->
                shown = (base + (now - baseAt) / 1_000_000_000.0).coerceIn(0.0, duration)
            }
        }
    }
    val v = (drag ?: if (duration > 0) shown / duration else 0.0).coerceIn(0.0, 1.0)
    val fill = T.hlBar
    val track = T.track
    val ringColor = T.surface
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.fillMaxWidth()) {
            // 拖动时在轨道上方浮出当前时间预览胶囊（对标小宇宙拖动预览）
            if (drag != null && duration > 0) {
                Text(
                    clock(v * duration),
                    style = T.sans(12, FontWeight.SemiBold).copy(fontFeatureSettings = "tnum"),
                    color = T.cream,
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .offset(y = (-28).dp)
                        .background(T.brown, RoundedCornerShape(8.dp))
                        .padding(horizontal = 10.dp, vertical = 3.dp),
                )
            }
            Box(
                Modifier.fillMaxWidth().height(28.dp)
                    .pointerInput(duration) {
                        detectDragGestures(
                            onDragStart = { drag = (it.x / size.width).toDouble().coerceIn(0.0, 1.0) },
                            onDrag = { ch, _ -> drag = (ch.position.x / size.width).toDouble().coerceIn(0.0, 1.0) },
                            onDragEnd = { drag?.let { if (duration > 0) seek(it * duration) }; drag = null },
                            onDragCancel = { drag = null },
                        )
                    }
                    .pointerInput(duration) { detectTapGestures { if (duration > 0) seek((it.x / size.width).toDouble().coerceIn(0.0, 1.0) * duration) } }
            ) {
                LinearProgressIndicator(
                    progress = { v.toFloat() },
                    modifier = Modifier.align(Alignment.Center).fillMaxWidth().height(5.dp),
                    color = fill,
                    trackColor = track,
                    strokeCap = StrokeCap.Round,
                    gapSize = 0.dp,
                    drawStopIndicator = {},
                )
                // 播放头：16dp 圆点 + 外圈 2dp 底色环，拖动时放大到 22dp（环仍是 2dp）
                Canvas(Modifier.matchParentSize()) {
                    val y = size.height / 2
                    val r = (if (drag == null) 8.dp else 11.dp).toPx()
                    val ringWidth = 2.dp.toPx()
                    val x = size.width * v.toFloat()
                    drawCircle(ringColor, r + ringWidth, Offset(x, y))
                    drawCircle(fill, r, Offset(x, y))
                }
            }
        }
        Row(Modifier.fillMaxWidth()) {
            val st = T.sans(13).copy(color = T.muted, fontFeatureSettings = "tnum")
            Text(clock(v * duration), style = st)
            Spacer(Modifier.weight(1f))
            Text(if (duration > 0) "-" + clock(duration - v * duration) else "--:--", style = st)
        }
    }
}

@Composable
fun Card(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.fillMaxWidth().background(T.surface, RoundedCornerShape(T.rCard))
            .border(1.dp, T.line, RoundedCornerShape(T.rCard)).clip(RoundedCornerShape(T.rCard))
            .padding(horizontal = 16.dp, vertical = 4.dp),
        content = content,
    )
}

/** 列表行 ≥44dp（稿里 60） */
@Composable
fun ListRow(
    title: String,
    caption: String? = null,
    emphasized: Boolean = false,
    badge: String? = null,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    onClick: (() -> Unit)? = null,
    leading: @Composable () -> Unit = {},
    trailing: @Composable RowScope.() -> Unit = {},
) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 60.dp)
            .then(if (onClick != null && enabled) Modifier.clickable(onClick = onClick) else Modifier),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        leading()
        Column(Modifier.weight(1f).padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(title, style = T.sans(17, if (emphasized) FontWeight.Bold else FontWeight.Medium), color = if (emphasized) T.brown else T.ink,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (badge != null) Text(badge, style = T.sans(11, FontWeight.SemiBold), color = T.brown,
                    modifier = Modifier.background(T.soft, CircleShape).padding(horizontal = 6.dp, vertical = 2.dp))
            }
            if (caption != null) Text(caption, style = T.sans(13), color = T.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        trailing()
    }
}

@Composable
fun Chevron(modifier: Modifier = Modifier) = Icon(Icons.Default.ChevronRight, null, tint = T.muted, modifier = modifier.size(20.dp))

@Composable
fun RowDivider() = Box(Modifier.fillMaxWidth().height(1.dp).background(T.line))

@Composable
fun PrimaryButton(title: String, modifier: Modifier = Modifier, inverted: Boolean = false, ghost: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val shape = RoundedCornerShape(T.rBtn)
    Box(
        modifier.fillMaxWidth().heightIn(min = 52.dp).alpha(if (enabled) 1f else 0.4f).clip(shape)
            .then(if (ghost) Modifier.border(BorderStroke(1.5.dp, T.brown), shape) else Modifier.background(if (inverted) T.cream else T.brown))
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(title, style = T.sans(17, FontWeight.SemiBold), color = if (inverted || ghost) T.brown else T.cream)
    }
}

@Composable
fun SectionTitle(text: String) =
    Text(text, style = T.sans(15, FontWeight.SemiBold), color = T.muted, modifier = Modifier.padding(top = 22.dp, bottom = 8.dp))

/** 页面统一外壳：米色底、左右 20、顶部标题栏、底部让出迷你播放条 */
@Composable
fun Page(
    title: String? = null,
    back: Boolean = true,
    actions: @Composable RowScope.() -> Unit = {},
    scroll: Boolean = true,
    /** 传了就支持下拉刷新（书卷 / 我的学习用来立即拉课程更新） */
    onRefresh: (suspend () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val nav = LocalNav.current
    Column(Modifier.fillMaxSize().background(T.cream)) {
        if (title != null || nav.canBack) {
            Row(Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                if (back && nav.canBack) IconButton(onClick = nav::pop) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "返回", tint = T.brown) }
                else Spacer(Modifier.width(16.dp))
                Text(title ?: "", style = if (nav.canBack) T.sans(18, FontWeight.SemiBold) else T.serif(28), color = T.brown, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                actions()
            }
        }
        val m = Modifier.fillMaxSize()
        val body: @Composable () -> Unit = {
            Column((if (scroll) m.verticalScroll(rememberScrollState()) else m).padding(horizontal = 20.dp).padding(bottom = 24.dp), content = content)
        }
        if (onRefresh == null) body() else PullRefresh(onRefresh, body)
    }
}

@Composable
fun SearchButton() {
    val nav = LocalNav.current
    IconButton(onClick = { nav.push(Route.Search) }, modifier = Modifier.size(T.hit)) { Icon(Icons.Default.Search, "搜索", tint = T.brown) }
}

@Composable
fun Empty(text: String, modifier: Modifier = Modifier) =
    Text(text, style = T.sans(15), color = T.muted, modifier = modifier.fillMaxWidth().padding(40.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center)


/** 下拉刷新外壳：material3 的 PullToRefreshBox，转圈用棕色主色 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PullRefresh(onRefresh: suspend () -> Unit, content: @Composable () -> Unit) {
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = { scope.launch { refreshing = true; onRefresh(); refreshing = false } },
        indicator = {
            Indicator(
                modifier = Modifier.align(Alignment.TopCenter),
                isRefreshing = refreshing,
                state = rememberPullToRefreshState(),
                containerColor = T.surface,
                color = T.brown,
            )
        },
    ) { content() }
}

/** 来源声明（D-39）：翻译配音课的「听到重新生成的中文版、不是讲员本人」+ 原讲道版权出处；不是翻译配音课什么都不画 */
@Composable
fun SourceNote(lesson: app.joshlabs.tingdao.model.Lesson, modifier: Modifier = Modifier) {
    val n = app.joshlabs.tingdao.model.Sources.of(lesson) ?: return
    val uri = androidx.compose.ui.platform.LocalUriHandler.current
    Column(modifier.fillMaxWidth().background(T.line, RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 10.dp)) {
        Text(n.text, style = T.sans(13), color = T.muted)
        n.orig?.let { o ->
            Text(
                androidx.compose.ui.text.buildAnnotatedString {
                    append("原讲道：")
                    withStyle(androidx.compose.ui.text.SpanStyle(textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline)) { append(o.title) }
                    listOf(o.speaker, o.date).filter { it.isNotEmpty() }.forEach { append(" · $it") }
                },
                style = T.sans(12), color = T.muted,
                modifier = Modifier.padding(top = 6.dp).clickable { runCatching { uri.openUri(o.url) } },
            )
        }
        Text(
            androidx.compose.ui.text.buildAnnotatedString {
                append(n.copyright + " ")
                withStyle(androidx.compose.ui.text.SpanStyle(textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline)) { append(n.org) }
            },
            style = T.sans(12), color = T.muted,
            modifier = Modifier.padding(top = 4.dp).clickable { runCatching { uri.openUri(n.site) } },
        )
    }
}
