package app.joshlabs.tingdao.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/**
 * 「选个名字」/「改名字」（D-66，同网页 renderNameSheet）：6 个自动名点选、🎲 换一组、也可以自己写。
 * first = 新用户第一次登录弹的（关掉就用已经给的那个）。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NameDialog(first: Boolean, onDismiss: () -> Unit) {
    val account = LocalAccount.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<String>>(emptyList()) }
    var draft by remember { mutableStateOf(account.nick) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        val l = account.pickNames(6)
        // 新用户：建账号时已经给的那个排第一个
        list = if (first && account.nick.isNotEmpty()) (listOf(account.nick) + l).distinct().take(6) else l
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = T.surface,
        title = { Text(if (first) "选个名字" else "改名字", style = T.sans(17, FontWeight.SemiBold), color = T.ink) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("这个名字会显示在首页「听友动态」、分享图和修订署名里。点一个，或自己写。", style = T.sans(13), color = T.muted)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    list.forEach { n ->
                        val on = n == draft
                        Box(Modifier.height(36.dp).background(if (on) T.brown else T.surface, CircleShape).border(1.dp, if (on) T.brown else T.line, CircleShape)
                            .clickable { draft = n }.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                            Text(n, style = T.sans(15), color = if (on) T.cream else T.ink)
                        }
                    }
                    Box(Modifier.height(36.dp).background(T.soft, CircleShape).clickable { scope.launch { list = account.pickNames(6, list) } }
                        .padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                        Text("换一组", style = T.sans(15), color = T.ink)
                    }
                }
                BasicTextField(
                    draft, { draft = it.take(16) }, singleLine = true,
                    textStyle = TextStyle(color = T.ink, fontSize = T.sans(16).fontSize),
                    cursorBrush = SolidColor(T.brown),
                    decorationBox = { inner -> Box { if (draft.isEmpty()) Text("自己起一个", style = T.sans(16), color = T.muted); inner() } },
                    modifier = Modifier.fillMaxWidth().background(T.soft, RoundedCornerShape(12.dp)).padding(12.dp),
                )
            }
        },
        confirmButton = {
            TextButton({
                if (busy || draft.isBlank()) return@TextButton
                busy = true
                scope.launch { val ok = account.setNick(draft); busy = false; if (ok) onDismiss() }
            }) { Text(if (busy) "保存中…" else "确定", color = T.brown) }
        },
        dismissButton = { TextButton(onDismiss) { Text(if (first) "以后再说" else "取消", color = T.muted) } },
    )
}
