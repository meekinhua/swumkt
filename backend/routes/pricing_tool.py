"""Standalone Online Seller Pricing Tool ("ตั้งราคา น่าทำไหม") API & Seeder.

Provides:
  - Public read-only endpoints for approved pricing rules, per-platform fees,
    categories, formula rules, Brief §5 `rates.json`, and version history.
  - Zero-redeploy live admin endpoints (add/edit/delete platforms, categories,
    formula rules, publish new versions, rollback to prior versions, approve/reject
    rate-checker proposals in the review queue, resolve user rate reports).
  - Strictly privacy-preserving: NEVER receives or stores user product costs,
    selling prices, or profit margins (all calculation stays 100% client-side).
"""
from __future__ import annotations

import asyncio
import copy
import csv
import hashlib
import io
import json
import logging
import re
import ssl
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

log = logging.getLogger(__name__)
PRICING_SEED_FILE = Path(__file__).resolve().parent.parent / "data" / "pricing_seed.json"
BANGKOK_TZ = timezone(timedelta(hours=7))
_SCHEDULER_TASK: Optional[asyncio.Task] = None

DEFAULT_AUTO_UPDATE_STATE: Dict[str, Any] = {
    "enabled": True,
    "interval_days": 14,
    "auto_apply_safe_diffs": True,
    "max_auto_apply_delta_pp": 3.0,
    "last_checked_at": None,
    "last_updated_at": None,
    "next_check_at": None,
    "last_trigger": "seed",
    "last_status": "idle",
    "last_summary": "",
    "last_sources_ok": 0,
    "last_sources_total": 0,
    "last_auto_applied_count": 0,
    "last_queued_count": 0,
    "last_error": None,
}


def _now_bkk() -> datetime:
    return datetime.now(BANGKOK_TZ)


def _now_iso() -> str:
    return _now_bkk().isoformat()


def _today_str() -> str:
    return _now_bkk().strftime("%Y-%m-%d")


def _parse_iso_dt(raw: Optional[str]) -> Optional[datetime]:
    if not raw or not isinstance(raw, str):
        return None
    s = raw.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=BANGKOK_TZ)
        return dt
    except ValueError:
        return None


def _compute_next_check_iso(base_iso: Optional[str], interval_days: int) -> str:
    days = max(1, int(interval_days or 14))
    base_dt = _parse_iso_dt(base_iso) or _now_bkk()
    return (base_dt.astimezone(BANGKOK_TZ) + timedelta(days=days)).isoformat()


async def _get_active_config_db(db) -> Dict[str, Any]:
    doc = await db.pricing_published_configs.find_one({"key": "active"}, {"_id": 0})
    if not doc:
        await seed_pricing_config(db)
        doc = await db.pricing_published_configs.find_one({"key": "active"}, {"_id": 0})
    return _strip_id(doc) or copy.deepcopy(_load_seed_json())


async def _save_and_version_config_db(db, new_cfg: Dict[str, Any], actor: str, notes: str) -> Dict[str, Any]:
    vers = await db.pricing_versions.find({}, {"_id": 0, "version": 1}).to_list(500)
    next_ver = _next_version_str([v.get("version", "") for v in vers])
    now_iso = _now_iso()
    clean = {
        "version": next_ver,
        "published_at": now_iso,
        "approved_by": actor or "owner",
        "notes": notes or f"อัปเดตเรต/สูตรโดย {actor or 'owner'}",
        "categories": list(new_cfg.get("categories") or []),
        "formula_rules": dict(new_cfg.get("formula_rules") or {}),
        "platforms": list(new_cfg.get("platforms") or []),
        "sources": list(new_cfg.get("sources") or []),
    }
    await db.pricing_published_configs.update_one(
        {"key": "active"},
        {"$set": {**clean, "key": "active"}},
        upsert=True,
    )
    await db.pricing_versions.insert_one({**copy.deepcopy(clean), "created_at": now_iso})
    return clean


