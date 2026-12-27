package app.joshlabs.tingdao.ui

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * 「更多 App」：同系列的圣经软件（D-141，照 AskBible D-42），列在「我的学习」最下面、版本号上面，和 iOS SiblingApps.swift 一致。
 * 清单是几个 App 共用的一份 JSON：线上 askbible-media/sibling-apps/apps.json（真源在 AskBible 仓库 data/sibling-apps/），
 * assets 带一份兜底。先用上次拉到的，没有用兜底；改清单不用发版。显示时去掉自己（tingdao）。
 */
data class SiblingApp(
    val id: String,
    val icon: String?,
    val name: Map<String, String>,
    val tagline: Map<String, String>,
    val googlePlay: String?,
    val android: String?,
    val web: String?,
) {
    /** 安卓上点这一行去哪：上了 Play 去 Play；没上的去网页版 / 官网，不直接给 APK 下载页（Play 政策） */
    val androidTarget: String? get() = googlePlay ?: web ?: android
}

class SiblingAppsCatalog(val page: Map<String, Map<String, String>>, val apps: List<SiblingApp>) {
    companion object {
        const val SELF_ID = "tingdao"
        private const val REMOTE = "https://media.askbible.me/sibling-apps/apps.json"

        /** 听到只有简体界面 */
        fun pick(m: Map<String, String>?): String = m?.get("zh-CN") ?: m?.get("en") ?: m?.values?.firstOrNull() ?: ""

        private fun cacheFile(ctx: Context) = File(ctx.cacheDir, "sibling-apps.json")

        fun parse(text: String): SiblingAppsCatalog? = runCatching {
            val o = JSONObject(text)
            fun map(j: JSONObject?): Map<String, String> =
                j?.keys()?.asSequence()?.associateWith { j.getString(it) } ?: emptyMap()
            val page = o.optJSONObject("page")
            val pageMap = page?.keys()?.asSequence()?.associateWith { map(page.optJSONObject(it)) } ?: emptyMap()
            val arr = o.getJSONArray("apps")
            val apps = (0 until arr.length()).map { i ->
                val a = arr.getJSONObject(i)
                fun s(k: String) = a.optString(k).takeIf { it.isNotBlank() }
                SiblingApp(a.getString("id"), s("icon"), map(a.optJSONObject("name")), map(a.optJSONObject("tagline")),
                           s("googlePlay"), s("android"), s("web"))
            }
            SiblingAppsCatalog(pageMap, apps)
        }.getOrNull()

        fun local(ctx: Context): SiblingAppsCatalog? {
            cacheFile(ctx).takeIf { it.exists() }?.readText()?.let { parse(it) }?.let { return it }
            return runCatching { ctx.assets.open("sibling-apps.json").bufferedReader().use { it.readText() } }
                .getOrNull()?.let { parse(it) }
        }

        suspend fun fetchRemote(ctx: Context): SiblingAppsCatalog? = withContext(Dispatchers.IO) {
            runCatching {
                val c = URL(REMOTE).openConnection() as HttpURLConnection
                c.connectTimeout = 8000; c.readTimeout = 8000; c.useCaches = false
                try {
                    if (c.responseCode != 200) return@runCatching null
                    val text = c.inputStream.bufferedReader().use { it.readText() }
                    parse(text)?.also { cacheFile(ctx).writeText(text) }
                } finally { c.disconnect() }
            }.getOrNull()
        }
    }
}

/** 收进「我的」页底部的更多同系 App 区块（三端统一 3-Tab 结构） */
@Composable
fun SiblingAppsSection() {
    val ctx = LocalContext.current
    var catalog by remember { mutableStateOf(SiblingAppsCatalog.local(ctx)) }
    LaunchedEffect(Unit) { SiblingAppsCatalog.fetchRemote(ctx)?.let { catalog = it } }
    val c = catalog
    val apps = c?.apps.orEmpty().filter { it.id != SiblingAppsCatalog.SELF_ID && it.androidTarget != null }
    if (apps.isEmpty()) return
    SectionTitle(SiblingAppsCatalog.pick(c?.page?.get("sectionTitle")).ifEmpty { "更多 App" })
    Card {
        apps.forEachIndexed { i, app ->
            if (i > 0) RowDivider()
            ListRow(SiblingAppsCatalog.pick(app.name), caption = SiblingAppsCatalog.pick(app.tagline),
                onClick = { app.androidTarget?.let { openLink(ctx, it) } },
                leading = { SiblingIcon(app, 44.dp) }, trailing = { Chevron() })
        }
    }
}

