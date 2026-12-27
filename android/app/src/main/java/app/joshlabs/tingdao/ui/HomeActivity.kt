package app.joshlabs.tingdao.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EmojiEvents
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.GraphicEq
import androidx.compose.material.icons.outlined.ThumbUp
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/**
 * 首页「听友动态」（D-61 / D-62，同网页 app.js activitySection）：在听 / 点赞 / 收藏 / 收藏一句 / 修订 / 新听友 / 新课新专辑
 * 混成一条时间线，最多 5 条，每条一个样子：小圆图标 + 课名 + 「谁做了什么 · 多久前」。不写次数。
 * 对得上人的写公开名字（D-66）；播放是匿名计数，写「有听友」。
 */
@Composable
fun ActivitySection() {
    val lib = LocalLib.current; val account = LocalAccount.current; val nav = LocalNav.current; val player = LocalPlayer.current
    LaunchedEffect(Unit) { account.loadActivity() }
    data class Item(val at: Long, val icon: ImageVector, val title: String, val caption: String, val onClick: (() -> Unit)?)
    val items = mutableListOf<Item>()
    val seen = mutableSetOf<String>()
    val edits = linkedMapOf<String, Triple<Long, app.joshlabs.tingdao.model.LessonRef, Pair<String, Int>>>()
    var joins = 0; var joinAt = 0L
    val joinNames = mutableListOf<String>()
    for (r in account.activity) {
        if (r.kind == "join") { joins++; joinAt = maxOf(joinAt, r.at); if (r.who != null && joinNames.size < 2) joinNames += r.who; continue }
        val ref = r.lessonId?.let { lib.ref(it) } ?: continue
        val l = ref.lesson
        when (r.kind) {
            // 同一课连着改了好几段，并成一条
            "edit" -> edits[l.id] = edits[l.id]?.let { it.copy(third = it.third.first to it.third.second + 1) } ?: Triple(r.at, ref, (r.who ?: "听友") to 1)
            "mark" -> items += Item(r.at, Icons.Outlined.FavoriteBorder, "「${r.q}」", "${l.speakerName} · ${r.who ?: "有听友"}收藏了「${actTitle(l, ref.book)}」里的一句 · ${ago(r.at)}") { player.play(l, ref.book, r.s ?: 0.0) }
            else -> {
                // 在听 / 点赞 / 收藏：同一课只留最新一条
                if (!seen.add("${r.kind}|${l.id}")) continue
                val (verb, icon) = when (r.kind) {
                    "play" -> "在听" to Icons.Default.PlayArrow
                    "like" -> "点了赞" to Icons.Outlined.ThumbUp
                    "fav" -> "收藏了" to Icons.Outlined.FavoriteBorder
                    else -> continue
                }
                // D-66：对得上人的写名字；播放是匿名计数，仍写「有听友」
                items += Item(r.at, icon, actTitle(l, ref.book), "${l.speakerName} · ${r.who?.let { "$it " } ?: "有听友"}$verb · ${ago(r.at)}") { nav.openLesson(l.id) }
            }
        }
    }
    for ((at, ref, w) in edits.values) {
        val (who, n) = w
        items += Item(at, Icons.Outlined.Edit, actTitle(ref.lesson, ref.book), "${ref.lesson.speakerName} · $who 修订了文字版${if (n > 1) " $n 段" else "一段"} · ${ago(at)}") { nav.openLesson(ref.lesson.id) }
    }
    if (joins > 0) {
        val who = joinNames.joinToString("、")
        val t = when {
            who.isEmpty() -> if (joins > 1) "$joins 位新听友加入" else "一位新听友加入"
            joins > joinNames.size -> "$who 等 $joins 位新听友加入"
            else -> "$who 加入了"
        }
        items += Item(joinAt, Icons.Outlined.EmojiEvents, t, ago(joinAt), null)
    }
    // 新课：近 30 天上架的专辑 + 近 14 天的课（课表日期），最多两条，免得刷屏
    val now = System.currentTimeMillis()
    val fresh = mutableListOf<Item>()
    for (b in lib.books) {
        lib.album(b)?.added?.take(10)?.let(::dayMs)?.let { at ->
            if (now - at < 30 * DAY && at <= now) fresh += Item(at, Icons.Outlined.GraphicEq, b.name, "新专辑上线 · ${b.lessonCount} 课 · ${dayAgo(at)}") { nav.push(Route.Book(b.slug)) }
        }
        for (l in b.lessons) {
            val at = l.day?.takeIf { Regex("^\\d{4}-\\d\\d-\\d\\d$").matches(it) }?.let(::dayMs) ?: continue
            if (now - at < 14 * DAY && at <= now + DAY) fresh += Item(at, Icons.Outlined.GraphicEq, actTitle(l, b), "新课上线 · ${b.name} · ${l.speakerName} · ${dayAgo(at)}") { nav.openLesson(l.id) }
        }
    }
    items += fresh.sortedByDescending { it.at }.take(2)
    if (items.isEmpty()) return
    SectionTitle("听友动态")
    Card {
        items.sortedByDescending { it.at }.take(5).forEachIndexed { i, it ->
            if (i > 0) RowDivider()
            ListRow(it.title, caption = it.caption, onClick = it.onClick, leading = {
                Box(Modifier.size(32.dp).background(T.soft, CircleShape), contentAlignment = Alignment.Center) {
                    Icon(it.icon, null, tint = T.brown, modifier = Modifier.size(16.dp))
                }
            })
        }
    }
}

