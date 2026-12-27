package app.joshlabs.tingdao.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * 远程图片磁盘 + 内存二级缓存（讲员头像 / 专辑封面 / 金句分享图共用）。
 * 对应 iOS MedalImage。
 */
object MedalImage {
    private val memory = HashMap<String, ImageBitmap>()

    private fun dir(ctx: Context) = File(ctx.cacheDir, "medals").apply { mkdirs() }
    private fun name(url: String) = url.substringAfterLast('/')

    fun cached(ctx: Context, url: String): ImageBitmap? {
        val key = name(url)
        memory[key]?.let { return it }
        val f = File(dir(ctx), key)
        if (!f.exists()) return null
        val bmp = runCatching { BitmapFactory.decodeFile(f.path) }.getOrNull() ?: return null
        return bmp.asImageBitmap().also { memory[key] = it }
    }

    fun cachedBitmap(ctx: Context, url: String): Bitmap? {
        val f = File(dir(ctx), name(url))
        if (!f.exists()) return null
        return runCatching { BitmapFactory.decodeFile(f.path) }.getOrNull()
    }

    fun downloadBitmap(url: String): Bitmap? = runCatching {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply { connectTimeout = 15000; readTimeout = 20000 }
        if (conn.responseCode != 200) return@runCatching null
        val bytes = conn.inputStream.use { it.readBytes() }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }.getOrNull()

    suspend fun load(ctx: Context, url: String): ImageBitmap? {
        cached(ctx, url)?.let { return it }
        return withContext(Dispatchers.IO) {
            runCatching {
                val conn = (URL(url).openConnection() as HttpURLConnection).apply { connectTimeout = 15000; readTimeout = 20000 }
                if (conn.responseCode != 200) return@runCatching null
                val bytes = conn.inputStream.use { it.readBytes() }
                val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return@runCatching null
                val tmp = File(dir(ctx), name(url) + ".tmp")
                tmp.writeBytes(bytes)
                tmp.renameTo(File(dir(ctx), name(url)))
                bmp.asImageBitmap().also { memory[name(url)] = it }
            }.getOrNull()
        }
    }
}

fun savedDisplayName(ctx: Context): String =
    ctx.getSharedPreferences("tingdao-profile", Context.MODE_PRIVATE).getString("displayName", "").orEmpty()
