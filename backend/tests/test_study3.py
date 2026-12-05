"""Acceptance tests for the Study 3 survey (WEBAPP_SPEC.md section 8, checks 1-4)."""
import csv
import hashlib
import io
import json
import os
import re
import uuid
from pathlib import Path

import pytest
import requests

BASE = os.environ.get("STUDY3_BASE", "http://localhost:8001").rstrip("/") + "/api"
ADMIN = ("admin@swu.ac.th", "admin123")
BACKEND = Path(__file__).resolve().parent.parent
INS = json.loads((BACKEND / "data" / "study3" / "survey_v0.5.json").read_text(encoding="utf-8"))
SRC_FILE = Path(r"c:\CoworkProject\ส่ง paper\3_Revision_แก้ไข\08_JIM_KanoPOP_Round2\study3\webapp\survey_v0.5.json")
with (BACKEND / "data" / "study3" / "survey_v0.5_codebook.csv").open(encoding="utf-8-sig", newline="") as _f:
    CODEBOOK = [r["variable"] for r in csv.DictReader(_f)]


def _admin():
    r = requests.post(f"{BASE}/auth/login", json={"email": ADMIN[0], "password": ADMIN[1]}, timeout=15)
    if r.status_code != 200:
        pytest.skip("seeded admin not present")
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _page_payload(page):
    out = {}
    for it in page["items"]:
        if it["type"] == "info" or not it.get("required", True) and it["type"] == "text":
            continue
        if it["type"] == "single":
            opt = next(o for o in it["options"] if not o.get("terminate"))
            out[it["code"]] = opt["value"]
        elif it["type"] == "scale":
            out[it["code"]] = INS["scales"][it["scale"]]["min"] + 1
    return out


def _complete(src, token=None, lang="zh"):
    st = requests.post(f"{BASE}/study3/sessions/start", json={"device_token": token or uuid.uuid4().hex, "src": src, "lang": lang}, timeout=15).json()
    sid = st["session_id"]
    pages = {p["page_id"]: p for p in INS["flow"]}

    def save(pid, answers, secs=2.0):
        r = requests.post(f"{BASE}/study3/sessions/{sid}/page", json={"page_id": pid, "answers": answers, "seconds": secs}, timeout=15)
        assert r.status_code == 200, (pid, r.text)
        return r.json()

    for pid in ["p0_consent", "p1_screen", "p2_expect", "p3_importance"]:
        r = save(pid, _page_payload(pages[pid]))
    bundle = r["bundle"]
    assert bundle and "version" not in bundle  # respondent must never see the version
    for i in range(1, 10):
        r = save(f"p4_h{i}", {"sat": 5, "stars": 4})
    save("p4_att", {"ATT": INS["scenario"]["attention_check"]["correct_value"]})
    save("p4_mc", {m["code"]: 4 for m in bundle["mc"]})
    for pid in ["p5_realism", "p6_kano", "p7_travel", "p8_values", "p9_about"]:
        r = save(pid, _page_payload(pages[pid]))
    assert r["status"] == "completed"
    return sid


def test_instrument_copy_is_verbatim_and_served_unchanged():
    if SRC_FILE.exists():
        assert hashlib.sha256(SRC_FILE.read_bytes()).hexdigest() == hashlib.sha256(
            (BACKEND / "data" / "study3" / "survey_v0.5.json").read_bytes()).hexdigest()
    served = requests.get(f"{BASE}/study3/instrument", timeout=15).json()["instrument"]
    assert served == INS
    for v in "ABC":
        assert len(served["scenario"]["versions"][v]) == 9
        assert len(served["manipulation_check"]["versions"][v]) == 7
        for p in served["scenario"]["versions"][v]:
            assert set(p["levels"]) == {a["key"] for a in served["scenario"]["attributes"]}