async def get_auto_update_state(db, active_cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    cfg = active_cfg if active_cfg is not None else await _get_active_config_db(db)
    raw = await db.pricing_auto_update_state.find_one({"key": "global"}, {"_id": 0}) or {}
    merged = {**DEFAULT_AUTO_UPDATE_STATE, **{k: v for k, v in raw.items() if k != "key"}}
    interval_days = max(1, int(merged.get("interval_days") or 14))
    merged["interval_days"] = interval_days
    fallback_ts = cfg.get("published_at") or _now_iso()
    merged["has_live_check"] = bool(raw.get("last_checked_at"))
    merged["last_checked_at"] = merged.get("last_checked_at") or fallback_ts
    merged["last_updated_at"] = merged.get("last_updated_at") or fallback_ts
    merged["next_check_at"] = merged.get("next_check_at") or _compute_next_check_iso(merged["last_checked_at"], interval_days)
    return merged


def _load_seed_json() -> Dict[str, Any]:
    if not PRICING_SEED_FILE.exists():
        return {
            "version": "2026-12-17.1",
            "published_at": _now_iso(),
            "approved_by": "owner",
            "notes": "Empty fallback seed",
            "categories": [],
            "formula_rules": {},
            "platforms": [],
            "sources": [],
        }
    return json.loads(PRICING_SEED_FILE.read_text(encoding="utf-8"))


def _is_admin_or_key(user: Any) -> bool:
    role = getattr(user, "role", None)
    val = getattr(role, "value", role)
    return str(val).lower() == "admin"


def _strip_id(doc: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not doc:
        return {}
    out = dict(doc)
    out.pop("_id", None)
    out.pop("key", None)
    return out


async def seed_pricing_config(db) -> Dict[str, Any]:
    """Idempotently seed active pricing configuration and baseline version into MongoDB."""
    existing = await db.pricing_published_configs.find_one({"key": "active"}, {"_id": 0})
    if existing:
        ver_exists = await db.pricing_versions.find_one({"version": existing.get("version")}, {"_id": 0, "version": 1})
        if not ver_exists and existing.get("version"):
            await db.pricing_versions.insert_one({
                **_strip_id(existing),
                "created_at": existing.get("published_at") or _now_iso(),
            })
        return {"seeded": False, "version": existing.get("version")}

    seed = _load_seed_json()
    doc = {**copy.deepcopy(seed), "key": "active"}
    await db.pricing_published_configs.insert_one(dict(doc))
    await db.pricing_versions.insert_one({
        **copy.deepcopy(seed),
        "created_at": seed.get("published_at") or _now_iso(),
    })
    return {"seeded": True, "version": seed.get("version")}


def _next_version_str(existing_versions: List[str], as_of: Optional[datetime] = None) -> str:
    prefix = (as_of or _now_bkk()).strftime("%Y-%m-%d")
    max_seq = 0
    for v in existing_versions:
        if isinstance(v, str) and v.startswith(prefix + "."):
            try:
                max_seq = max(max_seq, int(v.split(".")[-1]))
            except ValueError:
                pass
    return f"{prefix}.{max_seq + 1}"


def flatten_rates_brief_format(config: Dict[str, Any]) -> Dict[str, Any]:
    """Project internal per-platform config into Brief §5 exact flat `rates[]` JSON schema."""
    cat_map = {c["id"]: c.get("label", c["id"]) for c in (config.get("categories") or []) if c.get("id")}
    rates: List[Dict[str, Any]] = []

    for pl in sorted(config.get("platforms") or [], key=lambda x: x.get("sort_order", 999)):
        if pl.get("enabled") is False:
            continue
        pid = pl.get("id", "")
        conf = pl.get("confidence", "official")
        eff = pl.get("effective_from")
        last_chk = pl.get("last_checked")
        appr = pl.get("approved_by") or config.get("approved_by") or "owner"
        src_url = pl.get("source_url") or ""
        src_quote = pl.get("source_quote") or ""
        src_names = (pl.get("commission") or {}).get("source_names") or {}

        if pl.get("formula_type") in ("delivery_gp_vat", "retail_gp_entry"):
            rates.append({
                "id": f"{pid}.default.gp",
                "channel": pid,
                "seller_type": "all",
                "category": "all",
                "category_source_name": pl.get("name"),
                "fee": "gp",
                "kind": "percent",
                "value": pl.get("gp_pct_default", 0),
                "vat_included": pl.get("formula_type") != "delivery_gp_vat",
                "base": "menu_price" if pl.get("formula_type") == "delivery_gp_vat" else "price_after_seller_discount",
                "cap_baht": None,
                "optional": False,
                "effective_from": eff,
                "effective_to": None,
                "conditions": pl.get("notes") or None,
                "confidence": conf,
                "source_url": src_url,
                "source_quote": src_quote,
                "last_checked": last_chk,
                "approved_by": appr,
            })
            if pl.get("entry_fee_baht_default"):
                rates.append({
                    "id": f"{pid}.default.entry_fee",
                    "channel": pid,
                    "seller_type": "all",
                    "category": "all",
                    "category_source_name": pl.get("name"),
                    "fee": "entry_fee",
                    "kind": "one_time_baht",
                    "value": pl.get("entry_fee_baht_default"),
                    "vat_included": True,
                    "base": "price_after_seller_discount",
                    "cap_baht": None,
                    "optional": False,
                    "effective_from": eff,
                    "effective_to": None,
                    "conditions": pl.get("entry_fee_range_label") or None,
                    "confidence": "estimate",
                    "source_url": src_url,
                    "source_quote": src_quote,
                    "last_checked": last_chk,
                    "approved_by": appr,
                })
            continue

        comm = pl.get("commission") or {}
        for stype in ("nonmall", "mall"):
            if stype == "mall" and not pl.get("supports_mall"):
                continue
            cmap = comm.get(stype) or {}
            for cid, val in cmap.items():
                rates.append({
                    "id": f"{pid}.{stype}.{cid}.commission",
                    "channel": pid,
                    "seller_type": stype,
                    "category": cid,
                    "category_source_name": src_names.get(cid) or cat_map.get(cid, cid),
                    "fee": "commission",
                    "kind": "percent",
                    "value": val,
                    "vat_included": True,
                    "base": "price_after_seller_discount",
                    "cap_baht": None,
                    "optional": False,
                    "effective_from": eff,
                    "effective_to": None,
                    "conditions": None,
                    "confidence": conf,
                    "source_url": src_url,
                    "source_quote": src_quote,
                    "last_checked": last_chk,
                    "approved_by": appr,
                })

        for comp in pl.get("fee_components") or []:
            cid_comp = comp.get("id", "fee")
            rates.append({
                "id": f"{pid}.all.{cid_comp}",
                "channel": pid,
                "seller_type": "all",
                "category": "general",
                "category_source_name": comp.get("label") or cid_comp,
                "fee": cid_comp,
                "kind": comp.get("kind", "percent"),
                "value": comp.get("value", 0),
                "vat_included": comp.get("vat_included", True),
                "base": comp.get("base", "price_after_seller_discount"),
                "cap_baht": comp.get("cap_baht"),
                "optional": bool(comp.get("optional", False)),
                "effective_from": comp.get("effective_from") or eff,
                "effective_to": comp.get("effective_to"),
                "conditions": json.dumps(comp.get("category_overrides"), ensure_ascii=False) if comp.get("category_overrides") else None,
                "confidence": conf,
                "source_url": comp.get("source_url") or src_url,
                "source_quote": comp.get("source_quote") or src_quote,
                "last_checked": last_chk,
                "approved_by": appr,
            })

        for addon in pl.get("addons") or []:
            aid = addon.get("id", "addon")
            for idx, opt in enumerate(addon.get("options") or []):
                if float(opt.get("value") or 0) <= 0:
                    continue
                rates.append({
                    "id": f"{pid}.addon.{aid}.{idx}",
                    "channel": pid,
                    "seller_type": "all",
                    "category": "all",
                    "category_source_name": opt.get("label") or addon.get("label"),
                    "fee": aid,
                    "kind": "percent" if addon.get("type") != "custom_baht" else "per_order_baht",
                    "value": opt.get("value"),
                    "vat_included": addon.get("vat_included", True),
                    "base": addon.get("base", "price_after_seller_discount"),
                    "cap_baht": None,
                    "optional": True,
                    "effective_from": eff,
                    "effective_to": None,
                    "conditions": addon.get("label"),
                    "confidence": conf,
                    "source_url": src_url,
                    "source_quote": opt.get("label"),
                    "last_checked": last_chk,
                    "approved_by": appr,
                })

    return {
        "version": config.get("version"),
        "published_at": config.get("published_at"),
        "approved_by": config.get("approved_by", "owner"),
        "rates": rates,
    }


def _fetch_url_text_sync(url: str, timeout: int = 8) -> Dict[str, Any]:
    """Politely fetch a public URL once with User-Agent; never bypasses anti-bot/CAPTCHA."""
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "SWUMKT-PricingRateChecker/1.0 (+https://swumkt.org/pricing)",
            "Accept": "text/html,text/csv,application/json,*/*;q=0.8",
        },
    )
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, context=ctx, timeout=timeout) as resp:
            raw = resp.read()
            text = raw.decode("utf-8", errors="replace")
            return {
                "ok": True,
                "status": int(getattr(resp, "status", 200) or 200),
                "sha256": hashlib.sha256(raw).hexdigest(),
                "text": text,
                "bytes": len(raw),
            }
    except urllib.error.HTTPError as he:
        return {"ok": False, "status": int(he.code), "error": f"HTTP {he.code}"}
    except Exception as exc:
        return {"ok": False, "status": None, "error": str(exc)[:180]}


