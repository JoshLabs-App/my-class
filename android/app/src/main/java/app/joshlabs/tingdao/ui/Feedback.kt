package app.joshlabs.tingdao.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.ui.draw.drawBehind
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.joshlabs.tingdao.model.Account
import app.joshlabs.tingdao.model.Transcripts
import app.joshlabs.tingdao.model.clock
import app.joshlabs.tingdao.model.fullTitle
import kotlinx.coroutines.launch

/**
 * 每课反馈：人人可提，管理员汇总处理。对应 iOS Screens/Feedback.swift。
 * 表 my_class_feedback，权限由 RLS 卡（普通用户只读得到自己提的）。见 docs/DECISIONS.md。
 */

// 提反馈（播放页）

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FeedbackSheet(lessonId: String, lessonTitle: String, onDismiss: () -> Unit) {
    val account = LocalAccount.current
    val scope = rememberCoroutineScope()
    var kind by remember { mutableStateOf(Account.Feedback.Kind.audio) }
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf(false) }
    val mine = account.myFeedback[lessonId].orEmpty()

    LaunchedEffect(lessonId) { account.error = null; account.loadMyFeedback(lessonId) }

    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = T.cream, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.padding(horizontal = 20.dp).padding(bottom = 24.dp).imePadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onDismiss) { Text("关闭", style = T.sans(17), color = T.brown) }
                Text("报错 / 建议", style = T.sans(17, FontWeight.SemiBold), color = T.ink, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                TextButton(
                    onClick = {
                        busy = true
                        scope.launch {
                            val ok = account.submitFeedback(lessonId, kind, text)
                            busy = false
                            if (ok) { text = ""; done = true }
                        }
                    },
                    enabled = !busy && text.isNotBlank(),
                ) { Text("提交", style = T.sans(17, FontWeight.Bold), color = T.brown.copy(alpha = if (!busy && text.isNotBlank()) 1f else 0.4f)) }
            }
            Text(lessonTitle, style = T.sans(17, FontWeight.Medium), color = T.brown)

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Account.Feedback.Kind.manual.forEach { k ->
                    FilterChip(
                        selected = kind == k,
                        onClick = { kind = k },
                        label = { Text(k.label, style = T.sans(13)) },
                        colors = FilterChipDefaults.filterChipColors(
                            containerColor = T.surface, labelColor = T.muted,
                            selectedContainerColor = T.soft, selectedLabelColor = T.brown,
                        ),
                    )
                }
            }

            Box(Modifier.fillMaxWidth().heightIn(min = 110.dp).background(T.surface, RoundedCornerShape(12.dp)).border(1.dp, T.line, RoundedCornerShape(12.dp)).padding(12.dp)) {
                if (text.isEmpty()) Text(placeholder(kind), style = T.sans(17, FontWeight.Normal), color = T.muted)
                BasicTextField(text, { if (it.length <= 500) text = it }, Modifier.fillMaxWidth(),
                    textStyle = T.sans(17, FontWeight.Normal).copy(color = T.ink), cursorBrush = SolidColor(T.brown))
            }
            Text("${text.length} / 500 · 同一课每天最多 3 条", style = T.sans(13), color = T.muted)

            account.error?.let { Text(it, style = T.sans(13), color = T.brown) }
            if (done) Text("收到了，谢谢！我会看的。", style = T.sans(13, FontWeight.Medium), color = T.brown)

            if (mine.isNotEmpty()) {
                SectionTitle("我提过的")
                Card {
                    mine.forEachIndexed { i, f ->
                        if (i > 0) RowDivider()
                        ListRow(readable(f), caption = "${f.createdAt} · ${f.kind.label}", badge = f.status.label)
                    }
                }
            }
        }
    }
}

/** tscript 的 body 是 JSON，列表里要显示成人话 */
private fun readable(f: Account.Feedback): String =
    f.fix?.let { "${clock(it.s)}「${it.was}」→「${it.should}」" } ?: f.body

private fun placeholder(k: Account.Feedback.Kind) = when (k) {
    Account.Feedback.Kind.audio -> "哪里听着不对？有时间点最好，比如「12:30 有爆音」"
    Account.Feedback.Kind.text -> "哪里的字写错了？"
    Account.Feedback.Kind.suggest -> "这一课可以怎么改得更好？"
    else -> "说说看"   // tscript / 定位报错不在手填的类型里
}

