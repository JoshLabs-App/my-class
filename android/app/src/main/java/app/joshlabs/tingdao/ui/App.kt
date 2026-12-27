package app.joshlabs.tingdao.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.LibraryBooks
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Replay
import app.joshlabs.tingdao.model.clock
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import app.joshlabs.tingdao.model.Account
import app.joshlabs.tingdao.model.Library
import app.joshlabs.tingdao.model.Player
import app.joshlabs.tingdao.model.Store

/** 应用内导航，对应 iOS Route */
sealed interface Route {
    data class Book(val slug: String) : Route
    data class Lesson(val id: String) : Route
    data class Speaker(val name: String) : Route
    data object Favorites : Route
    data object Notes : Route
    data object History : Route
    data object Search : Route
    data object AllBooks : Route
    data object Albums : Route
    data object SermonNotes : Route
    data class SermonNote(val id: String) : Route
    data class Guide(val lessonId: String) : Route
    data object Hope : Route
    data object Gaolu : Route
    data object Login : Route
    data object FeedbackInbox : Route
    data object TranscriptEdits : Route
    data class FeedbackLesson(val id: String) : Route
}

private fun Route.encode(): String = when (this) {
    is Route.Book -> "book:$slug"
    is Route.Lesson -> "lesson:$id"
    is Route.Speaker -> "speaker:$name"
    is Route.FeedbackLesson -> "feedback:$id"
    is Route.SermonNote -> "snote:$id"
    is Route.Guide -> "guide:$lessonId"
    else -> this::class.simpleName!!
}

private fun decodeRoute(s: String): Route? = when {
    s.startsWith("book:") -> Route.Book(s.removePrefix("book:"))
    s.startsWith("lesson:") -> Route.Lesson(s.removePrefix("lesson:"))
    s.startsWith("speaker:") -> Route.Speaker(s.removePrefix("speaker:"))
    s.startsWith("feedback:") -> Route.FeedbackLesson(s.removePrefix("feedback:"))
    s.startsWith("snote:") -> Route.SermonNote(s.removePrefix("snote:"))
    s.startsWith("guide:") -> Route.Guide(s.removePrefix("guide:"))
    else -> listOf(Route.Favorites, Route.Notes, Route.History, Route.Search, Route.AllBooks, Route.Albums, Route.SermonNotes, Route.Login, Route.FeedbackInbox, Route.TranscriptEdits, Route.Hope, Route.Gaolu).find { it::class.simpleName == s }
}

private val stacksSaver = listSaver<List<SnapshotStateList<Route>>, ArrayList<String>>(
    save = { stacks -> stacks.map { st -> ArrayList(st.map { it.encode() }) } },
    restore = { saved -> List(3) { idx -> mutableStateListOf<Route>().apply { saved.getOrNull(idx)?.let { addAll(it.mapNotNull(::decodeRoute)) } } } },
)

class Nav(private val stack: SnapshotStateList<Route>, private val lib: Library? = null, private val player: Player? = null, val openPlayer: () -> Unit) {
    val canBack get() = stack.isNotEmpty()
    fun push(r: Route) { stack.add(r) }
    fun openLesson(id: String) {
        val r = lib?.ref(id); val p = player
        if (r == null || p == null || r.lesson.audioUrl == null) return push(Route.Lesson(id))
        if (p.isCurrent(r.lesson)) { if (!p.isPlaying) p.resume() } else p.play(r.lesson, r.book)
        openPlayer()
    }
    fun pop() { if (stack.isNotEmpty()) stack.removeAt(stack.lastIndex) }
}

val LocalNav = staticCompositionLocalOf<Nav> { error("no nav") }
val LocalLib = staticCompositionLocalOf<Library> { error("no library") }
val LocalStore = staticCompositionLocalOf<Store> { error("no store") }
val LocalAccount = staticCompositionLocalOf<Account> { error("no account") }
val LocalPlayer = staticCompositionLocalOf<Player> { error("no player") }

private data class Tab(val title: String, val icon: ImageVector)
private val tabs = listOf(Tab("听道", Icons.Outlined.Home), Tab("书卷", Icons.AutoMirrored.Outlined.LibraryBooks), Tab("我的", Icons.Outlined.Person))