def _norm_channel_slug(raw: str) -> Optional[str]:
    s = (raw or "").strip().lower()
    if "tiktok" in s:
        return "tiktok_shop"
    if "shopee" in s and "food" not in s:
        return "shopee"
    if "lazada" in s:
        return "lazada"
    return None


def _norm_cat_id(raw: str) -> Optional[str]:
    s = (raw or "").strip().lower()
    if any(k in s for k in ("ทั่วไป", "ของใช้", "general", "home", "lifestyle")):
        return "general"
    if any(k in s for k in ("แฟชั่น", "เสื้อผ้า", "fashion", "apparel")):
        return "fashion"
    if any(k in s for k in ("มือถือ", "แท็บเล็ต", "mobile", "phone")):
        return "mobile"
    if any(k in s for k in ("เครื่องใช้ไฟฟ้า", "electronics")):
        return "electronics"
    if any(k in s for k in ("คอม", "computer", "laptop")):
        return "computer"
    if any(k in s for k in ("ทอง", "gold")):
        return "gold"
    return None


def _extract_khummai_diffs(csv_text: str, config: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Compare KhumMai CC BY 4.0 CSV against active marketplace commissions (flag diff > 0.1pp)."""
    diffs: List[Dict[str, Any]] = []
    pl_map = {p["id"]: p for p in (config.get("platforms") or []) if p.get("id")}
    reader = csv.DictReader(io.StringIO(csv_text))
    seen_pairs = set()

    for row in reader:
        lower_row = {str(k).strip().lower(): str(v or "").strip() for k, v in row.items() if k}
        ch_raw = lower_row.get("platform") or lower_row.get("channel") or lower_row.get("marketplace") or ""
        cat_raw = lower_row.get("category") or lower_row.get("category_th") or lower_row.get("category_en") or ""
        fee_raw = lower_row.get("fee_type") or lower_row.get("fee") or lower_row.get("type") or "commission"
        val_raw = (
            lower_row.get("rate")
            or lower_row.get("value")
            or lower_row.get("commission")
            or lower_row.get("rate_pct")
            or lower_row.get("fee_pct")
            or ""
        )
        pid = _norm_channel_slug(ch_raw)
        cid = _norm_cat_id(cat_raw)
        if not pid or not cid or pid not in pl_map:
            continue
        if "commission" not in fee_raw.lower() and "คอม" not in fee_raw:
            continue
        m = re.search(r"([0-9]+(?:\.[0-9]+)?)", val_raw)
        if not m:
            continue
        ext_val = float(m.group(1))
        if ext_val <= 0 or ext_val > 50:
            continue
        key = (pid, cid)
        if key in seen_pairs:
            continue
        seen_pairs.add(key)

        our_val = float((((pl_map[pid].get("commission") or {}).get("nonmall") or {}).get(cid)) or 0)
        delta = round(ext_val - our_val, 2)
        if abs(delta) > 0.1:
            flags = ["khummai_diff_gt_0.1"]
            if abs(delta) > 3.0:
                flags.append("delta_gt_3pp")
            diffs.append({
                "platform_id": pid,
                "seller_type": "nonmall",
                "category_id": cid,
                "field": "commission",
                "old_value": our_val,
                "proposed_value": ext_val,
                "delta_pp": delta,
                "flags": flags,
                "source_quote": f"KhumMai CSV ({ch_raw} / {cat_raw}): {val_raw}",
            })
    return diffs[:25]


# ---------------------------------------------------------------------------
# Request Models
# ---------------------------------------------------------------------------

class CategoryItem(BaseModel):
    id: str = Field(min_length=1, max_length=40, pattern=r"^[a-z0-9_]+$")
    label: str = Field(min_length=1, max_length=120)
    short_label: Optional[str] = Field(default=None, max_length=60)


class FeeComponentBody(BaseModel):
    id: str = Field(min_length=1, max_length=60)
    label: str = Field(min_length=1, max_length=140)
    kind: str = Field(default="percent", pattern=r"^(percent|per_order_baht|one_time_baht)$")
    base: str = Field(default="price_after_seller_discount", max_length=60)
    value: float = Field(default=0)
    category_overrides: Optional[Dict[str, float]] = None
    cap_baht: Optional[float] = None
    optional: bool = False
    vat_included: bool = True
    effective_from: Optional[str] = None
    effective_to: Optional[str] = None
    source_url: Optional[str] = None
    source_quote: Optional[str] = None


class AddonOptionBody(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    value: float = 0


class AddonBody(BaseModel):
    id: str = Field(min_length=1, max_length=60)
    label: str = Field(min_length=1, max_length=140)
    type: str = Field(default="select", pattern=r"^(select|custom_percent|custom_baht)$")
    default_value: float = 0
    options: List[AddonOptionBody] = Field(default_factory=list)
    base: str = "price_after_seller_discount"
    cap_baht: Optional[float] = None
    vat_included: bool = True


class PlatformBody(BaseModel):
    id: str = Field(min_length=1, max_length=60, pattern=r"^[a-z0-9_-]+$")
    name: str = Field(min_length=1, max_length=120)
    short_name: Optional[str] = Field(default=None, max_length=60)
    group: str = Field(default="marketplace", pattern=r"^(marketplace|own|delivery|retail)$")
    retail_subtype: Optional[str] = Field(default="", max_length=40)
    formula_type: str = Field(default="marketplace", pattern=r"^(marketplace|delivery_gp_vat|retail_gp_entry)$")
    enabled: bool = True
    sort_order: int = 50
    confidence: str = Field(default="official", pattern=r"^(official|press|estimate)$")
    confidence_label: Optional[str] = Field(default=None, max_length=40)
    supports_mall: bool = False
    supports_shipping_base: bool = False
    gp_pct_default: Optional[float] = None
    gp_range_label: Optional[str] = None
    entry_fee_baht_default: Optional[float] = None
    entry_fee_range_label: Optional[str] = None
    effective_from: Optional[str] = None
    last_checked: Optional[str] = None
    approved_by: Optional[str] = None
    source_url: Optional[str] = ""
    source_quote: Optional[str] = ""
    notes: Optional[str] = ""
    logo_url: Optional[str] = ""
    brand_color: Optional[str] = ""
    commission: Dict[str, Any] = Field(default_factory=lambda: {"nonmall": {}, "mall": {}})
    fee_components: List[FeeComponentBody] = Field(default_factory=list)
    addons: List[AddonBody] = Field(default_factory=list)
    scheduled_rates: List[Dict[str, Any]] = Field(default_factory=list)


class FormulaRulesBody(BaseModel):
    vat_rate: Optional[float] = Field(default=None, ge=0, le=0.5)
    default_ad_pct: Optional[float] = Field(default=None, ge=0, le=90)
    default_margin_pct: Optional[float] = Field(default=None, ge=0, le=90)
    default_rounding: Optional[str] = Field(default=None, pattern=r"^(none|ceil_baht|nine)$")
    rounding_nine_digit: Optional[int] = Field(default=None, ge=0, le=9)
    vat_fee_deductible: Optional[bool] = None
    vat_ad_deductible: Optional[bool] = None
    denominator_error_msg: Optional[str] = Field(default=None, max_length=300)
    disclaimer_text: Optional[str] = Field(default=None, max_length=300)
    vat_disclaimer_text: Optional[str] = Field(default=None, max_length=300)
    moc_promo: Optional[Dict[str, Any]] = None
    tiktok_micro: Optional[Dict[str, Any]] = None
    shopee_micro: Optional[Dict[str, Any]] = None


class CategoriesUpdateBody(BaseModel):
    categories: List[CategoryItem]


class PublishConfigBody(BaseModel):
    categories: Optional[List[Dict[str, Any]]] = None
    formula_rules: Optional[Dict[str, Any]] = None
    platforms: Optional[List[Dict[str, Any]]] = None
    sources: Optional[List[Dict[str, Any]]] = None
    notes: Optional[str] = Field(default="", max_length=400)


class QueueProposalBody(BaseModel):
    source_id: Optional[str] = "manual"
    source_url: Optional[str] = ""
    platform_id: str = Field(min_length=1, max_length=60)
    seller_type: str = "nonmall"
    category_id: str = "general"
    field: str = "commission"  # commission | component:<id> | gp_pct_default
    old_value: Optional[float] = None
    proposed_value: float
    source_quote: Optional[str] = ""
    flags: List[str] = Field(default_factory=list)


class QueueApproveBody(BaseModel):
    approved_value: Optional[float] = None
    note: Optional[str] = Field(default="", max_length=300)


class QueueRejectBody(BaseModel):
    reason: Optional[str] = Field(default="", max_length=300)


class RateReportBody(BaseModel):
    channel: str = Field(min_length=1, max_length=80)
    category: Optional[str] = Field(default="", max_length=80)
    message: str = Field(min_length=3, max_length=1000)
    source_url: Optional[str] = Field(default="", max_length=300)


class ReportPatchBody(BaseModel):
    status: str = Field(pattern=r"^(open|resolved|dismissed)$")
    admin_note: Optional[str] = Field(default="", max_length=400)


class CheckSourcesBody(BaseModel):
    auto_apply: Optional[bool] = None


class AutoUpdateConfigBody(BaseModel):
    enabled: Optional[bool] = None
    interval_days: Optional[int] = Field(default=None, ge=1, le=90)
    auto_apply_safe_diffs: Optional[bool] = None
    max_auto_apply_delta_pp: Optional[float] = Field(default=None, ge=0.1, le=15.0)


class AnalyticsPingBody(BaseModel):
    visitor_id: str = Field(min_length=4, max_length=80)
    session_id: str = Field(min_length=4, max_length=80)
    is_initial_visit: bool = False
    tab: Optional[str] = Field(default="sell", max_length=32)


async def _get_pricing_analytics_summary(db) -> Dict[str, Any]:
    now_ts = time.time()
    cutoff_ts = now_ts - 90.0
    today = _today_str()

    online_now = await db.pricing_presence.count_documents({"last_seen_ts": {"$gte": cutoff_ts}})
    today_doc = await db.pricing_daily_stats.find_one({"date": today}, {"_id": 0}) or {}
    totals_doc = await db.pricing_stats_totals.find_one({"key": "global"}, {"_id": 0}) or {}
    recent_days = await db.pricing_daily_stats.find(
        {}, {"_id": 0, "date": 1, "pageviews": 1, "unique_visitors": 1}
    ).sort("date", -1).limit(7).to_list(7)

    return {
        "online_now": int(online_now),
        "today_views": int(today_doc.get("pageviews") or 0),
        "today_unique": int(today_doc.get("unique_visitors") or 0),
        "total_views": int(totals_doc.get("total_pageviews") or 0),
        "total_unique": int(totals_doc.get("total_unique_visitors") or 0),
        "date": today,
        "last_7_days": recent_days,
    }


async def run_pricing_source_check(
    db,
    trigger: str = "manual",
    actor: str = "owner",
    auto_apply: Optional[bool] = None,
    fetcher=None,
) -> Dict[str, Any]:
    """Politely check configured public sources; safely auto-apply minor diffs (with versioning) or queue anomalies."""
    cfg = await _get_active_config_db(db)
    raw_state = await db.pricing_auto_update_state.find_one({"key": "global"}, {"_id": 0}) or {}
    state = {**DEFAULT_AUTO_UPDATE_STATE, **{k: v for k, v in raw_state.items() if k != "key"}}
    interval_days = max(1, int(state.get("interval_days") or 14))
    should_auto_apply = bool(state.get("auto_apply_safe_diffs", True)) if auto_apply is None else bool(auto_apply)
    max_delta = float(state.get("max_auto_apply_delta_pp") or 3.0)

    sources = cfg.get("sources") or []
    now_iso = _now_iso()
    today = _today_str()
    snapshots_out: List[Dict[str, Any]] = []
    created_proposals = 0
    auto_applied_count = 0
    flags_summary: List[str] = []
    sources_ok = 0
    sources_total = 0

    for pl in cfg.get("platforms") or []:
        lc = pl.get("last_checked") or ""
        if lc:
            try:
                dt = datetime.strptime(lc[:10], "%Y-%m-%d").date()
                if (_now_bkk().date() - dt).days > 30:
                    flags_summary.append(f"stale_gt_30d:{pl['id']}")
            except ValueError:
                pass

    pl_map = {p.get("id"): p for p in (cfg.get("platforms") or []) if p.get("id")}

    for idx, src in enumerate(sources):
        if idx > 0 and src.get("mode") != "playwright":
            await asyncio.sleep(0.4)
        sid = src.get("id") or f"src_{idx}"
        mode = src.get("mode", "html")
        url = src.get("url") or ""

        if mode == "playwright" or not url:
            snapshots_out.append({
                "source_id": sid,
                "label": src.get("label", sid),
                "mode": mode,
                "status": "requires_playwright",
                "checked_at": now_iso,
                "note": "ต้องเปิดด้วยเบราว์เซอร์จริงผ่านสคริปต์ pricing_rate_checker.py --playwright",
            })
            continue

        sources_total += 1
        if fetcher is not None:
            res = await asyncio.to_thread(fetcher, url, 8)
        else:
            res = await asyncio.to_thread(_fetch_url_text_sync, url, 8)

        prev_snap = await db.pricing_source_snapshots.find_one({"source_id": sid}, {"_id": 0})
        if not res.get("ok"):
            fail_streak = int((prev_snap or {}).get("fail_streak") or 0) + 1
            snap_doc = {
                "source_id": sid,
                "label": src.get("label", sid),
                "url": url,
                "status": "error",
                "http_status": res.get("status"),
                "error": res.get("error"),
                "fail_streak": fail_streak,
                "sha256": (prev_snap or {}).get("sha256"),
                "checked_at": now_iso,
            }
            await db.pricing_source_snapshots.update_one({"source_id": sid}, {"$set": snap_doc}, upsert=True)
            snapshots_out.append(snap_doc)
            if fail_streak >= 2:
                flags_summary.append(f"fetch_failed_2d:{sid}")
            continue

        sources_ok += 1
        changed = bool(prev_snap and prev_snap.get("sha256") and prev_snap.get("sha256") != res["sha256"])
        snap_doc = {
            "source_id": sid,
            "label": src.get("label", sid),
            "url": url,
            "status": "ok",
            "http_status": res.get("status"),
            "sha256": res["sha256"],
            "bytes": res["bytes"],
            "changed_from_prev": changed,
            "fail_streak": 0,
            "checked_at": now_iso,
            "checked_date": today,
        }
        await db.pricing_source_snapshots.update_one({"source_id": sid}, {"$set": snap_doc}, upsert=True)
        snapshots_out.append(snap_doc)

        if changed:
            flags_summary.append(f"content_changed:{sid}")

        if mode == "csv" and "text" in res:
            diffs = _extract_khummai_diffs(res["text"], cfg)
            for df in diffs:
                pid = df["platform_id"]
                stype = df.get("seller_type") or "nonmall"
                cid = df.get("category_id") or "general"
                proposed_val = float(df["proposed_value"])
                abs_delta = abs(float(df.get("delta_pp") or 0))
                if should_auto_apply and abs_delta <= max_delta and pid in pl_map:
                    pl_target = pl_map[pid]
                    pl_target.setdefault("commission", {}).setdefault(stype, {})[cid] = proposed_val
                    pl_target["last_checked"] = today
                    pl_target["approved_by"] = actor
                    auto_applied_count += 1
                    continue

                existing_pending = await db.pricing_review_queue.find_one({
                    "source_id": sid,
                    "platform_id": pid,
                    "category_id": cid,
                    "proposed_value": proposed_val,
                    "status": "pending",
                })
                if not existing_pending:
                    await db.pricing_review_queue.insert_one({
                        "id": str(uuid.uuid4()),
                        "source_id": sid,
                        "source_url": url,
                        **df,
                        "status": "pending",
                        "created_at": now_iso,
                    })
                    created_proposals += 1

    saved_cfg = None
    if auto_applied_count > 0:
        saved_cfg = await _save_and_version_config_db(
            db,
            cfg,
            actor,
            f"อัปเดตเรตอัตโนมัติ ({trigger}): ปรับ {auto_applied_count} รายการจากแหล่งข้อมูล",
        )

    last_status = "updated" if auto_applied_count > 0 else ("error" if sources_total > 0 and sources_ok == 0 else "ok")
    last_updated_at = (
        saved_cfg["published_at"]
        if saved_cfg
        else (state.get("last_updated_at") or cfg.get("published_at") or now_iso)
    )
    next_check_at = _compute_next_check_iso(now_iso, interval_days)
    last_summary = (
        f"เช็กแหล่งข้อมูล {sources_ok}/{sources_total} สำเร็จ · ปรับเรตอัตโนมัติ {auto_applied_count} รายการ · ส่งเข้าคิวตรวจ {created_proposals} รายการ"
    )
    new_state_doc = {
        "key": "global",
        "enabled": bool(state.get("enabled", True)),
        "interval_days": interval_days,
        "auto_apply_safe_diffs": bool(state.get("auto_apply_safe_diffs", True)),
        "max_auto_apply_delta_pp": max_delta,
        "last_checked_at": now_iso,
        "last_updated_at": last_updated_at,
        "next_check_at": next_check_at,
        "last_trigger": trigger,
        "last_status": last_status,
        "last_summary": last_summary,
        "last_sources_ok": sources_ok,
        "last_sources_total": sources_total,
        "last_auto_applied_count": auto_applied_count,
        "last_queued_count": created_proposals,
        "last_error": None if last_status != "error" else "ไม่สามารถดึงข้อมูลจากแหล่งอ้างอิงได้",
    }
    await db.pricing_auto_update_state.update_one({"key": "global"}, {"$set": new_state_doc}, upsert=True)
    clean_state = {k: v for k, v in new_state_doc.items() if k != "key"}
    clean_state["has_live_check"] = True

    return {
        "ok": True,
        "checked_at": now_iso,
        "snapshots": snapshots_out,
        "auto_applied_count": auto_applied_count,
        "created_proposals": created_proposals,
        "flags": flags_summary,
        "config": saved_cfg,
        "auto_update": clean_state,
    }


async def run_due_pricing_auto_update(db, fetcher=None) -> Dict[str, Any]:
    raw_state = await db.pricing_auto_update_state.find_one({"key": "global"}, {"_id": 0}) or {}
    if not raw_state.get("enabled", True):
        return {"ran": False, "reason": "disabled"}

    interval_days = max(1, int(raw_state.get("interval_days") or 14))
    last_dt = _parse_iso_dt(raw_state.get("last_checked_at"))
    now = _now_bkk()
    if last_dt is not None and now < (last_dt + timedelta(days=interval_days)):
        return {
            "ran": False,
            "reason": "not_due",
            "next_check_at": raw_state.get("next_check_at") or _compute_next_check_iso(raw_state.get("last_checked_at"), interval_days),
        }

    res = await run_pricing_source_check(
        db,
        trigger="auto_biweekly",
        actor=f"auto-scheduler-{interval_days}d",
        auto_apply=None,
        fetcher=fetcher,
    )
    return {"ran": True, **res}


def start_pricing_auto_update_scheduler(db) -> None:
    global _SCHEDULER_TASK
    if _SCHEDULER_TASK and not _SCHEDULER_TASK.done():
        return

    async def _loop():
        await asyncio.sleep(20.0)
        while True:
            try:
                res = await run_due_pricing_auto_update(db)
                if res.get("ran"):
                    log.info("[PRICING] Biweekly auto-check ran: %s", (res.get("auto_update") or {}).get("last_summary"))
            except asyncio.CancelledError:
                raise
            except Exception as e:
                log.warning("[PRICING] auto-update scheduler error: %s", e)
            await asyncio.sleep(21600.0)  # check every 6 hours if 14-day window elapsed

    try:
        _SCHEDULER_TASK = asyncio.create_task(_loop(), name="pricing_auto_update_scheduler")
        log.info("[PRICING] biweekly (14-day) auto-update scheduler started")
    except Exception as e:
        log.warning("[PRICING] unable to start auto-update scheduler: %s", e)


def stop_pricing_auto_update_scheduler() -> None:
    global _SCHEDULER_TASK
    if _SCHEDULER_TASK and not _SCHEDULER_TASK.done():
        _SCHEDULER_TASK.cancel()
    _SCHEDULER_TASK = None


# ---------------------------------------------------------------------------
# Router Factory
# ---------------------------------------------------------------------------

def get_pricing_tool_routes(db, get_current_user, get_current_user_optional) -> APIRouter:
    router = APIRouter(prefix="/pricing", tags=["pricing-tool"])

    def _require_admin(user: Any) -> str:
        if not _is_admin_or_key(user):
            raise HTTPException(403, "Admin or cms.settings.write API key required")
        return str(getattr(user, "email", None) or getattr(user, "name", None) or "owner")

    async def _get_active_config() -> Dict[str, Any]:
        return await _get_active_config_db(db)

    async def _save_and_version_config(new_cfg: Dict[str, Any], actor: str, notes: str) -> Dict[str, Any]:
        return await _save_and_version_config_db(db, new_cfg, actor, notes)

    # ---- Public Endpoints (Read-Only Config + Privacy-Safe Reports) ----

    @router.get("/config")
    async def get_pricing_config():
        cfg = await _get_active_config()
        auto_state = await get_auto_update_state(db, cfg)
        return {**cfg, "auto_update": auto_state}

    @router.get("/rates.json")
    async def get_pricing_rates_json():
        cfg = await _get_active_config()
        return flatten_rates_brief_format(cfg)

    @router.get("/versions")
    async def list_pricing_versions(limit: int = Query(default=25, ge=1, le=100)):
        rows = await db.pricing_versions.find(
            {},
            {"_id": 0, "version": 1, "published_at": 1, "approved_by": 1, "notes": 1},
        ).sort("published_at", -1).limit(limit).to_list(limit)
        return {"items": rows, "total": len(rows)}

    @router.post("/reports")
    async def submit_rate_report(body: RateReportBody):
        doc = {
            "id": str(uuid.uuid4()),
            "channel": body.channel.strip(),
            "category": (body.category or "").strip(),
            "message": body.message.strip(),
            "source_url": (body.source_url or "").strip(),
            "status": "open",
            "admin_note": "",
            "created_at": _now_iso(),
        }
        await db.pricing_reports.insert_one(dict(doc))
        doc.pop("_id", None)
        return {
            "ok": True,
            "id": doc["id"],
            "message": "รับแจ้งข้อมูลเรตเรียบร้อย ขอบคุณที่ช่วยกันตรวจสอบครับ",
        }

    @router.post("/analytics/ping")
    async def ping_pricing_analytics(body: AnalyticsPingBody):
        """Privacy-preserving pageview & live online presence heartbeat (no IP, no user pricing data)."""
        now_ts = time.time()
        today = _today_str()
        vid_hash = hashlib.sha256(body.visitor_id.strip().encode("utf-8")).hexdigest()[:24]
        sid_hash = hashlib.sha256(body.session_id.strip().encode("utf-8")).hexdigest()[:24]

        await db.pricing_presence.update_one(
            {"session_id": sid_hash},
            {
                "$set": {
                    "session_id": sid_hash,
                    "visitor_id": vid_hash,
                    "tab": (body.tab or "sell")[:32],
                    "last_seen_ts": now_ts,
                    "last_seen_at": _now_iso(),
                }
            },
            upsert=True,
        )
        # Opportunistically prune stale presence rows (> 15 min inactive)
        await db.pricing_presence.delete_many({"last_seen_ts": {"$lt": now_ts - 900.0}})

        if body.is_initial_visit:
            await db.pricing_daily_stats.update_one(
                {"date": today},
                {"$inc": {"pageviews": 1}, "$set": {"updated_at": _now_iso()}},
                upsert=True,
            )
            await db.pricing_stats_totals.update_one(
                {"key": "global"},
                {"$inc": {"total_pageviews": 1}, "$set": {"updated_at": _now_iso()}},
                upsert=True,
            )
            daily_vis = await db.pricing_daily_visitors.update_one(
                {"date": today, "visitor_id": vid_hash},
                {"$setOnInsert": {"date": today, "visitor_id": vid_hash, "first_seen_at": _now_iso()}},
                upsert=True,
            )
            if daily_vis.upserted_id is not None:
                await db.pricing_daily_stats.update_one(
                    {"date": today},
                    {"$inc": {"unique_visitors": 1}},
                    upsert=True,
                )
            all_vis = await db.pricing_all_visitors.update_one(
                {"visitor_id": vid_hash},
                {"$setOnInsert": {"visitor_id": vid_hash, "first_seen_at": _now_iso()}},
                upsert=True,
            )
            if all_vis.upserted_id is not None:
                await db.pricing_stats_totals.update_one(
                    {"key": "global"},
                    {"$inc": {"total_unique_visitors": 1}},
                    upsert=True,
                )

        return await _get_pricing_analytics_summary(db)

    @router.get("/analytics/stats")
    async def get_pricing_analytics_stats():
        """Public summary of /pricing live online count, today's views, and total views."""
        return await _get_pricing_analytics_summary(db)

    # ---- Admin Endpoints (Zero-Redeploy Platform / Rate / Formula Management) ----

    @router.get("/admin/state")
    async def get_admin_state(current_user=Depends(get_current_user)):
        _require_admin(current_user)
        cfg = await _get_active_config()
        queue = await db.pricing_review_queue.find({}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
        versions = await db.pricing_versions.find(
            {},
            {"_id": 0, "version": 1, "published_at": 1, "approved_by": 1, "notes": 1},
        ).sort("published_at", -1).limit(50).to_list(50)
        reports = await db.pricing_reports.find({}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
        snapshots = await db.pricing_source_snapshots.find({}, {"_id": 0, "text": 0}).sort("checked_at", -1).limit(30).to_list(30)
        auto_state = await get_auto_update_state(db, cfg)
        return {
            "config": cfg,
            "queue": queue,
            "versions": versions,
            "reports": reports,
            "snapshots": snapshots,
            "auto_update": auto_state,
        }

    @router.post("/admin/platforms")
    async def create_platform(body: PlatformBody, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        cfg = await _get_active_config()
        platforms = list(cfg.get("platforms") or [])
        if any(p.get("id") == body.id for p in platforms):
            raise HTTPException(409, f"Platform '{body.id}' already exists")
        pl_doc = body.model_dump()
        pl_doc["short_name"] = pl_doc.get("short_name") or pl_doc["name"]
        pl_doc["confidence_label"] = pl_doc.get("confidence_label") or {
            "official": "ทางการ",
            "press": "จากข่าว",
            "estimate": "ประมาณการ",
        }.get(pl_doc["confidence"], "ทางการ")
        pl_doc["last_checked"] = pl_doc.get("last_checked") or _today_str()
        pl_doc["approved_by"] = pl_doc.get("approved_by") or actor
        platforms.append(pl_doc)
        platforms.sort(key=lambda x: x.get("sort_order", 999))
        cfg["platforms"] = platforms
        saved = await _save_and_version_config(cfg, actor, f"เพิ่มช่องทางใหม่: {pl_doc['name']}")
        return {"ok": True, "config": saved, "platform": pl_doc}

    @router.put("/admin/platforms/{platform_id}")
    async def update_platform(platform_id: str, body: PlatformBody, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        cfg = await _get_active_config()
        platforms = list(cfg.get("platforms") or [])
        idx = next((i for i, p in enumerate(platforms) if p.get("id") == platform_id), None)
        if idx is None:
            raise HTTPException(404, f"Platform '{platform_id}' not found")
        pl_doc = body.model_dump()
        pl_doc["id"] = platform_id
        pl_doc["short_name"] = pl_doc.get("short_name") or pl_doc["name"]
        pl_doc["confidence_label"] = pl_doc.get("confidence_label") or {
            "official": "ทางการ",
            "press": "จากข่าว",
            "estimate": "ประมาณการ",
        }.get(pl_doc["confidence"], "ทางการ")
        pl_doc["last_checked"] = pl_doc.get("last_checked") or _today_str()
        pl_doc["approved_by"] = actor
        platforms[idx] = pl_doc
        platforms.sort(key=lambda x: x.get("sort_order", 999))
        cfg["platforms"] = platforms
        saved = await _save_and_version_config(cfg, actor, f"ปรับปรุงเรต/รายละเอียดช่องทาง: {pl_doc['name']}")
        return {"ok": True, "config": saved, "platform": pl_doc}

    @router.delete("/admin/platforms/{platform_id}")
    async def delete_platform(platform_id: str, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        cfg = await _get_active_config()
        platforms = list(cfg.get("platforms") or [])
        new_platforms = [p for p in platforms if p.get("id") != platform_id]
        if len(new_platforms) == len(platforms):
            raise HTTPException(404, f"Platform '{platform_id}' not found")
        cfg["platforms"] = new_platforms
        saved = await _save_and_version_config(cfg, actor, f"ลบช่องทาง: {platform_id}")
        return {"ok": True, "config": saved, "deleted_id": platform_id}

    @router.put("/admin/formula-rules")
    async def update_formula_rules(body: FormulaRulesBody, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        cfg = await _get_active_config()
        rules = dict(cfg.get("formula_rules") or {})
        patch = body.model_dump(exclude_unset=True)
        for k, v in patch.items():
            if v is not None:
                if isinstance(v, dict) and isinstance(rules.get(k), dict):
                    rules[k] = {**rules[k], **v}
                else:
                    rules[k] = v
        cfg["formula_rules"] = rules
        saved = await _save_and_version_config(cfg, actor, "ปรับสูตรคำนวณ / เงื่อนไขพิเศษ (ไม่ต้อง deploy ใหม่)")
        return {"ok": True, "config": saved}

    @router.put("/admin/categories")
    async def update_categories(body: CategoriesUpdateBody, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        cfg = await _get_active_config()
        cfg["categories"] = [c.model_dump() for c in body.categories]
        saved = await _save_and_version_config(cfg, actor, "อัปเดตรายการหมวดสินค้า")
        return {"ok": True, "config": saved}

    @router.post("/admin/publish")
    async def publish_full_config(body: PublishConfigBody, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        cfg = await _get_active_config()
        if body.categories is not None:
            cfg["categories"] = body.categories
        if body.formula_rules is not None:
            cfg["formula_rules"] = body.formula_rules
        if body.platforms is not None:
            cfg["platforms"] = body.platforms
        if body.sources is not None:
            cfg["sources"] = body.sources
        saved = await _save_and_version_config(cfg, actor, body.notes or "ประกาศชุดเรตใหม่")
        return {"ok": True, "config": saved}

    @router.post("/admin/rollback/{version}")
    async def rollback_version(version: str, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        target = await db.pricing_versions.find_one({"version": version}, {"_id": 0})
        if not target:
            raise HTTPException(404, f"Version '{version}' not found")
        target_clean = _strip_id(target)
        saved = await _save_and_version_config(target_clean, actor, f"ย้อนกลับไปใช้เรตรุ่น {version}")
        return {"ok": True, "restored_from": version, "config": saved}

    @router.post("/admin/queue")
    async def enqueue_proposal(body: QueueProposalBody, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        flags = list(body.flags or [])
        if body.old_value is not None and abs(body.proposed_value - body.old_value) > 3.0 and "delta_gt_3pp" not in flags:
            flags.append("delta_gt_3pp")
        doc = {
            "id": str(uuid.uuid4()),
            "source_id": body.source_id or "manual",
            "source_url": body.source_url or "",
            "platform_id": body.platform_id,
            "seller_type": body.seller_type,
            "category_id": body.category_id,
            "field": body.field,
            "old_value": body.old_value,
            "proposed_value": body.proposed_value,
            "source_quote": body.source_quote or "",
            "flags": flags,
            "status": "pending",
            "created_at": _now_iso(),
        }
        await db.pricing_review_queue.insert_one(dict(doc))
        doc.pop("_id", None)
        return {"ok": True, "item": doc}

    @router.post("/admin/check-sources")
    async def check_sources_now(body: Optional[CheckSourcesBody] = None, current_user=Depends(get_current_user)):
        """Check configured public sources politely; safely applies minor diffs or creates review queue items."""
        actor = _require_admin(current_user)
        return await run_pricing_source_check(
            db,
            trigger="manual",
            actor=actor,
            auto_apply=(body.auto_apply if body else None),
        )

    @router.put("/admin/auto-update")
    async def update_auto_update_settings(body: AutoUpdateConfigBody, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        cfg = await _get_active_config()
        current = await get_auto_update_state(db, cfg)
        patch = body.model_dump(exclude_unset=True)
        for k, v in patch.items():
            if v is not None:
                current[k] = v
        interval_days = max(1, int(current.get("interval_days") or 14))
        current["interval_days"] = interval_days
        base_ts = current.get("last_checked_at") or cfg.get("published_at") or _now_iso()
        current["next_check_at"] = _compute_next_check_iso(base_ts, interval_days)
        persist = {k: v for k, v in current.items() if k != "has_live_check"}
        persist["key"] = "global"
        await db.pricing_auto_update_state.update_one({"key": "global"}, {"$set": persist}, upsert=True)
        return {"ok": True, "auto_update": current}

    @router.post("/admin/queue/{item_id}/approve")
    async def approve_proposal(item_id: str, body: Optional[QueueApproveBody] = None, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        item = await db.pricing_review_queue.find_one({"id": item_id}, {"_id": 0})
        if not item:
            raise HTTPException(404, "Queue item not found")
        if item.get("status") != "pending":
            raise HTTPException(409, f"Queue item already {item.get('status')}")

        val = float(body.approved_value if (body and body.approved_value is not None) else item["proposed_value"])
        cfg = await _get_active_config()
        platforms = list(cfg.get("platforms") or [])
        pid = item.get("platform_id")
        target_pl = next((p for p in platforms if p.get("id") == pid), None)
        if not target_pl:
            raise HTTPException(404, f"Platform '{pid}' not found in active config")

        fld = item.get("field") or "commission"
        today = _today_str()
        if fld == "commission":
            stype = item.get("seller_type") or "nonmall"
            cid = item.get("category_id") or "general"
            target_pl.setdefault("commission", {}).setdefault(stype, {})[cid] = val
        elif fld.startswith("component:"):
            comp_id = fld.split(":", 1)[1]
            for c in target_pl.get("fee_components") or []:
                if c.get("id") == comp_id:
                    c["value"] = val
        elif fld == "gp_pct_default":
            target_pl["gp_pct_default"] = val

        target_pl["last_checked"] = today
        target_pl["approved_by"] = actor
        if item.get("source_quote"):
            target_pl["source_quote"] = item["source_quote"]

        cfg["platforms"] = platforms
        saved = await _save_and_version_config(
            cfg,
            actor,
            (body.note if body and body.note else None) or f"อนุมัติจากคิวตรวจ: {pid} {item.get('category_id')} -> {val}",
        )
        await db.pricing_review_queue.update_one(
            {"id": item_id},
            {"$set": {"status": "approved", "approved_value": val, "reviewed_by": actor, "reviewed_at": _now_iso()}},
        )
        return {"ok": True, "config": saved, "approved_id": item_id}

    @router.post("/admin/queue/{item_id}/reject")
    async def reject_proposal(item_id: str, body: Optional[QueueRejectBody] = None, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        item = await db.pricing_review_queue.find_one({"id": item_id}, {"_id": 0})
        if not item:
            raise HTTPException(404, "Queue item not found")
        await db.pricing_review_queue.update_one(
            {"id": item_id},
            {
                "$set": {
                    "status": "rejected",
                    "reject_reason": (body.reason if body else "") or "",
                    "reviewed_by": actor,
                    "reviewed_at": _now_iso(),
                }
            },
        )
        return {"ok": True, "rejected_id": item_id}

    @router.patch("/admin/reports/{report_id}")
    async def update_rate_report(report_id: str, body: ReportPatchBody, current_user=Depends(get_current_user)):
        actor = _require_admin(current_user)
        res = await db.pricing_reports.update_one(
            {"id": report_id},
            {
                "$set": {
                    "status": body.status,
                    "admin_note": (body.admin_note or "").strip(),
                    "reviewed_by": actor,
                    "reviewed_at": _now_iso(),
                }
            },
        )
        if res.matched_count == 0:
            raise HTTPException(404, "Report not found")
        return {"ok": True, "id": report_id, "status": body.status}

    return router
