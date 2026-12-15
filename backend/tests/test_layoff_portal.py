"""Tests for Career & Business Reality Check Portal ("น่าทำไหม" × SWU MKT)."""
import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path

import requests

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from lib import api_keys  # noqa: E402
from routes import layoff_portal as LP  # noqa: E402

BASE = os.environ.get("DORM_BASE", "http://localhost:8001").rstrip("/") + "/api"
ADMIN_CREDS = {
    "email": os.environ.get("ADMIN_EMAIL", "admin@swu.ac.th"),
    "password": os.environ.get("ADMIN_PASSWORD", "admin123"),
}


class _FakeColl:
    def __init__(self):
        self.docs = []

    async def find_one(self, q, proj=None):
        for d in self.docs:
            if q.get("slug") and d.get("slug") != q["slug"]:
                continue
            return dict(d)
        return None

    async def insert_one(self, doc):
        self.docs.append(dict(doc))

    async def update_one(self, q, upd):
        for d in self.docs:
            if d.get("id") == q.get("id"):
                d.update(upd.get("$set") or {})
                return


class _FakeDB:
    def __init__(self):
        self.cms_posts = _FakeColl()
        self.na_tham_mai_episodes = _FakeColl()


def _admin_headers():
    r = requests.post(f"{BASE}/auth/login", json=ADMIN_CREDS, timeout=15)
    assert r.status_code == 200, f"Admin login failed: {r.status_code} {r.text}"
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_layoff_seed_is_valid_and_idempotent():
    assert LP.LAYOFF_SEED_FILE.exists()
    raw = json.loads(LP.LAYOFF_SEED_FILE.read_text(encoding="utf-8"))
    assert len(raw) == 4
    db = _FakeDB()
    r1 = asyncio.run(LP.seed_layoff_portal_posts(db))
    assert r1 == {"inserted": 4, "updated": 0, "skipped": 0}
    r2 = asyncio.run(LP.seed_layoff_portal_posts(db))
    assert r2 == {"inserted": 0, "updated": 0, "skipped": 4}


def test_layoff_portal_api_keys_and_live_lead_service_roundtrip():
    assert api_keys.required_scope("GET", "/api/layoff-portal/leads") == "cms.read"
    assert api_keys.required_scope("PUT", "/api/layoff-portal/config") == "cms.settings.write"

    hdrs = _admin_headers()

    cfg = requests.get(f"{BASE}/layoff-portal/config", timeout=10)
    assert cfg.status_code == 200
    assert cfg.json()["portal_name"] == "น่าทำไหม"
    assert len(cfg.json()["services"]) >= 4

    cnt = requests.get(f"{BASE}/layoff-portal/content", timeout=10)
    assert cnt.status_code == 200
    assert len(cnt.json()["articles"]) >= 4
    assert cnt.json().get("youtube_channel", {}).get("handle") == "@น่าทำไหม"
    assert len(cnt.json().get("episodes", [])) >= 16

    # Missing contact channel fails with 422
    bad = requests.post(f"{BASE}/layoff-portal/leads", json={"name": "No Contact"}, timeout=10)
    assert bad.status_code == 422

    # Valid lead roundtrip + CSV export + cleanup
    ok = requests.post(
        f"{BASE}/layoff-portal/leads",
        json={
            "name": "Pytest Pivot User",
            "email": "pytest-layoff@example.com",
            "current_role": "Marketing Analyst",
            "situation": "preparing",
            "goal_path": "own_business",
            "interested_service": "Career & Business Pivot Clinic",
            "runway_months": 7.5,
            "tenure_years": 4.0,
            "severance_days": 180,
            "message": "Testing layoff portal lead submission",
        },
        timeout=10,
    )
    assert ok.status_code == 200, ok.text
    lead_id = ok.json()["id"]
    try:
        ls = requests.get(f"{BASE}/layoff-portal/leads", headers=hdrs, timeout=10)
        assert ls.status_code == 200
        assert any(x["id"] == lead_id for x in ls.json()["items"])

        p = requests.patch(
            f"{BASE}/layoff-portal/leads/{lead_id}",
            json={"status": "contacted", "admin_note": "Followed up"},
            headers=hdrs,
            timeout=10,
        )
        assert p.status_code == 200 and p.json()["status"] == "contacted"

        csv_r = requests.get(f"{BASE}/layoff-portal/leads?format=csv", headers=hdrs, timeout=10)
        assert csv_r.status_code == 200
        assert "Pytest Pivot User" in csv_r.text
    finally:
        d = requests.delete(f"{BASE}/layoff-portal/leads/{lead_id}", headers=hdrs, timeout=10)
        assert d.status_code == 200

    # Live config edit roundtrip
    orig_banner = cfg.json().get("banner_text", "")
    try:
        u = requests.put(
            f"{BASE}/layoff-portal/config",
            json={"banner_text": "Pytest Live Banner Edit"},
            headers=hdrs,
            timeout=10,
        )
        assert u.status_code == 200 and u.json()["banner_text"] == "Pytest Live Banner Edit"
    finally:
        requests.put(
            f"{BASE}/layoff-portal/config",
            json={"banner_text": orig_banner},
            headers=hdrs,
            timeout=10,
        )


def test_sitectl_layoff_cli_smoke():
    script = str(BACKEND_DIR / "scripts" / "sitectl.py")
    res = subprocess.run([sys.executable, script, "layoff", "--help"], capture_output=True, text=True, timeout=15)
    assert res.returncode == 0, res.stderr


