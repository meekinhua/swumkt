"""Study 3 (JIM-26-0210) — anonymous Hotel Stay Experience Survey backend.

Implements WEBAPP_SPEC.md v2 (instrument v0.5). The instrument text lives in
data/study3/survey_v0.5.json and is served verbatim; nothing is paraphrased here.
Privacy: no IP, no full user-agent, no identity fields are ever stored.
"""
import asyncio
import csv
import io
import json
import os
import random
import statistics
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field

DATA_DIR = Path(__file__).resolve().parent.parent / "data" / "study3"
INSTRUMENT_FILE = DATA_DIR / "survey_v0.5.json"
CODEBOOK_FILE = DATA_DIR / "survey_v0.5_codebook.csv"
PUBLIC_DIR = Path(__file__).resolve().parent.parent.parent / "frontend" / "public" / "study3"

INSTRUMENT: Dict[str, Any] = json.loads(INSTRUMENT_FILE.read_text(encoding="utf-8"))
with CODEBOOK_FILE.open(encoding="utf-8-sig", newline="") as _f:
    CODEBOOK_ROWS: List[Dict[str, str]] = list(csv.DictReader(_f))
CODEBOOK_VARS: List[str] = [r["variable"] for r in CODEBOOK_ROWS]
CODEBOOK: Dict[str, Dict[str, str]] = {r["variable"]: r for r in CODEBOOK_ROWS}

VERSIONS = ["A", "B", "C"]
ASSIGN_WINDOW_MIN = 60  # spec §3: recent partial sessions count toward a version for 60 minutes
ATTRS = [a["key"] for a in INSTRUMENT["scenario"]["attributes"]]
VERSION_PROFILES: Dict[str, Dict[int, Dict[str, int]]] = {
    v: {p["profile"]: p["levels"] for p in INSTRUMENT["scenario"]["versions"][v]} for v in VERSIONS
}
MC_BY_VERSION: Dict[str, List[Dict[str, Any]]] = INSTRUMENT["manipulation_check"]["versions"]
ATT_CORRECT = INSTRUMENT["scenario"]["attention_check"]["correct_value"]

LOCKED_EARLY = ["p0_consent", "p1_screen", "p2_expect", "p3_importance"]
POST_PAGES = ["p5_realism", "p6_kano", "p7_travel", "p8_values", "p9_about"]
P4_PAGES = [f"p4_h{i}" for i in range(1, 10)] + ["p4_att", "p4_mc"]
PAGE_SEQUENCE = LOCKED_EARLY + P4_PAGES + POST_PAGES
TEXT_VARS = {"S2_other", "S3_other", "D4", "OPEN1"}
HOTEL_COLS = ["room", "staff", "location", "value", "food", "clean", "facilities"]

_assign_lock = asyncio.Lock()


def _allowed_vars(pid: str) -> set:
    """Codebook variables a page may write; anything else in a submission is ignored."""
    if pid == "p4_att":
        return {"ATT"}
    if pid == "p4_mc":
        return {f"MC{i}" for i in range(1, 8)}
    return {r["variable"] for r in CODEBOOK_ROWS if r["page_id"] == pid}


def _in_range(var: str, value: int) -> bool:
    row = CODEBOOK.get(var) or {}
    try:
        return int(row["min"]) <= value <= int(row["max"])
    except (KeyError, TypeError, ValueError):
        return True


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: Optional[datetime]) -> Optional[str]:
    return dt.isoformat() if dt else None


def _device_from_ua(ua: str) -> Dict[str, Any]:
    low = (ua or "").lower()
    mobile = any(k in low for k in ("mobile", "android", "iphone", "ipad"))
    return {"kind": "mobile" if mobile else "desktop", "wechat": "micromessenger" in low}


class StartIn(BaseModel):
    device_token: Optional[str] = Field(None, max_length=80)
    src: Optional[str] = Field("", max_length=80)
    lang: Optional[str] = "zh"
    is_test: Optional[bool] = False
    preview_version: Optional[str] = None


class PageIn(BaseModel):
    page_id: str = Field(..., max_length=20)
    answers: Dict[str, Any] = Field(default_factory=dict)
    seconds: Optional[float] = 0


class ConfigIn(BaseModel):
    is_closed: bool


