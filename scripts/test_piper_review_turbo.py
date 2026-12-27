#!/usr/bin/env python3
"""Unit and integration tests for scripts/piper-review-turbo.py."""

from __future__ import annotations

import fcntl
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import runpy
import tempfile
import threading
import unittest
from unittest import mock


SCRIPTS_DIR = Path(__file__).resolve().parent
TURBO_PATH = SCRIPTS_DIR / "piper-review-turbo.py"
REPORT_PATH = SCRIPTS_DIR / "piper-corpus-report.py"


def load_turbo_module():
    spec = importlib.util.spec_from_file_location("piper_review_turbo", TURBO_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


turbo = load_turbo_module()


def make_fixture(root: Path, slug: str, title: str, title_zh: str, pairs: list[tuple[str, str]], in_catalog: bool = True):
    """Create realistic manuscript, snapshot, catalog entry, and translation JSON in tmpdir."""
    catalog_dir = root / "tmp" / "piper-catalog"
    corpus_dir = root / "content" / "piper-dg-corpus"
    (catalog_dir / "reader" / "messages").mkdir(parents=True, exist_ok=True)
    (catalog_dir / "manuscripts").mkdir(parents=True, exist_ok=True)
    (corpus_dir / "translations").mkdir(parents=True, exist_ok=True)
    (corpus_dir / "reviews").mkdir(parents=True, exist_ok=True)

    manuscript_text = "\n\n".join(en for en, _ in pairs) + "\n"
    manuscript_path = catalog_dir / "manuscripts" / f"{slug}.txt"
    manuscript_bytes = manuscript_text.encode("utf-8")
    manuscript_path.write_bytes(manuscript_bytes)
    manuscript_sha = hashlib.sha256(manuscript_bytes).hexdigest()

    snapshot_rel = f"reader/messages/{slug}.html"
    snapshot_bytes = f"<html><title>{title}</title></html>".encode("utf-8")
    (catalog_dir / snapshot_rel).write_bytes(snapshot_bytes)
    snapshot_sha = hashlib.sha256(snapshot_bytes).hexdigest()

    paragraphs = [
        {"id": f"p{i + 1:04d}", "en": turbo.normalize(en), "zh": zh}
        for i, (en, zh) in enumerate(pairs)
    ]
    source_hash = turbo.digest(
        {"title": turbo.normalize(title), "paragraphs": [p["en"] for p in paragraphs]}
    )
    url = f"https://www.desiringgod.org/messages/{slug}"

    translation = {
        "id": slug,
        "url": url,
        "date": "2000-01-01",
        "scripture": "Romans 8:28",
        "series": "Test Series",
        "manuscript_sha256": manuscript_sha,
        "snapshot_sha256": snapshot_sha,
        "extractor_version": 4,
        "source_state": "ready",
        "title": turbo.normalize(title),
        "titleZh": title_zh,
        "sourceHash": source_hash,
        "paragraphs": paragraphs,
    }
    trans_path = corpus_dir / "translations" / f"{slug}.json"
    turbo.atomic_json(trans_path, translation)

    if in_catalog:
        catalog_path = catalog_dir / "catalog.json"
        if catalog_path.exists():
            cat = turbo.load_json(catalog_path)
        else:
            cat = {
                "archive": "https://www.desiringgod.org/authors/john-piper/messages",
                "index_complete": False,
                "index_pages": {},
                "last_page": 1,
                "indexed_slugs": [],
                "entries": {},
            }
        cat["entries"][slug] = {
            "url": url,
            "title": title,
            "date": "2000-01-01",
            "status": "ready",
            "extractor_version": 4,
            "manuscript_sha256": manuscript_sha,
            "snapshot_sha256": snapshot_sha,
            "snapshot_path": snapshot_rel,
            "source_path": str(manuscript_path),
        }
        if slug not in cat["indexed_slugs"]:
            cat["indexed_slugs"].append(slug)
        turbo.atomic_json(catalog_path, cat)
    return trans_path, translation


class PiperReviewTurboTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="piper-turbo-test-")
        self.root = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_priority_order_and_disjoint_sharding(self) -> None:
        for i in range(6):
            make_fixture(
                self.root,
                f"indexed-sermon-{i}",
                f"Indexed Sermon {i}",
                f"索引讲道第{i}篇",
                [("God is glorious and faithful forever.", "上帝永远荣耀信实。")],
                in_catalog=True,
            )
        for i in range(6):
            make_fixture(
                self.root,
                f"historical-sermon-{i}",
                f"Historical Sermon {i}",
                f"历史讲道第{i}篇",
                [("Grace is free and sovereign in Christ.", "恩典在基督里是白白赐下且主权的。")],
                in_catalog=False,
            )

        corpus = self.root / "content/piper-dg-corpus"
        catalog = self.root / "tmp/piper-catalog/catalog.json"
        full = turbo.scan_candidates(corpus, catalog, tier="all")
        tiers = [t for _, t in full["queue"]]
        self.assertEqual(tiers[:6], ["indexed"] * 6)
        self.assertEqual(tiers[6:], ["historical"] * 6)

        seen: set[str] = set()
        for k in range(1, 5):
            sharded = turbo.scan_candidates(corpus, catalog, tier="all", shard=(k, 4))
            slugs = {s for s, _ in sharded["queue"]}
            self.assertTrue(seen.isdisjoint(slugs))
            seen.update(slugs)
        self.assertEqual(len(seen), 12)

    def test_claim_commit_backup_and_corpus_report_recognition(self) -> None:
        slug = "faith-and-grace"
        trans_path, draft = make_fixture(
            self.root,
            slug,
            "Faith and Grace in Romans",
            "罗马书中的信心与恩典",
            [
                ("You are hateful toward your neighbor.", "你是一个令人讨厌的邻居。"),
                ("By grace you have been saved through faith.", "你们得救是本乎恩，也因着信。"),
            ],
            in_catalog=True,
        )
        original_bytes = trans_path.read_bytes()
        original_sha = hashlib.sha256(original_bytes).hexdigest()

        batch_out = self.root / "tmp/batch.json"
        rc = turbo.main(
            [
                "claim-next",
                "--root",
                str(self.root),
                "--shard",
                "1/1",
                "--out",
                str(batch_out),
            ]
        )
        self.assertEqual(rc, 0)
        batch = turbo.load_json(batch_out)
        self.assertEqual(batch["slug"], slug)
        self.assertEqual(batch["tier"], "indexed")
        self.assertEqual(batch["allRowIds"], ["title", "p0001", "p0002"])

        # Prepare targeted second-pass confirmation batch
        review_in = self.root / "tmp/review.json"
        turbo.atomic_json(
            review_in,
            {
                "slug": slug,
                "sourceHash": batch["sourceHash"],
                "priorZhHash": batch["priorZhHash"],
                "model": "antigravity-gemini-4-neon",
                "provider": "antigravity_native",
                "reviewed_ids": ["title", "p0001", "p0002"],
                "patches": [
                    {
                        "id": "p0001",
                        "prior_zh": "你是一个令人讨厌的邻居。",
                        "zh": "你对你的邻舍满怀恨意。",
                        "reason": "原文 hateful toward 指对邻舍怀恨，而非自身令人讨厌。",
                        "Englishtrigger": "hateful toward your neighbor",
                    }
                ],
                "blockers": [],
                "second_pass_ids": ["p0001"],
            },
        )

        confirm_out = self.root / "tmp/confirm.json"
        rc = turbo.main(
            [
                "commit-review",
                "--root",
                str(self.root),
                "--in",
                str(review_in),
                "--prepare-confirm",
                str(confirm_out),
            ]
        )
        self.assertEqual(rc, 0)
        confirm = turbo.load_json(confirm_out)
        self.assertEqual(confirm["changed_ids"], ["p0001"])
        # Confirm preparation must NOT mutate translation or write review yet
        self.assertFalse((self.root / "content/piper-dg-corpus/reviews" / f"{slug}.json").exists())

        # Final commit
        rc = turbo.main(
            [
                "commit-review",
                "--root",
                str(self.root),
                "--in",
                str(review_in),
            ]
        )
        self.assertEqual(rc, 0)

        # Backup exists with exact original bytes
        backup_path = self.root / f"content/piper-dg-corpus/versions/{slug}/{original_sha}.json"
        self.assertTrue(backup_path.is_file())
        self.assertEqual(backup_path.read_bytes(), original_bytes)

        # Updated translation has corrected Chinese
        updated = turbo.load_json(trans_path)
        self.assertEqual(updated["paragraphs"][0]["zh"], "你对你的邻舍满怀恨意。")

        # Review JSON has all required hash-bound fields
        review = turbo.load_json(self.root / f"content/piper-dg-corpus/reviews/{slug}.json")
        self.assertEqual(review["state"], "ai_reviewed")
        self.assertEqual(review["manuscript_sha256"], draft["manuscript_sha256"])
        self.assertEqual(review["sourceHash"], draft["sourceHash"])
        self.assertEqual(review["zhHash"], turbo.chinese_hash(updated))
        self.assertEqual(review["reviewedIDs"], ["title", "p0001", "p0002"])
        self.assertEqual(review["secondPassIDs"], ["p0001"])
        self.assertEqual(review["blockers"], [])
        self.assertEqual(review["priorVersion"], f"versions/{slug}/{original_sha}.json")

        # Turbo script MUST NOT touch shared catalog.json or status.json in corpus
        self.assertFalse((self.root / "content/piper-dg-corpus/catalog.json").exists())
        self.assertFalse((self.root / "content/piper-dg-corpus/status.json").exists())
        # Independent turbo status file exists
        self.assertTrue((self.root / "tmp/piper-batch/turbo-review-status.json").is_file())

        # Verify actual piper-corpus-report.py recognizes this sermon as ai_reviewed!
        report_mod = runpy.run_path(str(REPORT_PATH))
        report_mod["report"](
            self.root / "tmp/piper-catalog/catalog.json",
            self.root / "content/piper-dg-corpus",
            export=False,
        )
        corpus_status = turbo.load_json(self.root / "content/piper-dg-corpus/status.json")
        self.assertEqual(corpus_status["ai_reviewed_translations"], 1)
        self.assertEqual(corpus_status["translation_states"].get("ai_reviewed"), 1)

        # Read-only verify-report subcommand also returns 0
        self.assertEqual(
            turbo.main(["verify-report", "--root", str(self.root), "--slug", slug]),
            0,
        )

    def test_sermon_lock_and_lease_skip_busy(self) -> None:
        make_fixture(
            self.root,
            "locked-sermon",
            "Locked Sermon",
            "锁定讲道",
            [("Hold fast to the word of life.", "要将生命的道表明出来。")],
            in_catalog=True,
        )
        make_fixture(
            self.root,
            "free-sermon",
            "Free Sermon",
            "空闲讲道",
            [("Rejoice in the Lord always.", "你们要靠主常常喜乐。")],
            in_catalog=True,
        )

        lock_path = self.root / "tmp/piper-batch/checkpoints/locked-sermon/sermon.lock"
        lock_path.parent.mkdir(parents=True, exist_ok=True)
        out_path = self.root / "tmp/batch-free.json"

        with lock_path.open("a+") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            try:
                rc = turbo.main(
                    [
                        "claim-next",
                        "--root",
                        str(self.root),
                        "--shard",
                        "1/1",
                        "--owner",
                        "worker-a",
                        "--out",
                        str(out_path),
                    ]
                )
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)

        self.assertEqual(rc, 0)
        claimed = turbo.load_json(out_path)
        self.assertEqual(claimed["slug"], "free-sermon")

        # Another worker should NOT claim free-sermon while worker-a holds its lease
        out_path_b = self.root / "tmp/batch-b.json"
        rc = turbo.main(
            [
                "claim-next",
                "--root",
                str(self.root),
                "--shard",
                "1/1",
                "--owner",
                "worker-b",
                "--out",
                str(out_path_b),
            ]
        )
        self.assertEqual(rc, 0)
        claimed_b = turbo.load_json(out_path_b)
        self.assertEqual(claimed_b["slug"], "locked-sermon")

        # Release claim cleanly
        self.assertEqual(
            turbo.main(["release-claim", "--root", str(self.root), "--slug", "free-sermon"]),
            0,
        )
        self.assertIsNone(
            turbo.read_active_lease(self.root / "tmp/piper-batch/checkpoints", "free-sermon")
        )

    def test_chunk_checkpoint_resume_and_historical_commit(self) -> None:
        slug = "historical-long-sermon"
        pairs = [
            (f"Paragraph {i + 1} proclaims the glory of God in Christ.", f"第{i + 1}段宣扬上帝在基督里的荣耀。")
            for i in range(12)
        ]
        make_fixture(self.root, slug, "Long Historical Sermon", "历史长讲道", pairs, in_catalog=False)

        batch_out = self.root / "tmp/long-batch.json"
        turbo.main(
            [
                "claim-next",
                "--root",
                str(self.root),
                "--shard",
                "1/1",
                "--max-rows",
                "8",
                "--out",
                str(batch_out),
            ]
        )
        batch = turbo.load_json(batch_out)
        self.assertEqual(batch["tier"], "historical")
        self.assertEqual(batch["chunkCount"], 2)

        # Commit chunk 0 and chunk 1 separately
        for idx, chunk in enumerate(batch["chunks"]):
            chunk_in = self.root / f"tmp/chunk-{idx}.json"
            turbo.atomic_json(
                chunk_in,
                {
                    "slug": slug,
                    "sourceHash": batch["sourceHash"],
                    "priorZhHash": batch["priorZhHash"],
                    "reviewed_ids": chunk["rowIds"],
                    "patches": [],
                    "blockers": [],
                },
            )
            self.assertEqual(
                turbo.main(["commit-chunk", "--root", str(self.root), "--in", str(chunk_in)]),
                0,
            )

        # Finalize using cached chunks
        final_in = self.root / "tmp/final-cached.json"
        turbo.atomic_json(
            final_in,
            {
                "slug": slug,
                "sourceHash": batch["sourceHash"],
                "priorZhHash": batch["priorZhHash"],
                "use_cached_chunks": True,
            },
        )
        self.assertEqual(
            turbo.main(["commit-review", "--root", str(self.root), "--in", str(final_in)]),
            0,
        )
        review = turbo.load_json(self.root / f"content/piper-dg-corpus/reviews/{slug}.json")
        self.assertEqual(review["state"], "ai_reviewed")
        self.assertEqual(len(review["reviewedIDs"]), 13)
        self.assertIsNone(review["priorVersion"])

    def test_validate_response_rejects_bad_patches(self) -> None:
        rows = [
            {"id": "title", "en": "God is Love", "zh": "神就是爱"},
            {"id": "p0001", "en": "He gave his only Son.", "zh": "他赐下独生子。"},
        ]
        # Mismatched prior_zh
        with self.assertRaises(ValueError):
            turbo.validate_response(
                rows,
                {
                    "reviewed_ids": ["title", "p0001"],
                    "patches": [
                        {
                            "id": "p0001",
                            "prior_zh": "错误原文",
                            "zh": "他赐下了他的独生子。",
                            "reason": "补全所有格",
                            "Englishtrigger": "his only Son",
                        }
                    ],
                    "blockers": [],
                },
            )
        # Non-substring Englishtrigger
        with self.assertRaises(ValueError):
            turbo.validate_response(
                rows,
                {
                    "reviewed_ids": ["title", "p0001"],
                    "patches": [
                        {
                            "id": "p0001",
                            "prior_zh": "他赐下独生子。",
                            "zh": "他赐下了他的独生子。",
                            "reason": "补全所有格",
                            "Englishtrigger": "not in source text",
                        }
                    ],
                    "blockers": [],
                },
            )
        # No-op patch
        with self.assertRaises(ValueError):
            turbo.validate_response(
                rows,
                {
                    "reviewed_ids": ["title", "p0001"],
                    "patches": [
                        {
                            "id": "p0001",
                            "prior_zh": "他赐下独生子。",
                            "zh": "他赐下独生子。",
                            "reason": "无修改",
                            "Englishtrigger": "his only Son",
                        }
                    ],
                    "blockers": [],
                },
            )
        # English passthrough
        with self.assertRaises(ValueError):
            turbo.validate_response(
                rows,
                {
                    "reviewed_ids": ["title", "p0001"],
                    "patches": [
                        {
                            "id": "p0001",
                            "prior_zh": "他赐下独生子。",
                            "zh": "He gave his only Son.",
                            "reason": "误改成英文",
                            "Englishtrigger": "his only Son",
                        }
                    ],
                    "blockers": [],
                },
            )

    def test_zero_vertex_ai_and_keychain_env_hygiene(self) -> None:
        with mock.patch.dict(
            os.environ,
            {
                "GEMINI_API_KEY": "should-be-stripped",
                "GOOGLE_APPLICATION_CREDENTIALS": "/tmp/fake-gcp.json",
                "GOOGLE_GENAI_USE_VERTEXAI": "1",
            },
            clear=False,
        ):
            cleaned = turbo.clean_gemini_api_env(allow_env_key=False)
            self.assertNotIn("GEMINI_API_KEY", cleaned)
            self.assertNotIn("GOOGLE_APPLICATION_CREDENTIALS", cleaned)
            self.assertNotIn("GOOGLE_GENAI_USE_VERTEXAI", cleaned)

        with self.assertRaises(turbo.ProviderError):
            turbo.call_provider_review(
                provider="ollama",
                model="test",
                rows=[{"id": "title", "en": "Hi", "zh": "你好"}],
                changed_ids=None,
                timeout=5,
                ollama_url="https://us-central1-aiplatform.googleapis.com/v1/predict",
            )

    def test_backoff_and_hard_quota_stop(self) -> None:
        stop_event = threading.Event()
        attempts = {"n": 0}

        def flaky():
            attempts["n"] += 1
            if attempts["n"] < 3:
                raise turbo.RateLimitError("429 too many requests")
            return {"ok": True}

        with mock.patch.object(turbo.time, "sleep"):
            result = turbo.call_with_backoff(flaky, stop_event, max_retries=4, base_delay=0.01)
        self.assertEqual(result, {"ok": True})
        self.assertEqual(attempts["n"], 3)

        def hard_cap():
            raise turbo.HardQuotaError("monthly spending cap")

        with self.assertRaises(turbo.HardQuotaError):
            turbo.call_with_backoff(hard_cap, stop_event)
        self.assertTrue(stop_event.is_set())


if __name__ == "__main__":
    unittest.main()