/**
 * 定位报错（D-59）：播放页「报错」= 当前时间点；文字版打开「报错」后点一句 = 那一句。
 * 点一个类型就提交，备注可不填，不用登录。和网页 app.js 的 report 弹层同一套。
 * onEdit 不为空（从文字版来）时多一个「直接改字」，进原来的报错字界面。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SpotReportSheet(lessonId: String, at: Double, segS: Double?, quote: String?, tkey: String?,
                    onEdit: (() -> Unit)? = null, onDismiss: () -> Unit) {
    val account = LocalAccount.current
    val scope = rememberCoroutineScope()
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = T.cream, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.padding(horizontal = 20.dp).padding(bottom = 24.dp).imePadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onDismiss) { Text("取消", style = T.sans(17), color = T.brown) }
                Text("报错 · ${clock(at)}", style = T.sans(17, FontWeight.SemiBold), color = T.ink, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(64.dp))
            }
            if (!quote.isNullOrBlank()) {
                Text(quote, style = T.serif(15), color = T.ink, maxLines = 4, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                    modifier = Modifier.fillMaxWidth().background(T.soft, RoundedCornerShape(topEnd = 10.dp, bottomEnd = 10.dp))
                        .drawBehindBar(T.brown).padding(horizontal = 12.dp, vertical = 10.dp))
            } else Text("播放到 ${clock(at)} 的地方", style = T.sans(15), color = T.muted)
            // 像维基一样（JOSHUA 2026-10-07）：字错了大家直接改、马上生效；要重新生成的才进收集池
            if (onEdit != null) {
                Button(onClick = onEdit, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = T.brown, contentColor = T.cream)) {
                    Text("字写错了？直接改，改完大家马上看到", style = T.sans(15, FontWeight.SemiBold))
                }
                Text("要重新生成的问题，点类型交给我们：", style = T.sans(13), color = T.muted)
            }
            Box(Modifier.fillMaxWidth().background(T.surface, RoundedCornerShape(12.dp)).border(1.dp, T.line, RoundedCornerShape(12.dp)).padding(14.dp)) {
                if (note.isEmpty()) Text("补一句（可不填）", style = T.sans(17), color = T.muted)
                BasicTextField(note, { if (it.length <= 500) note = it }, Modifier.fillMaxWidth(), singleLine = true,
                    textStyle = T.sans(17).copy(color = T.ink), cursorBrush = SolidColor(T.brown))
            }
            // 类型大按钮：点一个就提交
            Account.Feedback.Kind.spot.chunked(3).forEach { rowKinds ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    rowKinds.forEach { k ->
                        Box(Modifier.weight(1f).height(48.dp).background(T.soft, RoundedCornerShape(12.dp))
                            .clickable(enabled = !busy) {
                                busy = true
                                scope.launch {
                                    val err = account.submitSpotReport(lessonId, k, note, at, tkey, segS, quote)
                                    busy = false
                                    android.widget.Toast.makeText(ctx, err ?: "已收到，谢谢！会一起改", android.widget.Toast.LENGTH_SHORT).show()
                                    if (err == null) onDismiss()
                                }
                            }, contentAlignment = Alignment.Center) {
                            Text(k.label, style = T.sans(16, FontWeight.SemiBold), color = T.ink)
                        }
                    }
                    repeat(3 - rowKinds.size) { Spacer(Modifier.weight(1f)) }
                }
            }
            Text("点一个类型就提交，不用登录，音频不暂停；要补一句先在上面写好再点", style = T.sans(13), color = T.muted)
        }
    }
}

/** 引文左边一道竖线 */
private fun Modifier.drawBehindBar(c: androidx.compose.ui.graphics.Color) = this.then(
    Modifier.drawBehind { drawRect(c, size = androidx.compose.ui.geometry.Size(3.dp.toPx(), size.height)) })

// 反馈箱（只有管理员看得到）

@Composable
fun FeedbackInboxScreen() {
    val account = LocalAccount.current; val lib = LocalLib.current; val nav = LocalNav.current
    LaunchedEffect(Unit) { account.loadFeedbackSummary() }
    Page("反馈箱", onRefresh = { account.loadFeedbackSummary() }) {
        Card(Modifier.padding(bottom = 12.dp)) {
            ListRow("文字修订", caption = "大家改过的文字版，可以改回来",
                onClick = { nav.push(Route.TranscriptEdits) }, trailing = { Chevron() })
        }
        if (account.feedbackSummary.isEmpty()) {
            Empty("暂时没有待处理的反馈。")
        } else {
            Card {
                account.feedbackSummary.forEachIndexed { i, g ->
                    if (i > 0) RowDivider()
                    ListRow(lessonTitle(lib, g.lessonId), caption = "共 ${g.total} 条", badge = "${g.open} 条待处理",
                        onClick = { nav.push(Route.FeedbackLesson(g.lessonId)) }, trailing = { Chevron() })
                }
            }
            Text("要动手改课时，在 Mac 上跑 python3 scripts/fetch-feedback.py，按课导出成 docs/FEEDBACK-INBOX.md 再交给 Claude。",
                style = T.sans(13), color = T.muted, modifier = Modifier.padding(top = 12.dp))
        }
    }
}

