package app.joshlabs.tingdao.model

import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player as MPlayer
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import app.joshlabs.tingdao.PlaybackService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream

/** 对应 iOS Player.swift：记进度 / 听完自动下一课；真正的播放器在 PlaybackService 里 */
class Player(private val appContext: Context, private val store: Store, private var library: Library) {
    var current by mutableStateOf<Pair<Book, Lesson>?>(null); private set
    var isPlaying by mutableStateOf(false); private set
    var time by mutableStateOf(0.0); private set
    var duration by mutableStateOf(0.0); private set
    var rate by mutableStateOf(1.0f); private set
    /** 正在放片头声明（D-39）：播放列表是「片头 + 正课」两项，当前在第 0 项 */
    var inIntro by mutableStateOf(false); private set
    /** 音频地址打不开时为 true，播放页显示提示 */
    var loadFailed by mutableStateOf(false); private set

    private val prefs = appContext.getSharedPreferences("tingdao-player", Context.MODE_PRIVATE)
    /** 线路：false = R2 降噪版，true = 官网原音频；记在本机 */
    var useOriginal by mutableStateOf(prefs.getBoolean("audio-line-original", false)); private set
    /** 多版本音频的课上次选的版本名（中文 / 英文原声 / 中英交替），D-7 */
    var alt by mutableStateOf(prefs.getString("audio-alt", "") ?: ""); private set
    fun altOf(l: Lesson): AudioAlt? = l.audioAlts.firstOrNull { it.label == alt }
    /** 这一课现在会放的那条音频地址（跟着选的版本 / 线路），分享菜单「复制音频地址」用 */
    fun audioAddress(l: Lesson): String? = altOf(l)?.url ?: (if (useOriginal) l.originalAudioUrl else null) ?: l.audioUrl

    private var controller: MediaController? = null
    private val pending = mutableListOf<(MediaController) -> Unit>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var artworkSlug: String? = null
    private var artwork: ByteArray? = null
    /** 上一次 tick 的播放位置，用来算「这一秒真的听过的区间」；seek / 暂停 / 换课时置 null 丢弃跨越的部分 */
    private var lastTick: Double? = null