/** 管理员数据条（D-62）：只有 JOSHUA 的账号登录时出现在首页最上面 */
@Composable
fun AdminStrip() {
    val account = LocalAccount.current
    LaunchedEffect(account.session?.userId) { account.loadAdminStats() }
    val d = account.adminStats ?: return
    Column(
        Modifier.fillMaxWidth().padding(bottom = 12.dp)
            .background(T.surface, RoundedCornerShape(14.dp)).border(1.dp, T.line, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("后台数据 · 只有你看得到", style = T.sans(12), color = T.muted)
        @Composable fun RowScope.Cell(n: Int, label: String, sub: String) = Column(Modifier.weight(1f)) {
            Text("$n", style = T.sans(22, FontWeight.SemiBold), color = T.brown)
            Text(label, style = T.sans(13), color = T.ink)
            Text(sub, style = T.sans(12), color = T.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Cell(d.visitorsToday, "今日访客", "7 天 ${d.visitors7d}")
            Cell(d.playsToday, "今日播放", "7 天 ${d.plays7d} · 累计 ${d.playsTotal}")
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Cell(d.usersTotal, "注册", "7 天新增 ${d.usersNew7d} · 活跃 ${d.usersActive7d}")
            Cell(d.reportsOpen, "待处理报错", "7 天修订 ${d.edits7d}")
        }
    }
}

private const val DAY = 86_400_000L
private fun dayMs(d: String): Long? = runCatching { LocalDate.parse(d).atTime(12, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli() }.getOrNull()
private fun localDay(ms: Long) = java.time.Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).toLocalDate()
/** 按日历天：今天 / 昨天 / N 天前 */
private fun dayAgo(ms: Long): String {
    val d = ChronoUnit.DAYS.between(localDay(ms), LocalDate.now())
    return if (d <= 0) "今天" else if (d == 1L) "昨天" else "$d 天前"
}
/** 刚刚 / N 分钟前 / N 小时前（当天）/ 昨天 / N 天前 */
private fun ago(ms: Long): String {
    val m = maxOf(0L, (System.currentTimeMillis() - ms) / 60_000)
    return when {
        m < 1 -> "刚刚"
        m < 60 -> "$m 分钟前"
        localDay(ms) == LocalDate.now() -> "${m / 60} 小时前"
        else -> dayAgo(ms)
    }
}

/** 课名只是「第 N 课」就前面加书名（JOSHUA 2026-10-22「只展示第3课 第2课，要写清楚那个书，那个讲员」，同网页 actTitle） */
private fun actTitle(l: app.joshlabs.tingdao.model.Lesson, b: app.joshlabs.tingdao.model.Book): String =
    if (Regex("^第\\s*\\d+\\s*[课场讲]$").matches(l.title)) "${b.name} · ${l.title}" else l.title