def test_na_tham_mai_episode_extractor_classifier_and_seed():
    assert LP._extract_youtube_id("https://www.youtube.com/watch?v=-8b8VRfiYQ8&t=10s") == "-8b8VRfiYQ8"
    assert LP._extract_youtube_id("https://youtu.be/-tt-a03CAnA") == "-tt-a03CAnA"
    assert LP._extract_youtube_id("https://youtu.be/8PvRP9xz9iM") == "8PvRP9xz9iM"
    assert LP._extract_youtube_id("https://www.youtube.com/shorts/lJoJOoWKeDc") == "lJoJOoWKeDc"
    assert LP._extract_youtube_id("Xo9Kki8eME8") == "Xo9Kki8eME8"
    assert LP._extract_youtube_id("-8b8VRfiYQ8") == "-8b8VRfiYQ8"
    assert LP._extract_youtube_id("https://example.com/-8b8VRfiYQ8") is None
    assert LP._extract_youtube_id("not-valid") is None

    cafe = LP._infer_episode_metadata("เปิดร้านกาแฟ คาเฟ่เล็ก ๆ ใช้ทุนเท่าไหร่ | น่าทำไหม", "ขายแก้วละ 65 บาท", "TEST0000001")
    assert cafe["category"] == "อาหารและเครื่องดื่ม"
    assert cafe["brand_monitor_industry"] == "cafe-dessert"
    assert cafe["preset"]["capex"] > 0

    dorm = LP._infer_episode_metadata("ปล่อยเช่าห้องเช่า หอพัก น่าทำไหม", "", "TEST0000002")
    assert dorm["category"] == "อสังหาและที่พัก"
    assert dorm["related_path"] == "/dorm"

    rider = LP._infer_episode_metadata("วิ่งไรเดอร์ส่งอาหาร วันละกี่บาท", "", "TEST0000003")
    assert rider["category"] == "ออนไลน์และไรเดอร์"
    assert rider["brand_monitor_industry"] == "delivery"

    db = _FakeDB()
    async def _find_one_ep(q, proj=None):
        for d in db.na_tham_mai_episodes.docs:
            if q.get("video_id") and d.get("video_id") != q["video_id"]:
                continue
            return dict(d)
        return None
    db.na_tham_mai_episodes.find_one = _find_one_ep
    s1 = asyncio.run(LP.seed_na_tham_mai_episodes(db))
    assert s1 == {"inserted": 16, "skipped": 0}
    s2 = asyncio.run(LP.seed_na_tham_mai_episodes(db))
    assert s2 == {"inserted": 0, "skipped": 16}


def test_sync_youtube_rss_auto_hides_unavailable_and_unhides_restored():
    class _Cursor:
        def __init__(self, rows):
            self._rows = rows
        async def to_list(self, limit):
            return [dict(r) for r in self._rows[:limit]]

    class _EpColl:
        def __init__(self, docs):
            self.docs = docs
        async def find_one(self, q, proj=None):
            for d in self.docs:
                if d.get("video_id") == q.get("video_id"):
                    return dict(d)
            return None
        def find(self, q, proj=None):
            if q.get("hidden") == {"$ne": True}:
                return _Cursor([d for d in self.docs if d.get("hidden") is not True])
            return _Cursor(self.docs)
        async def insert_one(self, doc):
            self.docs.append(dict(doc))
        async def update_one(self, q, upd):
            for d in self.docs:
                if d.get("video_id") == q.get("video_id"):
                    d.update(upd.get("$set") or {})
                    return

    class _SyncDB:
        def __init__(self, docs):
            self.na_tham_mai_episodes = _EpColl(docs)

    sync_db = _SyncDB([
        {"video_id": "RESTORED123", "hidden": True, "hidden_reason": "youtube_unavailable"},
        {"video_id": "PRIVATE_OLD", "hidden": False},
        {"video_id": "HKTLIOfdz5Q", "hidden": False},
        {"video_id": "TIMEOUT_VID", "hidden": False},
    ])

    orig_rss = LP._fetch_rss_entries_sync
    orig_probe = LP._check_youtube_oembed_status_sync
    orig_state = dict(LP._RSS_SYNC_STATE)
    try:
        LP._fetch_rss_entries_sync = lambda: [
            {"video_id": "RESTORED123", "title": "คืนค่ากลับมาเปิดสาธารณะ | น่าทำไหม", "published_at": "2026-12-16", "desc": ""},
            {"video_id": "NEW_CLIP_99", "title": "เปิดร้านกาแฟ คาเฟ่ใหม่ | น่าทำไหม", "published_at": "2026-12-16", "desc": "ลงทุน 350000"},
        ]
        probe_map = {"PRIVATE_OLD": 403, "HKTLIOfdz5Q": 200, "TIMEOUT_VID": None}
        LP._check_youtube_oembed_status_sync = lambda vid: probe_map.get(vid)

        res = asyncio.run(LP._sync_youtube_rss_into_db(sync_db, force=True))
        assert res["inserted"] == 1
        assert res["unhidden"] == 1
        assert res["hidden_unavailable"] == 1

        by_id = {d["video_id"]: d for d in sync_db.na_tham_mai_episodes.docs}
        assert by_id["PRIVATE_OLD"]["hidden"] is True
        assert by_id["PRIVATE_OLD"]["hidden_reason"] == "youtube_unavailable"
        assert by_id["HKTLIOfdz5Q"]["hidden"] is False
        assert by_id["TIMEOUT_VID"]["hidden"] is False
        assert by_id["RESTORED123"]["hidden"] is False
        assert by_id["RESTORED123"]["hidden_reason"] is None
        assert by_id["NEW_CLIP_99"]["brand_monitor_industry"] == "cafe-dessert"
    finally:
        LP._fetch_rss_entries_sync = orig_rss
        LP._check_youtube_oembed_status_sync = orig_probe
        LP._RSS_SYNC_STATE.clear()
        LP._RSS_SYNC_STATE.update(orig_state)
