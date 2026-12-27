// 用途：听到（Tingdao）Android 通用零业务 UI 前台媒体保活与锁屏/通知栏控制服务（WebView 音频后台保活 + ±15秒快进退 + 耳机拔出暂停）
package app.joshlabs.tingdao

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import java.lang.ref.WeakReference

class PlaybackService : Service() {
    companion object {
        private const val CHANNEL_ID = "tingdao_playback"
        private const val NOTIF_ID = 1001
        private const val ACTION_UPDATE = "app.joshlabs.tingdao.action.UPDATE_MEDIA"
        private const val ACTION_STOP = "app.joshlabs.tingdao.action.STOP_MEDIA"
        private const val ACTION_BACK15 = "app.joshlabs.tingdao.action.BACK15"
        private const val ACTION_TOGGLE = "app.joshlabs.tingdao.action.TOGGLE"
        private const val ACTION_FWD15 = "app.joshlabs.tingdao.action.FWD15"
        private const val EXTRA_PLAYING = "playing"
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_ARTIST = "artist"
        private const val EXTRA_POSITION_MS = "positionMs"
        private const val EXTRA_DURATION_MS = "durationMs"
        private const val EXTRA_RATE = "rate"

        @Volatile
        private var actionListenerRef: WeakReference<(String, Double?) -> Unit>? = null

        @Volatile
        private var activeInstance: PlaybackService? = null

        private val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())

        fun setActionListener(listener: ((String, Double?) -> Unit)?) {
            actionListenerRef = listener?.let { WeakReference(it) }
        }

