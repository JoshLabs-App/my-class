package app.joshlabs.tingdao.ui

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

private val Danger = Color(0xFFC0392B)

/** 我的学习 → 账号区块，对应 iOS AccountSection */
@Composable
fun AccountSection() {
    val account = LocalAccount.current; val nav = LocalNav.current
    val scope = rememberCoroutineScope()
    var confirmDelete by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    if (renaming) NameDialog(first = false) { renaming = false }
    SectionTitle("账号")
    Card {
        val s = account.session
        if (s != null) {
            val status = when {
                account.syncing -> "正在同步…"
                account.lastSync == null -> "点一下同步"
                else -> "已同步 · " + DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(account.lastSync!!))
            }
            ListRow(s.email ?: "已登录", caption = status, onClick = { scope.launch { account.sync() } },
                trailing = { if (account.syncing) CircularProgressIndicator(Modifier.size(20.dp), color = T.brown, strokeWidth = 2.dp) })
            RowDivider()
            // 公开名字（D-66）：听友动态、分享图、修订署名都用它
            ListRow("名字", onClick = { renaming = true }, trailing = {
                Text(account.nick.ifEmpty { "未设置" }, style = T.sans(15), color = T.muted); Chevron()
            })
            RowDivider()
            if (account.isAdmin) {
                RowDivider()
                ListRow("反馈箱", caption = "大家对每一课提的问题和建议", onClick = { nav.push(Route.FeedbackInbox) }, trailing = { Chevron() })
            }
            RowDivider()
            ListRow("退出登录", onClick = { account.signOut() })
            RowDivider()
            ListRow("删除账号", onClick = { confirmDelete = true }, trailing = { Text("删除", style = T.sans(15), color = Danger) })
        } else {
            ListRow("登录同步", caption = "收藏、进度、笔记在手机之间同步", onClick = { nav.push(Route.Login) }, trailing = { Chevron() })
        }
    }
    account.error?.let { if (account.session != null) Text(it, style = T.sans(13), color = Danger, modifier = Modifier.padding(top = 6.dp)) }
    if (confirmDelete) AlertDialog(
        onDismissRequest = { confirmDelete = false },
        title = { Text("删除账号？") },
        text = { Text("会删除「听到」在云端保存的收藏、进度和笔记，并退出登录，无法恢复。本机上的学习记录保留。") },
        confirmButton = { TextButton({ confirmDelete = false; scope.launch { account.deleteAccount() } }) { Text("删除", color = Danger) } },
        dismissButton = { TextButton({ confirmDelete = false }) { Text("取消", color = T.brown) } },
        containerColor = T.surface,
    )
}

@Composable
fun LoginScreen() {
    val account = LocalAccount.current; val nav = LocalNav.current
    val scope = rememberCoroutineScope()
    var email by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var sent by remember { mutableStateOf(false) }
    // 有配对数字 = 只走「确认登录」，邮件里没有验证码（JOSHUA 2026-12-02），不露验证码框
    var linkOnly by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { account.error = null }
    fun submit(work: suspend () -> Boolean) = scope.launch { busy = true; val ok = work(); busy = false; if (ok) nav.pop() }

    Page(title = "登录同步") {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("登录后，收藏、收听进度和笔记会在你的安卓手机和 iPhone 之间同步。", style = T.sans(15), color = T.muted)
            Field("邮箱", email, KeyboardType.Email, enabled = !sent) { email = it }
            if (sent) {
                account.linkPick?.let { pick ->
                    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("$pick", style = T.sans(48).copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Bold), color = T.brown)
                        Text("在邮件里点「确认登录」，再点这个数字", style = T.sans(14), color = T.muted)
                    }
                    LaunchedEffect(pick) {
                        while (true) {
                            kotlinx.coroutines.delay(2000)
                            when (account.pollEmailLink()) {
                                app.joshlabs.tingdao.model.Account.LinkPoll.SignedIn -> { nav.pop(); return@LaunchedEffect }
                                app.joshlabs.tingdao.model.Account.LinkPoll.Expired -> { account.error = if (linkOnly) "确认链接已失效，请重新发送" else "确认链接已失效，请输入验证码或重发"; return@LaunchedEffect }
                                app.joshlabs.tingdao.model.Account.LinkPoll.Pending -> Unit
                            }
                        }
                    }
                }
                Text("登录邮件已发到 ${email.trim()}", style = T.sans(14), color = T.muted)
                if (!linkOnly) {
                    Field("或者输入邮件里的 6 位验证码", code, KeyboardType.Number) { code = it.filter(Char::isDigit).take(6) }
                    PrimaryButton("登录", enabled = code.length == 6 && !busy) { submit { account.verify(email.trim(), code) } }
                }
                TextButton({ sent = false; code = "" }) { Text("换个邮箱 / 重发", style = T.sans(15), color = T.brown) }
            } else {
                Text("不用设密码，在邮件里点确认就能登录。", style = T.sans(14), color = T.muted)
                PrimaryButton("发送登录邮件", enabled = email.contains("@") && !busy) {
                    scope.launch { busy = true; sent = account.sendCode(email.trim()); linkOnly = sent && account.linkPick != null; busy = false }
                }
            }
            if (busy) CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally), color = T.brown)
            account.error?.let { Text(it, style = T.sans(14), color = Danger) }
        }
    }
}

@Composable
private fun Field(hint: String, value: String, type: KeyboardType, enabled: Boolean = true, onChange: (String) -> Unit) {
    val shape = RoundedCornerShape(T.rBtn)
    BasicTextField(value, onChange, enabled = enabled, singleLine = true, textStyle = T.sans(17).copy(color = T.ink),
        cursorBrush = SolidColor(T.brown), keyboardOptions = KeyboardOptions(keyboardType = type),
        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).background(T.surface, shape).border(1.dp, T.line, shape),
        decorationBox = { inner ->
            Box(Modifier.padding(horizontal = 14.dp), contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty()) Text(hint, style = T.sans(17), color = T.muted)
                inner()
            }
        })
}
