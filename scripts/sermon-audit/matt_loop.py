#!/usr/bin/env python3
"""马太福音中文配音收尾循环（单实例、nice 10）：保持 Windows 队列里有活 → 回收配好的 → 每攒 20 课发布一次目录。
本机重活（目录构建发布）前先看内存压力：kern.memorystatus_vm_pressure_level=1 且 memory_pressure 空闲 ≥50% 才开；
否则等 15 分钟再看，累计等满 90 分钟仍不满足就退出并留日志（JOSHUA 2026-12-23 内存保护要求）。
本机不生成音频：配音全在 Windows（redub_queue.py publish-matt 把活放进 redo 队列）。
常驻方式：launchd com.joshua.tingdao-matt-loop（KeepAlive 仅非正常退出才拉起）。本脚本任何一轮出错（发布失败、网络瞬断、状态文件读到半截）
都只记日志、等一会再来，不退出；只有「219 课全部回收并发布、终检跑完」才以 0 退出，launchd 不再拉起。"""
import json, os, re, subprocess, sys, time, traceback
from pathlib import Path
HERE = Path(__file__).resolve().parent
ST = Path("/Users/you/Desktop/APP/圣经项目/03听到/讲道语料库/work/audit-2026-12/redub-state.json")
PY = sys.executable
BATCH = 20


LOGF = Path("/Users/you/Desktop/APP/圣经项目/03听到/讲道语料库/work/logs/matt_loop.log")
def log(m):
    line = f"[{time.strftime('%F %T')}] {m}"
    print(line, flush=True)  # launchd 下 stdout 进 ~/Library/Logs/tingdao-matt-loop.launchd.log（launchd 自己写不了桌面目录）
    try:
        with LOGF.open("a", encoding="utf-8") as f: f.write(line + "\n")  # 业务日志仍写 matt_loop.log
    except Exception: pass
def rq(*a): return subprocess.run([PY, "-I", str(HERE / "redub_queue.py"), *a], capture_output=True, text=True)
def state(): return {k: v for k, v in json.loads(ST.read_text()).items() if v.get("kind") == "matt"}


def mem_ok():
    lvl = subprocess.run(["sysctl", "-n", "kern.memorystatus_vm_pressure_level"], capture_output=True, text=True).stdout.strip()
    mp = subprocess.run(["memory_pressure"], capture_output=True, text=True).stdout
    m = re.search(r"free percentage:\s*(\d+)%", mp)
    return lvl == "1" and bool(m) and int(m.group(1)) >= 50


def mem_wait_ok():
    """内存压力高时返回 False（调用方这一轮不做重活，等下一轮再看）；不退出。"""
    if mem_ok(): return True
    log("内存压力偏高，这一轮不做目录发布，等 15 分钟再看"); time.sleep(900)
    return mem_ok()


LAST_CAT = ST.with_name("matt-loop-last-cat.json")  # 记住上次目录发布时的已上线课数，重启后不重复发布
def load_last_cat():
    try: return int(json.loads(LAST_CAT.read_text())["last_cat"])
    except Exception: return 24  # 批 1 已发布时已上线课数（23 课 + matt-001 原有）
def save_last_cat(n):
    tmp = LAST_CAT.with_name(LAST_CAT.name + ".tmp"); tmp.write_text(json.dumps({"last_cat": n})); os.replace(tmp, LAST_CAT)


while subprocess.run(["pgrep", "-f", "python.*redub_queue.py"], capture_output=True).returncode == 0:  # 别和还在跑的上一个回收进程抢状态文件
    time.sleep(20)
last_cat = load_last_cat()
while True:
    try:
        r = rq("collect-matt")  # 回收配好的（逐个过时长校验后上线）
        st = state(); done = [k for k, v in st.items() if v.get("collected")]; pending = [k for k, v in st.items() if not v.get("collected")]
        if len(pending) < 30:
            out = rq("publish-matt", "20")
            if "入队" in out.stdout: st = state(); pending = [k for k, v in st.items() if not v.get("collected")]
        g = subprocess.run([PY, "-I", str(HERE / "gaolu_collect.py"), "--apply"], capture_output=True, text=True)  # 高路重转稿到了就过质量门换上线
        if "回收 0 篇" not in g.stdout or "不过门" in g.stdout: log("高路回收：" + g.stdout.strip().splitlines()[-1] if g.stdout.strip() else "高路回收：无输出")
        new_since = len(done) + 1 - last_cat  # +1 = matt-001
        total_queued = len(st)
        all_in = total_queued >= 219 and not pending
        if new_since >= BATCH or (all_in and new_since > 0):
            if mem_wait_ok():
                c = rq("catalog-matt", str(new_since))
                ok = "PUBLISH_OK True" in c.stdout
                log(f"目录发布 {'成功' if ok else '失败'}（累计上线 {len(done) + 1} 课）")
                if ok: last_cat = len(done) + 1; save_last_cat(last_cat)
                else: log((c.stdout + c.stderr)[-300:]); time.sleep(600)  # 失败（含网络瞬断）：记日志、等 10 分钟再试
        if all_in and new_since <= 0:
            log("马太 219 课全部回收并发布；开始终检")
            subprocess.run([PY, "-I", str(HERE / "matt_final_check.py")])
            break
    except Exception:  # 任何一轮出错都不退出：记日志，等 10 分钟重来
        log("本轮出错（已忽略，10 分钟后重试）：" + traceback.format_exc()[-600:])
        time.sleep(600); continue
    time.sleep(180)
log("马太循环完成，正常退出")
