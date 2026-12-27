package app.joshlabs.tingdao.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Article
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.joshlabs.tingdao.model.Book
import app.joshlabs.tingdao.model.Guides
import app.joshlabs.tingdao.model.Lesson
import app.joshlabs.tingdao.model.Library
import app.joshlabs.tingdao.model.isFresh

// 希望圣经教会专栏（JOSHUA 2026-10-22「需要有一个是希望圣经教会专栏，按时间倒序列出来」，D-144，同网页 hopeSection / pageHope、iOS Hope.swift）：
// Hope Bible Church 所有讲员（课的 speaker 键 hope；同名书卷会合并，所以按课认）的讲道放在一起，按讲道日期从新到旧；每周新讲道自动排到最上面

private fun Library.hopeLessons(): List<Pair<Book, Lesson>> =
    books.flatMap { b -> b.lessons.filter { it.speaker == "hope" }.map { b to it } }.sortedByDescending { it.second.day ?: "" }

/** 主日讲道两个专栏（JOSHUA 2026-10-22「目前里面的2026 2025这些的分类是高牧师的，收起来放进高牧师专栏，而现在增加的是希望教会专栏」，D-145，同网页 sundayColumnRows）：
 *  高路的主日年份卷收进「高牧师」专栏，和「希望圣经教会」并列；首页、书卷页「主日」tab 都只放这两行 */
@Composable
fun SundayColumnsCard(speaker: String? = null, modifier: Modifier = Modifier) {
    val lib = LocalLib.current; val nav = LocalNav.current
    val years = lib.booksIn("主日")
    val showGao = years.isNotEmpty() && (speaker == null || years.any { b -> b.lessons.any { it.speakerName == speaker } })
    val hope = lib.hopeLessons().filter { speaker == null || it.second.speakerName == speaker }
    if (!showGao && hope.isEmpty()) { Text("这一类暂时没有内容", style = T.sans(15), color = T.muted, modifier = Modifier.padding(16.dp)); return }
    Card(modifier) {
        if (showGao) {
            val latest = years.mapNotNull { it.latestDate }.maxOrNull()
            ListRow("高牧师 · 主日讲道", caption = "${years.size} 个年份 · ${years.sumOf { it.lessonCount }} 篇" + (latest?.let { " · 最新 $it" } ?: ""),
                onClick = { nav.push(Route.Gaolu) }, leading = { SpeakerMark("高路", 44.dp) }, trailing = { Chevron() })
        }
        if (hope.isNotEmpty()) {
            if (showGao) RowDivider()
            val l = hope.first().second
            ListRow("希望圣经教会 · 主日讲道", caption = "${hope.size} 篇 · 最新 " + listOfNotNull(l.day, l.title).joinToString(" "),
                onClick = { nav.push(Route.Hope) }, leading = { SpeakerMark(l.speakerName, 44.dp) }, trailing = { Chevron() })
        }
    }
}

/** 首页入口：「主日讲道」两行 */
@Composable
fun HopeSection() {
    val lib = LocalLib.current
    if (lib.booksIn("主日").isEmpty() && lib.hopeLessons().isEmpty()) return
    SectionTitle("主日讲道")
    SundayColumnsCard()
}

/** 高牧师专栏：主日年份卷，按年份从新到旧 */
@Composable
fun GaoluScreen() {
    val nav = LocalNav.current; val store = LocalStore.current
    val years = LocalLib.current.booksIn("主日").sortedByDescending { it.name }
    Page(title = "高牧师 · 主日讲道") {
        Text("高路牧师（橡城华人希望教会）的主日讲道，按年份从新到旧。", style = T.sans(14), color = T.muted, modifier = Modifier.padding(bottom = 12.dp))
        Card {
            years.forEachIndexed { i, b ->
                if (i > 0) RowDivider()
                val done = store.done(b)
                val caption = listOfNotNull(if (done == 0) null else "已听完 $done", "${b.lessonCount} 课", b.latestDate?.let { "最新 $it" }).joinToString(" · ")
                ListRow("${b.name} 年", caption = caption, badge = if (b.isUpdating) "更新中" else null,
                    onClick = { nav.push(Route.Book(b.slug)) }, leading = { BookCover(b, 44.dp) }, trailing = { Chevron() })
            }
        }
    }
}

@Composable
fun HopeScreen() {
    val nav = LocalNav.current; val player = LocalPlayer.current
    val list = LocalLib.current.hopeLessons()
    Page(title = "希望圣经教会") {
        Text("Hope Bible Church（加拿大安大略省 Oakville）主日讲道的中文配音，按讲道日期从新到旧排列。", style = T.sans(14), color = T.muted, modifier = Modifier.padding(bottom = 12.dp))
        Card {
            list.forEachIndexed { i, (b, l) ->
                if (i > 0) RowDivider()
                ListRow(l.title, caption = listOfNotNull(l.day, l.speakerName, b.name).joinToString(" · "), badge = if (isFresh(l.day)) "新" else null,
                    onClick = { nav.openLesson(l.id) },
                    leading = { SpeakerMark(l.speakerName, 44.dp) },
                    trailing = { IconButton(onClick = { player.play(l, b) }) { Icon(Icons.Default.PlayArrow, "播放", tint = T.brown) } })
                Guides.of(l)?.let { g ->
                    RowDivider()
                    ListRow(g.title, caption = g.caption, onClick = { nav.push(Route.Guide(l.id)) },
                        leading = { Box(Modifier.size(44.dp)) { Icon(Icons.AutoMirrored.Outlined.Article, null, tint = T.brown, modifier = Modifier.padding(10.dp)) } },
                        trailing = { Chevron() })
                }
            }
        }
    }
}