def test_screening_paths_locking_and_privacy():
    adm = _admin()
    src = f"pytest-s3-{uuid.uuid4().hex[:6]}"

    def new():
        r = requests.post(f"{BASE}/study3/sessions/start", json={"device_token": uuid.uuid4().hex, "src": src}, timeout=15).json()
        return r["session_id"]

    def save(sid, pid, a, secs=1):
        return requests.post(f"{BASE}/study3/sessions/{sid}/page", json={"page_id": pid, "answers": a, "seconds": secs}, timeout=15)

    s1 = new()
    r = save(s1, "p0_consent", {"C1": 2}).json()
    assert r["status"] == "declined" and r["next_page"] == "ended_declined"
    s2 = new()
    save(s2, "p0_consent", {"C1": 1})
    r = save(s2, "p1_screen", {"S1": 4, "S2": 1, "S3": 1, "S4": 1}).json()
    assert r["status"] == "screened_out" and r["answers"]["S1"] == 4
    s3 = new()
    save(s3, "p0_consent", {"C1": 1})
    r = save(s3, "p1_screen", {"S1": 1, "S2": 1, "S3": 1, "S4": 2}).json()
    assert r["status"] == "screened_out"

    s4 = new()
    save(s4, "p0_consent", {"C1": 1})
    save(s4, "p1_screen", {"S1": 1, "S2": 1, "S3": 1, "S4": 1})
    pages = {p["page_id"]: p for p in INS["flow"]}
    # only codebook variables of the page are stored, and values must be in range
    bad = dict(_page_payload(pages["p2_expect"]), E1=9)
    assert save(s4, "p2_expect", bad).status_code == 422
    junk = dict(_page_payload(pages["p2_expect"]), **{"$where": 1, "S1": 3, "zz": 2})
    kept = save(s4, "p2_expect", junk).json()["answers"]
    assert "zz" not in kept and "$where" not in kept and kept["S1"] == 1
    save(s4, "p2_expect", _page_payload(pages["p2_expect"]))
    assert save(s4, "p3_importance", _page_payload(pages["p3_importance"])).status_code == 200
    assert save(s4, "p2_expect", {"E1": 5}).status_code == 409  # locked once past p3
    assert save(s4, "p4_h1", {"sat": 3, "stars": 3}).status_code == 200
    assert save(s4, "p4_h1", {"sat": 7, "stars": 5}).status_code == 409  # no re-answering a hotel

    stats = requests.get(f"{BASE}/study3/admin/stats", headers=adm, timeout=15).json()
    assert stats["by_src"][src]["declined"] == 1 and stats["by_src"][src]["screened_out"] == 2

    # admin protection
    assert requests.get(f"{BASE}/study3/admin/stats", timeout=15).status_code == 401
    assert requests.get(f"{BASE}/study3/admin/export/wide.csv", timeout=15).status_code == 401

    # privacy: nothing identifying stored
    from dotenv import load_dotenv
    from pymongo import MongoClient
    load_dotenv(".env")
    mdb = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))[os.environ.get("DB_NAME", "swumkt_dev")]
    try:
        doc = mdb.study3_sessions.find_one({"session_id": s4})
        blob = json.dumps(doc, default=str).lower()
        assert "mozilla" not in blob and "user_agent" not in blob and "127.0.0.1" not in blob and "ip" not in doc
        assert set(doc["device"]) == {"kind", "wechat"}
    finally:
        mdb.study3_sessions.delete_many({"src": src})


def test_survey_close_switch_and_test_sessions_excluded():
    adm = _admin()
    try:
        requests.put(f"{BASE}/study3/admin/config", json={"is_closed": True}, headers=adm, timeout=15)
        assert requests.post(f"{BASE}/study3/sessions/start", json={"device_token": uuid.uuid4().hex}, timeout=15).json().get("closed") is True
        t = requests.post(f"{BASE}/study3/sessions/start", json={"is_test": True, "src": "pytest-s3-test"}, timeout=15).json()
        assert t.get("session_id") and t["is_test"] is True
    finally:
        requests.put(f"{BASE}/study3/admin/config", json={"is_closed": False}, headers=adm, timeout=15)
        from dotenv import load_dotenv
        from pymongo import MongoClient
        load_dotenv(".env")
        MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))[os.environ.get("DB_NAME", "swumkt_dev")].study3_sessions.delete_many({"src": "pytest-s3-test"})
    d = requests.get(f"{BASE}/study3/admin/stats", headers=adm, timeout=15).json()
    assert "pytest-s3-test" not in d["by_src"]


