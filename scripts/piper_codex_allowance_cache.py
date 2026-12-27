"""Share a short-lived Codex subscription allowance result between local workers."""

import fcntl
import json
import os
import stat
import tempfile
import time
from pathlib import Path

CACHE_SECONDS = 30


def auth_identity(env):
    codex_home = env.get("CODEX_HOME")
    home = env.get("HOME")
    if not (codex_home or home):
        return None
    auth_path = (Path(codex_home) if codex_home else Path(home) / ".codex") / "auth.json"
    try:
        metadata = auth_path.lstat()
    except OSError:
        return None
    if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != os.getuid():
        return None
    return [metadata.st_dev, metadata.st_ino, metadata.st_size,
            metadata.st_mtime_ns, metadata.st_ctime_ns]


def valid_result(result):
    if not isinstance(result, dict) or type(result.get("ordinaryUsageAllowed")) is not bool:
        return False
    limits = result.get("rateLimits")
    if not isinstance(limits, dict):
        return False
    credits = limits.get("credits")
    if not isinstance(credits, dict) or type(credits.get("hasCredits")) is not bool:
        return False
    if "unlimited" in credits and type(credits["unlimited"]) is not bool:
        return False
    windows = [limits[key] for key in ("primary", "secondary") if limits.get(key) is not None]
    return bool(windows) and all(
        isinstance(window, dict)
        and type(window.get("usedPercent")) in (int, float)
        and 0 <= window["usedPercent"] <= 100
        and (window.get("resetsAt") is None or type(window["resetsAt"]) is int)
        for window in windows
    )


def read_shared_allowance(cache_dir, env, probe):
    """Serialize probes and share valid results for the same native auth file."""
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    cache = cache_dir / "allowance.json"
    lock = cache_dir / "allowance.lock"
    with lock.open("a") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX)
        identity = auth_identity(env)
        if identity is not None:
            try:
                record = json.loads(cache.read_text())
                wall_age = time.time() - record["wall"]
                monotonic_age = time.monotonic() - record["monotonic"]
                if (record["identity"] == identity and 0 <= wall_age < CACHE_SECONDS
                        and 0 <= monotonic_age < CACHE_SECONDS and valid_result(record["result"])):
                    return record["result"]
            except (OSError, ValueError, KeyError, TypeError):
                pass
        cache.unlink(missing_ok=True)
        result = probe()
        if not valid_result(result):
            raise ValueError("Codex subscription probe returned incomplete allowance data")
        if identity != auth_identity(env):
            raise ValueError("Codex native authentication changed during subscription verification")
        if identity is None:
            return result
        # Persist only the allowance fields consumed by the guard.
        limits = result["rateLimits"]
        projection = {
            "ordinaryUsageAllowed": result["ordinaryUsageAllowed"],
            "rateLimits": {
                "credits": {key: limits["credits"][key] for key in ("hasCredits", "unlimited")
                            if key in limits["credits"]},
                **{key: {field: limits[key][field] for field in ("usedPercent", "resetsAt")
                         if field in limits[key]}
                   for key in ("primary", "secondary") if limits.get(key) is not None},
            },
        }
        record = {"identity": identity, "wall": time.time(), "monotonic": time.monotonic(), "result": projection}
        with tempfile.NamedTemporaryFile(mode="w", dir=cache_dir, delete=False) as output:
            temporary = Path(output.name)
            try:
                json.dump(record, output)
                output.close()
                temporary.replace(cache)
            finally:
                temporary.unlink(missing_ok=True)
        return result
