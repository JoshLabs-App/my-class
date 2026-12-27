"""故障演练：Claude 不可用 / 限额时，摘要卡流水线明确停下并告警、不写入任何内容。用桩，不调真模型、不碰线上库。
（JOSHUA 2026-12-23：不再用 WorkBuddy 等替代来源；12-27 订阅到期后如无新来源，摘要流水线暂停。）

  nice -n 10 python3 -I scripts/library/test_enrich_fallback.py
"""
import sqlite3
import sys
import tempfile
import threading
import types
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import enrich  # noqa: E402
from common import RateLimit  # noqa: E402

N = 3
GOOD = {
    "title_zh": "神的主权与人的责任", "thesis": "讲员论证神的主权救恩与人的责任并不冲突，二者在圣经中同时被肯定，信徒当在顺服中仰望神。",
    "outline": ["神的主权在救恩中的地位", "人的责任与悔改", "二者如何并存"], "key_verses": ["腓立比书 2:12-13"], "main_passage": "腓立比书 2:12-13",
    "applications": ["在顺服中仰望神的作为"], "topics": [], "stances": [],
    "blocks": [{"n": i, "gist": f"本段讲到神的主权与人的责任的第{i}个要点", "topics": [], "kw": ["主权", "责任"]} for i in range(1, N + 1)],
}


def make_env(n_sermons=2):
    lc = sqlite3.connect(":memory:", check_same_thread=False)
    lc.row_factory = sqlite3.Row
    lc.executescript(enrich.SCHEMA)
    for k in range(1, n_sermons + 1):
        lc.execute("insert into sermons (id,speaker,speaker_zh,title_en,date,scripture_raw,text_hash,char_count,n_chunks) values (?,'macarthur','约翰·麦克阿瑟','Test','2020-01-01','Phil 2',?,100,?)", (f"t:{k}", f"h{k}", N))
        for i in range(1, N + 1):
            lc.execute("insert into chunks (chunk_id,sermon_id,idx,text,lang,char_count) values (?,?,?,?,?,?)", (f"t:{k}#{i}", f"t:{k}", i, "text " * 20, "en", 100))
    return lc


def args(**kw):
    a = types.SimpleNamespace(model="haiku", effort="low", dry=False)
    a.__dict__.update(kw)
    return a


class Drill(unittest.TestCase):
    def setUp(self):
        enrich.LOG = Path(tempfile.mkdtemp()) / "enrich.log"
        enrich.Claude.stopped = ""
        enrich.Pause.until = 0.0
        self.calls = 0

    def run_all(self, claude):
        lc = make_env()
        stats = {"ok": 0, "fail": 0, "rate": 0, "in": 0, "out": 0}
        lock = threading.Lock()

        def c(*a, **k):
            self.calls += 1
            return claude()
        enrich.claude_json = c
        for s in lc.execute("select * from sermons order by id").fetchall():
            enrich.work(lc, lock, s, args(), stats)
        return lc, stats

    def test_claude_ok_stores_card(self):
        lc, st = self.run_all(lambda: (dict(GOOD), {"in": 1, "out": 1}))
        self.assertEqual((st["ok"], st["fail"]), (2, 0))
        self.assertEqual(lc.execute("select count(*) from cards").fetchone()[0], 2)

    def test_rate_limited_stops_and_writes_nothing(self):
        def boom(): raise RateLimit("You've hit your usage limit")
        lc, st = self.run_all(boom)
        self.assertEqual(lc.execute("select count(*) from cards").fetchone()[0], 0)          # 没写卡
        self.assertEqual(lc.execute("select count(*) from enrich_fail").fetchone()[0], 0)    # 也没记失败（恢复后能接着做）
        self.assertEqual(self.calls, 1)                                                      # 停下后不再去撞 Claude
        self.assertTrue(enrich.Claude.stopped)
        self.assertIn("ALERT-STOP", enrich.LOG.read_text())

    def test_ordinary_failure_is_recorded_not_stored(self):
        def bad(): raise RuntimeError("坏输出")
        lc, st = self.run_all(bad)
        self.assertEqual(lc.execute("select count(*) from cards").fetchone()[0], 0)
        self.assertEqual(st["fail"], 2)
        self.assertFalse(enrich.Claude.stopped)

    def test_no_other_model_source_in_enrich(self):
        src = (Path(__file__).resolve().parent / "enrich.py").read_text(encoding="utf-8")
        for bad in ("18923", "workbuddy", "wb_json", "hy4flash", "127.0.0.1:8080"):
            self.assertNotIn(bad, src)


if __name__ == "__main__":
    unittest.main()