def test_thirty_completions_balanced_and_exports_complete():
    adm = _admin()
    src = f"pytest-s3-{uuid.uuid4().hex[:6]}"
    before = requests.get(f"{BASE}/study3/admin/stats", headers=adm, timeout=15).json()["by_version"]
    base = {v: before.get(v, {}).get("completed", 0) for v in "ABC"}
    sids = []
    from dotenv import load_dotenv
    from pymongo import MongoClient
    load_dotenv(".env")
    mdb = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))[os.environ.get("DB_NAME", "swumkt_dev")]
    try:
        for i in range(30):
            sids.append(_complete(src, lang="en" if i % 2 else "zh"))
        after = requests.get(f"{BASE}/study3/admin/stats", headers=adm, timeout=15).json()["by_version"]
        delta = {v: after.get(v, {}).get("completed", 0) - base[v] for v in "ABC"}
        if len(set(base.values())) == 1:
            assert delta == {"A": 10, "B": 10, "C": 10}, delta
        else:
            assert sum(delta.values()) == 30

        wide = requests.get(f"{BASE}/study3/admin/export/wide.csv", headers=adm, timeout=30)
        assert wide.content.startswith(b"\xef\xbb\xbf")
        rows = list(csv.reader(io.StringIO(wide.content.decode("utf-8-sig"))))
        head = rows[0]
        assert head[: len(CODEBOOK)] == CODEBOOK
        for col in ("session_id", "status", "version", "src", "lang", "started_at", "completed_at", "duration_sec",
                    "page_times", "profile_order", "mc_order", "u_order", "device_kind", "is_wechat", "dup_flag", "is_test"):
            assert col in head
        mine = [r for r in rows[1:] if r[head.index("session_id")] in sids]
        assert len(mine) == 30
        # a completed session has the answers of its own version only
        r0 = mine[0]
        v = r0[head.index("version")]
        assert r0[head.index(f"{v}1a")] != ""
        other = next(x for x in "ABC" if x != v)
        assert r0[head.index(f"{other}1a")] == ""

        lg = requests.get(f"{BASE}/study3/admin/export/long.csv", headers=adm, timeout=30)
        assert lg.content.startswith(b"\xef\xbb\xbf")
        lrows = list(csv.reader(io.StringIO(lg.content.decode("utf-8-sig"))))
        assert lrows[0] == ["session_id", "version", "profile", "position", "room", "staff", "location", "value", "food",
                            "clean", "facilities", "satisfaction", "stars", "seconds"]
        assert len([r for r in lrows[1:] if r[0] in sids]) == 270

        mc = requests.get(f"{BASE}/study3/admin/export/mc_long.csv", headers=adm, timeout=30)
        assert mc.content.startswith(b"\xef\xbb\xbf")
        mrows = list(csv.reader(io.StringIO(mc.content.decode("utf-8-sig"))))
        assert mrows[0] == ["session_id", "version", "attribute", "level", "rating"]
        assert len([r for r in mrows[1:] if r[0] in sids]) == 210

        # hotel tables & MC statements per version equal the instrument level by level
        for sid in sids[:6]:
            st = requests.get(f"{BASE}/study3/sessions/{sid}", timeout=15).json()
            sdoc = mdb.study3_sessions.find_one({"session_id": sid})
            ver = sdoc["version"]
            for h in st["bundle"]["hotels"]:
                spec = next(p for p in INS["scenario"]["versions"][ver] if p["profile"] == h["profile"])
                assert h["levels"] == spec["levels"]
            assert sorted(m["code"] for m in st["bundle"]["mc"]) == sorted(m["code"] for m in INS["manipulation_check"]["versions"][ver])
            for m in st["bundle"]["mc"]:
                assert m in INS["manipulation_check"]["versions"][ver]

        # a finished device sees the thank-you screen, not a new form
        tok = uuid.uuid4().hex
        sid2 = _complete(src, token=tok)
        sids.append(sid2)
        again = requests.post(f"{BASE}/study3/sessions/start", json={"device_token": tok, "src": src}, timeout=15).json()
        assert again["already_completed"] is True and again["session_id"] == sid2
    finally:
        mdb.study3_sessions.delete_many({"src": src})


def test_burst_of_partial_sessions_is_spread_across_versions():
    """Spec §3 (6 Dec 2026): sessions assigned in the last 60 min that are still partial count
    toward their version, so people who open the link in the same burst do not all get one version."""
    from datetime import datetime, timedelta, timezone
    from dotenv import load_dotenv
    from pymongo import MongoClient
    load_dotenv(".env")
    mdb = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))[os.environ.get("DB_NAME", "swumkt_dev")]
    src = f"pytest-s3-{uuid.uuid4().hex[:6]}"

    def load():
        cutoff = (datetime.now(timezone.utc) - timedelta(minutes=60)).isoformat(timespec="microseconds")
        return {v: mdb.study3_sessions.count_documents({"version": v, "is_test": {"$ne": True}, "$or": [
            {"status": "completed"}, {"status": "partial", "assigned_at": {"$gte": cutoff}}]}) for v in "ABC"}

    try:
        start_load = load()
        got = []
        for _ in range(6):
            before = load()
            sid = requests.post(f"{BASE}/study3/sessions/start", json={"device_token": uuid.uuid4().hex, "src": src}, timeout=15).json()["session_id"]
            requests.post(f"{BASE}/study3/sessions/{sid}/page", json={"page_id": "p0_consent", "answers": {"C1": 1}}, timeout=15)
            requests.post(f"{BASE}/study3/sessions/{sid}/page", json={"page_id": "p1_screen", "answers": {"S1": 1, "S2": 1, "S3": 1, "S4": 1}}, timeout=15)
            doc = mdb.study3_sessions.find_one({"session_id": sid})
            assert doc["status"] == "partial" and doc.get("assigned_at")
            assert before[doc["version"]] == min(before.values()), (before, doc["version"])
            got.append(doc["version"])
        assert len(set(got)) >= 2, got  # a burst never all lands on one version

        # a partial assigned more than 60 minutes ago no longer counts
        old = (datetime.now(timezone.utc) - timedelta(minutes=61)).isoformat(timespec="microseconds")
        mdb.study3_sessions.update_many({"src": src}, {"$set": {"assigned_at": old}})
        assert load() == start_load  # all 6 of ours dropped out of the count
    finally:
        mdb.study3_sessions.delete_many({"src": src})