/**
 * 「更多 App」专页（D-146，JOSHUA 2026-10-22「放在一个专页，放下面主题图标栏」）：底部图标栏单独一格。
 * 一个 App 一张卡：图标 + 名字 + 介绍，下面「看网站」「打开 App」两个按钮（没有的那个不显示）。
 * 「打开 App」：上了 Play 去 Play（装了的会显示「打开」），没上的去它的安卓下载 / 安装页。
 */
@Composable
fun SiblingAppsPage() {
    val ctx = LocalContext.current
    var catalog by remember { mutableStateOf(SiblingAppsCatalog.local(ctx)) }
    LaunchedEffect(Unit) { SiblingAppsCatalog.fetchRemote(ctx)?.let { catalog = it } }
    val c = catalog
    val apps = c?.apps.orEmpty().filter { it.id != SiblingAppsCatalog.SELF_ID && (it.web ?: it.googlePlay ?: it.android) != null }
    Page(title = "更多 App", back = false) {
        Text(SiblingAppsCatalog.pick(c?.page?.get("intro")), style = T.sans(15), color = T.muted, modifier = Modifier.padding(bottom = 4.dp))
        apps.forEach { app ->
            val shape = RoundedCornerShape(16.dp)
            Column(
                Modifier.padding(top = 14.dp).fillMaxWidth().background(T.surface, shape).border(1.dp, T.line, shape).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SiblingIcon(app, 56.dp)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(SiblingAppsCatalog.pick(app.name), style = T.sans(18, FontWeight.SemiBold), color = T.ink)
                        Text(SiblingAppsCatalog.pick(app.tagline), style = T.sans(14), color = T.muted)
                    }
                }
                val appLink = app.googlePlay ?: app.android?.takeIf { it != app.web }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    app.web?.let { w -> PillButton("看网站", filled = appLink == null, Modifier.weight(1f)) { openLink(ctx, w) } }
                    appLink?.let { a -> PillButton("打开 App", filled = true, Modifier.weight(1f)) { openLink(ctx, a) } }
                }
            }
        }
    }
}

@Composable
private fun PillButton(title: String, filled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(50)
    Box(
        modifier.heightIn(min = 44.dp).clip(shape)
            .background(if (filled) T.brown else androidx.compose.ui.graphics.Color.Transparent, shape)
            .border(1.dp, if (filled) T.brown else T.brown.copy(alpha = 0.5f), shape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Text(title, style = T.sans(15, FontWeight.SemiBold), color = if (filled) T.cream else T.brown) }
}

@Composable
private fun SiblingIcon(app: SiblingApp, size: androidx.compose.ui.unit.Dp = 44.dp) {
    val ctx = LocalContext.current
    val shape = RoundedCornerShape(10.dp)
    // 先用 assets 里带的图标；新加的 App 没带图标就按清单里的地址下载
    var bmp by remember(app.id) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(app.id, app.icon) {
        bmp = withContext(Dispatchers.IO) {
            runCatching { ctx.assets.open("sibling-apps/${app.id}.png").use { BitmapFactory.decodeStream(it) } }.getOrNull()
                ?: app.icon?.let { u -> runCatching { URL(u).openStream().use { BitmapFactory.decodeStream(it) } }.getOrNull() }
        }
    }
    Box(Modifier.size(size).clip(shape).background(T.line).border(0.5.dp, T.line, shape)) {
        bmp?.let { Image(it.asImageBitmap(), null, Modifier.size(size), contentScale = ContentScale.Crop) }
    }
}

private fun openLink(ctx: Context, url: String) {
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}
