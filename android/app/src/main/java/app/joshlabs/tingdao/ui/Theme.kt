package app.joshlabs.tingdao.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** 设计令牌，对应 iOS Theme.swift / design/v1/v1.css；深色跟随系统 */
object T {
    private fun c(light: Long, dark: Long, isDark: Boolean) = Color(if (isDark) dark else light)

    val cream @Composable @ReadOnlyComposable get() = c(0xFFFEF8E9, 0xFF1E130B, isSystemInDarkTheme())
    val surface @Composable @ReadOnlyComposable get() = c(0xFFFFFDF6, 0xFF2A1B10, isSystemInDarkTheme())
    val ink @Composable @ReadOnlyComposable get() = c(0xFF532D18, 0xFFF4E7CF, isSystemInDarkTheme())
    val brown @Composable @ReadOnlyComposable get() = c(0xFF40200F, 0xFFFEF8E9, isSystemInDarkTheme())
    val muted @Composable @ReadOnlyComposable get() = c(0xFF7E5E48, 0xFFC2AA8E, isSystemInDarkTheme())
    val line @Composable @ReadOnlyComposable get() = c(0xFFEADFC8, 0xFF3E2B1C, isSystemInDarkTheme())
    val track @Composable @ReadOnlyComposable get() = c(0xFFEEE2CA, 0xFF3E2B1C, isSystemInDarkTheme())
    val soft @Composable @ReadOnlyComposable get() = c(0xFFF6EBD3, 0xFF332215, isSystemInDarkTheme())
    val done @Composable @ReadOnlyComposable get() = c(0xFF5E7A4A, 0xFF9DBB86, isSystemInDarkTheme())
    val heroSub @Composable @ReadOnlyComposable get() = c(0xFFE9D9BE, 0xFF7E5E48, isSystemInDarkTheme())
    /** 文字版正在播的那一句：蜂蜜底 + 琥珀竖条（D-9，和网页 --hl-bg / --hl-bar 一致） */
    val hlBg @Composable @ReadOnlyComposable get() = c(0xFFF7E6BD, 0xFF4A3219, isSystemInDarkTheme())
    val hlBar @Composable @ReadOnlyComposable get() = c(0xFFB8741A, 0xFFE0A650, isSystemInDarkTheme())
    /** 文字版里收藏的句子：荧光笔底色，要比 hlBg 更亮，正在播的那段里也看得出来（D-26，和网页 --mark-bg 一致） */
    val mark @Composable @ReadOnlyComposable get() = c(0xFFFFD45E, 0xFF7D5A12, isSystemInDarkTheme())
    /** 深棕底上的进度槽（迷你播放条） */
    val brownTrack @Composable @ReadOnlyComposable get() = c(0xFF6B4326, 0xFFD9C5A3, isSystemInDarkTheme())
    /** 悬浮胶囊底栏令牌（对齐 AskBible ShellTabBar） */
    val tabBarPillBg @Composable @ReadOnlyComposable get() = c(0xFFEDE2CF, 0xFF261B12, isSystemInDarkTheme())
    val tabBarPillBorder @Composable @ReadOnlyComposable get() = c(0x3D75614B, 0x2EECD9B9, isSystemInDarkTheme())
    val tabBarItemFg @Composable @ReadOnlyComposable get() = c(0xFF3E3328, 0xD6EDE2CF, isSystemInDarkTheme())
    val tabBarActiveFg @Composable @ReadOnlyComposable get() = c(0xFF9A5206, 0xFFFFB101, isSystemInDarkTheme())
    val tabBarActiveBg @Composable @ReadOnlyComposable get() = c(0x299A5206, 0x29FFB101, isSystemInDarkTheme())
    /** 封面在深色下保持深棕 */
    val coverBrown = Color(0xFF40200F)
    val coverCream = Color(0xFFFEF8E9)

    val rCard = 16.dp
    val rBtn = 14.dp
    val hit = 44.dp

    /** 大字模式通过 LocalDensity 的 fontScale 放大（17→21），这里只给基准字号 */
    /** 20sp 以上的衬线大标题用 TitleFont（同 YouTube 封面的思源宋体，D-20）；小字仍用系统衬线 */
    fun serif(size: Int, w: FontWeight = FontWeight.Bold) = TextStyle(fontFamily = if (size >= 20) TitleFont else FontFamily.Serif, fontSize = size.sp, fontWeight = if (size >= 20) FontWeight.Bold else w)
    fun sans(size: Int, w: FontWeight = FontWeight.Normal) = TextStyle(fontFamily = FontFamily.Default, fontSize = size.sp, fontWeight = w)
}
