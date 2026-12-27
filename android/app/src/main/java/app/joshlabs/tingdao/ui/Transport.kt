package app.joshlabs.tingdao.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Replay
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

/** 播放控件的三种场景外观：迷你条（深底）、页内条（讲稿 / 笔记，浅底）、播放页大键 */
enum class TransportStyle { Mini, Bar, Full }

/**
 * 全 App 唯一的「后退 / 播放暂停 / 前进」控件（D：多处共用同一个组件，JOSHUA 2026-12-05）。
 * 迷你播放条、播放页、讲稿页、讲道笔记朗读条都调它；场景差异只靠参数。
 * back / fwd 传 0 不画该键（笔记朗读条只要播放键）。
 */
@Composable
fun Transport(
    playing: Boolean,
    onToggle: () -> Unit,
    onSkip: (Double) -> Unit = {},
    style: TransportStyle = TransportStyle.Bar,
    skipEnabled: Boolean = true,
    back: Double = 15.0,
    fwd: Double = 15.0,
    modifier: Modifier = Modifier,
) {
    val label = if (playing) "暂停" else "播放"
    val icon = if (playing) Icons.Default.Pause else Icons.Default.PlayArrow
    when (style) {
        TransportStyle.Full -> Row(modifier, horizontalArrangement = Arrangement.spacedBy(28.dp), verticalAlignment = Alignment.CenterVertically) {
            if (back > 0) Pill("-${back.toInt()}s") { onSkip(-back) }
            Box(Modifier.size(80.dp).background(T.brown, CircleShape).clickable(onClick = onToggle), contentAlignment = Alignment.Center) {
                Icon(icon, label, tint = T.cream, modifier = Modifier.size(40.dp))
            }
            if (fwd > 0) Pill("+${fwd.toInt()}s") { onSkip(fwd) }
        }
        TransportStyle.Mini -> Row(modifier, verticalAlignment = Alignment.CenterVertically) {
            if (back > 0) SkipIcon(-back, T.cream, 40, 22, true, onSkip)
            IconButton(onClick = onToggle, modifier = Modifier.size(40.dp)) { Icon(icon, label, tint = T.cream, modifier = Modifier.size(26.dp)) }
            if (fwd > 0) SkipIcon(fwd, T.cream, 40, 22, true, onSkip)
        }
        TransportStyle.Bar -> Row(modifier, horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            if (back > 0) SkipIcon(-back, T.brown, 48, 28, skipEnabled, onSkip)
            Box(Modifier.size(56.dp).background(T.brown, CircleShape).clickable(onClick = onToggle), contentAlignment = Alignment.Center) {
                Icon(icon, label, tint = T.cream, modifier = Modifier.size(30.dp))
            }
            if (fwd > 0) SkipIcon(fwd, T.brown, 48, 28, skipEnabled, onSkip)
        }
    }
}

@Composable
private fun SkipIcon(s: Double, tint: androidx.compose.ui.graphics.Color, box: Int, icon: Int, enabled: Boolean, onSkip: (Double) -> Unit) {
    val n = kotlin.math.abs(s).toInt()
    IconButton(onClick = { onSkip(s) }, enabled = enabled, modifier = Modifier.size(box.dp)) {
        Icon(Icons.Outlined.Replay, if (s < 0) "后退 $n 秒" else "前进 $n 秒", tint = tint.copy(alpha = if (enabled) 1f else 0.35f),
            modifier = Modifier.size(icon.dp).let { if (s > 0) it.graphicsFlip() else it })
    }
}

@Composable
private fun Pill(text: String, onClick: () -> Unit) =
    Box(Modifier.size(56.dp).background(T.surface, CircleShape).border(1.dp, T.line, CircleShape).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Text(text, style = T.sans(14, FontWeight.Bold), color = T.brown)
    }
