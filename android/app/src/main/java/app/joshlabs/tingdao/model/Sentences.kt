package app.joshlabs.tingdao.model

/**
 * 文字版一段话切成「句」，长按收藏 / 加亮按它来（D-26）。
 * 规则要和网页 app.js 的 splitSentences 一字不差：收藏记的是句子原文，各端各切各的，切法不同就认不出同一句。
 * 1. 句末标点（。！？!?… 和后面跟空白 / 结尾的英文句点）后面切，后引号、括号、空白跟着上一句；
 * 2. 高路的课很多整段只有逗号：一句超过 40 字的，再在「，；」后面切，每小段至少 18 字，剩下不足 8 字的尾巴并回上一段。
 * 返回每句在原文里的下标范围，首尾相接、盖住全文。
 */
fun splitSentences(t: String): List<IntRange> {
    val n = t.length
    val out = mutableListOf<IntRange>()
    var start = 0; var i = 0
    while (i < n) {
        val c = t[i]
        val stop = c in END || (c == '.' && (i + 1 == n || isWs(t[i + 1]) || t[i + 1] in CLOSE))
        if (!stop) { i++; continue }
        var j = i + 1
        while (j < n && t[j] in END) j++
        while (j < n && t[j] in CLOSE) j++
        while (j < n && isWs(t[j])) j++
        splitLong(t, start, j, out)
        start = j; i = j
    }
    if (start < n) splitLong(t, start, n, out)
    return out
}

private const val END = "。！？!?…"
private const val CLOSE = "”’」』）)\"'"
private fun isWs(c: Char) = c == ' ' || c == '\n' || c == '\t' || c == '\r' || c == '　'

private fun splitLong(t: String, a: Int, b: Int, out: MutableList<IntRange>) {
    if (b - a <= 40) { out += a until b; return }
    val cuts = mutableListOf<Int>()
    var from = a
    for (k in a until b - 1) if ((t[k] == '，' || t[k] == '；') && k + 1 - from >= 18) { cuts += k + 1; from = k + 1 }
    if (cuts.isNotEmpty() && b - cuts.last() < 8) cuts.removeAt(cuts.size - 1)
    var s = a
    for (c in cuts) { out += s until c; s = c }
    out += s until b
}