        fun syncState(
            context: Context,
            playing: Boolean,
            title: String,
            artist: String,
            positionMs: Long,
            durationMs: Long,
            rate: Float,
        ) {
            if (!playing) {
                mainHandler.post {
                    val running = activeInstance
                    if (running != null && !running.stopped) {
                        running.applyStateUpdate(false, title, artist, positionMs, durationMs, rate)
                    }
                }
                return
            }
            val intent = Intent(context, PlaybackService::class.java).apply {
                action = ACTION_UPDATE
                putExtra(EXTRA_PLAYING, true)
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_ARTIST, artist)
                putExtra(EXTRA_POSITION_MS, positionMs)
                putExtra(EXTRA_DURATION_MS, durationMs)
                putExtra(EXTRA_RATE, rate)
            }
            runCatching { context.startForegroundService(intent) }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, PlaybackService::class.java)) }
        }
    }

    private var mediaSession: MediaSession? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var currentPlaying = false
    private var currentTitle = "听到"
    private var currentArtist = "圣经讲道"
    private var currentPosMs = 0L
    private var currentDurMs = 0L
    private var currentRate = 1.0f
    private var inForeground = false
    private var noisyReceiverRegistered = false
    @Volatile
    private var stopped = false

    private val noisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                emitAction("pause", null)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        ensureChannel()
        val pm = getSystemService(PowerManager::class.java)
        wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Tingdao:PlaybackWakeLock")?.apply {
            setReferenceCounted(false)
        }
        mediaSession = MediaSession(this, "TingdaoMediaSession").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() = emitAction("play", null)
                override fun onPause() = emitAction("pause", null)
                override fun onRewind() = emitAction("back15", null)
                override fun onFastForward() = emitAction("fwd15", null)
                override fun onSeekTo(pos: Long) = emitAction("seekto", pos.coerceAtLeast(0L) / 1000.0)
                override fun onStop() = emitAction("pause", null)
            })
            isActive = true
        }
        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(noisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(noisyReceiver, filter)
        }
        noisyReceiverRegistered = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Android 8–16：凡经过 startForegroundService 的入口 5 秒内必须至少调过一次 startForeground
        ensureForegroundPlaceholder()
        if (intent?.action != ACTION_STOP) {
            stopped = false
            if (activeInstance == null) activeInstance = this
        }
        when (intent?.action) {
            ACTION_STOP -> {
                stopped = true
                if (activeInstance === this) activeInstance = null
                releaseWakeLock()
                inForeground = false
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_BACK15 -> emitAction("back15", null)
            ACTION_TOGGLE -> emitAction(if (currentPlaying) "pause" else "play", null)
            ACTION_FWD15 -> emitAction("fwd15", null)
            ACTION_UPDATE -> {
                applyStateUpdate(
                    playing = intent.getBooleanExtra(EXTRA_PLAYING, false),
                    title = intent.getStringExtra(EXTRA_TITLE).orEmpty(),
                    artist = intent.getStringExtra(EXTRA_ARTIST).orEmpty(),
                    posMs = intent.getLongExtra(EXTRA_POSITION_MS, 0L),
                    durMs = intent.getLongExtra(EXTRA_DURATION_MS, 0L),
                    rate = intent.getFloatExtra(EXTRA_RATE, 1.0f),
                )
            }
            else -> {
                if (!currentPlaying) {
                    inForeground = false
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    return START_NOT_STICKY
                }
            }
        }
        return START_STICKY
    }

    private fun ensureForegroundPlaceholder() {
        if (inForeground) return
        val notif = buildNotification(currentPlaying, currentTitle, currentArtist)
        promoteForeground(notif)
    }

    private fun applyStateUpdate(
        playing: Boolean,
        title: String,
        artist: String,
        posMs: Long,
        durMs: Long,
        rate: Float,
    ) {
        if (stopped) return
        currentPlaying = playing
        currentTitle = title.takeIf { it.isNotBlank() } ?: "听到"
        currentArtist = artist.takeIf { it.isNotBlank() } ?: "圣经讲道"
        currentPosMs = posMs.coerceAtLeast(0L)
        currentDurMs = durMs.coerceAtLeast(0L)
        currentRate = rate.coerceAtLeast(0.5f)
        updateSessionAndNotification()
        if (playing) acquireWakeLock() else releaseWakeLock()
    }

    private fun updateSessionAndNotification() {
        if (stopped) return
        val ms = mediaSession ?: return
        val actions = PlaybackState.ACTION_PLAY or
            PlaybackState.ACTION_PAUSE or
            PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_REWIND or
            PlaybackState.ACTION_FAST_FORWARD or
            PlaybackState.ACTION_SEEK_TO
        ms.setPlaybackState(
            PlaybackState.Builder()
                .setActions(actions)
                .setState(
                    if (currentPlaying) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
                    currentPosMs,
                    if (currentPlaying) currentRate else 0f,
                )
                .build(),
        )
        ms.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, "听到")
                .apply { if (currentDurMs > 0L) putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurMs) }
                .build(),
        )

        val notif = buildNotification(currentPlaying, currentTitle, currentArtist)
        if (currentPlaying) {
            promoteForeground(notif)
        } else {
            inForeground = false
            stopForeground(STOP_FOREGROUND_DETACH)
            getSystemService(NotificationManager::class.java)?.notify(NOTIF_ID, notif)
        }
    }

    private fun promoteForeground(notif: Notification) {
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIF_ID, notif)
        }
        inForeground = true
    }

    private fun buildNotification(playing: Boolean, title: String, artist: String): Notification {
        val ms = mediaSession
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val backAction = Notification.Action.Builder(
            Icon.createWithResource(this, R.drawable.ic_back15),
            "后退 15 秒",
            serviceActionPi(1, ACTION_BACK15),
        ).build()
        val toggleAction = Notification.Action.Builder(
            Icon.createWithResource(this, if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play),
            if (playing) "暂停" else "播放",
            serviceActionPi(2, ACTION_TOGGLE),
        ).build()
        val fwdAction = Notification.Action.Builder(
            Icon.createWithResource(this, R.drawable.ic_fwd15),
            "前进 15 秒",
            serviceActionPi(3, ACTION_FWD15),
        ).build()

        val builder = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notif_tingdao)
            .setContentTitle(title)
            .setContentText(artist)
            .setContentIntent(openIntent)
            .setDeleteIntent(serviceActionPi(4, ACTION_STOP))
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(backAction)
            .addAction(toggleAction)
            .addAction(fwdAction)
        if (ms != null) {
            builder.setStyle(Notification.MediaStyle().setMediaSession(ms.sessionToken).setShowActionsInCompactView(0, 1, 2))
        }
        return builder.build()
    }

    private fun serviceActionPi(reqCode: Int, action: String): PendingIntent {
        val i = Intent(this, PlaybackService::class.java).setAction(action)
        return PendingIntent.getForegroundService(
            this,
            reqCode,
            i,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    private fun ensureChannel() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            val ch = NotificationChannel(CHANNEL_ID, "讲道播放控制", NotificationManager.IMPORTANCE_LOW).apply {
                setShowBadge(false)
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun acquireWakeLock() {
        runCatching {
            val wl = wakeLock ?: return
            if (!wl.isHeld) wl.acquire(4 * 60 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        runCatching {
            val wl = wakeLock ?: return
            if (wl.isHeld) wl.release()
        }
    }

    private fun emitAction(action: String, seekTime: Double?) {
        val listener = actionListenerRef?.get()
        if (listener != null) {
            listener.invoke(action, seekTime)
        } else {
            val wake = Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("tingdao_media_action", action)
            runCatching { startActivity(wake) }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!currentPlaying) stopSelf()
    }

    override fun onDestroy() {
        stopped = true
        if (activeInstance === this) activeInstance = null
        inForeground = false
        if (noisyReceiverRegistered) {
            runCatching { unregisterReceiver(noisyReceiver) }
            noisyReceiverRegistered = false
        }
        releaseWakeLock()
        mediaSession?.run {
            isActive = false
            release()
        }
        mediaSession = null
        super.onDestroy()
    }
}