    init {
        Transcripts.altUrl = { altOf(it)?.url }
        val token = SessionToken(appContext, ComponentName(appContext, PlaybackService::class.java))
        val future = MediaController.Builder(appContext, token).buildAsync()
        future.addListener({
            val c = future.get()
            controller = c
            c.addListener(object : MPlayer.Listener {
                // 缓冲中也算在播（与 iOS 一致），锁屏/耳机暂停会走这里同步
                override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) { isPlaying = playWhenReady }
                override fun onPlaybackStateChanged(state: Int) {
                    if (state == MPlayer.STATE_READY && !(c.mediaItemCount > 1 && c.currentMediaItemIndex == 0)) c.duration.takeIf { it > 0 }?.let { duration = it / 1000.0 }
                    if (state == MPlayer.STATE_ENDED) didFinish()
                }
                override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) { inIntro = c.mediaItemCount > 1 && c.currentMediaItemIndex == 0 }
                override fun onPlayerError(error: PlaybackException) {
                    // 片头取不到就直接放正课
                    if (c.mediaItemCount > 1 && c.currentMediaItemIndex == 0) { c.seekTo(1, 0); c.prepare(); c.play(); return }
                    loadFailed = true; isPlaying = false
                }
            })
            pending.forEach { it(c) }; pending.clear()
        }, ContextCompat.getMainExecutor(appContext))

        scope.launch {
            while (true) {
                delay(1000)
                val c = controller ?: continue
                val cur = current ?: continue
                if (c.mediaItemCount == 0) continue
                inIntro = c.mediaItemCount > 1 && c.currentMediaItemIndex == 0
                if (inIntro) continue
                time = c.currentPosition / 1000.0
                c.duration.takeIf { it > 0 }?.let { duration = it / 1000.0 }
                if (isPlaying && time.toInt() % 5 == 0) store.record(cur.second.id, time, duration)
                reportListening()
            }
        }
    }

    private fun withController(f: (MediaController) -> Unit) { controller?.let(f) ?: pending.add(f) }

    /** from == null：已听过一半的课从上次位置接着听 */
    /** 开始播一课时回调（播放计数用，D-32）；Application 里接到 Account.hitPlay */
    var onPlayed: ((String) -> Unit)? = null

    fun play(lesson: Lesson, book: Book, from: Double? = null) {
        val url = altOf(lesson)?.url ?: (if (useOriginal) lesson.originalAudioUrl else null) ?: lesson.audioUrl ?: return
        onPlayed?.invoke(lesson.id)
        saveNow()
        if (artworkSlug != book.slug) { artwork = renderArtwork(appContext, book); artworkSlug = book.slug }
        current = book to lesson
        loadFailed = false
        val p = store.progress(lesson.id)
        // 没听过（或已听完重听）的课从讲道正文开始，跳过开场祷告；续听保持上次位置
        val head = lesson.startSec
        val start = from ?: if (p == null || p.finished) head else maxOf(head, p.position - 3)
        time = start; duration = p?.duration ?: 0.0; lastTick = null
        store.record(lesson.id, start, 0.0)
        // 锁屏 / 系统媒体通知上的图（D-27）：这一课的封面 → 讲员画像 → App 自己画的书卷图。
        // App 里显示过的图在本机有缓存（MedalImage 按文件名存），有就直接给字节，离线也有图；没有才给网址让系统去取
        val artUrl = app.joshlabs.tingdao.ui.lessonArtUrl(lesson)
        val artFile = artUrl?.let { java.io.File(java.io.File(appContext.cacheDir, "medals"), it.substringAfterLast('/')) }?.takeIf { it.exists() && it.length() in 1..300_000 } // 字节要跨进程传给播放服务，太大的不传
        val item = MediaItem.Builder().setMediaId(lesson.id).setUri(Uri.parse(url))
            .setMediaMetadata(MediaMetadata.Builder()
                .setTitle("${book.name} ${lesson.title}")
                .setArtist(lesson.teacher ?: "")
                .setAlbumTitle("听到")
                .apply {
                    when {
                        artFile != null -> setArtworkData(artFile.readBytes(), MediaMetadata.PICTURE_TYPE_FRONT_COVER)
                        artUrl != null -> setArtworkUri(Uri.parse(artUrl))
                        else -> setArtworkData(artwork, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
                    }
                }
                .build())
            .build()
        // 从头听（含自动下一课）先放片头声明，续听 / 跳播不放（D-39）
        val intro = if ((from == null || from == 0.0) && start <= head + 1) Sources.introUrl(lesson, altOf(lesson)) else null
        isPlaying = true
        inIntro = intro != null
        withController { c ->
            if (intro != null) c.setMediaItems(listOf(MediaItem.Builder().setMediaId("intro").setUri(Uri.parse(intro)).setMediaMetadata(item.mediaMetadata).build(), item), 0, 0)
            else c.setMediaItem(item, (start * 1000).toLong())
            c.setPlaybackSpeed(rate)
            c.prepare()
            c.play()
        }
    }

    fun isCurrent(l: Lesson) = current?.second?.id == l.id
    fun resume() { isPlaying = true; withController { if (it.playbackState == MPlayer.STATE_IDLE) it.prepare(); it.play() } }
    fun pause() { isPlaying = false; lastTick = null; withController { it.pause() }; saveNow() }
    fun toggle() = if (isPlaying) pause() else resume()
    fun skip(s: Double) = seek(minOf(time + s, if (duration > 0) duration - 1 else time + s))
    fun seek(to: Double) {
        val t = maxOf(0.0, to)
        time = t
        lastTick = null
        // 正课永远是最后一项：片头没放完就拖动 / 快进，直接跳过片头
        withController { it.seekTo(maxOf(0, it.mediaItemCount - 1), (t * 1000).toLong()) }
        saveNow()
    }
    /** 降噪版 ↔ 官网原音频：停在同一秒、保持播放状态 */
    fun switchLine() {
        val c = current ?: return
        useOriginal = !useOriginal
        prefs.edit().putBoolean("audio-line-original", useOriginal).apply()
        val wasPlaying = isPlaying
        play(c.second, c.first, time)
        if (!wasPlaying) pause()
    }
    /** 切音频版本：几条时间轴不同，按时长比例换算到大致同一处，保持播放状态 */
    fun switchAlt(label: String) {
        val c = current
        val from = c?.let { altOf(it.second)?.dur ?: it.second.audioDur } ?: 0.0
        alt = label
        prefs.edit().putString("audio-alt", label).apply()
        if (c == null || c.second.audioAlts.isEmpty()) return
        val to = altOf(c.second)?.dur ?: c.second.audioDur
        val t = if (from > 0 && to > 0) time * to / from else 0.0
        val wasPlaying = isPlaying
        play(c.second, c.first, t)
        if (!wasPlaying) pause()
    }
    fun cycleRate() {
        val i = RATES.indexOf(rate).coerceAtLeast(0)
        rate = RATES[(i + 1) % RATES.size]
        withController { it.setPlaybackSpeed(rate) }
    }
    fun updateLibrary(updated: Library) { library = updated }

    val nextLesson: Lesson? get() = current?.let { library.next(it.second.id) }
    fun playNext() {
        val c = current ?: return
        val n = nextLesson ?: return
        store.finish(c.second.id)
        play(n, c.first, 0.0)
    }

    /** 「记一句」时间点：自动回退 5 秒 */
    val noteTimestamp: Double get() = maxOf(0.0, time - 5)

    /**
     * 每秒一次：把「上一 tick → 这一 tick」这段算作听过。
     * 正常前进才记（0 < 差值 ≤ 5 秒 × 倍速，留余量给掉帧）；拖动、跳转、暂停期间一律丢弃。
     */
    private fun reportListening() {
        val c = current
        if (!isPlaying || c == null) { lastTick = null; return }
        val from = lastTick
        lastTick = time
        if (from == null) return
    }

    private fun saveNow() { current?.let { store.record(it.second.id, time, duration) } }

    private fun didFinish() {
        val c = current ?: return
        store.finish(c.second.id)
        val n = nextLesson
        if (store.autoNext && n != null) play(n, c.first, 0.0) else isPlaying = false
    }

    companion object {
        val RATES = listOf(1.0f, 1.25f, 1.5f, 0.75f)

        /** 锁屏封面：与 Cover 组件同款（纸纹底 + 首字 + 书卷名） */
        fun renderArtwork(context: Context, book: Book, size: Int = 600): ByteArray {
            val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val cv = Canvas(bmp)
            val bg = android.graphics.BitmapFactory.decodeResource(context.resources, app.joshlabs.tingdao.ui.coverRes(book.category))
            cv.drawBitmap(bg, null, RectF(0f, 0f, size.toFloat(), size.toFloat()), Paint(Paint.FILTER_BITMAP_FLAG))
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0xFF40200F.toInt(); textAlign = Paint.Align.CENTER
                typeface = androidx.core.content.res.ResourcesCompat.getFont(context, app.joshlabs.tingdao.R.font.tingdao_cover_bold)
            }
            // 与 Cover 组件一致：年份卷拆成「20 / 26」两行、压紧行距、左右错位，多字缩到 0.72
            val ch = book.initial
            val year = ch.length == 4 && ch.all { it.isDigit() }
            val lines = if (year) listOf(ch.take(2), ch.takeLast(2)) else listOf(ch)
            paint.textSize = size * 0.42f * (if (lines[0].length > 1) 0.72f else 1f)
            if (lines.size == 1) {
                cv.drawText(lines[0], size / 2f, size * 0.52f, paint)
            } else {
                val step = paint.textSize * 0.85f
                lines.forEachIndexed { i, line ->
                    val dx = if (i == 0) -size * 0.07f else size * 0.07f
                    cv.drawText(line, size / 2f + dx, size * 0.52f - step * (1 - i) + step * 0.35f, paint)
                }
            }
            paint.color = 0x8040200F.toInt(); paint.strokeWidth = 2f
            cv.drawLine(size * 0.42f, size * 0.63f, size * 0.58f, size * 0.63f, paint)
            paint.typeface = androidx.core.content.res.ResourcesCompat.getFont(context, app.joshlabs.tingdao.R.font.tingdao_cover_regular); paint.textSize = size * 0.07f; paint.color = 0xD940200F.toInt()
            cv.drawText(book.name, size / 2f, size * 0.74f, paint)
            return ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray()
        }
    }
}
