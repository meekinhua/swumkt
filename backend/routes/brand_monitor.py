"""Secondary-Data Brand Image Monitor API + In-System Auto-Refresh Scheduler."""
from __future__ import annotations

import asyncio
import copy
import logging
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError, OperationFailure

from lib.brand_monitor_collector import (
    DEFAULT_INDUSTRIES,
    TSA_GROUPS,
    TSA_INDUSTRIES,
    collect_industry_snapshot,
    extract_brand_associations,
    recompute_industry_summary,
)

log = logging.getLogger(__name__)

FLAGSHIP_SLUGS = {"universities", "automotive", "smartphones", "cosmetics"}
DEFAULT_PALETTE = ("#D91E2A", "#1D4ED8", "#16A34A", "#EA580C", "#7C3AED", "#0EA5E9")

_SCHEDULER_TASK: Optional[asyncio.Task] = None
_QUICK_CACHE: Dict[str, Dict[str, Any]] = {}
_QUICK_CACHE_TTL = 900.0  # 15 minutes


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_iso(val: Optional[str]) -> Optional[datetime]:
    if not val:
        return None
    try:
        dt = datetime.fromisoformat(str(val).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9_-]+", "-", (text or "").strip().lower()).strip("-")
    return s or f"ind-{uuid.uuid4().hex[:6]}"


def _is_admin_or_key(user: Any) -> bool:
    role = getattr(user, "role", None)
    val = getattr(role, "value", role)
    return str(val).lower() == "admin"


def _actor_label(user: Any) -> str:
    return getattr(user, "email", None) or getattr(user, "full_name", None) or "admin"


# ---------------------------------------------------------------------------
# Seeding & Refresh Helpers
# ---------------------------------------------------------------------------