@Composable
fun TingdaoApp(library: Library, store: Store, player: Player, account: Account) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val safeTab = tab.coerceIn(0, tabs.lastIndex)
    val stacks = rememberSaveable(saver = stacksSaver) { List(tabs.size) { mutableStateListOf<Route>() } }
    var showPlayer by rememberSaveable { mutableStateOf(false) }
    val holder = androidx.compose.runtime.saveable.rememberSaveableStateHolder()
    val base = LocalDensity.current
    // 大字模式：17→21，与 iOS dynamicTypeSize .xxLarge 一致
    val density = if (store.bigType) Density(base.density, base.fontScale * 21f / 17f) else base

    // 启动后台更新：存下新数据但不换掉正在看的（避免界面跳动），有新课飘一条提示
    val ctx = androidx.compose.ui.platform.LocalContext.current
    // 英文目录独立后台加载，不等待其它更新请求，也不阻塞首屏。
    androidx.compose.runtime.LaunchedEffect(Unit) {
        if (app.joshlabs.tingdao.model.EnglishSermons.enabled(ctx) &&
            app.joshlabs.tingdao.model.EnglishSermons.fetch(ctx)) {
            (ctx.applicationContext as app.joshlabs.tingdao.TingdaoApplication).reloadLibrary()
        }
    }
    androidx.compose.runtime.LaunchedEffect(Unit) {
        // 先探一遍候选域（抗封域名方案第 2 步）：音频域换了要把已解析的 audioUrl 重拼一遍，
        // 数据域换了下面这次 fetch 才不会打到被封的那个。
        if (app.joshlabs.tingdao.model.Endpoints.refresh(ctx)) {
            (ctx.applicationContext as app.joshlabs.tingdao.TingdaoApplication).reloadLibrary()
        }
        if (app.joshlabs.tingdao.model.LibraryUpdate.fetch(ctx)) {
            UpdateNotice.text = "课程有更新，下次打开生效"
        }
        // 专辑清单（封面 / 顺序）变了当场换：只是多出几张封面图，界面不会跳
        if (app.joshlabs.tingdao.model.Albums.fetch(ctx)) {
            (ctx.applicationContext as app.joshlabs.tingdao.TingdaoApplication).reloadLibrary()
        }
        // 来源声明（D-39）：拉到新的当场换，界面自己重组
        app.joshlabs.tingdao.model.Sources.fetch(ctx)
        app.joshlabs.tingdao.model.Speakers.fetch(ctx)
        app.joshlabs.tingdao.model.ShortIds.fetch(ctx)
        app.joshlabs.tingdao.model.Guides.fetch(ctx)
        if (app.joshlabs.tingdao.model.SermonNotes.fetch(ctx)) {
            (ctx.applicationContext as app.joshlabs.tingdao.TingdaoApplication).reloadLibrary()
        }
    }

    CompositionLocalProvider(LocalLib provides library, LocalStore provides store, LocalPlayer provides player, LocalAccount provides account, LocalDensity provides density) {
        Box(Modifier.fillMaxSize().background(T.cream)) {
            UpdateToast()
            Column(Modifier.fillMaxSize().systemBarsPadding()) {
                Box(Modifier.weight(1f)) {
                    val stack = stacks[safeTab]
                    val nav = remember(safeTab) { Nav(stack, library, player) { showPlayer = true } }
                    BackHandler(enabled = stack.isNotEmpty() && !showPlayer) { nav.pop() }
                    CompositionLocalProvider(LocalNav provides nav) {
                        val top = stack.lastOrNull()
                        holder.SaveableStateProvider("$safeTab|${stack.size}|$top") {
                            when (top) {
                                null -> when (safeTab) { 0 -> HomeScreen(); 1 -> BooksScreen(); else -> StudyScreen() }
                                else -> RouteScreen(top)
                            }
                        }
                    }
                }
                if (player.current != null) MiniPlayer { showPlayer = true }
                Box(
                    Modifier
                        .fillMaxWidth()
                        .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 8.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Row(
                        Modifier
                            .widthIn(max = 400.dp)
                            .fillMaxWidth()
                            .height(58.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .background(T.tabBarPillBg)
                            .border(0.8.dp, T.tabBarPillBorder, RoundedCornerShape(999.dp))
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        tabs.forEachIndexed { i, t ->
                            val active = safeTab == i
                            Box(
                                Modifier
                                    .weight(1f)
                                    .height(50.dp)
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(if (active) T.tabBarActiveBg else androidx.compose.ui.graphics.Color.Transparent)
                                    .clickable { if (active) stacks[i].clear() else tab = i },
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(t.icon, contentDescription = t.title, tint = if (active) T.tabBarActiveFg else T.tabBarItemFg)
                            }
                        }
                    }
                }
            }
            AnimatedVisibility(showPlayer && player.current != null, enter = slideInVertically { it }, exit = slideOutVertically { it }) {
                BackHandler { showPlayer = false }
                Box(Modifier.fillMaxSize().background(T.cream).systemBarsPadding()) {
                    PlayerScreen(onClose = { showPlayer = false }, onOpenRoute = { r -> showPlayer = false; stacks[safeTab].add(r) })
                }
            }
            TranscriptHost()
            if (account.askName) NameDialog(first = true) { account.askName = false }
        }
    }
}

