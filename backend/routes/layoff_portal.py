"""Layoff & Career-Transition Portal ("สมมุติว่าโดน layoff") API + Seeder.

Public visitors can:
  - Read live portal configuration (hero copy, banner, modular services catalog)
  - Browse curated articles & videos tagged `if-layoff`
  - Submit consultation / workshop waitlist / pivot-kit leads (`POST /api/layoff-portal/leads`)

Admins or `cms.settings.write` / `cms.read` API keys can:
  - Edit hero copy & services catalog live without redeploy (`PUT /api/layoff-portal/config`)
  - Review, filter, export CSV, update status, or remove leads (`GET/PATCH/DELETE /api/layoff-portal/leads`)
"""
from __future__ import annotations

import copy
import csv
import io
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from lib.ttl_cache import invalidate_prefix

LAYOFF_SEED_FILE = Path(__file__).resolve().parent.parent / "data" / "layoff_portal_seed.json"

DEFAULT_LAYOFF_CONFIG: Dict[str, Any] = {
    "key": "main",
    "portal_name": "สมมุติว่าโดน layoff",
    "eyebrow": "CAREER PIVOT & SECOND ACT LAB · พื้นที่ตั้งหลักของคนทำงาน",
    "hero_title": "สมมุติว่าโดน layoff",
    "hero_accent": "วันนี้คุณมีแผนสำรองหรือยัง?",
    "hero_subtitle": (
        "ไม่ต้องรอให้เหตุการณ์เกิดจริง — พื้นที่รวมคู่มือเอาตัวรอด 90 วัน คำนวณเงินสำรองและค่าชดเชย "
        "บทเรียนเปลี่ยนสายงาน เริ่มรับงานอิสระ หรือปั้นธุรกิจแรกด้วยเครื่องมือการตลาดที่ใช้ได้จริง "
        "พร้อมบริการที่ปรึกษาเมื่อวันหนึ่งคุณพร้อมก้าวสู่เส้นทางใหม่"
    ),
    "banner_text": "เปิดรับลงทะเบียน Clinic 1-on-1 & Workshop เตรียมเปลี่ยนอาชีพ / เริ่มธุรกิจ SME รอบเดือนนี้",
    "banner_active": True,
    "services": [
        {
            "id": "career-pivot-clinic",
            "badge": "1-ON-1 MENTORING",
            "title": "Career & Business Pivot Clinic (ปรึกษา 1-on-1)",
            "desc": "วิเคราะห์ทักษะจากงานเดิม เลือกเส้นทางเปลี่ยนอาชีพ หรือตรวจแผนธุรกิจแรกกับผู้เชี่ยวชาญการตลาด 60 นาที พร้อม Action Plan เฉพาะตัว",
            "price_label": "เปิดรับคิว · นัดหมายล่วงหน้า",
            "status": "open",
            "cta_label": "จองปรึกษา / ขอรายละเอียด →",
            "cta_action": "lead",
            "cta_url": "#layoff-lead-form",
        },
        {
            "id": "sme-launch-workshop",
            "badge": "WORKSHOP · COHORT",
            "title": "30-Day Side-Hustle & SME Launch Lab",
            "desc": "เวิร์กช็อปภาคปฏิบัติสำหรับคนทำงานที่อยากมีรายได้ทางที่ 2 — ตั้งแต่หาตลาดลูกค้ากลุ่มแรก ทดสอบราคาด้วย Conjoint จนถึงวาง Funnel ขายจริง",
            "price_label": "รุ่นถัดไป · ลงทะเบียน Waitlist",
            "status": "waitlist",
            "cta_label": "เข้าคิวรอบถัดไป →",
            "cta_action": "lead",
            "cta_url": "#layoff-lead-form",
        },
        {
            "id": "brand-market-validation",
            "badge": "RESEARCH PACKAGE",
            "title": "Market Validation & Brand Audit Service",
            "desc": "สำหรับผู้ที่กำลังจะเปิดแบรนด์/บริการใหม่หลังออกจากงาน — ช่วยส่องคู่แข่งในอุตสาหกรรม ออกแบบวิจัย Conjoint & Brand Check ก่อนลงทุนจริง",
            "price_label": "แพ็กเกจผู้ประกอบการเริ่มต้น",
            "status": "open",
            "cta_label": "ขอใบเสนอราคา / คุยโจทย์ธุรกิจ →",
            "cta_action": "lead",
            "cta_url": "#layoff-lead-form",
        },
        {
            "id": "free-starter-kit",
            "badge": "OPEN PLATFORM · ฟรี",
            "title": "ชุดเครื่องมือวิจัย & วิดีโอสอนการตลาด (Self-Serve)",
            "desc": "ใช้ Brand Image Monitor ส่องตลาด + ดูวิดีโอสอนการตลาด + ทดลองทำ Brand Health Check และ Conjoint ได้ฟรีทันทีตลอด 24 ชม.",
            "price_label": "ใช้งานได้ฟรี 100%",
            "status": "free",
            "cta_label": "ส่องตลาดด้วย Brand Monitor →",
            "cta_action": "link",
            "cta_url": "/brand-monitor",
        },
    ],
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_admin_or_key(user: Any) -> bool:
    role = getattr(user, "role", None)
    val = getattr(role, "value", role)
    return str(val).lower() == "admin"


async def seed_layoff_portal_posts(db, data_path: Optional[Path] = None) -> Dict[str, int]:
    """Idempotently seed starter articles tagged `if-layoff`. Never overwrites existing admin edits."""
    path = Path(data_path) if data_path else LAYOFF_SEED_FILE
    if not path.exists():
        return {"inserted": 0, "updated": 0, "skipped": 0}
    items = json.loads(path.read_text(encoding="utf-8"))
    now = _now_iso()
    inserted = 0
    updated = 0
    skipped = 0

    for item in items:
        slug = item["slug"]
        existing = await db.cms_posts.find_one({"slug": slug}, {"_id": 0})
        if not existing:
            doc = {
                "id": str(uuid.uuid4()),
                "type": item.get("type", "article"),
                "title": item["title"],
                "title_en": item.get("title_en"),
                "slug": slug,
                "category": item.get("category", "CAREER PIVOT"),
                "track": item.get("track", "practical"),
                "related_tool": item.get("related_tool"),
                "excerpt": item.get("excerpt", ""),
                "body_md": item.get("body_md", ""),
                "cover_image": None,
                "cover_caption": None,
                "read_min": int(item.get("read_min") or 7),
                "tags": list(item.get("tags") or ["if-layoff"]),
                "source_refs": [],
                "media": [],
                "pinned_to_home": False,
                "pinned_order": 0,
                "cta_url": None,
                "status": "published",
                "author_name": "SWU MKT Career & Venture Team",
                "author_faculty_ids": [],
                "published_at": now,
                "created_at": now,
                "updated_at": now,
            }
            await db.cms_posts.insert_one(doc)
            inserted += 1
        else:
            existing_tags = list(existing.get("tags") or [])
            if "if-layoff" not in existing_tags and "deleted_at" not in existing:
                existing_tags.append("if-layoff")
                await db.cms_posts.update_one(
                    {"id": existing["id"]},
                    {"$set": {"tags": existing_tags, "updated_at": now}},
                )
                updated += 1
            else:
                skipped += 1

    if inserted or updated:
        invalidate_prefix("get_cms_routes.<locals>.")
        invalidate_prefix("get_share_routes.<locals>.")

    return {"inserted": inserted, "updated": updated, "skipped": skipped}


# ---------------------------------------------------------------------------
# Request Models
# ---------------------------------------------------------------------------

class ServiceItem(BaseModel):
    id: str = Field(min_length=1, max_length=60)
    badge: str = "SERVICE"
    title: str = Field(min_length=1, max_length=160)
    desc: str = ""
    price_label: str = ""
    status: str = "open"  # open | waitlist | free
    cta_label: str = "สนใจบริการนี้ →"
    cta_action: str = "lead"  # lead | link
    cta_url: str = "#layoff-lead-form"


class LayoffConfigUpdate(BaseModel):
    portal_name: Optional[str] = None
    eyebrow: Optional[str] = None
    hero_title: Optional[str] = None
    hero_accent: Optional[str] = None
    hero_subtitle: Optional[str] = None
    banner_text: Optional[str] = None
    banner_active: Optional[bool] = None
    services: Optional[List[ServiceItem]] = None


class LeadCreateBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: Optional[str] = Field(default=None, max_length=160)
    line_id: Optional[str] = Field(default=None, max_length=80)
    phone: Optional[str] = Field(default=None, max_length=40)
    current_role: Optional[str] = Field(default="", max_length=140)
    situation: str = Field(default="preparing", max_length=60)  # preparing | laid_off | pivoting | side_hustle
    goal_path: str = Field(default="own_business", max_length=60)  # career_switch | freelance | own_business | upskill
    interested_service: Optional[str] = Field(default="", max_length=120)
    message: Optional[str] = Field(default="", max_length=2000)
    runway_months: Optional[float] = None
    tenure_years: Optional[float] = None
    severance_days: Optional[int] = None


class LeadPatchBody(BaseModel):
    status: Optional[str] = Field(default=None, pattern="^(new|contacted|converted|archived)$")
    admin_note: Optional[str] = Field(default=None, max_length=1000)


# ---------------------------------------------------------------------------
# Router Factory
# ---------------------------------------------------------------------------

def get_layoff_portal_routes(db, get_current_user, get_current_user_optional) -> APIRouter:
    router = APIRouter(prefix="/layoff-portal", tags=["layoff-portal"])

    def _require_admin(user: Any) -> None:
        if not _is_admin_or_key(user):
            raise HTTPException(403, "Admin or cms.settings.write API key required")

    @router.get("/config")
    async def get_portal_config():
        stored = await db.layoff_portal_config.find_one({"key": "main"}, {"_id": 0}) or {}
        cfg = {**copy.deepcopy(DEFAULT_LAYOFF_CONFIG), **{k: v for k, v in stored.items() if v is not None}}
        tagged_count = await db.cms_posts.count_documents({
            "status": "published",
            "deleted_at": {"$exists": False},
            "tags": "if-layoff",
        })
        video_count = await db.cms_posts.count_documents({
            "status": "published",
            "deleted_at": {"$exists": False},
            "type": "video",
        })
        cfg["stats"] = {"tagged_posts": tagged_count, "video_lessons": video_count}
        return cfg

    @router.put("/config")
    async def update_portal_config(body: LayoffConfigUpdate, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        upd: Dict[str, Any] = {"key": "main", "updated_at": _now_iso()}
        data = body.model_dump(exclude_unset=True)
        if "services" in data and data["services"] is not None:
            upd["services"] = [s.model_dump() for s in body.services]
            data.pop("services", None)
        upd.update(data)
        await db.layoff_portal_config.update_one({"key": "main"}, {"$set": upd}, upsert=True)
        stored = await db.layoff_portal_config.find_one({"key": "main"}, {"_id": 0}) or {}
        return {**copy.deepcopy(DEFAULT_LAYOFF_CONFIG), **stored}

    @router.get("/content")
    async def get_portal_content():
        tagged = await db.cms_posts.find(
            {
                "status": "published",
                "deleted_at": {"$exists": False},
                "tags": "if-layoff",
            },
            {"_id": 0, "body_md": 0},
        ).sort("published_at", -1).limit(50).to_list(50)

        recommended_videos = await db.cms_posts.find(
            {
                "status": "published",
                "deleted_at": {"$exists": False},
                "type": "video",
            },
            {"_id": 0, "body_md": 0},
        ).sort("published_at", -1).limit(6).to_list(6)

        pillar = await db.cms_posts.find_one(
            {
                "slug": {"$in": ["sme-marketing-playbook", "marketing"]},
                "status": "published",
                "deleted_at": {"$exists": False},
            },
            {"_id": 0, "body_md": 0},
        )
        return {
            "articles": tagged,
            "recommended_videos": recommended_videos,
            "starter_pillar": pillar,
        }

    @router.post("/leads")
    async def submit_lead(body: LeadCreateBody):
        has_contact = any((v or "").strip() for v in (body.email, body.line_id, body.phone))
        if not has_contact:
            raise HTTPException(422, "กรุณาระบุช่องทางติดต่ออย่างน้อย 1 ช่องทาง (อีเมล, LINE ID หรือเบอร์โทร)")

        doc = {
            "id": str(uuid.uuid4()),
            "name": body.name.strip(),
            "email": (body.email or "").strip(),
            "line_id": (body.line_id or "").strip(),
            "phone": (body.phone or "").strip(),
            "current_role": (body.current_role or "").strip(),
            "situation": body.situation,
            "goal_path": body.goal_path,
            "interested_service": (body.interested_service or "").strip(),
            "message": (body.message or "").strip(),
            "runway_months": body.runway_months,
            "tenure_years": body.tenure_years,
            "severance_days": body.severance_days,
            "status": "new",
            "admin_note": "",
            "created_at": _now_iso(),
            "updated_at": _now_iso(),
        }
        await db.layoff_leads.insert_one(dict(doc))
        doc.pop("_id", None)
        return {
            "ok": True,
            "id": doc["id"],
            "lead": doc,
            "message": "บันทึกข้อมูลเรียบร้อย — ทีม SWU MKT จะติดต่อกลับตามช่องทางที่คุณระบุไว้",
        }

    @router.get("/leads")
    async def list_leads(
        status: Optional[str] = None,
        format: Optional[str] = Query(default=None),
        limit: int = Query(default=100, ge=1, le=500),
        current_user=Depends(get_current_user),
    ):
        _require_admin(current_user)
        q: Dict[str, Any] = {}
        if status:
            q["status"] = status
        rows = await db.layoff_leads.find(q, {"_id": 0}).sort("created_at", -1).limit(limit).to_list(limit)

        if format == "csv":
            buf = io.StringIO()
            cols = [
                "id", "created_at", "status", "name", "email", "line_id", "phone",
                "current_role", "situation", "goal_path", "interested_service",
                "runway_months", "tenure_years", "severance_days", "message", "admin_note",
            ]
            writer = csv.DictWriter(buf, fieldnames=cols)
            writer.writeheader()
            for r in rows:
                writer.writerow({c: r.get(c, "") for c in cols})
            return Response(
                content="\ufeff" + buf.getvalue(),
                media_type="text/csv; charset=utf-8",
                headers={"Content-Disposition": 'attachment; filename="layoff_leads.csv"'},
            )

        return {"items": rows, "total": len(rows)}

    @router.patch("/leads/{lead_id}")
    async def patch_lead(lead_id: str, body: LeadPatchBody, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        upd: Dict[str, Any] = {"updated_at": _now_iso()}
        if body.status is not None:
            upd["status"] = body.status
        if body.admin_note is not None:
            upd["admin_note"] = body.admin_note.strip()
        res = await db.layoff_leads.update_one({"id": lead_id}, {"$set": upd})
        if res.matched_count == 0:
            raise HTTPException(404, "Lead not found")
        return await db.layoff_leads.find_one({"id": lead_id}, {"_id": 0})

    @router.delete("/leads/{lead_id}")
    async def delete_lead(lead_id: str, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        res = await db.layoff_leads.delete_one({"id": lead_id})
        if res.deleted_count == 0:
            raise HTTPException(404, "Lead not found")
        return {"ok": True, "id": lead_id}

    return router
