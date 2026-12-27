package app.joshlabs.tingdao.model

import android.content.Context
import org.json.JSONArray
import java.time.LocalDate

/**
 * 每日一句：366 条金句按「今年第几天」取模选一条。
 *
 * 三端同一份 `daily-verses.json`、同一个算法，所以同一天在 iPhone / 安卓 / 网页看到的是同一句。
 * 金句池来源与取舍见 `docs/DECISIONS.md`「每日一句的金句来源」；
 * iOS 在 `Model/DailyVerse.swift`，网页版在 `app.js` 的 `dailyVerse`。
 *
 * 文件由 `app/build.gradle.kts` 的 copyBooksData 从仓库根 `public/data/` 拷进 assets，和课程数据同一条路。
 */
data class DailyVerse(val key: String, val ref: String, val text: String)

object DailyVerses {
    @Volatile private var cache: List<DailyVerse>? = null

    /** assets 里打包那份（52KB），只读一次 */
    fun all(context: Context): List<DailyVerse> = cache ?: synchronized(this) {
        cache ?: runCatching {
            val raw = context.assets.open("daily-verses.json").bufferedReader().use { it.readText() }
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                DailyVerse(o.getString("key"), o.getString("ref"), o.getString("text"))
            }
        }.getOrDefault(emptyList()).also { cache = it }
    }

    /** 今年的第几天（0 起）对金句数取模 */
    fun index(size: Int, date: LocalDate = LocalDate.now()): Int =
        if (size <= 0) 0 else (date.dayOfYear - 1) % size

    fun today(context: Context, date: LocalDate = LocalDate.now()): DailyVerse? {
        val list = all(context)
        return list.getOrNull(index(list.size, date))
    }
}