def _pick_best_industry_row(docs: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Select the canonical industry doc when duplicate slug rows exist."""
    return max(
        docs,
        key=lambda d: (
            bool(d.get("latest_snapshot_id")),
            bool(d.get("brand_overrides")),
            str(d.get("last_refreshed_at") or ""),
            str(d.get("updated_at") or ""),
        ),
    )


async def _deduplicate_brand_monitor_collections(db) -> Dict[str, int]:
    """Remove duplicate slug/key docs left by concurrent multi-worker cold starts."""
    removed_ind = 0
    all_inds = await db.brand_monitor_industries.find({}).to_list(500)
    by_slug: Dict[str, List[Dict[str, Any]]] = {}
    for d in all_inds:
        sl = str(d.get("slug") or "").strip()
        if sl:
            by_slug.setdefault(sl, []).append(d)

    for sl, docs in by_slug.items():
        if len(docs) <= 1:
            continue
        winner = _pick_best_industry_row(docs)
        losers = [d for d in docs if d.get("_id") != winner.get("_id")]
        # Preserve any non-empty brand_overrides from duplicates onto winner
        merged_overrides = dict(winner.get("brand_overrides") or {})
        changed_overrides = False
        for d in losers:
            for bk, bv in (d.get("brand_overrides") or {}).items():
                if bk not in merged_overrides and bv:
                    merged_overrides[bk] = bv
                    changed_overrides = True
        if changed_overrides and winner.get("_id") is not None:
            await db.brand_monitor_industries.update_one(
                {"_id": winner["_id"]},
                {"$set": {"brand_overrides": merged_overrides}},
            )
        loser_ids = [d["_id"] for d in losers if d.get("_id") is not None]
        if loser_ids:
            res = await db.brand_monitor_industries.delete_many({"_id": {"$in": loser_ids}})
            removed_ind += int(getattr(res, "deleted_count", len(loser_ids)) or 0)

    removed_cfg = 0
    all_cfgs = await db.brand_monitor_config.find({}).to_list(100)
    cfgs_by_key: Dict[str, List[Dict[str, Any]]] = {}
    for c in all_cfgs:
        k = str(c.get("key") or "").strip()
        if k:
            cfgs_by_key.setdefault(k, []).append(c)
    for k, docs in cfgs_by_key.items():
        if len(docs) <= 1:
            continue
        winner = max(
            docs,
            key=lambda c: (str(c.get("last_auto_run_at") or ""), str(c.get("updated_at") or "")),
        )
        loser_ids = [c["_id"] for c in docs if c.get("_id") is not None and c.get("_id") != winner.get("_id")]
        if loser_ids:
            res = await db.brand_monitor_config.delete_many({"_id": {"$in": loser_ids}})
            removed_cfg += int(getattr(res, "deleted_count", len(loser_ids)) or 0)

    if removed_ind or removed_cfg:
        log.warning(
            "[BRAND-MONITOR] Deduplicated industries=%d config=%d duplicate rows",
            removed_ind,
            removed_cfg,
        )
    return {"removed_industries": removed_ind, "removed_config": removed_cfg}


async def _ensure_brand_monitor_indexes(db) -> None:
    for coll, keys, kw in (
        (db.brand_monitor_industries, "slug", {"unique": True}),
        (db.brand_monitor_config, "key", {"unique": True}),
        (db.brand_monitor_snapshots, [("industry_slug", 1), ("collected_at", -1)], {}),
    ):
        try:
            await coll.create_index(keys, **kw)
        except (OperationFailure, DuplicateKeyError) as e:
            log.warning("[BRAND-MONITOR] index note (%s): %s", keys, e)


async def seed_brand_monitor_industries(db) -> Dict[str, int]:
    """Atomically deduplicate, enforce unique slug index, and insert missing TSA industries."""
    dedup = await _deduplicate_brand_monitor_collections(db)
    await _ensure_brand_monitor_indexes(db)

    inserted = 0
    skipped = 0
    now = _now_iso()
    for item in TSA_INDUSTRIES:
        doc = {
            **copy.deepcopy(item),
            "brand_overrides": {},
            "last_refreshed_at": None,
            "latest_snapshot_id": None,
            "created_at": now,
            "updated_at": now,
        }
        upserted_new = False
        try:
            res = await db.brand_monitor_industries.update_one(
                {"slug": item["slug"]},
                {"$setOnInsert": doc},
                upsert=True,
            )
            upserted_new = getattr(res, "upserted_id", None) is not None
        except DuplicateKeyError:
            upserted_new = False

        if upserted_new:
            inserted += 1
            continue

        skipped += 1
        existing = await db.brand_monitor_industries.find_one(
            {"slug": item["slug"]},
            {"_id": 0, "slug": 1, "group": 1, "featured": 1, "reference_source": 1},
        )
        if existing:
            patch = {}
            if not existing.get("group") and item.get("group"):
                patch["group"] = item["group"]
            if "featured" not in existing and "featured" in item:
                patch["featured"] = bool(item["featured"])
            if not existing.get("reference_source") and item.get("reference_source"):
                patch["reference_source"] = item["reference_source"]
            if patch:
                await db.brand_monitor_industries.update_one({"slug": item["slug"]}, {"$set": patch})

    cfg_doc = {
        "key": "global",
        "auto_refresh_enabled": True,
        "interval_hours": 12,
        "last_auto_run_at": None,
        "last_error": None,
        "updated_at": now,
    }
    try:
        await db.brand_monitor_config.update_one(
            {"key": "global"},
            {"$setOnInsert": cfg_doc},
            upsert=True,
        )
    except DuplicateKeyError:
        pass
    return {"inserted": inserted, "skipped": skipped, **dedup}


async def _trim_snapshots(db, industry_slug: str, keep: int = 90) -> None:
    docs = await db.brand_monitor_snapshots.find(
        {"industry_slug": industry_slug}, {"_id": 0, "id": 1}
    ).sort("collected_at", -1).skip(keep).to_list(200)
    if docs:
        ids = [d["id"] for d in docs if d.get("id")]
        if ids:
            await db.brand_monitor_snapshots.delete_many({"id": {"$in": ids}})


async def refresh_industry(db, slug: str, source: str = "manual", actor: str = "system") -> Dict[str, Any]:
    ind = await db.brand_monitor_industries.find_one({"slug": slug}, {"_id": 0})
    if not ind:
        raise HTTPException(404, f"Industry '{slug}' not found")
    if not ind.get("brands"):
        raise HTTPException(400, f"Industry '{slug}' has no brands configured")

    snap = await collect_industry_snapshot(ind, source=source, actor=actor)
    await db.brand_monitor_snapshots.insert_one(dict(snap))
    await db.brand_monitor_industries.update_one(
        {"slug": slug},
        {"$set": {
            "last_refreshed_at": snap["collected_at"],
            "latest_snapshot_id": snap["id"],
            "updated_at": _now_iso(),
        }},
    )
    await _trim_snapshots(db, slug, keep=90)
    snap.pop("_id", None)
    return snap


async def _run_due_auto_refresh(db) -> None:
    cfg = await db.brand_monitor_config.find_one({"key": "global"}, {"_id": 0}) or {
        "auto_refresh_enabled": True,
        "interval_hours": 12,
    }
    if not cfg.get("auto_refresh_enabled", True):
        return
    interval_h = max(1, min(168, int(cfg.get("interval_hours") or 12)))
    cutoff = datetime.now(timezone.utc) - timedelta(hours=interval_h)

    industries = await db.brand_monitor_industries.find(
        {"active": {"$ne": False}}, {"_id": 0}
    ).sort("sort_order", 1).to_list(100)

    due_industries = []
    for ind in industries:
        last_dt = _parse_iso(ind.get("last_refreshed_at"))
        is_due = (not ind.get("latest_snapshot_id")) or (last_dt is None) or (last_dt < cutoff)
        if is_due:
            due_industries.append(ind)

    ran_any = False
    last_err = None
    # Process at most 8 overdue industries per 15m tick so all 36 TSA industries rotate smoothly
    for ind in due_industries[:8]:
        try:
            await refresh_industry(db, ind["slug"], source="auto-scheduler", actor="system-scheduler")
            ran_any = True
            await asyncio.sleep(1.5)
        except Exception as e:
            last_err = f"{ind['slug']}: {e}"
            log.warning("[BRAND-MONITOR] auto-refresh failed for %s: %s", ind["slug"], e)

    if ran_any or last_err:
        await db.brand_monitor_config.update_one(
            {"key": "global"},
            {"$set": {"last_auto_run_at": _now_iso(), "last_error": last_err}},
            upsert=True,
        )


def start_brand_monitor_scheduler(db) -> None:
    global _SCHEDULER_TASK
    if _SCHEDULER_TASK and not _SCHEDULER_TASK.done():
        return

    async def _loop():
        await asyncio.sleep(3.0)
        while True:
            try:
                await _run_due_auto_refresh(db)
            except asyncio.CancelledError:
                raise
            except Exception as e:
                log.warning("[BRAND-MONITOR] scheduler loop error: %s", e)
            await asyncio.sleep(900.0)  # 15 minutes

    try:
        _SCHEDULER_TASK = asyncio.create_task(_loop(), name="brand_monitor_scheduler")
        log.info("[BRAND-MONITOR] background auto-refresh scheduler started")
    except Exception as e:
        log.warning("[BRAND-MONITOR] unable to start scheduler: %s", e)


def stop_brand_monitor_scheduler() -> None:
    global _SCHEDULER_TASK
    if _SCHEDULER_TASK and not _SCHEDULER_TASK.done():
        _SCHEDULER_TASK.cancel()
    _SCHEDULER_TASK = None


# ---------------------------------------------------------------------------
# Request Models
# ---------------------------------------------------------------------------

class BrandSpec(BaseModel):
    key: str
    name: str
    short_name: Optional[str] = None
    query: Optional[str] = None
    suggest_term: Optional[str] = None
    pantip_query: Optional[str] = None
    app_query: Optional[str] = None
    global_query: Optional[str] = None
    exclude_domains: Optional[List[str]] = None
    exclude_keywords: Optional[List[str]] = None
    no_app: Optional[bool] = None
    wiki_th: Optional[str] = None
    wiki_en: Optional[str] = None
    color: Optional[str] = "#2563EB"


class IndustryUpsert(BaseModel):
    slug: str
    name: str
    name_en: Optional[str] = ""
    group: Optional[str] = "other"
    featured: Optional[bool] = False
    reference_source: Optional[str] = ""
    icon: Optional[str] = "radar"
    description: Optional[str] = ""
    sort_order: Optional[int] = 50
    active: bool = True
    brands: List[BrandSpec] = Field(min_length=2, max_length=12)


class IndustryUpdate(BaseModel):
    name: Optional[str] = None
    name_en: Optional[str] = None
    group: Optional[str] = None
    featured: Optional[bool] = None
    reference_source: Optional[str] = None
    icon: Optional[str] = None
    description: Optional[str] = None
    sort_order: Optional[int] = None
    active: Optional[bool] = None
    brands: Optional[List[BrandSpec]] = None


class QuickBrandInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    short_name: Optional[str] = None
    query: Optional[str] = None
    suggest_term: Optional[str] = None
    pantip_query: Optional[str] = None
    app_query: Optional[str] = None
    global_query: Optional[str] = None
    exclude_domains: Optional[List[str]] = None
    exclude_keywords: Optional[List[str]] = None
    no_app: Optional[bool] = None
    wiki_th: Optional[str] = None
    wiki_en: Optional[str] = None
    color: Optional[str] = None


class QuickCompareBody(BaseModel):
    industry_label: str = "Custom Peer Comparison"
    brands: List[QuickBrandInput] = Field(min_length=2, max_length=5)


class SnapshotIngestBody(BaseModel):
    collected_at: Optional[str] = None
    source: str = "cli-push"
    actor: Optional[str] = None
    brands: List[Dict[str, Any]] = Field(min_length=1)
    summary: Optional[Dict[str, Any]] = None


class BrandPatchBody(BaseModel):
    analyst_note: Optional[str] = None
    score_adjustments: Optional[Dict[str, Any]] = None
    extra_associations: Optional[List[str]] = None
    extra_competitors: Optional[List[str]] = None
    extra_headlines: Optional[List[Dict[str, Any]]] = None
    persist: bool = True


class MonitorConfigUpdate(BaseModel):
    auto_refresh_enabled: Optional[bool] = None
    interval_hours: Optional[int] = Field(default=None, ge=1, le=168)


# ---------------------------------------------------------------------------
# Router Factory
# ---------------------------------------------------------------------------

def get_brand_monitor_routes(db, get_current_user, get_current_user_optional) -> APIRouter:
    router = APIRouter(prefix="/brand-monitor", tags=["brand-monitor"])

    def _require_writer(user: Any) -> str:
        if not _is_admin_or_key(user):
            raise HTTPException(403, "Admin or brand_monitor.write API key required")
        return _actor_label(user)

    @router.get("/industries")
    async def list_industries(include_inactive: bool = False):
        q = {} if include_inactive else {"active": {"$ne": False}}
        raw_rows = await db.brand_monitor_industries.find(q, {"_id": 0}).sort("sort_order", 1).to_list(200)
        # Defensive deduplication by slug (prefer populated snapshot)
        dedup_map: Dict[str, Dict[str, Any]] = {}
        for r in raw_rows:
            sl = str(r.get("slug") or "").strip()
            if not sl:
                continue
            prev = dedup_map.get(sl)
            if prev is None or _pick_best_industry_row([prev, r]) is r:
                dedup_map[sl] = r
        rows = sorted(dedup_map.values(), key=lambda x: (int(x.get("sort_order") or 50), str(x.get("slug") or "")))
        snap_ids = [r["latest_snapshot_id"] for r in rows if r.get("latest_snapshot_id")]
        snaps_by_id: Dict[str, Dict[str, Any]] = {}
        if snap_ids:
            snaps = await db.brand_monitor_snapshots.find(
                {"id": {"$in": snap_ids}},
                {"_id": 0, "id": 1, "collected_at": 1, "source": 1, "summary": 1},
            ).to_list(100)
            snaps_by_id = {s["id"]: s for s in snaps}

        items = []
        for r in rows:
            s = snaps_by_id.get(r.get("latest_snapshot_id") or "")
            raw_sum = s.get("summary") if s else None
            compact_sum = (
                {k: v for k, v in raw_sum.items() if k not in ("association_landscape", "insights")}
                if isinstance(raw_sum, dict)
                else raw_sum
            )
            items.append({
                "slug": r["slug"],
                "name": r.get("name"),
                "name_en": r.get("name_en", ""),
                "group": r.get("group") or "other",
                "featured": bool(r.get("featured", False)),
                "reference_source": r.get("reference_source", ""),
                "icon": r.get("icon", "radar"),
                "description": r.get("description", ""),
                "sort_order": r.get("sort_order", 50),
                "active": r.get("active", True),
                "brand_count": len(r.get("brands") or []),
                "brands": r.get("brands") or [],
                "last_refreshed_at": r.get("last_refreshed_at"),
                "latest_snapshot_id": r.get("latest_snapshot_id"),
                "latest_source": s.get("source") if s else None,
                "latest_summary": compact_sum,
            })

        cfg = await db.brand_monitor_config.find_one({"key": "global"}, {"_id": 0}) or {
            "auto_refresh_enabled": True,
            "interval_hours": 12,
        }
        return {"items": items, "groups": TSA_GROUPS, "config": cfg}

    @router.get("/industries/{slug}")
    async def get_industry_detail(slug: str):
        ind = await db.brand_monitor_industries.find_one({"slug": slug}, {"_id": 0})
        if not ind:
            raise HTTPException(404, "Industry not found")

        latest_snapshot = None
        if ind.get("latest_snapshot_id"):
            latest_snapshot = await db.brand_monitor_snapshots.find_one(
                {"id": ind["latest_snapshot_id"]}, {"_id": 0}
            )
        if not latest_snapshot:
            latest_snapshot = await db.brand_monitor_snapshots.find_one(
                {"industry_slug": slug}, {"_id": 0}, sort=[("collected_at", -1)]
            )

        hist_docs = await db.brand_monitor_snapshots.find(
            {"industry_slug": slug},
            {"_id": 0, "id": 1, "collected_at": 1, "source": 1, "brands": 1},
        ).sort("collected_at", -1).limit(15).to_list(15)
        history = []
        for hd in reversed(hist_docs):
            history.append({
                "id": hd["id"],
                "collected_at": hd.get("collected_at"),
                "source": hd.get("source"),
                "brand_scores": {
                    b["key"]: {
                        "short_name": b.get("short_name") or b.get("name"),
                        "image_index": (b.get("scores") or {}).get("image_index", 0),
                        "sentiment_index": (b.get("scores") or {}).get("sentiment_index", 50),
                        "share_of_buzz": (b.get("scores") or {}).get("share_of_buzz", 0),
                    }
                    for b in (hd.get("brands") or []) if b.get("key")
                },
            })

        return {"industry": ind, "latest_snapshot": latest_snapshot, "history": history}

    @router.get("/industries/{slug}/snapshots")
    async def list_industry_snapshots(slug: str, limit: int = Query(default=30, ge=1, le=90)):
        docs = await db.brand_monitor_snapshots.find(
            {"industry_slug": slug},
            {"_id": 0, "id": 1, "industry_slug": 1, "collected_at": 1, "source": 1, "actor": 1, "summary": 1},
        ).sort("collected_at", -1).limit(limit).to_list(limit)
        return {"items": docs}

    @router.post("/quick-compare")
    async def quick_compare(body: QuickCompareBody):
        norm_brands = []
        cache_parts = []
        for idx, b in enumerate(body.brands):
            nm = b.name.strip()
            key = _slugify(nm)
            # Avoid colliding keys on duplicate/non-ASCII short names
            if any(nb["key"] == key for nb in norm_brands):
                key = f"{key}-{idx + 1}"
            norm_brands.append({
                "key": key,
                "name": nm,
                "short_name": (b.short_name or nm).strip(),
                "query": (b.query or nm).strip(),
                "suggest_term": (b.suggest_term or b.query or nm).strip(),
                "wiki_th": b.wiki_th,
                "wiki_en": b.wiki_en,
                "color": b.color or DEFAULT_PALETTE[idx % len(DEFAULT_PALETTE)],
            })
            cache_parts.append(f"{nm.lower()}:{(b.query or nm).lower()}:{b.wiki_th or ''}:{b.wiki_en or ''}")

        cache_key = "|".join(cache_parts)
        hit = _QUICK_CACHE.get(cache_key)
        now_ts = time.monotonic()
        if hit and (now_ts - hit["ts"] < _QUICK_CACHE_TTL):
            return hit["snapshot"]

        temp_ind = {
            "slug": "custom-compare",
            "name": body.industry_label or "Custom Peer Comparison",
            "brands": norm_brands,
            "brand_overrides": {},
        }
        snap = await collect_industry_snapshot(temp_ind, source="quick-compare", actor="visitor")
        if len(_QUICK_CACHE) > 40:
            oldest = min(_QUICK_CACHE.items(), key=lambda kv: kv[1]["ts"])[0]
            _QUICK_CACHE.pop(oldest, None)
        _QUICK_CACHE[cache_key] = {"ts": now_ts, "snapshot": snap}
        return snap

    @router.post("/industries")
    async def upsert_industry(body: IndustryUpsert, current_user=Depends(get_current_user)):
        _require_writer(current_user)
        slug = _slugify(body.slug)
        now = _now_iso()
        brands_dicts = [b.model_dump() for b in body.brands]
        existing = await db.brand_monitor_industries.find_one({"slug": slug}, {"_id": 0})
        if existing:
            await db.brand_monitor_industries.update_one(
                {"slug": slug},
                {"$set": {
                    "name": body.name,
                    "name_en": body.name_en or "",
                    "group": body.group or existing.get("group") or "other",
                    "featured": bool(body.featured) if body.featured is not None else existing.get("featured", False),
                    "reference_source": body.reference_source or existing.get("reference_source") or "",
                    "icon": body.icon or "radar",
                    "description": body.description or "",
                    "sort_order": body.sort_order or existing.get("sort_order", 50),
                    "active": body.active,
                    "brands": brands_dicts,
                    "updated_at": now,
                }},
            )
        else:
            doc = {
                "slug": slug,
                "name": body.name,
                "name_en": body.name_en or "",
                "group": body.group or "other",
                "featured": bool(body.featured),
                "reference_source": body.reference_source or "",
                "icon": body.icon or "radar",
                "description": body.description or "",
                "sort_order": body.sort_order or 50,
                "active": body.active,
                "brands": brands_dicts,
                "brand_overrides": {},
                "last_refreshed_at": None,
                "latest_snapshot_id": None,
                "created_at": now,
                "updated_at": now,
            }
            await db.brand_monitor_industries.insert_one(doc)
        return await db.brand_monitor_industries.find_one({"slug": slug}, {"_id": 0})

    @router.put("/industries/{slug}")
    async def update_industry(slug: str, body: IndustryUpdate, current_user=Depends(get_current_user)):
        _require_writer(current_user)
        existing = await db.brand_monitor_industries.find_one({"slug": slug}, {"_id": 0})
        if not existing:
            raise HTTPException(404, "Industry not found")
        upd: Dict[str, Any] = {"updated_at": _now_iso()}
        data = body.model_dump(exclude_unset=True)
        if "brands" in data and data["brands"] is not None:
            upd["brands"] = [b.model_dump() for b in body.brands]
            data.pop("brands", None)
        upd.update({k: v for k, v in data.items() if v is not None})
        await db.brand_monitor_industries.update_one({"slug": slug}, {"$set": upd})
        return await db.brand_monitor_industries.find_one({"slug": slug}, {"_id": 0})

    @router.delete("/industries/{slug}")
    async def delete_industry(slug: str, force: bool = False, current_user=Depends(get_current_user)):
        _require_writer(current_user)
        if slug in FLAGSHIP_SLUGS and not force:
            raise HTTPException(400, "Cannot delete flagship industry without force=true")
        res = await db.brand_monitor_industries.delete_one({"slug": slug})
        if res.deleted_count == 0:
            raise HTTPException(404, "Industry not found")
        await db.brand_monitor_snapshots.delete_many({"industry_slug": slug})
        return {"ok": True, "slug": slug}

    @router.post("/industries/{slug}/refresh")
    async def refresh_one_industry(slug: str, current_user=Depends(get_current_user)):
        actor = _require_writer(current_user)
        return await refresh_industry(db, slug, source="manual", actor=actor)

    @router.post("/refresh-all")
    async def refresh_all_industries(
        background_tasks: BackgroundTasks,
        background: bool = False,
        current_user=Depends(get_current_user),
    ):
        actor = _require_writer(current_user)
        rows = await db.brand_monitor_industries.find(
            {"active": {"$ne": False}}, {"_id": 0, "slug": 1}
        ).sort("sort_order", 1).to_list(100)
        slugs = [r["slug"] for r in rows]

        if background:
            async def _bg():
                for sl in slugs:
                    try:
                        await refresh_industry(db, sl, source="manual-batch", actor=actor)
                        await asyncio.sleep(1.0)
                    except Exception as e:
                        log.warning("[BRAND-MONITOR] batch refresh failed %s: %s", sl, e)
            background_tasks.add_task(_bg)
            return {"ok": True, "queued": slugs}

        refreshed = []
        for sl in slugs:
            snap = await refresh_industry(db, sl, source="manual-batch", actor=actor)
            refreshed.append({"slug": sl, "snapshot_id": snap["id"], "leader": (snap.get("summary") or {}).get("leader")})
        return {"ok": True, "refreshed": refreshed}

    @router.post("/industries/{slug}/snapshots/ingest")
    async def ingest_external_snapshot(slug: str, body: SnapshotIngestBody, current_user=Depends(get_current_user)):
        actor = _require_writer(current_user)
        ind = await db.brand_monitor_industries.find_one({"slug": slug}, {"_id": 0})
        if not ind:
            raise HTTPException(404, "Industry not found")

        overrides = dict(ind.get("brand_overrides") or {})
        norm_brands: List[Dict[str, Any]] = []
        for b in body.brands:
            bc = copy.deepcopy(b)
            key = bc.get("key") or _slugify(bc.get("name", ""))
            bc["key"] = key
            bc.setdefault("name", key)
            bc.setdefault("short_name", bc["name"])
            bc.setdefault("color", "#2563EB")
            bc.setdefault("metrics", {})
            bc.setdefault("sentiment", {"score": 0.0, "index": 50.0, "positive": 0, "neutral": 0, "negative": 0, "crisis_hits": 0})
            bc.setdefault("scores", {"sentiment_index": 50.0, "reputation_safety": 80.0, "momentum_score": 50.0})
            bc.setdefault("dimensions", {
                "innovation": 50.0, "quality_trust": 50.0, "value_price": 50.0,
                "buzz_virality": 50.0, "experience": 50.0, "reputation_safety": 80.0,
            })
            bc.setdefault("associations", {"web": [], "youtube": [], "competitors": [], "concerns": []})
            bc.setdefault("headlines", [])
            bc.setdefault("wiki_daily", [])
            bc.setdefault("analyst_note", "")

            ov = overrides.get(key) or {}
            if ov.get("analyst_note") and not bc.get("analyst_note"):
                bc["analyst_note"] = ov["analyst_note"]
            if ov.get("score_adjustments"):
                bc["_score_adjustments"] = ov["score_adjustments"]
            norm_brands.append(bc)

        ranked, computed_summary = recompute_industry_summary(norm_brands)
        for b in ranked:
            b.pop("_score_adjustments", None)

        snap = {
            "id": str(uuid.uuid4()),
            "industry_slug": slug,
            "industry_name": ind.get("name") or slug,
            "collected_at": body.collected_at or _now_iso(),
            "source": body.source or "cli-push",
            "actor": body.actor or actor,
            "brands": ranked,
            "summary": computed_summary,
        }
        await db.brand_monitor_snapshots.insert_one(dict(snap))
        await db.brand_monitor_industries.update_one(
            {"slug": slug},
            {"$set": {
                "last_refreshed_at": snap["collected_at"],
                "latest_snapshot_id": snap["id"],
                "updated_at": _now_iso(),
            }},
        )
        await _trim_snapshots(db, slug, keep=90)
        snap.pop("_id", None)
        return snap

    @router.patch("/industries/{slug}/brands/{brand_key}")
    async def patch_brand_live(
        slug: str,
        brand_key: str,
        body: BrandPatchBody,
        current_user=Depends(get_current_user),
    ):
        actor = _require_writer(current_user)
        ind = await db.brand_monitor_industries.find_one({"slug": slug}, {"_id": 0})
        if not ind:
            raise HTTPException(404, "Industry not found")

        snap = None
        if ind.get("latest_snapshot_id"):
            snap = await db.brand_monitor_snapshots.find_one({"id": ind["latest_snapshot_id"]}, {"_id": 0})
        if not snap:
            snap = await db.brand_monitor_snapshots.find_one(
                {"industry_slug": slug}, {"_id": 0}, sort=[("collected_at", -1)]
            )
        if not snap:
            raise HTTPException(400, "No snapshot exists yet for this industry; refresh first")

        brands = list(snap.get("brands") or [])
        target = next((b for b in brands if b.get("key") == brand_key), None)
        if not target:
            raise HTTPException(404, f"Brand '{brand_key}' not in latest snapshot")

        if body.analyst_note is not None:
            target["analyst_note"] = body.analyst_note.strip()
        if body.extra_associations:
            web_list = list((target.get("associations") or {}).get("web") or [])
            for a in body.extra_associations:
                s = str(a).strip()
                if s and s not in web_list:
                    web_list.insert(0, s)
            target.setdefault("associations", {})["web"] = web_list[:15]
        if body.extra_competitors:
            comp_list = list((target.get("associations") or {}).get("competitors") or [])
            for c in body.extra_competitors:
                s = str(c).strip()
                if s and s not in comp_list:
                    comp_list.insert(0, s)
            target.setdefault("associations", {})["competitors"] = comp_list[:10]
        if body.extra_headlines:
            h_list = list(target.get("headlines") or [])
            for h in body.extra_headlines:
                if isinstance(h, dict) and h.get("title"):
                    h_list.insert(0, {
                        "title": str(h["title"]).strip(),
                        "source": str(h.get("source") or "Analyst Curated").strip(),
                        "published_at": h.get("published_at") or _now_iso(),
                        "link": h.get("link") or "",
                        "sentiment": h.get("sentiment") or "neutral",
                        "crisis": bool(h.get("crisis", False)),
                    })
            target["headlines"] = h_list[:18]
        if body.score_adjustments:
            target["_score_adjustments"] = body.score_adjustments

        if body.extra_associations or body.extra_competitors or body.extra_headlines or body.analyst_note is not None:
            brand_spec = next((x for x in (ind.get("brands") or []) if x.get("key") == brand_key), {"key": brand_key, "name": target.get("name", brand_key)})
            cur_ov = dict((ind.get("brand_overrides") or {}).get(brand_key) or {})
            if body.extra_associations:
                cur_ov["extra_associations"] = list(dict.fromkeys(list(body.extra_associations) + list(cur_ov.get("extra_associations") or [])))
            if body.extra_competitors:
                cur_ov["extra_competitors"] = list(dict.fromkeys(list(body.extra_competitors) + list(cur_ov.get("extra_competitors") or [])))
            assoc_data = target.get("associations") or {}
            suggest_shape = {
                "web_top": assoc_data.get("web") or [],
                "youtube_top": assoc_data.get("youtube") or [],
                "review_top": assoc_data.get("review") or [],
                "competitors_vs": assoc_data.get("competitors") or [],
                "concerns": assoc_data.get("concerns") or [],
            }
            target["brand_associations"] = extract_brand_associations(
                brand_spec, {"headlines": target.get("headlines") or []}, suggest_shape, override=cur_ov, industry_slug=slug
            )

        ranked, new_summary = recompute_industry_summary(brands)
        for b in ranked:
            b.pop("_score_adjustments", None)

        await db.brand_monitor_snapshots.update_one(
            {"id": snap["id"]},
            {"$set": {
                "brands": ranked,
                "summary": new_summary,
                "edited_at": _now_iso(),
                "edited_by": actor,
            }},
        )

        if body.persist:
            ov = dict((ind.get("brand_overrides") or {}).get(brand_key) or {})
            if body.analyst_note is not None:
                ov["analyst_note"] = body.analyst_note.strip()
            if body.score_adjustments is not None:
                ov["score_adjustments"] = body.score_adjustments
            if body.extra_associations:
                merged_a = list(dict.fromkeys(list(body.extra_associations) + list(ov.get("extra_associations") or [])))
                ov["extra_associations"] = merged_a[:10]
            if body.extra_competitors:
                merged_c = list(dict.fromkeys(list(body.extra_competitors) + list(ov.get("extra_competitors") or [])))
                ov["extra_competitors"] = merged_c[:8]
            if body.extra_headlines:
                ov["extra_headlines"] = (list(body.extra_headlines) + list(ov.get("extra_headlines") or []))[:10]
            await db.brand_monitor_industries.update_one(
                {"slug": slug},
                {"$set": {f"brand_overrides.{brand_key}": ov, "updated_at": _now_iso()}},
            )

        updated = await db.brand_monitor_snapshots.find_one({"id": snap["id"]}, {"_id": 0})
        return updated

    @router.get("/config")
    async def get_monitor_config():
        return await db.brand_monitor_config.find_one({"key": "global"}, {"_id": 0}) or {
            "key": "global",
            "auto_refresh_enabled": True,
            "interval_hours": 12,
        }

    @router.put("/config")
    async def update_monitor_config(body: MonitorConfigUpdate, current_user=Depends(get_current_user)):
        _require_writer(current_user)
        upd: Dict[str, Any] = {"key": "global", "updated_at": _now_iso()}
        if body.auto_refresh_enabled is not None:
            upd["auto_refresh_enabled"] = body.auto_refresh_enabled
        if body.interval_hours is not None:
            upd["interval_hours"] = body.interval_hours
        await db.brand_monitor_config.update_one({"key": "global"}, {"$set": upd}, upsert=True)
        return await db.brand_monitor_config.find_one({"key": "global"}, {"_id": 0})

    return router
