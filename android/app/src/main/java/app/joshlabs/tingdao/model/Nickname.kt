package app.joshlabs.tingdao.model

import android.content.Context
import org.json.JSONObject

/**
 * D-66 用户自动起名，规则照搬 TovCore（D-117），同网页 nickname.js：
 * 「修饰词+名词/人名」「地名+名词/人名」「人名的+名词」按 6:3:1 抽，人名约占两成，不带数字。
 * 词表 assets/nickname-words.json 是 public/data/nickname-words.json 的拷贝，改词表两处一起改。
 */
object Nickname {
    private data class W(val zh: String, val joke: Boolean)
    private var lists: List<List<W>>? = null

    private fun load(ctx: Context): List<List<W>> = lists ?: run {
        val o = JSONObject(ctx.assets.open("nickname-words.json").bufferedReader().use { it.readText() })
        fun parse(k: String) = o.getJSONArray(k).let { a ->
            (0 until a.length()).map { val (zh, en) = a.getString(it).split('|'); W(zh, en.endsWith("*")) }
        }
        listOf(parse("mods"), parse("places"), parse("nouns"), parse("people")).also { lists = it }
    }

    private fun once(ctx: Context): String {
        val (mods, places, nouns, people) = load(ctx)
        val r = Math.random()
        if (r < 0.6) {
            val n = if (Math.random() < 0.9) nouns.random() else people.random()
            val isPerson = n in people
            var m = mods.random()
            // 自嘲词不配人名；「弹竖琴的竖琴」这种自己重复的不要
            while ((isPerson && m.joke) || m.zh.contains(n.zh)) m = mods.random()
            return m.zh + n.zh
        }
        if (r < 0.9) return places.random().zh + (if (Math.random() < 0.9) nouns.random() else people.random()).zh
        return "${people.random().zh}的${nouns.random().zh}"
    }

    /** 一组 n 个互不相同的名字；taken 里的（已有人用）排到后面，尽量避开，避不开允许重名 */
    fun batch(ctx: Context, n: Int, taken: Set<String> = emptySet(), avoid: Collection<String> = emptyList()): List<String> {
        val c = LinkedHashSet<String>()
        var i = 0
        while (c.size < n * 2 && i++ < n * 40) once(ctx).let { if (it !in avoid) c += it }
        return (c.filter { it !in taken } + c.filter { it in taken }).take(n)
    }

    /** 候选（2n 个）先出来，交给 Account.namesTaken 查重后再 batch 过滤 */
    fun candidates(ctx: Context, n: Int, avoid: Collection<String> = emptyList()): List<String> = batch(ctx, n * 2, avoid = avoid)
}