@Composable
fun FeedbackLessonScreen(lessonId: String) {
    val account = LocalAccount.current; val lib = LocalLib.current
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf<List<Account.Feedback>>(emptyList()) }
    LaunchedEffect(lessonId) { items = account.loadFeedback(lessonId) }

    Page(lessonTitle(lib, lessonId)) {
        if (items.isEmpty()) Empty("这一课还没有反馈。")
        items.forEach { f ->
            Card(Modifier.padding(bottom = 12.dp)) {
                Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val fix = f.fix
                    if (fix != null) {
                        Text(clock(fix.s), style = T.sans(13), color = T.muted)
                        Text(fix.was, style = T.serif(17, FontWeight.Normal), color = T.muted)
                        Text(fix.should, style = T.serif(17, FontWeight.Normal), color = T.ink)
                    } else {
                        Text(f.body, style = T.serif(17, FontWeight.Normal), color = T.ink)
                    }
                    Text("#${f.id} · ${f.kind.label} · ${f.createdAt} · ${f.app ?: "?"} · ${f.email ?: "(已删号)"}",
                        style = T.sans(12), color = T.muted)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Account.Feedback.Status.entries.forEach { st ->
                            FilterChip(
                                selected = f.status == st,
                                onClick = {
                                    items = items.map { if (it.id == f.id) it.copy(status = st) else it }
                                    scope.launch { account.setFeedbackStatus(f.id, st) }
                                },
                                label = { Text(st.label, style = T.sans(13)) },
                                colors = FilterChipDefaults.filterChipColors(
                                    containerColor = T.surface, labelColor = T.muted,
                                    selectedContainerColor = T.soft, selectedLabelColor = T.brown,
                                ),
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun lessonTitle(lib: app.joshlabs.tingdao.model.Library, id: String): String =
    lib.ref(id)?.let { fullTitle(it.book, it.lesson) } ?: id

/** 文字修订（管理员）：最近改过的段落，每条可以「改回来」。见 docs/DECISIONS.md 2026-09-24 */
@Composable
fun TranscriptEditsScreen() {
    val account = LocalAccount.current; val lib = LocalLib.current
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf<List<Account.TranscriptEdit>?>(null) }
    LaunchedEffect(Unit) { items = account.recentTranscriptEdits() }

    Page("文字修订", onRefresh = { items = account.recentTranscriptEdits() }) {
        if (items?.isEmpty() == true) Empty("还没有人改过文字版。")
        items.orEmpty().forEach { e ->
            Card(Modifier.padding(bottom = 12.dp)) {
                Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("${lessonTitle(lib, e.lessonId)} · ${clock(e.s)}", style = T.sans(14, FontWeight.Medium), color = T.brown)
                    Text(e.was, style = T.serif(16, FontWeight.Normal), color = T.muted)
                    Text(e.body, style = T.serif(16, FontWeight.Normal), color = if (e.reverted) T.muted else T.ink)
                    Text("${e.by} · v${e.version} · ${e.createdAt} · ${e.app ?: "?"} · ${e.email ?: "(已删号)"}", style = T.sans(12), color = T.muted)
                    if (e.reverted) Text("已改回", style = T.sans(13, FontWeight.Medium), color = T.muted)
                    else TextButton(onClick = {
                        scope.launch {
                            if (account.revertTranscriptEdit(e.id)) {
                                items = account.recentTranscriptEdits()
                                lib.ref(e.lessonId)?.let { Transcripts.loadEdits(it.lesson, account) }
                            }
                        }
                    }, contentPadding = PaddingValues(0.dp)) { Text("改回来", style = T.sans(14, FontWeight.SemiBold), color = androidx.compose.ui.graphics.Color.Red) }
                }
            }
        }
        account.error?.let { Text(it, style = T.sans(13), color = androidx.compose.ui.graphics.Color.Red) }
    }
}