def _bundle(sess: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Hotels / MC items in the order this respondent sees them. The version letter is
    withheld from respondents; only test/preview sessions expose it."""
    v = sess.get("version")
    if not v or not sess.get("profile_order"):
        return None
    order = [int(x) for x in sess["profile_order"].split(",")]
    hotels = [
        {"pos": i + 1, "profile": p, "levels": VERSION_PROFILES[v][p]} for i, p in enumerate(order)
    ]
    mc_map = {m["code"]: m for m in MC_BY_VERSION[v]}
    mc_order = sess["mc_order"].split(",")
    mc = [mc_map[c] for c in mc_order]
    out = {
        "hotels": hotels,
        "mc": mc,
        "u_order": sess.get("u_order", "").split(",") if sess.get("u_order") else [],
        "att_code": "ATT",
    }
    if sess.get("is_test"):
        out["version"] = v
    return out


def _public_state(sess: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "session_id": sess["session_id"],
        "status": sess["status"],
        "last_page": sess.get("last_page"),
        "saved_pages": sess.get("saved_pages", []),
        "answers": sess.get("answers", {}),
        "bundle": _bundle(sess),
        "src": sess.get("src", ""),
        "lang": sess.get("lang", "zh"),
        "is_test": bool(sess.get("is_test")),
    }


def ensure_study3_indexes_sync_names():
    return ["session_id", "status", "version", "is_test", "device_token"]


async def ensure_study3_indexes(db) -> None:
    c = db.study3_sessions
    await c.create_index("session_id", unique=True)
    await c.create_index("status")
    await c.create_index("version")
    await c.create_index([("version", 1), ("status", 1), ("assigned_at", 1)])
    await c.create_index("is_test")
    await c.create_index("device_token")


def get_study3_routes(db, get_current_user_optional) -> APIRouter:
    router = APIRouter(prefix="/study3", tags=["Study 3 survey"])
    coll = db.study3_sessions
    cfg = db.study3_config

    async def _is_closed() -> bool:
        d = await cfg.find_one({"_id": "default"})
        return bool(d and d.get("is_closed"))

    async def _require_owner(request: Request, user=Depends(get_current_user_optional)):
        pw = os.environ.get("STUDY3_ADMIN_PASSWORD", "").strip()
        if pw and request.headers.get("x-study3-admin-password", "") == pw:
            return True
        if user is None:
            raise HTTPException(401, "Authentication required")
        if getattr(user, "role", None) != "admin":
            raise HTTPException(403, "Admin only")
        return True

    def _html(name: str) -> HTMLResponse:
        p = PUBLIC_DIR / name
        if not p.exists():
            raise HTTPException(404, "Page not found")
        return HTMLResponse(p.read_text(encoding="utf-8"))

    @router.get("/survey")
    async def survey_page():
        return _html("index.html")

    @router.get("/admin")
    async def admin_page():
        return _html("admin.html")

    @router.get("/instrument")
    async def instrument():
        return {"instrument": INSTRUMENT, "is_closed": await _is_closed()}

    @router.post("/sessions/start")
    async def start(body: StartIn, request: Request):
        preview = body.preview_version if body.preview_version in VERSIONS else None
        is_test = bool(body.is_test or preview)
        if not is_test and await _is_closed():
            return {"closed": True}
        token = (body.device_token or "").strip() or None
        lang = "en" if body.lang == "en" else "zh"
        had_completed = False
        if token and not is_test:
            done = await coll.find_one(
                {"device_token": token, "status": "completed", "is_test": {"$ne": True}}, {"_id": 0}
            )
            if done:
                return {
                    "already_completed": True,
                    "session_id": done["session_id"],
                    "src": done.get("src", ""),
                    "lang": lang,
                }
            inc = await coll.find_one(
                {"device_token": token, "status": {"$in": ["started", "partial"]}, "is_test": {"$ne": True}},
                {"_id": 0},
            )
            if inc:
                return _public_state(inc)
            had_completed = False
        sid = str(uuid.uuid4())
        sess = {
            "session_id": sid,
            "status": "started",
            "version": preview,
            "src": (body.src or "").strip(),
            "lang": lang,
            "started_at": _iso(_now()),
            "completed_at": None,
            "duration_sec": None,
            "answers": {},
            "saved_pages": [],
            "page_times": {},
            "hotel_times": {},
            "profile_order": "",
            "mc_order": "",
            "u_order": "",
            "last_page": None,
            "device": _device_from_ua(request.headers.get("user-agent", "")),
            "device_token": token,
            "dup_flag": had_completed,
            "is_test": is_test,
        }
        if preview:
            sess["profile_order"] = ",".join(str(i) for i in range(1, 10))
            sess["mc_order"] = ",".join(m["code"] for m in MC_BY_VERSION[preview])
            sess["u_order"] = "U2,U5,U3,U4,U1"
        await coll.insert_one(dict(sess))
        return _public_state(sess)

    @router.get("/sessions/{session_id}")
    async def get_session(session_id: str):
        s = await coll.find_one({"session_id": session_id}, {"_id": 0})
        if not s:
            raise HTTPException(404, "Session not found")
        return _public_state(s)

    @router.post("/sessions/{session_id}/page")
    async def save_page(session_id: str, body: PageIn):
        s = await coll.find_one({"session_id": session_id}, {"_id": 0})
        if not s:
            raise HTTPException(404, "Session not found")
        pid = body.page_id
        if pid not in PAGE_SEQUENCE:
            raise HTTPException(422, "Unknown page")
        if s["status"] in ("declined", "screened_out"):
            raise HTTPException(409, "Session already ended")
        saved = list(s.get("saved_pages", []))
        past_p3 = any(p in saved for p in P4_PAGES) or "p3_importance" in saved
        if pid in LOCKED_EARLY and pid != "p3_importance" and "p3_importance" in saved:
            raise HTTPException(409, "Page locked")
        if pid == "p3_importance" and "p3_importance" in saved:
            raise HTTPException(409, "Page locked")
        if pid in LOCKED_EARLY and any(p in saved for p in P4_PAGES):
            raise HTTPException(409, "Page locked")
        if pid in P4_PAGES and pid in saved:
            raise HTTPException(409, "Page locked")
        if pid in P4_PAGES or pid in POST_PAGES:
            if "p3_importance" not in saved and not s.get("is_test"):
                raise HTTPException(409, "Earlier pages incomplete")
        if s["status"] == "completed":
            raise HTTPException(409, "Session already completed")

        upd: Dict[str, Any] = {}
        answers = dict(s.get("answers", {}))
        version = s.get("version")
        ans = body.answers or {}

        def clean(k: str, v: Any):
            if k in TEXT_VARS:
                return str(v or "").strip()[:500]
            try:
                return int(v)
            except (TypeError, ValueError):
                return None

        if pid.startswith("p4_h"):
            pos = int(pid[4:])
            order = [int(x) for x in s["profile_order"].split(",")]
            prof = order[pos - 1]
            sat, stars = clean("a", ans.get("sat")), clean("b", ans.get("stars"))
            if sat is None or stars is None:
                raise HTTPException(422, "Both ratings required")
            if not (_in_range(f"{version}{prof}a", sat) and _in_range(f"{version}{prof}b", stars)):
                raise HTTPException(422, "Rating out of range")
            answers[f"{version}{prof}a"] = sat
            answers[f"{version}{prof}b"] = stars
            ht = dict(s.get("hotel_times", {}))
            ht[f"t_{version}{prof}"] = round(float(body.seconds or 0), 2)
            upd["hotel_times"] = ht
        else:
            allowed = _allowed_vars(pid)
            for k, v in ans.items():
                if k not in allowed:
                    continue
                cv = clean(k, v)
                if k not in TEXT_VARS and cv is not None and not _in_range(k, cv):
                    raise HTTPException(422, f"{k} out of range")
                if cv is not None and cv != "" or k in TEXT_VARS:
                    answers[k] = cv

        pt = dict(s.get("page_times", {}))
        pt[pid] = round(pt.get(pid, 0) + float(body.seconds or 0), 2)
        upd["page_times"] = pt
        upd["answers"] = answers
        if pid not in saved:
            saved.append(pid)
        upd["saved_pages"] = saved
        furthest = s.get("last_page")
        if furthest is None or PAGE_SEQUENCE.index(pid) >= PAGE_SEQUENCE.index(furthest):
            upd["last_page"] = pid
        upd["status"] = "partial"
        next_page = None

        if pid == "p0_consent":
            if answers.get("C1") == 2:
                upd["status"] = "declined"
                next_page = "ended_declined"
        elif pid == "p1_screen":
            if answers.get("S1") == 4 or answers.get("S4") == 2:
                upd["status"] = "screened_out"
                next_page = "ended_screened_out"
            elif not version:
                async with _assign_lock:
                    # spec §3 (changed 6 Dec 2026): count completed sessions plus sessions assigned
                    # in the last 60 minutes that are still partial, so a burst of people opening
                    # the link at once is spread across versions instead of all getting one.
                    now = _now()
                    cutoff = (now - timedelta(minutes=ASSIGN_WINDOW_MIN)).isoformat(timespec="microseconds")
                    counts = {}
                    for v in VERSIONS:
                        counts[v] = await coll.count_documents({
                            "version": v,
                            "is_test": {"$ne": True},
                            "$or": [
                                {"status": "completed"},
                                {"status": "partial", "assigned_at": {"$gte": cutoff}},
                            ],
                        })
                    lo = min(counts.values())
                    version = random.choice([v for v in VERSIONS if counts[v] == lo])
                    upd["version"] = version
                    upd["assigned_at"] = now.isoformat(timespec="microseconds")
                    upd["profile_order"] = ",".join(str(i) for i in random.sample(range(1, 10), 9))
                    codes = [m["code"] for m in MC_BY_VERSION[version]]
                    random.shuffle(codes)
                    upd["mc_order"] = ",".join(codes)
                    u = ["U1", "U2", "U3", "U4", "U5"]
                    random.shuffle(u)
                    upd["u_order"] = ",".join(u)
                    await coll.update_one({"session_id": session_id}, {"$set": upd})
        elif pid == "p9_about":
            done = _now()
            upd["status"] = "completed"
            upd["completed_at"] = _iso(done)
            try:
                st = datetime.fromisoformat(s["started_at"])
                upd["duration_sec"] = round((done - st).total_seconds(), 2)
            except Exception:
                upd["duration_sec"] = None
            next_page = "p10_end"

        await coll.update_one({"session_id": session_id}, {"$set": upd})
        s2 = await coll.find_one({"session_id": session_id}, {"_id": 0})
        out = _public_state(s2)
        out["next_page"] = next_page
        return out

    # ------------------------------ admin ------------------------------
    def _q(include_test: bool) -> Dict[str, Any]:
        return {} if include_test else {"is_test": {"$ne": True}}

    @router.get("/admin/stats")
    async def stats(include_test: bool = False, _=Depends(_require_owner)):
        rows = await coll.find(_q(include_test), {"_id": 0}).to_list(100000)
        by_status: Dict[str, int] = {}
        by_version: Dict[str, Dict[str, int]] = {}
        by_src: Dict[str, Dict[str, int]] = {}
        by_nat: Dict[str, Dict[str, int]] = {}
        nat_names = {1: "Chinese", 2: "Japanese", 3: "South Korean", 4: "Other"}
        dropoff: Dict[str, int] = {}
        durations: List[float] = []
        att_n = att_fail = 0
        for r in rows:
            st = r["status"]
            by_status[st] = by_status.get(st, 0) + 1
            for bucket, key in (
                (by_version, r.get("version") or "unassigned"),
                (by_src, r.get("src") or "(none)"),
                (by_nat, nat_names.get(r.get("answers", {}).get("S1"), "(unanswered)")),
            ):
                bucket.setdefault(key, {})
                bucket[key][st] = bucket[key].get(st, 0) + 1
            if st == "partial" or st == "started":
                lp = r.get("last_page") or "(none)"
                dropoff[lp] = dropoff.get(lp, 0) + 1
            if st == "completed" and r.get("duration_sec") is not None:
                durations.append(r["duration_sec"])
            a = r.get("answers", {}).get("ATT")
            if a is not None:
                att_n += 1
                if a != ATT_CORRECT:
                    att_fail += 1
        return {
            "total": len(rows),
            "by_status": by_status,
            "by_version": by_version,
            "by_src": by_src,
            "by_nationality": by_nat,
            "median_duration_sec": statistics.median(durations) if durations else None,
            "attention_check": {
                "answered": att_n,
                "failed": att_fail,
                "fail_rate_pct": round(100 * att_fail / att_n, 1) if att_n else None,
            },
            "dropoff_by_page": dropoff,
            "is_closed": await _is_closed(),
        }

    @router.put("/admin/config")
    async def set_config(body: ConfigIn, _=Depends(_require_owner)):
        await cfg.update_one(
            {"_id": "default"}, {"$set": {"is_closed": body.is_closed, "updated_at": _iso(_now())}}, upsert=True
        )
        return {"is_closed": body.is_closed}

    def _csv(headers: List[str], rows: List[List[Any]], fname: str) -> Response:
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(headers)
        w.writerows(rows)
        data = ("\ufeff" + buf.getvalue()).encode("utf-8")
        return Response(
            data,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )

    @router.get("/admin/export/wide.csv")
    async def export_wide(include_test: bool = False, _=Depends(_require_owner)):
        rows = await coll.find(_q(include_test), {"_id": 0}).sort("started_at", 1).to_list(100000)
        meta = [
            "session_id", "status", "version", "src", "lang", "started_at", "completed_at",
            "duration_sec", "last_page", "device_kind", "is_wechat", "dup_flag", "is_test",
            "profile_order", "mc_order", "u_order", "page_times",
        ] + [f"t_{v}{i}" for v in VERSIONS for i in range(1, 10)]
        out = []
        for r in rows:
            a = r.get("answers", {})
            line = []
            for var in CODEBOOK_VARS:
                if var == "VERSION":
                    line.append(VERSIONS.index(r["version"]) + 1 if r.get("version") in VERSIONS else "")
                else:
                    line.append(a.get(var, ""))
            dev = r.get("device", {})
            line += [
                r["session_id"], r["status"], r.get("version") or "", r.get("src", ""), r.get("lang", ""),
                r.get("started_at") or "", r.get("completed_at") or "", r.get("duration_sec") if r.get("duration_sec") is not None else "",
                r.get("last_page") or "", dev.get("kind", ""), dev.get("wechat", ""), r.get("dup_flag", False),
                r.get("is_test", False), r.get("profile_order", ""), r.get("mc_order", ""), r.get("u_order", ""),
                json.dumps(r.get("page_times", {}), ensure_ascii=False),
            ]
            ht = r.get("hotel_times", {})
            line += [ht.get(f"t_{v}{i}", "") for v in VERSIONS for i in range(1, 10)]
            out.append(line)
        return _csv(CODEBOOK_VARS + meta, out, "study3_wide.csv")

    @router.get("/admin/export/long.csv")
    async def export_long(include_test: bool = False, _=Depends(_require_owner)):
        q = _q(include_test)
        q["status"] = "completed"
        rows = await coll.find(q, {"_id": 0}).sort("started_at", 1).to_list(100000)
        headers = ["session_id", "version", "profile", "position"] + HOTEL_COLS + ["satisfaction", "stars", "seconds"]
        out = []
        for r in rows:
            v = r["version"]
            a = r.get("answers", {})
            order = [int(x) for x in r["profile_order"].split(",")]
            for pos, prof in enumerate(order, 1):
                lv = VERSION_PROFILES[v][prof]
                out.append(
                    [r["session_id"], v, prof, pos] + [lv[c] for c in HOTEL_COLS]
                    + [a.get(f"{v}{prof}a", ""), a.get(f"{v}{prof}b", ""), r.get("hotel_times", {}).get(f"t_{v}{prof}", "")]
                )
        return _csv(headers, out, "study3_long.csv")

    @router.get("/admin/export/mc_long.csv")
    async def export_mc_long(include_test: bool = False, _=Depends(_require_owner)):
        q = _q(include_test)
        q["status"] = "completed"
        rows = await coll.find(q, {"_id": 0}).sort("started_at", 1).to_list(100000)
        out = []
        for r in rows:
            v = r["version"]
            a = r.get("answers", {})
            for m in MC_BY_VERSION[v]:
                out.append([r["session_id"], v, m["attribute"], m["level"], a.get(m["code"], "")])
        return _csv(["session_id", "version", "attribute", "level", "rating"], out, "study3_mc_long.csv")

    return router