@Composable
private fun RouteScreen(r: Route) = when (r) {
    is Route.Book -> BookScreen(r.slug)
    is Route.Lesson -> LessonScreen(r.id)
    is Route.Speaker -> SpeakerScreen(r.name)
    Route.Favorites -> FavoritesScreen()
    Route.Notes -> NotesScreen()
    Route.History -> HistoryScreen()
    Route.Search -> SearchScreen()
    Route.Login -> LoginScreen()
    Route.AllBooks -> BooksScreen()
    Route.Albums -> AlbumsScreen()
    Route.SermonNotes -> SermonNotesScreen()
    is Route.SermonNote -> SermonNoteScreen(r.id)
    is Route.Guide -> GuideScreen(r.lessonId)
    Route.Hope -> HopeScreen()
    Route.Gaolu -> GaoluScreen()
    Route.FeedbackInbox -> FeedbackInboxScreen()
    Route.TranscriptEdits -> TranscriptEditsScreen()
    is Route.FeedbackLesson -> FeedbackLessonScreen(r.id)
}

@Composable
fun MiniPlayer(open: () -> Unit) {
    val player = LocalPlayer.current
    val (book, lesson) = player.current ?: return
    val shape = RoundedCornerShape(T.rCard)
    // 深棕底（与「接着听」大卡同族），和米色列表卡明显区分（Josh 2026-09-17）
    Column(
        Modifier.padding(horizontal = 10.dp, vertical = 6.dp).fillMaxWidth()
            .background(T.brown, shape).clip(shape).clickable(onClick = open)
    ) {
        Row(Modifier.padding(start = 14.dp, end = 6.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LessonThumb(book, lesson, 48.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text("${book.name} ${lesson.title}", style = T.sans(15, FontWeight.SemiBold), color = T.cream, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(lesson.teacher ?: "", style = T.sans(13), color = T.heroSub, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            // 控制键自己吃掉点击，不会冒泡到整条的「打开播放页」
            Transport(player.isPlaying, player::toggle, player::skip, TransportStyle.Mini)
        }
        // 时间挂在进度条右边：讲员名再长也挤不掉（同 iOS）
        Row(Modifier.padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.weight(1f)) {
                ProgressLine(if (player.duration > 0) player.time / player.duration else 0.0, height = 4.dp, trackColor = T.brownTrack, fillColor = T.cream)
            }
            if (player.duration > 0) {
                Text("${clock(player.time)} / ${clock(player.duration)}", style = T.sans(12), color = T.heroSub, maxLines = 1)
            }
        }
    }
}


/** 数据更新提示：底部飘一条，3 秒自己消失，不打断操作（同 iOS UpdateToast） */
object UpdateNotice {
    var text by mutableStateOf<String?>(null)
}

@Composable
fun BoxScope.UpdateToast() {
    val msg = UpdateNotice.text ?: return
    LaunchedEffect(msg) { kotlinx.coroutines.delay(3000); UpdateNotice.text = null }
    Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 130.dp)) {
        Text(msg, style = T.sans(14), color = T.cream,
            modifier = Modifier.background(T.brown.copy(alpha = 0.92f), RoundedCornerShape(20.dp))
                .padding(horizontal = 16.dp, vertical = 10.dp))
    }
}


/** 立即拉一次课程数据，拿到新的当场换掉；下拉刷新和设置里的「检查更新」共用 */
suspend fun refreshLibraryNow(ctx: android.content.Context) {
    val hostChanged = app.joshlabs.tingdao.model.Endpoints.refresh(ctx)
    val booksChanged = app.joshlabs.tingdao.model.LibraryUpdate.fetch(ctx)
    val changed = app.joshlabs.tingdao.model.Albums.fetch(ctx) || booksChanged
    if (hostChanged && !changed) (ctx.applicationContext as app.joshlabs.tingdao.TingdaoApplication).reloadLibrary()
    if (changed) (ctx.applicationContext as app.joshlabs.tingdao.TingdaoApplication).reloadLibrary()
    UpdateNotice.text = if (changed) "已更新到最新" else "已是最新"
}
