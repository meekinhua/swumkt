"""Faculty coursework & Term Work assignment submission portal.

Scoped under each lecturer's profile (`/people/{faculty_slug}`), separating each
course into its own tailored workspace (`graphic_rebrand`,
`qual_research_4topics`, or reusable `general_submission`). Stores lightweight
text + public Google Drive / PDF / YouTube URLs (zero binary storage on server),
with server-side completeness/quota checks, instructor rubric grading, and
UTF-8 BOM CSV export.
"""
from __future__ import annotations

import base64
import csv
import io
import logging
import math
import random
import re
import secrets
import unicodedata
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from pymongo.errors import OperationFailure

log = logging.getLogger(__name__)

INSTRUCTOR_EMAILS = frozenset({"intaka@hotmail.com", "intaka@gmail.com"})
VALID_TEMPLATES = frozenset({
    "graphic_rebrand",
    "qual_research_4topics",
    "digital_marketing_8w",
    "market_research_full",
    "general_submission",
})
_CTRL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$")
_HTTP_URL_RE = re.compile(r"^https?://\S+$", re.I)

MAX_CW_IMAGE_BYTES = 1_500_000
MAX_CW_IMAGES_PER_DAY = 80
_CW_IMAGE_MAGIC = {
    b"\xff\xd8\xff": "image/jpeg",
    b"\x89PNG": "image/png",
    b"RIFF": "image/webp",
}
_PIL_FMT_MAP = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}


def _decodes_as_image(raw: bytes, mime: str) -> bool:
    try:
        from PIL import Image
        with Image.open(io.BytesIO(raw)) as im:
            if im.format != _PIL_FMT_MAP.get(mime):
                return False
            im.load()
            w, h = im.size
            return 0 < w <= 20000 and 0 < h <= 20000
    except Exception:
        return False

_ZBS04_QUOTA_COMPETITORS = {1: 2, 2: 3, 3: 3, 4: 4, 5: 5}
_ZBS04_QUOTA_REVIEWS = {1: 30, 2: 50, 3: 80, 4: 100, 5: 150}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat()


def _clean_text(v: Any, limit: int = 12000) -> str:
    s = _CTRL.sub("", str(v or "")).strip()
    return s[:limit]


def _is_http_url(v: Any) -> bool:
    return bool(v and _HTTP_URL_RE.match(str(v).strip()))


def _slugify(text: str, fallback: str = "course") -> str:
    s = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s).strip("-").lower()
    return s[:72].rstrip("-") or fallback


def _parse_dt(val: Optional[str]) -> Optional[datetime]:
    if not val:
        return None
    try:
        dt = datetime.fromisoformat(str(val).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return None


def _is_instructor(user: Any) -> bool:
    if not user:
        return False
    raw_role = getattr(user, "role", "") or ""
    role = str(getattr(raw_role, "value", raw_role)).lower()
    email = str(getattr(user, "email", "") or "").lower()
    return role in ("admin", "teacher") or email in INSTRUCTOR_EMAILS


def compute_grade(score: float) -> str:
    if score >= 80:
        return "A"
    if score >= 75:
        return "B+"
    if score >= 70:
        return "B"
    if score >= 65:
        return "C+"
    if score >= 60:
        return "C"
    if score >= 55:
        return "D+"
    if score >= 50:
        return "D"
    return "F"


def compute_late_days(submitted_iso: Optional[str], deadline_iso: Optional[str]) -> int:
    sub_dt = _parse_dt(submitted_iso)
    dl_dt = _parse_dt(deadline_iso)
    if not sub_dt or not dl_dt or sub_dt <= dl_dt:
        return 0
    return max(1, int(math.ceil((sub_dt - dl_dt).total_seconds() / 86400.0)))


def _zbs04_quota_for(n_members: int) -> Dict[str, int]:
    n = max(1, min(5, int(n_members or 1)))
    req_samples = n * 5
    return {
        "members": n,
        "samples": req_samples,
        "min_strangers": int(math.ceil(req_samples / 2.0)),
        "max_self": n,
        "min_competitors": _ZBS04_QUOTA_COMPETITORS.get(n, 5),
        "rec_reviews": _ZBS04_QUOTA_REVIEWS.get(n, 150),
    }


def _taro_yamane_min(pop_type: str, pop_size: Any = None) -> int:
    """Standard ±5% Taro Yamane minimum sample size (infinite/unknown -> 400)."""
    if str(pop_type or "").strip().lower() == "finite":
        try:
            n_pop = int(pop_size or 0)
        except Exception:
            n_pop = 0
        if n_pop > 0:
            calc = math.ceil(n_pop / (1.0 + n_pop * (0.05 ** 2)))
            return max(1, min(n_pop, calc))
    return 400


def _extract_members(p: Dict[str, Any], sub: Optional[Dict[str, Any]] = None) -> List[Dict[str, str]]:
    raw = p.get("members")
    out: List[Dict[str, str]] = []
    if isinstance(raw, list):
        for m in raw:
            if not isinstance(m, dict):
                continue
            sid = str(m.get("student_id") or "").strip()
            name = str(m.get("name") or "").strip()
            role = str(m.get("role") or "").strip()
            if sid or name or role:
                out.append({"student_id": sid, "name": name, "role": role})
    if not out and sub and (sub.get("student_id") or sub.get("student_name")):
        out.append({
            "student_id": str(sub.get("student_id") or "").strip(),
            "name": str(sub.get("student_name") or "").strip(),
            "role": "",
        })
    return out


def _format_members_line(members: List[Dict[str, str]], fallback_text: str = "") -> str:
    if members:
        parts = []
        for m in members:
            s = f"{m.get('student_id', '')} {m.get('name', '')}".strip()
            if m.get("role"):
                s = f"{s} ({m['role']})"
            if s:
                parts.append(s)
        return " | ".join(parts)
    return str(fallback_text or "").strip()


def compute_submission_metrics(course: Dict[str, Any], payload: Dict[str, Any]) -> Dict[str, Any]:
    tmpl = course.get("template_type") or "general_submission"
    p = payload if isinstance(payload, dict) else {}
    members = _extract_members(p)

    if tmpl == "graphic_rebrand":
        has_brand = bool(str(p.get("brand_name") or "").strip())
        has_goal = bool(str(p.get("goal_from") or "").strip() and str(p.get("goal_to") or "").strip())
        has_clip_credits = bool(str(p.get("clip_credits") or "").strip())

        def _work_images(w: Dict[str, Any]) -> List[str]:
            imgs = w.get("images") if isinstance(w.get("images"), list) else []
            return [
                str(im.get("url") or "").strip()
                for im in imgs
                if isinstance(im, dict) and str(im.get("url") or "").strip()
            ]

        works_raw = p.get("works") if isinstance(p.get("works"), list) else []
        works = [w for w in works_raw if isinstance(w, dict)]
        still_codes = ("S1", "S2", "S3", "S4", "S5")
        core_codes = (*still_codes, "CLIP")
        total_images = sum(len(_work_images(w)) for w in works)
        if works:
            by_code = {str(w.get("code") or "").strip(): w for w in works}
            missing_stills = [
                c for c in still_codes
                if not (
                    _work_images(by_code.get(c) or {})
                    or _is_http_url((by_code.get(c) or {}).get("youtube_url"))
                    or _is_http_url((by_code.get(c) or {}).get("image_url"))
                )
            ]
            stills_done = len(still_codes) - len(missing_stills)
            has_clip = _is_http_url((by_code.get("CLIP") or {}).get("youtube_url"))
            urls_done = stills_done + (1 if has_clip else 0)
            descs_done = sum(1 for c in core_codes if bool(str((by_code.get(c) or {}).get("description") or "").strip()))
            missing_descs = [c for c in core_codes if not str((by_code.get(c) or {}).get("description") or "").strip()]
        else:
            # Backward-compatible metrics for legacy payloads
            has_stills_url = _is_http_url(p.get("stills_url"))
            has_yt = bool(re.search(r"(youtube\.com|youtu\.be)", str(p.get("youtube_url") or ""), re.I))
            stills_done = 5 if has_stills_url else 0
            has_clip = has_yt
            urls_done = stills_done + (1 if has_clip else 0)
            descs_done = 6 if str(p.get("stills_captions") or "").strip() else 0
            missing_stills = [] if stills_done == 5 else list(still_codes)
            missing_descs = [] if descs_done == 6 else ["คำบรรยาย S1–S5"]

        missing: List[str] = []
        if not has_brand:
            missing.append("ชื่อแบรนด์")
        if not has_goal:
            missing.append('ประโยคเป้าหมาย "จาก ___ ไป ___"')
        if missing_stills:
            missing.append(f"อัปโหลดรูปภาพ ({', '.join(missing_stills)})")
        if not has_clip:
            missing.append("ลิงก์ YouTube คลิป Motion Graphic (CLIP)")
        if missing_descs:
            missing.append(f"คำบรรยาย ({', '.join(missing_descs)})")
        if not has_clip_credits:
            missing.append("เครดิตรวม (ต้นแบบ 2 คลิป · เพลง · AI)")

        checks = [has_brand, has_goal, stills_done >= 5, has_clip, descs_done >= 6, has_clip_credits]
        pct = round((sum(1 for c in checks if c) / len(checks)) * 100)
        return {
            "template_type": "graphic_rebrand",
            "members_count": max(1, len(members)),
            "has_brand": has_brand,
            "has_goal": has_goal,
            "works_total": max(6, len(works)),
            "stills_done": stills_done,
            "has_clip": has_clip,
            "total_images": total_images,
            "urls_done": urls_done,
            "descs_done": descs_done,
            "has_clip_credits": has_clip_credits,
            "completeness_pct": pct,
            "missing_items": missing,
        }

    if tmpl == "qual_research_4topics":
        group_size = max(1, min(5, len(members) if members else int(p.get("group_size") or 1)))
        quota = _zbs04_quota_for(group_size)
        has_members = bool(members) or bool(str(p.get("members_text") or "").strip())
        has_topic = bool(str(p.get("topic_title") or "").strip())
        has_work_link = _is_http_url(p.get("work_url"))
        has_evidence_link = _is_http_url(p.get("evidence_url"))
        has_raw_text = bool(str(p.get("raw_data_text") or "").strip())
        has_insight = bool(str(p.get("insight_text") or "").strip())

        missing: List[str] = []
        if not has_members:
            missing.append("รายชื่อ รหัส และหน้าที่สมาชิกกลุ่ม")
        if not has_topic:
            missing.append("หัวข้อและระดับงาน")
        if not (has_work_link or has_raw_text):
            missing.append("ลิงก์ไฟล์ PDF/Drive หรืองานข้อมูลดิบ 4 เรื่อง")
        if not (has_insight or has_work_link):
            missing.append("สรุป Insight 1 หน้า")
        if not (has_evidence_link or has_work_link):
            missing.append("ลิงก์รูปหลักฐานลงพื้นที่ (Google Drive Public)")

        checks = [
            has_members,
            has_topic,
            has_work_link or has_raw_text,
            has_insight or has_work_link,
            has_evidence_link or has_work_link,
        ]
        pct = round((sum(1 for c in checks if c) / len(checks)) * 100)
        return {
            "template_type": "qual_research_4topics",
            "group_size": group_size,
            "members_count": max(1, len(members) or group_size),
            "quota": quota,
            "has_work_link": has_work_link,
            "has_evidence_link": has_evidence_link,
            "has_raw_text": has_raw_text,
            "has_insight": has_insight,
            "completeness_pct": pct,
            "missing_items": missing,
        }

    if tmpl == "digital_marketing_8w":
        seo = p.get("seo") if isinstance(p.get("seo"), dict) else {}
        project = p.get("project") if isinstance(p.get("project"), dict) else {}
        weeks_raw = p.get("weeks") if isinstance(p.get("weeks"), list) else []
        peer_audit = p.get("peer_audit") if isinstance(p.get("peer_audit"), dict) else {}

        has_seo = _is_http_url(seo.get("landing_url")) and bool(str(seo.get("keywords") or "").strip())
        has_setup = bool(str(project.get("topic") or "").strip()) and bool(str(project.get("target_audience") or "").strip())

        logged_nums: List[int] = []
        total_metrics_count = 0
        total_metric_images = 0
        for idx in range(1, 9):
            w = next((item for item in weeks_raw if isinstance(item, dict) and int(item.get("week") or 0) == idx), None)
            if not w:
                continue
            metrics_list = [
                m for m in (w.get("metrics") or [])
                if isinstance(m, dict) and (str(m.get("name") or "").strip() or str(m.get("value") or "").strip())
            ]
            metric_imgs = [
                im for im in (w.get("metric_images") or [])
                if isinstance(im, dict) and str(im.get("url") or "").strip()
            ]
            has_metric_summary = bool(str(w.get("metric_summary") or "").strip())
            total_metrics_count += len(metrics_list)
            total_metric_images += len(metric_imgs)
            has_action = bool(str(w.get("what_done") or "").strip())
            has_followup = any([
                bool(str(w.get("objective") or "").strip()),
                has_metric_summary,
                bool(metric_imgs),
                bool(str(w.get("interpretation") or "").strip()),
                bool(str(w.get("correction") or "").strip()),
                bool(metrics_list),
            ])
            if has_action and has_followup:
                logged_nums.append(idx)

        weeks_logged = len(logged_nums)
        has_peer_audit = (
            bool(str(peer_audit.get("result_summary") or "").strip())
            and bool(str(peer_audit.get("root_cause") or "").strip())
            and bool(str(peer_audit.get("real_solution") or "").strip())
        )

        missing = []
        if not has_seo:
            missing.append("งานที่ 1 (SEO): URL Landing Page + Target Keyword")
        if not has_setup:
            missing.append("ตั้งต้นโครงงาน: หัวข้อ/แบรนด์ + Target Audience")
        if weeks_logged < 8:
            missing.append(f"บันทึก 8 สัปดาห์ (บันทึกแล้ว {weeks_logged}/8 สัปดาห์ — ส่งเท่าที่มีก่อนแล้วมาเพิ่มทีหลังได้)")
        if not has_peer_audit:
            missing.append("รอบ 2: วิเคราะห์เคสเพื่อน (ทำหลังอาจารย์แจกเคส)")

        pct = round(
            (20 if has_seo else 0)
            + (15 if has_setup else 0)
            + (45 * (weeks_logged / 8.0))
            + (20 if has_peer_audit else 0)
        )
        return {
            "template_type": "digital_marketing_8w",
            "members_count": 1,
            "has_seo": has_seo,
            "has_setup": has_setup,
            "weeks_logged": weeks_logged,
            "logged_week_numbers": logged_nums,
            "total_metrics_count": total_metrics_count,
            "total_metric_images": total_metric_images,
            "has_peer_audit": has_peer_audit,
            "completeness_pct": pct,
            "missing_items": missing,
        }

    if tmpl == "market_research_full":
        pop_type = str(p.get("population_type") or "infinite").strip().lower()
        try:
            pop_size = int(p.get("population_size") or 0) if p.get("population_size") not in (None, "") else None
        except Exception:
            pop_size = None
        yamane_min = _taro_yamane_min(pop_type, pop_size)
        rec_n = max(500, yamane_min)
        try:
            sample_n = max(0, int(p.get("sample_collected") or 0))
        except Exception:
            sample_n = 0

        has_members = bool(members) or bool(str(p.get("members_text") or "").strip())
        has_topic = bool(str(p.get("research_topic") or "").strip()) and bool(str(p.get("population_desc") or "").strip())
        has_qual = _is_http_url(p.get("qual_folder_url")) or bool(str(p.get("qual_insights") or "").strip())
        has_survey = _is_http_url(p.get("survey_form_url"))
        has_raw_resp = _is_http_url(p.get("raw_responses_url"))
        sample_ok = sample_n >= yamane_min
        has_data_quota = has_raw_resp and sample_ok
        has_tools = _is_http_url(p.get("brand_study_url")) or _is_http_url(p.get("conjoint_study_url"))
        has_final = (
            _is_http_url(p.get("report_url"))
            or _is_http_url(p.get("presentation_url"))
            or bool(str(p.get("executive_summary") or "").strip())
        )

        missing = []
        if not has_members:
            missing.append("รายชื่อ รหัส และหน้าที่สมาชิกกลุ่ม (1–6 คน)")
        if not has_topic:
            missing.append("หัวข้อวิจัยและขอบเขตประชากร (Population)")
        if not has_qual:
            missing.append("โฟลเดอร์ข้อมูลดิบเชิงคุณภาพ (Google Drive Public) หรือสรุป Key Insights")
        if not has_survey:
            missing.append("ลิงก์แบบสอบถามเชิงปริมาณ (Google Form)")
        if not has_raw_resp:
            missing.append("ลิงก์ตารางคำตอบดิบ (Google Sheet / CSV Public)")
        if not sample_ok:
            missing.append(f"จำนวนตัวอย่างยังไม่ถึงเกณฑ์ Taro Yamane (เก็บได้ {sample_n}/{yamane_min} คน · แนะนำ {rec_n}+)")
        if not has_tools:
            missing.append("ลิงก์งานเฉพาะเรื่อง Brand Health Check หรือ Conjoint Analysis (swumkt.org)")
        if not has_final:
            missing.append("ลิงก์รายงาน/สื่อพรีเซนต์ออนไลน์ หรือ Executive Summary (ควรทำ/ไม่ควรทำ)")

        checks = [has_members, has_topic, has_qual, has_survey, has_data_quota, has_tools, has_final]
        pct = round((sum(1 for c in checks if c) / len(checks)) * 100)
        return {
            "template_type": "market_research_full",
            "members_count": max(1, len(members)),
            "population_type": pop_type,
            "population_size": pop_size,
            "yamane_min": yamane_min,
            "recommended_n": rec_n,
            "sample_collected": sample_n,
            "sample_ok": sample_ok,
            "has_qual": has_qual,
            "has_survey": has_survey,
            "has_tools": has_tools,
            "has_final": has_final,
            "completeness_pct": pct,
            "missing_items": missing,
        }

    # general_submission
    has_title = bool(str(p.get("title") or "").strip())
    has_work_url = _is_http_url(p.get("work_url"))
    has_notes = bool(str(p.get("notes") or "").strip())
    missing = []
    if not has_title:
        missing.append("ชื่องาน")
    if not (has_work_url or has_notes):
        missing.append("ลิงก์งาน (Google Drive / PDF) หรือข้อความสรุป")
    pct = round(((int(has_title) + int(has_work_url or has_notes)) / 2) * 100)
    return {
        "template_type": "general_submission",
        "members_count": max(1, len(members)),
        "has_work_url": has_work_url,
        "completeness_pct": pct,
        "missing_items": missing,
    }


# ---------------------------------------------------------------------------
# Seed definitions from GraphicForMarketing_69-1.md & ZBS04_69-1.md
# ---------------------------------------------------------------------------

ZBS04_PROMPTS = [
    {
        "id": "prompt-0",
        "title": "Prompt 0: เช็กและเลือกระดับหัวข้อ",
        "subtitle": "ใช้ก่อนถ้ายังไม่แน่ใจว่าหัวข้อควรเป็น Brand, Product หรือ Customer Solution",
        "template": (
            "คุณคือผู้ช่วยวางแผนงานวิจัยตลาดเชิงคุณภาพสำหรับนิสิต ช่วยเช็กหัวข้อ Term Work ของฉัน\n\n"
            "ไอเดียหัวข้อตอนนี้: [เขียนสิ่งที่อยู่ในหัว เช่น อยากเปิดร้านกาแฟ / ร้านก๋วยเตี๋ยวของที่บ้าน / คนทำงานไม่มีที่นั่งกินข้าวกลางวัน]\n"
            "จำนวนสมาชิก: [1–5] คน\n"
            "พื้นที่ที่ไปลงสนามได้จริง: [เช่น ย่านอโศก / รอบมหาวิทยาลัย / ตลาดใกล้บ้าน]\n\n"
            "หัวข้อมี 3 ระดับ\n"
            "- Brand: เจาะร้านเดียวหรือยี่ห้อเดียว เก็บเฉพาะลูกค้าของร้านนั้น\n"
            "- Product: ประเภทสินค้า/บริการ ต้องเก็บจากหลายร้าน (อย่างน้อย 2–3 ร้าน)\n"
            "- Customer Solution: ปัญหาของลูกค้า ถามว่าเขาแก้ปัญหานี้ด้วยทางเลือกอะไรบ้าง\n\n"
            "สิ่งที่อยากให้ทำ\n"
            "1. ถามฉันกลับไม่เกิน 3 ข้อ เพื่อให้รู้ว่าฉันมีอะไรในหัวจริงๆ (มีร้านในใจ / รู้ประเภทกิจการ / เห็นแค่ปัญหา)\n"
            "2. แนะนำระดับที่เหมาะ พร้อมเหตุผลสั้นๆ\n"
            "3. ช่วยเขียนหัวข้อใหม่ให้ \"แคบพอลงพื้นที่ได้\" โดยระบุ ลูกค้าคือใคร + อยู่ที่ไหน + ช่วงเวลา (ถ้าเกี่ยว)\n"
            "4. เช็ก 4 ข้อ แล้วบอกว่าผ่านหรือไม่ผ่าน\n"
            "   - ไปเจอลูกค้ากลุ่มนี้ได้จริงภายใน 1 สัปดาห์\n"
            "   - มีคู่แข่งให้เทียบพอตามจำนวนสมาชิก (1 คน=2, 2 คน=3, 3 คน=3–4, 4 คน=4, 5 คน=5 เจ้า)\n"
            "   - บอกได้ชัดว่าลูกค้าคือใครและอยู่ที่ไหน\n"
            "   - รู้ผลแล้วเอาไปปรับธุรกิจหรือทำเงินต่อได้จริง\n"
            "5. ถ้าไม่ผ่าน ให้เสนอหัวข้อทางเลือก 2 แบบ\n\n"
            "ห้ามแต่งข้อมูลตลาดหรือตัวเลขขึ้นมาเอง"
        ),
    },
    {
        "id": "prompt-1",
        "title": "Prompt 1: ระดับ Brand (เจาะร้าน/ยี่ห้อเดียว)",
        "subtitle": "เก็บเฉพาะลูกค้าของแบรนด์/ร้านนั้น พร้อมใบสังเกต คำถาม 3–5 นาที และตารางคู่แข่ง",
        "template": (
            "คุณคือผู้ช่วยวางแผนงานวิจัยตลาดเชิงคุณภาพ ช่วยวางแผนลงพื้นที่สำหรับงาน Term Work ของฉัน\n\n"
            "ข้อมูลของกลุ่ม\n"
            "- หัวข้อระดับ Brand: [ชื่อร้าน/แบรนด์ + สาขา เช่น ร้านก๋วยเตี๋ยวเจ๊ X ตลาด ...]\n"
            "- ลูกค้าเป้าหมาย: [เช่น พนักงานออฟฟิศอายุ 25–35 ที่มากินมื้อเที่ยง]\n"
            "- พื้นที่ลงสนาม: [...]\n"
            "- จำนวนสมาชิก: [1–5] คน\n"
            "- สมาชิกที่เป็นลูกค้าเป้าหมายเอง: [ไม่มี / มี ... คน]\n\n"
            "กติกาที่ต้องยึด\n"
            "- Sample ภาคสนาม = สมาชิก × 5 คน เก็บเฉพาะ \"ลูกค้าของแบรนด์นี้\" เท่านั้น\n"
            "- อย่างน้อยครึ่งหนึ่งต้องเป็นคนที่ไม่รู้จัก (ไม่ใช่เพื่อนหรือคนสนิท)\n"
            "- ลองใช้เอง (Ethnography) ได้ไม่เกิน 1 ตัวอย่างต่อสมาชิก และเฉพาะสมาชิกที่อยู่ในกลุ่มเป้าหมาย\n"
            "- คู่แข่งทางตรง (แย่งลูกค้ากลุ่มเดียวกับแบรนด์นี้) ขั้นต่ำ: 1 คน=2, 2 คน=3, 3 คน=3–4, 4 คน=4, 5 คน=5 เจ้า\n"
            "- รีวิวออนไลน์เสริม: 1 คน 30+, 2 คน 50+, 3 คน 80+, 4 คน 100+, 5 คน 150+ รีวิว\n\n"
            "สิ่งที่อยากได้ (ตอบเป็นหัวข้อ)\n"
            "1. โจทย์วิจัย 1 ประโยค + เกณฑ์ว่าใคร \"นับเป็นลูกค้าของแบรนด์นี้\" ได้ (คัดเข้า/คัดออก)\n"
            "2. แผนเก็บข้อมูล 4 เรื่อง พร้อมวิธี (สังเกต/สัมภาษณ์/ลองเอง/รีวิว) และจำนวนตัวอย่าง\n"
            "   - Customer Behavior\n"
            "   - Image / Perception (ต้องสัมภาษณ์เท่านั้น)\n"
            "   - Customer Journey: Touch Point และ Pain Point\n"
            "   - Competitor Analysis\n"
            "3. ชุดคำถามสัมภาษณ์ 1 ชุด คุย 3–5 นาที ครบ 4 เรื่อง\n"
            "   - แยกคำถาม Unaided (ไม่มีตัวช่วย) กับ Aided (มีตัวช่วย) และบอกว่าต้องเตรียมรูป/ของอะไรไปให้ดู\n"
            "   - ใส่คำถามเจาะ \"ทำไม / ตรงไหนที่ทำให้รู้สึกแบบนั้น\" และห้ามมีคำถามชี้นำ\n"
            "4. ใบจดการสังเกต (ช่องที่ต้องจด เช่น เวลา มากี่คน มากับใคร สั่งอะไร ใช้เวลากี่นาที จ่ายช่องทางไหน)\n"
            "5. Touch Point ที่น่าจะมีของแบรนด์นี้ ตั้งแต่ก่อนซื้อจนหลังใช้ (ระบุว่าเป็นสมมติฐานที่ต้องไปพิสูจน์)\n"
            "6. \"ประเภท\" คู่แข่งทางตรงที่ควรไปดู + มิติที่ใช้เทียบ + ตาราง Competitor Matrix เปล่า\n"
            "7. ตารางแบ่งงานสมาชิก + ช่วงวัน/เวลาที่ควรไปลงพื้นที่\n"
            "8. แม่แบบจด Raw Data ต่อลูกค้า 1 คน แยก 4 เรื่อง\n\n"
            "ข้อห้าม\n"
            "- ห้ามแต่งคำตอบลูกค้า ห้ามเดาชื่อ ราคา หรือจุดแข็งจุดอ่อนของคู่แข่ง ให้เว้นช่องไว้ให้ไปเก็บจริง\n"
            "- อะไรที่เป็นแค่สมมติฐาน ให้เขียนกำกับว่า \"ต้องไปพิสูจน์\""
        ),
    },
    {
        "id": "prompt-2",
        "title": "Prompt 2: ระดับ Product (ประเภทสินค้า/บริการ)",
        "subtitle": "เก็บจากหลายร้าน/หลายแบรนด์อย่างน้อย 2–3 ร้าน ห้ามกระจุกร้านเดียว",
        "template": (
            "คุณคือผู้ช่วยวางแผนงานวิจัยตลาดเชิงคุณภาพ ช่วยวางแผนลงพื้นที่สำหรับงาน Term Work ของฉัน\n\n"
            "ข้อมูลของกลุ่ม\n"
            "- หัวข้อระดับ Product: [ประเภทสินค้า/บริการ ให้แคบพอ เช่น ร้านกาแฟแบบซื้อแล้วไป]\n"
            "- ลูกค้าเป้าหมาย: [เช่น คนทำงานที่ซื้อกาแฟช่วงเช้าก่อนเข้างาน]\n"
            "- พื้นที่ลงสนาม: [เช่น ย่านอโศก]\n"
            "- จำนวนสมาชิก: [1–5] คน\n"
            "- สมาชิกที่เป็นลูกค้าเป้าหมายเอง: [ไม่มี / มี ... คน]\n\n"
            "กติกาที่ต้องยึด\n"
            "- Sample ภาคสนาม = สมาชิก × 5 คน ต้องเก็บจากหลายร้าน/หลายแบรนด์ (อย่างน้อย 2–3 ร้าน) ห้ามกระจุกร้านเดียว\n"
            "- อย่างน้อยครึ่งหนึ่งต้องเป็นคนที่ไม่รู้จัก (ไม่ใช่เพื่อนหรือคนสนิท)\n"
            "- ลองใช้เอง (Ethnography) ได้ไม่เกิน 1 ตัวอย่างต่อสมาชิก และเฉพาะสมาชิกที่อยู่ในกลุ่มเป้าหมาย\n"
            "- คู่แข่งขั้นต่ำที่ต้องเทียบ: 1 คน=2, 2 คน=3, 3 คน=3–4, 4 คน=4, 5 คน=5 เจ้า\n"
            "- รีวิวออนไลน์เสริม: 1 คน 30+, 2 คน 50+, 3 คน 80+, 4 คน 100+, 5 คน 150+ รีวิว\n\n"
            "สิ่งที่อยากได้ (ตอบเป็นหัวข้อ)\n"
            "1. โจทย์วิจัย 1 ประโยค + เกณฑ์ว่าใครนับเป็นตัวอย่างได้ (คัดเข้า/คัดออก)\n"
            "2. เกณฑ์เลือก \"ร้านที่จะไปลงพื้นที่\" ให้หลากหลาย (เช่น ต่างระดับราคา ต่างรูปแบบร้าน) + แบ่งจำนวนตัวอย่างต่อร้าน\n"
            "3. แผนเก็บข้อมูล 4 เรื่อง พร้อมวิธี (สังเกต/สัมภาษณ์/ลองเอง/รีวิว) และจำนวนตัวอย่าง\n"
            "   - Customer Behavior\n"
            "   - Image / Perception (ต้องสัมภาษณ์เท่านั้น)\n"
            "   - Customer Journey: Touch Point และ Pain Point\n"
            "   - Competitor Analysis\n"
            "4. ชุดคำถามสัมภาษณ์ 1 ชุด คุย 3–5 นาที ครบ 4 เรื่อง\n"
            "   - แยกคำถาม Unaided กับ Aided และบอกว่าต้องเตรียมรูป/ของอะไรไปให้ดู\n"
            "   - มีคำถามเทียบ \"ปกติซื้อร้านไหนสลับบ้าง ทำไมวันนี้เลือกร้านนี้\" และห้ามมีคำถามชี้นำ\n"
            "5. ใบจดการสังเกต ใช้ได้ทุกร้าน\n"
            "6. มิติที่ใช้เทียบคู่แข่ง + ตาราง Competitor Matrix เปล่าตามจำนวนเจ้าที่ต้องเทียบ\n"
            "7. ตารางแบ่งงานสมาชิก (ใครไปร้านไหน) + ช่วงวัน/เวลาที่ควรไปลงพื้นที่\n"
            "8. แม่แบบจด Raw Data ต่อลูกค้า 1 คน แยก 4 เรื่อง\n\n"
            "ข้อห้าม\n"
            "- ห้ามแต่งคำตอบลูกค้า ห้ามเดาชื่อ ราคา หรือจุดแข็งจุดอ่อนของร้าน ให้เว้นช่องไว้ให้ไปเก็บจริง\n"
            "- อะไรที่เป็นแค่สมมติฐาน ให้เขียนกำกับว่า \"ต้องไปพิสูจน์\""
        ),
    },
    {
        "id": "prompt-3",
        "title": "Prompt 3: ระดับ Customer Solution (ปัญหาของลูกค้า)",
        "subtitle": "ถามคนในกลุ่มเป้าหมายทั่วไปถึง 'ครั้งล่าสุด' ที่แก้ปัญหานี้ ไม่ผูกกับร้านใดร้านหนึ่ง",
        "template": (
            "คุณคือผู้ช่วยวางแผนงานวิจัยตลาดเชิงคุณภาพ ช่วยวางแผนลงพื้นที่สำหรับงาน Term Work ของฉัน\n\n"
            "ข้อมูลของกลุ่ม\n"
            "- หัวข้อระดับ Customer Solution (ปัญหา/สถานการณ์ของลูกค้า): [เช่น คนทำงานแถวอโศกหาที่กินข้าวกลางวันในเวลา 45 นาที]\n"
            "- ลูกค้าเป้าหมาย: [เช่น พนักงานออฟฟิศอายุ 22–40 ที่ทำงานในย่านนี้]\n"
            "- พื้นที่ลงสนาม: [...]\n"
            "- จำนวนสมาชิก: [1–5] คน\n"
            "- สมาชิกที่เป็นลูกค้าเป้าหมายเอง: [ไม่มี / มี ... คน]\n\n"
            "กติกาที่ต้องยึด\n"
            "- Sample ภาคสนาม = สมาชิก × 5 คน ถามคนในกลุ่มเป้าหมายทั่วไป ไม่ผูกกับร้านใดร้านหนึ่ง\n"
            "- อย่างน้อยครึ่งหนึ่งต้องเป็นคนที่ไม่รู้จัก (ไม่ใช่เพื่อนหรือคนสนิท)\n"
            "- ลองใช้เอง (Ethnography) ได้ไม่เกิน 1 ตัวอย่างต่อสมาชิก และเฉพาะสมาชิกที่อยู่ในกลุ่มเป้าหมาย\n"
            "- \"คู่แข่ง\" คือทุกทางเลือกที่ลูกค้าใช้แก้ปัญหานี้ (อาจต่างประเภทกัน เช่น ร้านอาหาร ฟู้ดคอร์ต เดลิเวอรี ห่อข้าวมาเอง)\n"
            "  ขั้นต่ำ: 1 คน=2, 2 คน=3, 3 คน=3–4, 4 คน=4, 5 คน=5 ทางเลือก/เจ้า\n"
            "- รีวิวออนไลน์เสริม: 1 คน 30+, 2 คน 50+, 3 คน 80+, 4 คน 100+, 5 คน 150+ รีวิว\n\n"
            "สิ่งที่อยากได้ (ตอบเป็นหัวข้อ)\n"
            "1. โจทย์วิจัย 1 ประโยค + เกณฑ์ว่าใครนับเป็นตัวอย่างได้ (คัดเข้า/คัดออก)\n"
            "2. แผนที่ทางเลือก (Alternatives) ที่ลูกค้าน่าจะใช้แก้ปัญหานี้ เป็นสมมติฐานที่ต้องไปพิสูจน์ และเว้นที่ให้เพิ่มทางเลือกที่เจอในสนาม\n"
            "3. แผนเก็บข้อมูล 4 เรื่อง พร้อมวิธี (สังเกต/สัมภาษณ์/ลองเอง/รีวิว) และจำนวนตัวอย่าง\n"
            "   - Customer Behavior: ครั้งล่าสุดที่เจอปัญหานี้ ทำอะไร เลือกทางไหน เพราะอะไร\n"
            "   - Image / Perception ของแต่ละทางเลือก (ต้องสัมภาษณ์เท่านั้น)\n"
            "   - Customer Journey: ตั้งแต่รู้ตัวว่ามีปัญหาจนแก้เสร็จ มี Touch Point และ Pain Point ตรงไหน\n"
            "   - Competitor Analysis: เทียบทางเลือกกันเอง\n"
            "4. ชุดคำถามสัมภาษณ์ 1 ชุด คุย 3–5 นาที ครบ 4 เรื่อง\n"
            "   - ให้ลูกค้าเล่า \"ครั้งล่าสุด\" ที่เจอปัญหานี้จริง ไม่ถามลอยๆ\n"
            "   - แยกคำถาม Unaided กับ Aided และห้ามมีคำถามชี้นำ\n"
            "5. ใบจดการสังเกต (ไปดูที่ไหน ช่วงเวลาไหน จดอะไร)\n"
            "6. มิติที่ใช้เทียบทางเลือก + ตาราง Competitor Matrix เปล่า\n"
            "7. ตารางแบ่งงานสมาชิก + ช่วงวัน/เวลาที่ควรไปลงพื้นที่\n"
            "8. แม่แบบจด Raw Data ต่อลูกค้า 1 คน แยก 4 เรื่อง\n\n"
            "ข้อห้าม\n"
            "- ห้ามแต่งคำตอบลูกค้า ห้ามเดาข้อมูลของทางเลือกหรือร้านต่างๆ ให้เว้นช่องไว้ให้ไปเก็บจริง\n"
            "- อะไรที่เป็นแค่สมมติฐาน ให้เขียนกำกับว่า \"ต้องไปพิสูจน์\""
        ),
    },
]

SEED_COURSES: List[Dict[str, Any]] = [
    {
        "slug": "graphic-for-marketing-69-1",
        "faculty_slug": "intaka-piriyakul",
        "course_code": "Graphic for Marketing",
        "semester": "1/2569",
        "title": 'Term Work: "พาแบรนด์ย้ายภาพจำ" (Brand Re-Perception Kit)',
        "subtitle": "อัปโหลดรูปภาพนิ่ง 5 ชิ้น (S1–S5) + ส่งคลิป Motion Graphic (CLIP) ด้วยลิงก์ YouTube พร้อมคำบรรยายแยกแต่ละชิ้น และรายชื่อผู้ส่ง/สมาชิกกลุ่ม",
        "template_type": "graphic_rebrand",
        "submission_mode": "individual",
        "max_group_size": 1,
        "sort_order": 10,
        "active": True,
        "accepting_submissions": True,
        "deadline_at": "2026-12-30T23:59:59+07:00",
        "hard_cutoff_at": "2027-01-03T23:59:59+07:00",
        "late_penalty_per_day": 10,
        "grading_scale": "A ≥ 80 · B+ 75 · B 70 · C+ 65 · C 60 · D+ 55 · D 50 · F < 50",
        "brief_intro": (
            'ใช้กราฟิก "ย้ายภาพจำ (Perception)" ของแบรนด์จากจุดเดิมไปจุดที่ตั้งไว้ '
            'และต้อง "ต่างจากคู่แข่งจนจำได้ (Competition)" '
            'โดยใช้โลโก้ สี ฟอนต์ และองค์ประกอบชุดเดียวกันทั้งภาพนิ่งและคลิป'
        ),
        "deliverables": [
            {"code": "S1", "name": "Brand Board", "detail": "โลโก้ · พาเลตสี + HEX · ฟอนต์ · สัญลักษณ์/ลาย/วัสดุ + มุมสีคู่แข่ง 2–3 เจ้าไว้เทียบ"},
            {"code": "S2", "name": "Packaging ก่อน / หลัง", "detail": "วางเทียบเดิมกับใหม่บนพื้นขาว"},
            {"code": "S3", "name": "Key Visual", "detail": "โปสเตอร์หรือแบนเนอร์ที่เล่าเรื่องจบในภาพเดียว"},
            {"code": "S4", "name": "สัญลักษณ์ 3 ชิ้น", "detail": "ไอคอนหรือป้าย ไม่มีตัวหนังสือ แต่ดูเข้าใจ และดูออกว่าเป็นแบรนด์เรา"},
            {"code": "S5", "name": "สื่อใช้งานจริง", "detail": "เลือก 1: เทมเพลตสไลด์ (ปก + 2 หน้า) / โพสต์โซเชียล 3 โพสต์ / backdrop + ป้ายหน้าร้าน"},
            {"code": "CLIP", "name": "คลิป Motion Graphic 1 คลิป", "detail": "ยาว 15–30 วิ (9:16 หรือ 16:9) ทำผ่าน AI แบบ CLI + Remotion/HyperFrames/JS เก็บต่อใน CapCut/Canva ได้ · ลง YouTube Public/Unlisted"},
        ],
        "rules": [
            "งานเดี่ยว 1 ชิ้นต่อเทอม (100 คะแนน) ส่งภายในพุธ 30 ธ.ค. 2569 เวลา 23:59",
            "กำหนดเป้าหมายเป็นประโยคเดียว: \"จาก ___ ไป ___\" ทุกชิ้นงานจะถูกตรวจด้วยประโยคนี้",
            "ภาพนิ่ง S1–S5 ให้อัปโหลดรูปภาพแนบทีละข้อโดยตรงในระบบ (แนบได้หลายรูปต่อข้อ หรือกด Ctrl+V วางภาพได้) · ส่วนคลิป Motion Graphic (CLIP) ให้ส่งเป็นลิงก์ YouTube Public/Unlisted",
            "ต้องใช้ AI ในการผลิต (เช่น Antigravity / Claude Code / Codex + Remotion / HyperFrames / JS) และระบุในเครดิต",
            "คลิป Motion Graphic: ทรานซิชันลงบีต ≥ 4 จุด · SFX ≥ 3 จุด · ห้ามเป็นสไลด์โชว์ · แกะเทคนิคจากต้นแบบ ≥ 2 คลิป",
            "ลิขสิทธิ์เสียง/ภาพ: เพลงต้องทำเอง (Suno / Flow Music) หรือ open license เท่านั้น · ห้ามใช้หน้าคนจริงที่ไม่ได้รับอนุญาต",
            "ห้ามลอกทั้งชิ้น ห้ามใช้โลโก้คู่แข่ง แบรนด์ซ้ำเพื่อนได้ แต่ถ้าใช้ไฟล์เดียวกันได้ 0 ทั้งคู่",
            "ส่งช้าหักวันละ 10 คะแนน · ไม่รับหลังอาทิตย์ 3 ม.ค. 2570 เวลา 23:59 · ชิ้นที่ขาดได้ 0",
        ],
        "review_questions": [
            "รู้สึกตามเป้าหมาย \"ไป ___\" ไหม",
            "เอาโลโก้ออกแล้วยังดูออกไหมว่าเป็นแบรนด์นี้ และไม่เหมือนคู่แข่ง",
            "นักศึกษากำกับ AI หรือปล่อยให้ AI สุ่มมา",
        ],
        "review_videos": [
            {"label": "คาบ 1 · เป้าหมาย, Perception / Competition", "url": "https://youtu.be/ngGHq44qyGk"},
            {"label": "คาบ 2 · S1–S2: Visual Component, หรู, healthy", "url": "https://youtu.be/3gnxKa8bdDo"},
            {"label": "คาบ 3 · S1: Reverse engineering, moodboard", "url": "https://youtu.be/cS7VaBTgjhc"},
            {"label": "คาบ 4 · S1, S4: สี, Symbolic, เครื่องหมายการค้า", "url": "https://youtu.be/FlseN2edpyc"},
            {"label": "21/9/69 · S5: AI แบบ CLI, รีเสิร์ชแบรนด์, backdrop", "url": "https://youtu.be/w8JCR9V7T0w"},
            {"label": "12/10/69 · S3, คลิป: หน้าที่ของกราฟิก, motion แบบ JS", "url": "https://youtu.be/uUOZaYXT8pQ"},
            {"label": "19/10/69 · คลิป: ผู้กำกับ, Remotion, เสียง 3 ชั้น", "url": "https://youtu.be/RFvIZ4Aiy2I"},
            {"label": "9/11/69 · คลิป: BPM บีต, Suno, ลิขสิทธิ์เสียง", "url": "https://youtu.be/h0J2t6473Rw"},
            {"label": "23/11/69 · คลิป: ตัดตรงบีต, 2.5D, keyframe, Reanimate", "url": "https://youtu.be/cG4gra74few"},
        ],
        "rubric": [
            {"id": "goal_s1", "label": "1. เป้าหมาย + Brand Board (S1)", "max_score": 15},
            {"id": "stills_s2_s5", "label": "2. ภาพนิ่ง S2–S5", "max_score": 35},
            {"id": "motion_clip", "label": "3. คลิป Motion Graphic", "max_score": 35},
            {"id": "consistency", "label": "4. ทั้งชุดเป็นแบรนด์เดียวกัน", "max_score": 10},
            {"id": "captions_complete", "label": "5. คำประกอบ + ส่งครบ", "max_score": 5},
        ],
        "prompts": [],
    },
    {
        "slug": "zbs04-69-1",
        "faculty_slug": "intaka-piriyakul",
        "course_code": "ZBS04",
        "semester": "1/2569",
        "title": "Term Work: ปฏิบัติการวิจัยตลาดเชิงคุณภาพ 4 เรื่อง",
        "subtitle": "งานกลุ่ม 1–5 คน (100 คะแนน) · ส่งเป็นข้อความ + ลิงก์ Google Drive / PDF สาธารณะ (ข้อมูลดิบ 4 เรื่อง + ตารางคู่แข่ง + Insight 1 หน้า + รูปหลักฐานลงพื้นที่)",
        "template_type": "qual_research_4topics",
        "submission_mode": "group",
        "max_group_size": 5,
        "sort_order": 20,
        "active": True,
        "accepting_submissions": True,
        "deadline_at": None,
        "hard_cutoff_at": None,
        "late_penalty_per_day": 0,
        "grading_scale": "100 คะแนน (เน้นข้อมูลดิบภาคสนาม + โควตาตามขนาดกลุ่ม + Insight 1 หน้า)",
        "brief_intro": (
            "ลงพื้นที่เก็บข้อมูลดิบภาคสนามจริงใน 4 เรื่องหลัก (Customer Behavior, Image/Perception, "
            "Customer Journey Map, Competitor Analysis) ด้วยหัวข้อเดียวกัน แล้วสกัด Insight 1 หน้า "
            'เพื่อตอบว่า "ถ้าจะเปิดกิจการนี้เอง ต้องทำอะไรบ้าง"'
        ),
        "deliverables": [
            {"code": "1", "name": "ข้อมูลกลุ่ม + หัวข้อ & ระดับ", "detail": "รายชื่อ รหัส หน้าที่สมาชิก (1–5 คน) และเลือกระดับ Brand / Product / Customer Solution"},
            {"code": "2", "name": "ข้อมูลดิบ 4 เรื่อง (40 คะแนน)", "detail": "Behavior · Image/Perception (Unaided+Aided) · Journey (Touch+Pain Point) · Competitor Matrix"},
            {"code": "3", "name": "Insight 1 หน้า (20 คะแนน)", "detail": "ถ้าจะเปิดกิจการนี้เอง ต้องทำอะไรบ้าง (Pain Point หลัก · จุดแข็งที่จะสู้ · ข้อควรระวังทดสอบเชิงปริมาณต่อ)"},
            {"code": "4", "name": "หลักฐานลงพื้นที่ (15 คะแนน)", "detail": "แนบลิงก์ Google Drive สาธารณะ (รูปคนละ 2–3 ภาพ เบลอหน้าผู้ให้สัมภาษณ์ + แคปรีวิว 1–3 ดาว)"},
        ],
        "rules": [
            "ทำกลุ่ม 1–5 คน · สมาชิก 1 คน = 5 ตัวอย่างภาคสนาม (1->5, 2->10, 3->15, 4->20, 5->25 คน)",
            "อย่างน้อยครึ่งหนึ่งของตัวอย่างภาคสนามต้องเป็นคนที่ไม่รู้จัก (ไม่ใช่เพื่อน/คนสนิท)",
            "ใช้ตัวเองเป็นตัวอย่าง (Ethnography) ได้ไม่เกินคนละ 1 และต้องอยู่ในกลุ่มเป้าหมายจริงเท่านั้น",
            "คู่แข่งทางตรงตามขนาดกลุ่ม: 1 คน=2 · 2 คน=3 · 3 คน=3–4 · 4 คน=4 · 5 คน=5 เจ้า (รีวิวเสริมแนะนำ 30/50/80/100/150+)",
            "Image / Perception ต้องสัมภาษณ์เท่านั้น (สังเกตอย่างเดียวไม่ได้) ถามทั้ง Unaided และ Aided ห้ามถามชี้นำ",
            "ห้ามมโนข้อมูลลูกค้าหรือคู่แข่ง AI ช่วยวางแผน/จัดระเบียบได้ แต่ห้ามแต่งคำตอบและต้องแนบต้นฉบับถ้าใช้ AI ช่วยสรุป",
            "ไฟล์ PDF และโฟลเดอร์รูปหลักฐานบน Google Drive ต้องเปิดสิทธิ์ 'ทุกคนที่มีลิงก์ดูได้' (Public) และเบลอหน้าผู้ให้สัมภาษณ์ทุกภาพ",
        ],
        "review_questions": [
            "ข้อมูลดิบครบทั้ง 4 เรื่องจากภาคสนามจริงหรือไม่ (ไม่ได้สรุปสั้นลอยๆ หรือให้ AI แต่ง)",
            "จำนวนตัวอย่าง คนไม่รู้จัก และการเทียบคู่แข่งครบตามโควตาขนาดกลุ่มหรือไม่",
            "Insight 1 หน้าบอกได้ชัดไหมว่าถ้าเปิดกิจการเองต้องทำอะไรและต่อยอดวิจัยเชิงปริมาณอย่างไร",
        ],
        "review_videos": [],
        "rubric": [
            {"id": "raw_data_4", "label": "1. ความครบและคุณภาพของข้อมูลดิบ 4 เรื่อง", "max_score": 40},
            {"id": "quota_sample", "label": "2. จำนวนตัวอย่างและคู่แข่งครบตามขนาดกลุ่ม ตรงกลุ่มเป้าหมาย มีคนไม่รู้จักตามเกณฑ์", "max_score": 25},
            {"id": "insight_onepage", "label": "3. ความเฉียบคมของ Insight 1 หน้า", "max_score": 20},
            {"id": "evidence_division", "label": "4. หลักฐานลงพื้นที่และการแบ่งงาน", "max_score": 15},
        ],
        "prompts": ZBS04_PROMPTS,
    },
    {
        "slug": "digital-marketing-69-1",
        "faculty_slug": "intaka-piriyakul",
        "course_code": "Digital Marketing",
        "semester": "1/2569",
        "title": "Term Work: SEO + บันทึกปฏิบัติการ Digital Marketing 8 สัปดาห์ & วิเคราะห์เคสเพื่อน",
        "subtitle": "งานเดี่ยว · งานที่ 1 SEO (Landing Page + Keyword) + งานที่ 2 บันทึกปฏิบัติการ 8 สัปดาห์ (ส่งเท่าที่มีและกลับมาเพิ่มทีหลังได้) + รอบ 2 รับเคสเพื่อนมาวิเคราะห์ปัญหาและทางแก้จริง",
        "template_type": "digital_marketing_8w",
        "submission_mode": "individual",
        "max_group_size": 1,
        "sort_order": 30,
        "active": True,
        "accepting_submissions": True,
        "deadline_at": "2026-12-30T23:59:59+07:00",
        "hard_cutoff_at": "2027-01-06T23:59:59+07:00",
        "late_penalty_per_day": 5,
        "grading_scale": "A ≥ 80 · B+ 75 · B 70 · C+ 65 · C 60 · D+ 55 · D 50 · F < 50",
        "brief_intro": (
            "Term Work เดี่ยว 2 งานหลัก + รอบวิเคราะห์เคสเพื่อน: งานที่ 1 ทดสอบ SEO ให้ Landing Page ติดค้นหา Google "
            "ด้วย Target Keyword (ขั้นต่ำชื่อแบรนด์ต้องเจอ และดันคำเฉพาะทางให้ติดหน้า 1–3/5) · "
            "งานที่ 2 ปั้น Digital Marketing บนหัวข้อจริงหรือต่อยอดจากฐานเดิม 8 สัปดาห์ (วัดที่ Growth จากฐานเดิม · การเลือก Target และ Platform · "
            "กลยุทธ์ Present Value [Performance] กับ Engage [CRM / Product Demo / Storytelling / Tool-Utility / Brand as Publisher] · "
            "และส่งเท่าที่มีแล้วกลับมาเพิ่มสัปดาห์ถัดไปได้ตลอด) · รอบ 2 นำงานของเพื่อนไปวิเคราะห์ว่าผลลัพธ์เป็นอย่างไร ปัญหาที่แท้จริงคืออะไร และต้องแก้อย่างไร"
        ),
        "deliverables": [
            {"code": "SEO", "name": "งานที่ 1 · SEO (20 คะแนน)", "detail": "Landing Page URL (เว็บ/บล็อก/เพจ) + Target Keyword(s) อย่างน้อย 1 คำ + บันทึกการทำ On-page / Off-page / Submit & เช็กอันดับ Google"},
            {"code": "SETUP", "name": "กรอบ Topic · Target · Platform (15 คะแนน)", "detail": "หัวข้อ/แบรนด์/Personal Branding · Baseline เดิม · Target Audience & Gen · Platform Selection · Value vs Engage / 4 Content Types"},
            {"code": "W1–W8", "name": "บันทึกปฏิบัติการ 8 สัปดาห์ + แนบรูป Metric & คำบรรยาย (45 คะแนน)", "detail": "ส่งเท่าที่มีก่อนได้ ระบุแต่ละ Week: ทำอะไร · จุดประสงค์ · แนบรูป Metric/กราฟ + พิมพ์คำบรรยายผลลัพธ์ · ตีความผลจาก Metric · Correction"},
            {"code": "PEER", "name": "รอบ 2 · วิเคราะห์เคสเพื่อน (20 คะแนน)", "detail": "หลังส่งงาน ระบบจะสุ่มแจกเคสเพื่อนให้นิสิตวิเคราะห์: ผลที่ทำไปเป็นยังไง · จริงๆ ปัญหา (Root Cause) คืออะไร · ควรแก้ปัญหาที่แก้จริงยังไง"},
        ],
        "rules": [
            "งานเดี่ยวเท่านั้น (ห้ามทำซ้ำกัน) · แต่ละสัปดาห์ส่งเท่าที่มีก่อนแล้วกลับมาอัปเดตเพิ่ม Week ถัดไปได้ตลอดจนถึงวันปิดรับ",
            "งาน SEO ต้องใช้เวลารอ Google Index อย่างน้อย 3–4 สัปดาห์ (ทำไฟลนก้นก่อนส่งไม่ทัน) ขั้นต่ำค้นชื่อแบรนด์/ร้านตรงๆ ต้องเจอ และควรดัน Target Keyword ให้ติดหน้า 1–3 (อย่างช้าไม่เกินหน้า 5)",
            "ใช้ AI ช่วยผลิตสื่อ/คลิป/โค้ด/Landing Page (เช่น Antigravity / Claude / ChatGPT / Suno) ได้เต็มที่ แต่คนต้องเป็นคนกำกับ Strategy และ Target",
            "อาจารย์วัดที่ Growth / Improvement จากฐานเดิม (ตัดฐานเดิมออก ดูส่วนที่งอกเพิ่ม), การใช้ Metric ที่สอดคล้องกับจุดประสงค์, และการจับปัญหา+วิธีแก้ (Correction) ไม่ใช่ตัวเลขสวยลอยๆ",
            "ห้ามแต่งตัวเลข Metric ปลอม — หากยอดตกหรือ Bounce Rate สูง ให้วิเคราะห์สาเหตุจริง (เช่น Content Quality / ผิด Platform / ผิด Target / ผิดประเภท Content)",
            "รอบ 2 (Peer Case Audit): อ่านข้อมูล 8 สัปดาห์และ Metrics จากเคสที่ได้รับมอบหมาย แล้ววินิจฉัยปัญหาแท้จริงและแผนแก้ที่ทำได้จริงโดยอ้างอิงตัวเลขจากเคสนั้น",
        ],
        "review_questions": [
            "เสิร์ช Target Keyword และชื่อแบรนด์ของนิสิตบน Google แล้วเจอ Landing Page จริงในหน้า 1–5 หรือไม่",
            "Target Audience, Platform Selection และ Content Type (Demo / Storytelling / Utility / Publisher / CRM) สอดคล้องกันไหม",
            "นิสิตเลือก Metric อิสระที่วัดจุดประสงค์ของสัปดาห์นั้นจริง และตีความผลโดยชี้ไปที่ตัว Metric ได้ถูกต้องหรือไม่",
            "จาก Week 1 ถึง Week 8 เห็นการจับปัญหาจริง การปรับแก้ (Correction) และ Improvement หรือไม่ และรอบ 2 แยกอาการกับต้นตอปัญหาของเพื่อนขาดหรือไม่",
        ],
        "review_videos": [
            {"label": "คลิปสั่งงาน Term Work · Digital Marketing (80 นาที)", "url": "https://www.youtube.com/watch?v=9lQ2WQiKpos"},
        ],
        "rubric": [
            {"id": "seo_ranking", "label": "1. งาน SEO: Landing Page + Target Keyword ติดค้นหา Google (หน้า 1–3/5)", "max_score": 20},
            {"id": "strategy_fit", "label": "2. กรอบ Topic · Target · Platform Selection & กลยุทธ์ Value / Engage", "max_score": 15},
            {"id": "weekly_log_metrics", "label": "3. บันทึกปฏิบัติการ 8 สัปดาห์ + รูปหลักฐาน Metric & คำบรรยายผล", "max_score": 25},
            {"id": "diagnosis_correction", "label": "4. การจับปัญหาตัวเองเป็น & แนวทาง Correction / Growth จากฐานเดิม", "max_score": 20},
            {"id": "peer_case_audit", "label": "5. รอบ 2: วิเคราะห์เคสเพื่อน — สรุปผล ปัญหาแท้จริง และทางแก้ที่ใช้ได้จริง", "max_score": 20},
        ],
    },
    {
        "slug": "market-research-69-1",
        "faculty_slug": "intaka-piriyakul",
        "course_code": "Market Research",
        "semester": "1/2569",
        "title": "Term Work: วิจัยตลาดครบวงจร (Qual → Quant n≥400 + Brand Health & Conjoint)",
        "subtitle": "งานกลุ่ม · ต่อยอดข้อมูลดิบเชิงคุณภาพ → สังเคราะห์ Insight → แบบสอบถามเชิงปริมาณ (Google Form, Taro Yamane n≥400 / เป้า 500) + งานเฉพาะเรื่อง Brand Health Check & Conjoint + พรีเซนต์ออนไลน์",
        "template_type": "market_research_full",
        "submission_mode": "group",
        "max_group_size": 6,
        "sort_order": 40,
        "active": True,
        "accepting_submissions": True,
        "deadline_at": "2027-01-15T23:59:59+07:00",
        "hard_cutoff_at": "2027-01-20T23:59:59+07:00",
        "late_penalty_per_day": 5,
        "grading_scale": "A ≥ 80 · B+ 75 · B 70 · C+ 65 · C 60 · D+ 55 · D 50 · F < 50",
        "brief_intro": (
            "ต่อยอดงานวิจัยเชิงคุณภาพสู่การพิสูจน์เชิงปริมาณ: (1) รวบรวมข้อมูลดิบเชิงคุณภาพทั้งกองเข้าโฟลเดอร์ให้ครบ "
            "และให้ AI สังเคราะห์ Insight เฉพาะจากเอกสารในโปรเจกต์ (ห้ามเติมข้อมูลนอกเอกสาร) ครบทุกหัวข้อที่เรียน "
            "(Behavior · Image · Segment · Journey · Competitor) · (2) แปลง Insight เป็นแบบสอบถาม Google Form เพื่อตรวจว่า "
            "'จริงหรือไม่ และจริงแค่ไหน (%)' ด้วยกลุ่มตัวอย่างตามเกณฑ์ Taro Yamane (n≥400, แนะนำ 500 เพื่อให้ทำ Segmentation ได้) · "
            "(3) ทำหัวข้อหลักเสร็จแล้วต่อด้วยงานเฉพาะเรื่อง 2 ตัวบน swumkt.org (Brand Health Check และ Conjoint Analysis) · "
            "(4) สรุปคำแนะนำเชิงธุรกิจ (ควรทำ / ไม่ควรทำ) และพรีเซนต์ออนไลน์หลังสอบ Final 2 สัปดาห์"
        ),
        "deliverables": [
            {"code": "QUAL", "name": "1. กองข้อมูลดิบเชิงคุณภาพ & Key Insights (20 คะแนน)", "detail": "โฟลเดอร์ Google Drive Public รวมไฟล์สัมภาษณ์/สังเกต/ถอดความทั้งหมด (ห้ามส่งสรุปย่ออย่างเดียว) + Key Insights รอบแรก"},
            {"code": "SURVEY", "name": "2. แบบสอบถามเชิงปริมาณ Google Form (20 คะแนน)", "detail": "ตั้งคำถามเพื่อคอนเฟิร์ม Insight รอบแรก · เลือกชนิดคำถามให้ถูก (เลือก 1 / Checkbox / กรอกเลขหรือซอยช่วงถี่) · แบ่งหน้าไม่ให้คนตอบล้า"},
            {"code": "DATA", "name": "3. ข้อมูลดิบคำตอบจริง Taro Yamane n≥400 / 500 (20 คะแนน)", "detail": "ตารางคำตอบดิบ Google Sheet Public + ระบุจำนวน n จริงเทียบเกณฑ์ Taro Yamane (±5% = 400 หรือตาม N · แนะนำ 500 เพื่อทำ Segment)"},
            {"code": "TOOLS", "name": "4. งานเฉพาะเรื่องบน swumkt.org (25 คะแนน)", "detail": "ทำ Brand Health Check และ Conjoint Analysis บนเว็บ swumkt.org พร้อมแนบลิงก์ผลการศึกษา"},
            {"code": "PRESENT", "name": "5. รายงานสรุป & พรีเซนต์ออนไลน์ (15 คะแนน)", "detail": "รายงานผลเชิงปริมาณ (จริงแค่ไหน %) + สิ่งที่ธุรกิจควรทำ/ไม่ควรทำ + คลิปพรีเซนต์ออนไลน์หรือสไลด์นำเสนอ"},
        ],
        "rules": [
            "งานกลุ่ม (1–6 คน) — ควรมีอย่างน้อย 1 เครื่องคอมพิวเตอร์ในกลุ่มเพื่อจัดการข้อมูลทั้งโฟลเดอร์ด้วย AI แบบ CLI / Google Apps Script (iPad ทำงานส่วนนี้ได้จำกัด)",
            "ข้อมูลเชิงคุณภาพต้องส่งเป็น \"ข้อมูลดิบทั้งกอง\" (ไฟล์สัมภาษณ์ เสียง รูป ถอดความ) ไม่ใช่สรุปมาไฟล์เดียว เพื่อกันประเด็นตกหล่น",
            "ตอนใช้ AI สังเคราะห์ Insight หรือวิเคราะห์คู่แข่ง ต้องกำกับชัดเจนว่า \"อ้างอิงเฉพาะข้อมูลในโฟลเดอร์โปรเจกต์ ห้ามแต่งข้อมูลจากข้างนอกมาเติม\"",
            "การออกแบบ Google Form: คำถามเชิงตัวเลข (เช่น รายได้ ราคา) ควรถามเป็นตัวเลขหรือซอยช่วงถี่ๆ เพื่อไม่ให้ Detail หาย และแบ่งเป็นหน้าย่อยไม่ให้ผู้ตอบล้าจนตอบมั่วช่วงท้าย",
            "ขนาดตัวอย่างตาม Taro Yamane (±5%): ประชากรทั่วไป/ไม่ทราบยอด (Infinite) ขั้นต่ำ n ≥ 400 (แนะนำเก็บ 500 คนเพื่อให้วิเคราะห์แยก Segment ได้) · ประชากรจำกัด (Finite) เช่น N=500 ใช้ ≥223, N=1,000 ใช้ ≥286",
            "เมื่อทำหัวข้อหลักจบแล้ว ให้สร้างและเก็บข้อมูลเฉพาะเรื่อง 2 ตัวแยกเพิ่มเติมบน swumkt.org คือ Brand Health Check และ Conjoint Analysis",
            "กำหนดส่ง & พรีเซนต์: ภายใน 2 สัปดาห์หลังสอบ Final สามารถพรีเซนต์สดออนไลน์หรือส่งคลิป/สื่อพรีเซนต์ที่จัดทำขึ้นได้",
        ],
        "review_questions": [
            "โฟลเดอร์ข้อมูลดิบเชิงคุณภาพมีหลักฐานครบทุกหัวข้อที่เรียน (Behavior · Image · Segment · Journey · Competitor) และคอนเฟิร์มประเด็นสำคัญรอบแรกหรือไม่",
            "แบบสอบถาม Google Form คอนเฟิร์ม Insight จริง ชนิดคำถาม/ช่วงตัวเลขละเอียดพอ และความยาวไม่ทำให้คนตอบมั่วหรือไม่",
            "จำนวนตัวอย่าง n ผ่านเกณฑ์ Taro Yamane (n≥400 หรือตาม Finite N) พร้อมผลทั้ง 'จริงไหม' และ 'จริงแค่ไหน (%)' และทำครบ Brand Health + Conjoint หรือยัง",
            "ข้อสรุปบอกได้ชัดไหมว่า จากข้อเท็จจริงของลูกค้า/คู่แข่ง ธุรกิจ 'ควรทำอะไร' และ 'ไม่ควรทำอะไร'",
        ],
        "review_videos": [
            {"label": "คาบ 11/11/69 (ตอน 1) · กอง Raw Data → AI Synthesis → สร้าง Google Form ด้วย Apps Script", "url": "https://drive.google.com/file/d/1zkx050P8z0HdL61dHQnQk8u0Kgn0TWEU/view?usp=sharing"},
            {"label": "คาบ 11/11/69 (ตอน 2) · ออกแบบคำถาม · Taro Yamane (n≥400/500) · Brand/Conjoint · พรีเซนต์", "url": "https://youtu.be/AM5MxrzMQaU"},
        ],
        "rubric": [
            {"id": "qual_synthesis", "label": "1. ข้อมูลดิบเชิงคุณภาพ (Raw Data) & การสังเคราะห์ Key Insights ครบหัวข้อ", "max_score": 20},
            {"id": "survey_design", "label": "2. แบบสอบถามเชิงปริมาณ (คอนเฟิร์ม Insight · ชนิดคำถาม/ช่วงตัวเลขเหมาะ · ไม่ล้า)", "max_score": 20},
            {"id": "sample_size_data", "label": "3. การเก็บข้อมูล & ขนาดตัวอย่างตามเกณฑ์ Taro Yamane (n≥400/500) + ข้อมูลดิบจริง", "max_score": 20},
            {"id": "quant_brand_conjoint", "label": "4. การวิเคราะห์ผลเชิงปริมาณ (จริงแค่ไหน %) + Brand Health Check & Conjoint", "max_score": 25},
            {"id": "strategy_presentation", "label": "5. ข้อเสนอแนะเชิงกลยุทธ์ (ควรทำ/ไม่ควรทำ) & การนำเสนอออนไลน์ / สื่อพรีเซนต์", "max_score": 15},
        ],
    },
]


async def _safe_index(coll, keys, **kwargs):
    try:
        await coll.create_index(keys, background=True, **kwargs)
    except OperationFailure as e:
        log.warning(f"[COURSEWORK] Index notice on {coll.name} {keys}: {e}")


async def seed_faculty_courses(db) -> Dict[str, Any]:
    """Ensure indexes and idempotently seed Graphic for Marketing & ZBS04 (69-1)."""
    await _safe_index(db.faculty_courses, "slug", unique=True)
    await _safe_index(db.faculty_courses, [("faculty_slug", 1), ("sort_order", 1)])
    await _safe_index(db.coursework_submissions, [("course_slug", 1), ("user_id", 1)], unique=True)
    await _safe_index(db.coursework_submissions, [("course_slug", 1), ("status", 1), ("submitted_at", -1)])
    await _safe_index(db.coursework_images, "id", unique=True)
    await _safe_index(db.coursework_images, [("owner_id", 1), ("created_at", -1)])

    now_s = _iso(_now())
    inserted = 0
    for c in SEED_COURSES:
        doc = {**c, "created_at": now_s, "updated_at": now_s}
        res = await db.faculty_courses.update_one(
            {"slug": c["slug"]},
            {"$setOnInsert": doc},
            upsert=True,
        )
        if res.upserted_id is not None:
            inserted += 1
    # Non-destructive sync: update graphic subtitle & rules if still on an earlier default
    old_graphic_subtitles = [
        "ส่งรายชิ้นด้วยลิงก์ YouTube (S1–S5 + คลิป Motion Graphic) พร้อมคำบรรยายแยกแต่ละชิ้น และรายชื่อผู้ส่ง/สมาชิกกลุ่ม",
        "งานเดี่ยว 100 คะแนน · ส่งเป็นสื่อเท่านั้น (ภาพนิ่ง 5 ชิ้น S1–S5 + คลิป Motion Graphic 15–30 วิ + คำประกอบสั้นๆ) ไม่ต้องทำรายงาน",
        "ส่งไฟล์งานหลัก + 5 สถานการณ์ + คลิป 1–3 นาที",
    ]
    await db.faculty_courses.update_one(
        {
            "slug": "graphic-for-marketing-69-1",
            "subtitle": {"$in": old_graphic_subtitles},
        },
        {
            "$set": {
                "subtitle": SEED_COURSES[0]["subtitle"],
                "rules": SEED_COURSES[0]["rules"],
                "updated_at": now_s,
            }
        },
    )
    # Non-destructive sync: update digital marketing W1-W8 deliverable/rubric if still on initial copy
    dm_seed = next(c for c in SEED_COURSES if c["slug"] == "digital-marketing-69-1")
    await db.faculty_courses.update_one(
        {
            "slug": "digital-marketing-69-1",
            "deliverables.name": "บันทึกปฏิบัติการ 8 สัปดาห์ + Metrics อิสระ (45 คะแนน)",
        },
        {
            "$set": {
                "deliverables": dm_seed["deliverables"],
                "rubric": dm_seed["rubric"],
                "updated_at": now_s,
            }
        },
    )
    return {"inserted": inserted, "total_seed": len(SEED_COURSES)}


# ---------------------------------------------------------------------------
# Pydantic schemas
# ---------------------------------------------------------------------------

class RubricItemIn(BaseModel):
    id: str = Field(..., min_length=1, max_length=40)
    label: str = Field(..., min_length=1, max_length=200)
    max_score: float = Field(..., gt=0, le=100)


class CourseCreateIn(BaseModel):
    faculty_slug: str = Field(..., min_length=2, max_length=80)
    slug: Optional[str] = Field(None, max_length=80)
    course_code: str = Field(..., min_length=1, max_length=80)
    semester: str = Field("1/2569", min_length=1, max_length=40)
    title: str = Field(..., min_length=2, max_length=200)
    subtitle: str = Field("", max_length=500)
    brief_intro: str = Field("", max_length=2000)
    template_type: str = Field("general_submission")
    submission_mode: str = Field("individual")
    max_group_size: int = Field(1, ge=1, le=20)
    deadline_at: Optional[str] = None
    hard_cutoff_at: Optional[str] = None
    late_penalty_per_day: float = Field(0, ge=0, le=100)
    accepting_submissions: bool = True
    active: bool = True
    sort_order: int = 50
    rubric: Optional[List[RubricItemIn]] = None
    rules: Optional[List[str]] = None
    deliverables: Optional[List[Dict[str, str]]] = None


class CourseUpdateIn(BaseModel):
    course_code: Optional[str] = Field(None, min_length=1, max_length=80)
    semester: Optional[str] = Field(None, min_length=1, max_length=40)
    title: Optional[str] = Field(None, min_length=2, max_length=200)
    subtitle: Optional[str] = Field(None, max_length=500)
    brief_intro: Optional[str] = Field(None, max_length=2000)
    submission_mode: Optional[str] = None
    max_group_size: Optional[int] = Field(None, ge=1, le=20)
    deadline_at: Optional[str] = None
    hard_cutoff_at: Optional[str] = None
    late_penalty_per_day: Optional[float] = Field(None, ge=0, le=100)
    accepting_submissions: Optional[bool] = None
    active: Optional[bool] = None
    sort_order: Optional[int] = None
    rubric: Optional[List[RubricItemIn]] = None
    rules: Optional[List[str]] = None


class SubmissionUpsertIn(BaseModel):
    action: str = Field("draft")
    student_id: Optional[str] = Field("", max_length=40)
    student_name: Optional[str] = Field("", max_length=160)
    section: Optional[str] = Field("", max_length=40)
    payload: Dict[str, Any] = Field(default_factory=dict)


class GradeSubmissionIn(BaseModel):
    scores: Dict[str, float] = Field(default_factory=dict)
    late_penalty: float = Field(0, ge=0, le=100)
    feedback: str = Field("", max_length=4000)
    status: str = Field("graded")


class BatchGradeItemIn(BaseModel):
    submission_id: str = Field(..., min_length=1, max_length=120)
    scores: Dict[str, float] = Field(default_factory=dict)
    late_penalty: Optional[float] = Field(None, ge=0, le=100)
    feedback: str = Field("", max_length=4000)
    status: str = Field("graded")


class BatchGradeIn(BaseModel):
    items: List[BatchGradeItemIn] = Field(default_factory=list, max_length=500)


class LegacyGradeItemIn(BaseModel):
    content_id: str = Field(..., min_length=1, max_length=120)
    score: float = Field(..., ge=0, le=100)
    grade: Optional[str] = Field(None, max_length=8)
    feedback: str = Field("", max_length=4000)


class LegacyBatchGradeIn(BaseModel):
    items: List[LegacyGradeItemIn] = Field(default_factory=list, max_length=500)


class PeerAssignIn(BaseModel):
    mode: str = Field("random")
    reveal_author: bool = False
    include_draft: bool = False
    overwrite: bool = False
    manual_pairs: Optional[List[Dict[str, str]]] = None


class CourseworkImageIn(BaseModel):
    data_url: str = Field(..., min_length=10, max_length=2_200_000)


def _sanitize_peer_case(peer_sub: Dict[str, Any], case_code: str, reveal_author: bool) -> Dict[str, Any]:
    """Return a sanitized peer submission view for Phase 2 analysis."""
    pp = peer_sub.get("payload") if isinstance(peer_sub.get("payload"), dict) else {}
    weeks_raw = pp.get("weeks") if isinstance(pp.get("weeks"), list) else []
    weeks_sorted = sorted(
        [w for w in weeks_raw if isinstance(w, dict)],
        key=lambda w: int(w.get("week") or 0),
    )
    author_label = (
        f"{peer_sub.get('student_id') or ''} {peer_sub.get('student_name') or ''}".strip()
        if reveal_author
        else f"เคสเพื่อน {case_code} (ไม่เปิดเผยชื่อ)"
    )
    return {
        "case_code": case_code,
        "author_label": author_label,
        "seo": pp.get("seo") if isinstance(pp.get("seo"), dict) else {},
        "project": pp.get("project") if isinstance(pp.get("project"), dict) else {},
        "weeks": weeks_sorted,
        "weeks_logged": (peer_sub.get("metrics") or {}).get("weeks_logged", 0),
        "submitted_at": peer_sub.get("submitted_at"),
    }


def _extract_submission_urls(course: Dict[str, Any], payload: Dict[str, Any]) -> List[Dict[str, str]]:
    """Collect every non-empty URL inside a coursework payload with a clear label."""
    p = payload if isinstance(payload, dict) else {}
    urls: List[Dict[str, str]] = []
    works = p.get("works") if isinstance(p.get("works"), list) else []
    for w in works:
        if not isinstance(w, dict):
            continue
        code_lbl = f"{w.get('code') or ''} {w.get('title') or ''}".strip() or "ชิ้นงาน"
        for idx, im in enumerate(w.get("images") or [], 1):
            if isinstance(im, dict) and str(im.get("url") or "").strip():
                cap = str(im.get("caption") or "").strip()
                lbl = f"{code_lbl} · รูป #{idx}" + (f" ({cap})" if cap else "")
                urls.append({"label": lbl, "url": str(im["url"]).strip()})
        u = str(w.get("youtube_url") or w.get("url") or "").strip()
        if u:
            urls.append({"label": code_lbl, "url": u})
    # Digital Marketing 8-week URLs (SEO, Channel, Week 1-8 evidence, Peer Audit)
    seo = p.get("seo") if isinstance(p.get("seo"), dict) else {}
    project = p.get("project") if isinstance(p.get("project"), dict) else {}
    peer_audit = p.get("peer_audit") if isinstance(p.get("peer_audit"), dict) else {}
    for label, raw_u in (
        ("SEO · Landing Page", seo.get("landing_url")),
        ("SEO · หลักฐานอันดับ/Search", seo.get("proof_url")),
        ("Digital MKT · ช่องทางหลัก", project.get("channel_url")),
        ("Peer Audit · ลิงก์เพิ่มเติม", peer_audit.get("extra_url")),
    ):
        u = str(raw_u or "").strip()
        if u:
            urls.append({"label": label, "url": u})
    for w in (p.get("weeks") if isinstance(p.get("weeks"), list) else []):
        if isinstance(w, dict):
            for idx, im in enumerate(w.get("metric_images") or [], 1):
                if isinstance(im, dict) and str(im.get("url") or "").strip():
                    cap = str(im.get("caption") or "").strip()
                    lbl = f"Week {w.get('week') or '?'} · รูป Metric #{idx}" + (f" ({cap})" if cap else "")
                    urls.append({"label": lbl, "url": str(im["url"]).strip()})
            u = str(w.get("evidence_url") or "").strip()
            if u:
                urls.append({"label": f"Week {w.get('week') or '?'} · หลักฐาน/กราฟ", "url": u})
    # Market Research Full URLs
    for label, raw_u in (
        ("Qual Raw Data Folder", p.get("qual_folder_url")),
        ("Google Form (แบบสอบถาม)", p.get("survey_form_url")),
        ("Raw Survey Responses (Sheet/CSV)", p.get("raw_responses_url")),
        ("Brand Health Check (swumkt.org)", p.get("brand_study_url")),
        ("Conjoint Analysis (swumkt.org)", p.get("conjoint_study_url")),
        ("Final Report / Slides", p.get("report_url")),
        ("Online Presentation Video", p.get("presentation_url")),
    ):
        u = str(raw_u or "").strip()
        if u:
            urls.append({"label": label, "url": u})
    for key, label in (
        ("work_url", "ไฟล์งาน / Google Drive PDF"),
        ("evidence_url", "โฟลเดอร์หลักฐาน / รูปลงพื้นที่"),
        ("stills_url", "ไฟล์ภาพนิ่ง (Stills)"),
        ("youtube_url", "คลิปหลัก (YouTube)"),
        ("main_work_url", "งานหลัก"),
        ("brief_pdf_url", "Brief PDF"),
        ("evidence_folder_url", "โฟลเดอร์หลักฐาน"),
        ("report_pdf_url", "รายงาน PDF"),
        ("raw_data_url", "ข้อมูลดิบ"),
        ("url", "ลิงก์งาน"),
    ):
        u = str(p.get(key) or "").strip()
        if u and not any(item["url"] == u and item["label"] == label for item in urls):
            urls.append({"label": label, "url": u})
    return urls


def _submission_stats_and_filter(
    all_subs: List[Dict[str, Any]],
    status: Optional[str],
    q: Optional[str],
    *,
    include_draft: bool = True,
) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    graded_scores = [
        float(s["final_score"])
        for s in all_subs
        if s.get("status") == "graded" and s.get("final_score") is not None
    ]
    stats = {
        "total": len(all_subs),
        "submitted": sum(1 for s in all_subs if s.get("status") == "submitted"),
        "graded": sum(1 for s in all_subs if s.get("status") == "graded"),
        "revision_requested": sum(1 for s in all_subs if s.get("status") == "revision_requested"),
        "draft": sum(1 for s in all_subs if s.get("status") == "draft"),
        "late": sum(1 for s in all_subs if (s.get("late_days") or 0) > 0),
        "avg_score": round(sum(graded_scores) / len(graded_scores), 1) if graded_scores else None,
    }
    stats["ungraded"] = stats["submitted"] + stats["revision_requested"]

    filtered = all_subs
    if status == "ungraded":
        filtered = [s for s in filtered if s.get("status") in ("submitted", "revision_requested")]
    elif status and status != "all":
        filtered = [s for s in filtered if s.get("status") == status]
    elif not include_draft:
        filtered = [s for s in filtered if s.get("status") != "draft"]

    if q and q.strip():
        needle = q.strip().lower()

        def _matches(s: Dict[str, Any]) -> bool:
            p = s.get("payload") or {}
            proj = p.get("project") if isinstance(p.get("project"), dict) else {}
            seo_d = p.get("seo") if isinstance(p.get("seo"), dict) else {}
            hay = [
                s.get("student_id") or "",
                s.get("student_name") or "",
                s.get("user_email") or "",
                s.get("assigned_peer_code") or "",
                p.get("brand_name") or "",
                p.get("topic_title") or "",
                p.get("members_text") or "",
                p.get("title") or "",
                p.get("research_topic") or "",
                p.get("population_desc") or "",
                proj.get("topic") or "",
                seo_d.get("keywords") or "",
                seo_d.get("landing_url") or "",
            ]
            for m in _extract_members(p):
                hay.append(m.get("student_id") or "")
                hay.append(m.get("name") or "")
                hay.append(m.get("role") or "")
            return any(needle in str(h).lower() for h in hay)

        filtered = [s for s in filtered if _matches(s)]

    return stats, filtered


async def _apply_coursework_grade(
    db,
    course: Dict[str, Any],
    sub: Dict[str, Any],
    scores: Dict[str, float],
    late_penalty: float,
    feedback: str,
    status: str,
    grader_email: str,
) -> Dict[str, Any]:
    rubric_map = {r["id"]: float(r.get("max_score") or 0) for r in (course.get("rubric") or [])}
    cleaned_scores: Dict[str, float] = {}
    for rid, max_s in rubric_map.items():
        val = float((scores or {}).get(rid, 0) or 0)
        cleaned_scores[rid] = round(max(0.0, min(max_s, val)), 2)

    raw_score = round(sum(cleaned_scores.values()), 2)
    penalty = round(max(0.0, float(late_penalty or 0)), 2)
    final_score = round(max(0.0, raw_score - penalty), 2)
    new_status = status if status in ("graded", "revision_requested", "submitted") else "graded"
    grade = compute_grade(final_score) if new_status == "graded" else None
    now_s = _iso(_now())

    patch = {
        "scores": cleaned_scores,
        "raw_score": raw_score,
        "late_penalty": penalty,
        "final_score": final_score,
        "grade": grade,
        "feedback": _clean_text(feedback, 4000),
        "status": new_status,
        "graded_by": grader_email,
        "graded_at": now_s,
        "updated_at": now_s,
    }
    await db.coursework_submissions.update_one({"id": sub["id"]}, {"$set": patch})
    return await db.coursework_submissions.find_one({"id": sub["id"]}, {"_id": 0})


def get_coursework_routes(db, get_current_user, get_current_user_optional) -> APIRouter:
    router = APIRouter(prefix="/coursework", tags=["Coursework · ส่งงานนิสิต"])

    async def _require_instructor(u=Depends(get_current_user)):
        if not _is_instructor(u):
            raise HTTPException(403, "เฉพาะอาจารย์ผู้สอนหรือผู้ดูแลระบบเท่านั้น")
        return u

    @router.get("/faculty/{faculty_slug}")
    async def list_faculty_courses(faculty_slug: str, u=Depends(get_current_user_optional)):
        is_inst = _is_instructor(u)
        q: Dict[str, Any] = {"faculty_slug": faculty_slug}
        if not is_inst:
            q["active"] = {"$ne": False}
        courses = await db.faculty_courses.find(q, {"_id": 0}).sort([("sort_order", 1), ("created_at", -1)]).to_list(100)
        slugs = [c["slug"] for c in courses]

        my_map: Dict[str, Dict[str, Any]] = {}
        if u and slugs:
            subs = await db.coursework_submissions.find(
                {"course_slug": {"$in": slugs}, "user_id": u.id},
                {"_id": 0, "id": 1, "course_slug": 1, "status": 1, "final_score": 1,
                 "grade": 1, "submitted_at": 1, "updated_at": 1, "metrics": 1, "late_days": 1},
            ).to_list(100)
            my_map = {s["course_slug"]: s for s in subs}

        count_map: Dict[str, Dict[str, int]] = {}
        if is_inst and slugs:
            agg = await db.coursework_submissions.aggregate([
                {"$match": {"course_slug": {"$in": slugs}}},
                {"$group": {
                    "_id": {"slug": "$course_slug", "status": "$status"},
                    "n": {"$sum": 1},
                }},
            ]).to_list(500)
            for row in agg:
                sl = row["_id"]["slug"]
                st = row["_id"]["status"]
                cm = count_map.setdefault(sl, {"total": 0, "submitted": 0, "graded": 0, "draft": 0})
                n = int(row["n"])
                cm["total"] += n
                if st in cm:
                    cm[st] += n

        out = []
        for c in courses:
            item = {
                "slug": c["slug"],
                "faculty_slug": c["faculty_slug"],
                "course_code": c.get("course_code", ""),
                "semester": c.get("semester", ""),
                "title": c.get("title", ""),
                "subtitle": c.get("subtitle", ""),
                "template_type": c.get("template_type", "general_submission"),
                "submission_mode": c.get("submission_mode", "individual"),
                "max_group_size": c.get("max_group_size", 1),
                "deadline_at": c.get("deadline_at"),
                "hard_cutoff_at": c.get("hard_cutoff_at"),
                "late_penalty_per_day": c.get("late_penalty_per_day", 0),
                "accepting_submissions": c.get("accepting_submissions", True),
                "active": c.get("active", True),
                "rubric_total": sum(float(r.get("max_score") or 0) for r in (c.get("rubric") or [])),
                "my_submission": my_map.get(c["slug"]),
            }
            if is_inst:
                item["stats"] = count_map.get(c["slug"], {"total": 0, "submitted": 0, "graded": 0, "draft": 0})
            out.append(item)
        return {"items": out, "is_instructor": is_inst}

    @router.get("/courses/{course_slug}")
    async def get_course_detail(course_slug: str, u=Depends(get_current_user_optional)):
        course = await db.faculty_courses.find_one({"slug": course_slug}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")
        is_inst = _is_instructor(u)
        if not course.get("active", True) and not is_inst:
            raise HTTPException(404, "ไม่พบรายวิชานี้")
        fac = await db.faculty.find_one(
            {"slug": course["faculty_slug"]},
            {"_id": 0, "id": 1, "slug": 1, "title_th": 1, "name_th": 1, "title_en": 1, "name_en": 1},
        )
        my_sub = None
        if u:
            my_sub = await db.coursework_submissions.find_one(
                {"course_slug": course_slug, "user_id": u.id},
                {"_id": 0, "id": 1, "status": 1, "final_score": 1, "grade": 1, "submitted_at": 1, "updated_at": 1},
            )
        return {
            "course": course,
            "faculty": fac,
            "is_instructor": is_inst,
            "my_submission_summary": my_sub,
        }

    @router.post("/courses")
    async def create_course(body: CourseCreateIn, u=Depends(_require_instructor)):
        if body.template_type not in VALID_TEMPLATES:
            raise HTTPException(422, "template_type ไม่ถูกต้อง")
        fac = await db.faculty.find_one({"slug": body.faculty_slug}, {"_id": 0, "slug": 1})
        if not fac:
            raise HTTPException(404, "ไม่พบโปรไฟล์อาจารย์")
        base_slug = _slugify(body.slug or f"{body.course_code}-{body.semester}", "course")
        if not _SLUG_RE.match(base_slug):
            base_slug = f"course-{secrets.token_hex(3)}"
        slug = base_slug
        if await db.faculty_courses.find_one({"slug": slug}, {"_id": 1}):
            slug = f"{base_slug[:64]}-{secrets.token_hex(2)}"

        rubric = (
            [r.model_dump() for r in body.rubric]
            if body.rubric
            else [{"id": "overall", "label": "คะแนนรวมชิ้นงาน", "max_score": 100}]
        )
        now_s = _iso(_now())
        doc = {
            "slug": slug,
            "faculty_slug": body.faculty_slug,
            "course_code": _clean_text(body.course_code, 80),
            "semester": _clean_text(body.semester, 40),
            "title": _clean_text(body.title, 200),
            "subtitle": _clean_text(body.subtitle, 500),
            "brief_intro": _clean_text(body.brief_intro, 2000),
            "template_type": body.template_type,
            "submission_mode": "group" if body.submission_mode == "group" else "individual",
            "max_group_size": body.max_group_size,
            "deadline_at": body.deadline_at or None,
            "hard_cutoff_at": body.hard_cutoff_at or None,
            "late_penalty_per_day": body.late_penalty_per_day,
            "accepting_submissions": body.accepting_submissions,
            "active": body.active,
            "sort_order": body.sort_order,
            "rubric": rubric,
            "rules": [str(r).strip() for r in (body.rules or []) if str(r).strip()],
            "deliverables": body.deliverables or [],
            "review_questions": [],
            "review_videos": [],
            "prompts": [],
            "grading_scale": "A ≥ 80 · B+ 75 · B 70 · C+ 65 · C 60 · D+ 55 · D 50 · F < 50",
            "created_by": u.email,
            "created_at": now_s,
            "updated_at": now_s,
        }
        await db.faculty_courses.insert_one(dict(doc))
        doc.pop("_id", None)
        return {"course": doc}

    @router.put("/courses/{course_slug}")
    async def update_course(course_slug: str, body: CourseUpdateIn, u=Depends(_require_instructor)):
        existing = await db.faculty_courses.find_one({"slug": course_slug}, {"_id": 0})
        if not existing:
            raise HTTPException(404, "ไม่พบรายวิชานี้")
        patch: Dict[str, Any] = {"updated_at": _iso(_now())}
        data = body.model_dump(exclude_unset=True)
        for k in ("course_code", "semester", "title", "subtitle", "brief_intro", "submission_mode",
                  "max_group_size", "deadline_at", "hard_cutoff_at", "late_penalty_per_day",
                  "accepting_submissions", "active", "sort_order"):
            if k in data:
                patch[k] = data[k]
        if "rubric" in data and data["rubric"] is not None:
            patch["rubric"] = data["rubric"]
        if "rules" in data and data["rules"] is not None:
            patch["rules"] = [str(r).strip() for r in data["rules"] if str(r).strip()]
        await db.faculty_courses.update_one({"slug": course_slug}, {"$set": patch})
        updated = await db.faculty_courses.find_one({"slug": course_slug}, {"_id": 0})
        return {"course": updated}

    @router.get("/courses/{course_slug}/my-submission")
    async def get_my_submission(course_slug: str, u=Depends(get_current_user)):
        course = await db.faculty_courses.find_one(
            {"slug": course_slug},
            {"_id": 0, "slug": 1, "template_type": 1, "peer_reveal_author": 1},
        )
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")
        sub = await db.coursework_submissions.find_one(
            {"course_slug": course_slug, "user_id": u.id},
            {"_id": 0},
        )
        peer_case = None
        if sub and sub.get("assigned_peer_submission_id"):
            peer_sub = await db.coursework_submissions.find_one(
                {"course_slug": course_slug, "id": sub["assigned_peer_submission_id"]},
                {"_id": 0},
            )
            if peer_sub:
                peer_case = _sanitize_peer_case(
                    peer_sub,
                    sub.get("assigned_peer_code") or "CASE",
                    bool(course.get("peer_reveal_author", False)),
                )
        return {"submission": sub, "assigned_peer_case": peer_case}

    @router.put("/courses/{course_slug}/my-submission")
    async def upsert_my_submission(course_slug: str, body: SubmissionUpsertIn, u=Depends(get_current_user)):
        course = await db.faculty_courses.find_one({"slug": course_slug}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")
        is_inst = _is_instructor(u)
        action = "submit" if body.action == "submit" else "draft"

        existing = await db.coursework_submissions.find_one(
            {"course_slug": course_slug, "user_id": u.id},
            {"_id": 0},
        )
        if existing and existing.get("status") == "graded" and not is_inst:
            raise HTTPException(409, "อาจารย์ตรวจให้คะแนนแล้ว หากต้องการส่งแก้กรุณาให้อาจารย์เปิดสถานะส่งแก้")

        now_dt = _now()
        now_s = _iso(now_dt)
        if action == "submit" and not is_inst:
            if not course.get("accepting_submissions", True):
                raise HTTPException(403, "ขณะนี้ปิดรับส่งงานในวิชานี้แล้ว")
            cutoff_dt = _parse_dt(course.get("hard_cutoff_at"))
            if cutoff_dt and now_dt > cutoff_dt:
                raise HTTPException(403, "เลยกำหนดวันปิดรับส่งงานขั้นสุดท้ายแล้ว")

        payload = body.payload if isinstance(body.payload, dict) else {}
        metrics = compute_submission_metrics(course, payload)

        student_id = _clean_text(body.student_id, 40)
        student_name = _clean_text(body.student_name or getattr(u, "full_name", "") or u.email, 160)
        section = _clean_text(body.section, 40)

        prev_status = existing.get("status") if existing else "draft"
        if action == "submit":
            new_status = "submitted"
            submitted_at = now_s
            first_submitted_at = (existing or {}).get("first_submitted_at") or now_s
        else:
            new_status = prev_status if prev_status in ("submitted", "revision_requested") else "draft"
            submitted_at = (existing or {}).get("submitted_at")
            first_submitted_at = (existing or {}).get("first_submitted_at")

        late_days = compute_late_days(submitted_at, course.get("deadline_at")) if submitted_at else 0
        per_day = float(course.get("late_penalty_per_day") or 0)
        suggested_penalty = round(late_days * per_day, 1) if late_days > 0 else 0

        sub_id = (existing or {}).get("id") or secrets.token_hex(8)
        doc = {
            "id": sub_id,
            "course_slug": course_slug,
            "faculty_slug": course["faculty_slug"],
            "template_type": course.get("template_type", "general_submission"),
            "user_id": u.id,
            "user_email": u.email,
            "student_id": student_id,
            "student_name": student_name,
            "section": section,
            "payload": payload,
            "metrics": metrics,
            "status": new_status,
            "submitted_at": submitted_at,
            "first_submitted_at": first_submitted_at,
            "late_days": late_days,
            "suggested_late_penalty": suggested_penalty,
            "assigned_peer_submission_id": (existing or {}).get("assigned_peer_submission_id"),
            "assigned_peer_code": (existing or {}).get("assigned_peer_code"),
            "assigned_peer_at": (existing or {}).get("assigned_peer_at"),
            "scores": (existing or {}).get("scores", {}),
            "raw_score": (existing or {}).get("raw_score"),
            "late_penalty": (existing or {}).get("late_penalty", 0),
            "final_score": (existing or {}).get("final_score"),
            "grade": (existing or {}).get("grade"),
            "feedback": (existing or {}).get("feedback", ""),
            "graded_by": (existing or {}).get("graded_by"),
            "graded_at": (existing or {}).get("graded_at"),
            "created_at": (existing or {}).get("created_at") or now_s,
            "updated_at": now_s,
        }
        await db.coursework_submissions.update_one(
            {"course_slug": course_slug, "user_id": u.id},
            {"$set": doc},
            upsert=True,
        )
        return {"submission": doc}

    @router.post("/courses/{course_slug}/peer-assign")
    async def assign_peer_cases(course_slug: str, body: PeerAssignIn, u=Depends(_require_instructor)):
        """Pair each student with another student's submission as their Phase 2 analysis case."""
        course = await db.faculty_courses.find_one({"slug": course_slug}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")

        eligible_statuses = ["submitted", "graded", "revision_requested"]
        if body.include_draft:
            eligible_statuses.append("draft")

        all_subs = await db.coursework_submissions.find(
            {"course_slug": course_slug, "status": {"$in": eligible_statuses}},
            {"_id": 0},
        ).sort([("student_id", 1), ("submitted_at", 1)]).to_list(2000)

        now_s = _iso(_now())
        pairs_summary: List[Dict[str, Any]] = []

        if body.mode == "manual" and body.manual_pairs:
            by_id = {s["id"]: s for s in all_subs}
            for idx, pair in enumerate(body.manual_pairs, 1):
                sid = str(pair.get("student_submission_id") or "").strip()
                pid = str(pair.get("peer_submission_id") or "").strip()
                if sid not in by_id or pid not in by_id or sid == pid:
                    raise HTTPException(422, "การจับคู่แบบ manual ไม่ถูกต้อง (ต้องไม่ซ้ำตัวเองและอยู่ในรายวิชานี้)")
                code = str(pair.get("case_code") or f"CASE-{idx:02d}").strip()
                await db.coursework_submissions.update_one(
                    {"id": sid},
                    {"$set": {
                        "assigned_peer_submission_id": pid,
                        "assigned_peer_code": code,
                        "assigned_peer_at": now_s,
                    }},
                )
                s_doc, p_doc = by_id[sid], by_id[pid]
                pairs_summary.append({
                    "student_submission_id": sid,
                    "student_id": s_doc.get("student_id"),
                    "student_name": s_doc.get("student_name"),
                    "peer_submission_id": pid,
                    "peer_student_name": p_doc.get("student_name"),
                    "case_code": code,
                })
        else:
            if len(all_subs) < 2:
                raise HTTPException(400, "ต้องมีนิสิตส่งงานอย่างน้อย 2 คนจึงจะจับคู่เคสเพื่อนได้")
            targets = all_subs if body.overwrite else [s for s in all_subs if not s.get("assigned_peer_submission_id")]
            if not targets:
                return {
                    "course_slug": course_slug,
                    "assigned_count": 0,
                    "reveal_author": body.reveal_author,
                    "pairs": [],
                    "message": "นิสิตที่ส่งงานทั้งหมดได้รับเคสเพื่อนครบแล้ว",
                }
            pool = list(all_subs)
            random.shuffle(pool)
            if (len(targets) >= 2 and body.overwrite) or len(targets) == len(all_subs):
                # True cyclic derangement across the cohort
                n = len(pool)
                for idx in range(n):
                    receiver = pool[idx]
                    donor = pool[(idx + 1) % n]
                    code = f"CASE-{idx + 1:02d}"
                    await db.coursework_submissions.update_one(
                        {"id": receiver["id"]},
                        {"$set": {
                            "assigned_peer_submission_id": donor["id"],
                            "assigned_peer_code": code,
                            "assigned_peer_at": now_s,
                        }},
                    )
                    pairs_summary.append({
                        "student_submission_id": receiver["id"],
                        "student_id": receiver.get("student_id"),
                        "student_name": receiver.get("student_name"),
                        "peer_submission_id": donor["id"],
                        "peer_student_name": donor.get("student_name"),
                        "case_code": code,
                    })
            else:
                # Assign only unassigned latecomers against eligible peers (never self)
                used_counts: Dict[str, int] = {s["id"]: 0 for s in all_subs}
                for s in all_subs:
                    pid = s.get("assigned_peer_submission_id")
                    if pid in used_counts:
                        used_counts[pid] += 1
                next_num = len(all_subs) - len(targets) + 1
                for receiver in targets:
                    candidates = [s for s in pool if s["id"] != receiver["id"]]
                    candidates.sort(key=lambda c: used_counts.get(c["id"], 0))
                    donor = candidates[0]
                    used_counts[donor["id"]] = used_counts.get(donor["id"], 0) + 1
                    code = f"CASE-{next_num:02d}"
                    next_num += 1
                    await db.coursework_submissions.update_one(
                        {"id": receiver["id"]},
                        {"$set": {
                            "assigned_peer_submission_id": donor["id"],
                            "assigned_peer_code": code,
                            "assigned_peer_at": now_s,
                        }},
                    )
                    pairs_summary.append({
                        "student_submission_id": receiver["id"],
                        "student_id": receiver.get("student_id"),
                        "student_name": receiver.get("student_name"),
                        "peer_submission_id": donor["id"],
                        "peer_student_name": donor.get("student_name"),
                        "case_code": code,
                    })

        await db.faculty_courses.update_one(
            {"slug": course_slug},
            {"$set": {"peer_reveal_author": bool(body.reveal_author), "peer_assigned_at": now_s, "updated_at": now_s}},
        )
        return {
            "course_slug": course_slug,
            "assigned_count": len(pairs_summary),
            "reveal_author": bool(body.reveal_author),
            "pairs": pairs_summary,
        }

    @router.get("/courses/{course_slug}/peer-assignments")
    async def list_peer_assignments(course_slug: str, u=Depends(_require_instructor)):
        course = await db.faculty_courses.find_one(
            {"slug": course_slug},
            {"_id": 0, "slug": 1, "peer_reveal_author": 1, "peer_assigned_at": 1},
        )
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")
        subs = await db.coursework_submissions.find(
            {"course_slug": course_slug},
            {"_id": 0, "id": 1, "student_id": 1, "student_name": 1, "status": 1,
             "assigned_peer_submission_id": 1, "assigned_peer_code": 1, "metrics": 1},
        ).to_list(2000)
        by_id = {s["id"]: s for s in subs}
        items = []
        for s in subs:
            pid = s.get("assigned_peer_submission_id")
            p_doc = by_id.get(pid) if pid else None
            items.append({
                "student_submission_id": s["id"],
                "student_id": s.get("student_id"),
                "student_name": s.get("student_name"),
                "status": s.get("status"),
                "assigned_peer_code": s.get("assigned_peer_code"),
                "assigned_peer_submission_id": pid,
                "peer_student_id": p_doc.get("student_id") if p_doc else None,
                "peer_student_name": p_doc.get("student_name") if p_doc else None,
                "has_peer_audit": bool((s.get("metrics") or {}).get("has_peer_audit")),
            })
        return {
            "course_slug": course_slug,
            "peer_reveal_author": bool(course.get("peer_reveal_author", False)),
            "peer_assigned_at": course.get("peer_assigned_at"),
            "items": items,
        }

    @router.get("/courses/{course_slug}/submissions")
    async def list_course_submissions(
        course_slug: str,
        status: Optional[str] = None,
        q: Optional[str] = None,
        limit: int = Query(100, ge=1, le=500),
        skip: int = Query(0, ge=0),
        u=Depends(_require_instructor),
    ):
        course = await db.faculty_courses.find_one({"slug": course_slug}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")

        all_subs = await db.coursework_submissions.find(
            {"course_slug": course_slug},
            {"_id": 0},
        ).sort([("submitted_at", -1), ("updated_at", -1)]).to_list(1000)

        stats, filtered = _submission_stats_and_filter(all_subs, status, q, include_draft=True)
        total = len(filtered)
        page = filtered[skip:skip + limit]
        return {"total": total, "stats": stats, "items": page}

    @router.get("/submissions/{sub_id}")
    async def get_submission_detail(sub_id: str, u=Depends(get_current_user)):
        sub = await db.coursework_submissions.find_one({"id": sub_id}, {"_id": 0})
        if not sub:
            raise HTTPException(404, "ไม่พบงานที่ส่งนี้")
        if sub.get("user_id") != u.id and not _is_instructor(u):
            raise HTTPException(403, "คุณไม่มีสิทธิ์เข้าถึงงานนี้")
        return {"submission": sub}

    @router.patch("/submissions/{sub_id}/grade")
    async def grade_submission(sub_id: str, body: GradeSubmissionIn, u=Depends(_require_instructor)):
        sub = await db.coursework_submissions.find_one({"id": sub_id}, {"_id": 0})
        if not sub:
            raise HTTPException(404, "ไม่พบงานที่ส่งนี้")
        course = await db.faculty_courses.find_one({"slug": sub["course_slug"]}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")

        updated = await _apply_coursework_grade(
            db, course, sub, body.scores, body.late_penalty, body.feedback, body.status, u.email
        )
        return {"submission": updated}

    @router.get("/all-systems")
    async def list_all_submission_systems(u=Depends(_require_instructor)):
        """List every submission-enabled course across both the Faculty Coursework portal and legacy Courses."""
        cw_courses = await db.faculty_courses.find(
            {},
            {"_id": 0},
        ).sort([("faculty_slug", 1), ("sort_order", 1), ("created_at", -1)]).to_list(300)

        fac_slugs = sorted({c.get("faculty_slug") for c in cw_courses if c.get("faculty_slug")})
        fac_name_map: Dict[str, str] = {}
        if fac_slugs:
            profs = await db.faculty_profiles.find(
                {"slug": {"$in": fac_slugs}},
                {"_id": 0, "slug": 1, "name": 1, "name_en": 1},
            ).to_list(200)
            fac_name_map = {p["slug"]: (p.get("name") or p.get("name_en") or p["slug"]) for p in profs}

        cw_slugs = [c["slug"] for c in cw_courses]
        cw_counts: Dict[str, Dict[str, int]] = {}
        if cw_slugs:
            agg = await db.coursework_submissions.aggregate([
                {"$match": {"course_slug": {"$in": cw_slugs}}},
                {"$group": {"_id": {"slug": "$course_slug", "status": "$status"}, "n": {"$sum": 1}}},
            ]).to_list(1000)
            for row in agg:
                sl = row["_id"]["slug"]
                st = row["_id"]["status"] or "draft"
                cw_counts.setdefault(sl, {})[st] = row["n"]

        enriched_cw: List[Dict[str, Any]] = []
        total_submissions = 0
        total_ungraded = 0
        for c in cw_courses:
            cmap = cw_counts.get(c["slug"], {})
            submitted = cmap.get("submitted", 0)
            graded = cmap.get("graded", 0)
            rev = cmap.get("revision_requested", 0)
            draft = cmap.get("draft", 0)
            ungraded = submitted + rev
            total = submitted + graded + rev + draft
            total_submissions += total
            total_ungraded += ungraded
            enriched_cw.append({
                "system": "coursework",
                "slug": c["slug"],
                "course_code": c.get("course_code", ""),
                "semester": c.get("semester", ""),
                "title": c.get("title", ""),
                "subtitle": c.get("subtitle", ""),
                "faculty_slug": c.get("faculty_slug", ""),
                "faculty_name": fac_name_map.get(c.get("faculty_slug", ""), c.get("faculty_slug", "")),
                "template_type": c.get("template_type", "general_submission"),
                "deadline_at": c.get("deadline_at"),
                "accepting_submissions": c.get("accepting_submissions", True),
                "counts": {
                    "total": total,
                    "submitted": submitted,
                    "graded": graded,
                    "revision_requested": rev,
                    "draft": draft,
                    "ungraded": ungraded,
                },
            })

        # Legacy system: db.courses + db.contents(course_id != None)
        legacy_courses = await db.courses.find({}, {"_id": 0}).sort("created_at", -1).to_list(300)
        legacy_ids = [c["id"] for c in legacy_courses if c.get("id")]
        legacy_counts: Dict[str, Dict[str, int]] = {}
        if legacy_ids:
            l_agg = await db.contents.aggregate([
                {"$match": {"course_id": {"$in": legacy_ids}}},
                {"$group": {
                    "_id": "$course_id",
                    "total": {"$sum": 1},
                    "graded": {"$sum": {"$cond": [{"$ne": [{"$ifNull": ["$instructor_score", None]}, None]}, 1, 0]}},
                }},
            ]).to_list(500)
            for row in l_agg:
                tot = int(row.get("total") or 0)
                grd = int(row.get("graded") or 0)
                legacy_counts[row["_id"]] = {
                    "total": tot,
                    "graded": grd,
                    "ungraded": max(0, tot - grd),
                }

        enriched_legacy: List[Dict[str, Any]] = []
        for c in legacy_courses:
            cid = c.get("id", "")
            cnt = legacy_counts.get(cid, {"total": 0, "graded": 0, "ungraded": 0})
            total_submissions += cnt["total"]
            total_ungraded += cnt["ungraded"]
            enriched_legacy.append({
                "system": "legacy",
                "id": cid,
                "course_code": c.get("course_code", ""),
                "semester": c.get("semester", ""),
                "title": c.get("course_name") or c.get("title") or cid,
                "instructor_name": c.get("instructor_name", ""),
                "is_active": c.get("is_active", True),
                "counts": cnt,
            })

        return {
            "coursework_courses": enriched_cw,
            "legacy_courses": enriched_legacy,
            "summary": {
                "coursework_course_count": len(enriched_cw),
                "legacy_course_count": len(enriched_legacy),
                "total_submissions": total_submissions,
                "total_ungraded": total_ungraded,
            },
        }

    @router.get("/courses/{course_slug}/grading-pack")
    async def get_course_grading_pack(
        course_slug: str,
        status: str = Query("all"),
        include_draft: bool = Query(False),
        q: Optional[str] = None,
        u=Depends(_require_instructor),
    ):
        course = await db.faculty_courses.find_one({"slug": course_slug}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")

        all_subs = await db.coursework_submissions.find(
            {"course_slug": course_slug},
            {"_id": 0},
        ).sort([("submitted_at", -1), ("student_id", 1)]).to_list(2000)

        stats, filtered = _submission_stats_and_filter(all_subs, status, q, include_draft=include_draft)
        enriched: List[Dict[str, Any]] = []
        for s in filtered:
            p = s.get("payload") or {}
            members = _extract_members(p, s)
            enriched.append({
                **s,
                "members": members,
                "urls": _extract_submission_urls(course, p),
            })

        return {
            "system": "coursework",
            "exported_at": _iso(_now()),
            "course": course,
            "stats": stats,
            "submissions": enriched,
        }

    @router.post("/courses/{course_slug}/grades/batch")
    async def batch_grade_course(course_slug: str, body: BatchGradeIn, u=Depends(_require_instructor)):
        course = await db.faculty_courses.find_one({"slug": course_slug}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")

        sub_ids = [item.submission_id for item in body.items]
        subs = await db.coursework_submissions.find(
            {"course_slug": course_slug, "id": {"$in": sub_ids}},
            {"_id": 0},
        ).to_list(len(sub_ids) or 1)
        by_id = {s["id"]: s for s in subs}

        updated: List[Dict[str, Any]] = []
        errors: List[Dict[str, str]] = []
        for item in body.items:
            sub = by_id.get(item.submission_id)
            if not sub:
                errors.append({"submission_id": item.submission_id, "detail": "ไม่พบงานส่งในรายวิชานี้"})
                continue
            penalty = (
                item.late_penalty
                if item.late_penalty is not None
                else (sub.get("late_penalty") if sub.get("late_penalty") is not None else sub.get("suggested_late_penalty", 0))
            )
            doc = await _apply_coursework_grade(
                db, course, sub, item.scores, float(penalty or 0), item.feedback, item.status, u.email
            )
            updated.append({
                "submission_id": doc["id"],
                "student_id": doc.get("student_id"),
                "student_name": doc.get("student_name"),
                "raw_score": doc.get("raw_score"),
                "late_penalty": doc.get("late_penalty"),
                "final_score": doc.get("final_score"),
                "grade": doc.get("grade"),
                "status": doc.get("status"),
            })

        return {
            "course_slug": course_slug,
            "updated_count": len(updated),
            "error_count": len(errors),
            "updated": updated,
            "errors": errors,
        }

    @router.get("/legacy/{course_id}/grading-pack")
    async def get_legacy_grading_pack(course_id: str, u=Depends(_require_instructor)):
        course = await db.courses.find_one({"id": course_id}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชา (ระบบเดิม) นี้")

        contents = await db.contents.find({"course_id": course_id}, {"_id": 0}).sort("created_at", -1).to_list(2000)
        user_ids: set = set()
        for c in contents:
            if c.get("created_by"):
                user_ids.add(c["created_by"])
            for mid in (c.get("group_members") or []):
                if mid:
                    user_ids.add(mid)

        users_by_id: Dict[str, Dict[str, Any]] = {}
        if user_ids:
            u_docs = await db.users.find(
                {"id": {"$in": list(user_ids)}},
                {"_id": 0, "id": 1, "full_name": 1, "email": 1, "student_id": 1},
            ).to_list(len(user_ids))
            users_by_id = {ud["id"]: ud for ud in u_docs}

        graded_n = 0
        enriched: List[Dict[str, Any]] = []
        for c in contents:
            if c.get("instructor_score") is not None:
                graded_n += 1
            creator = users_by_id.get(c.get("created_by"))
            member_details = [users_by_id[mid] for mid in (c.get("group_members") or []) if mid in users_by_id]
            enriched.append({
                **c,
                "creator_info": creator,
                "group_member_details": member_details,
            })

        return {
            "system": "legacy",
            "exported_at": _iso(_now()),
            "course": course,
            "stats": {
                "total": len(enriched),
                "graded": graded_n,
                "ungraded": max(0, len(enriched) - graded_n),
            },
            "submissions": enriched,
        }

    @router.post("/legacy/{course_id}/grades/batch")
    async def batch_grade_legacy_course(course_id: str, body: LegacyBatchGradeIn, u=Depends(_require_instructor)):
        course = await db.courses.find_one({"id": course_id}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชา (ระบบเดิม) นี้")

        content_ids = [item.content_id for item in body.items]
        docs = await db.contents.find(
            {"course_id": course_id, "id": {"$in": content_ids}},
            {"_id": 0, "id": 1, "title": 1, "created_by": 1},
        ).to_list(len(content_ids) or 1)
        by_id = {d["id"]: d for d in docs}

        now_s = _iso(_now())
        updated: List[Dict[str, Any]] = []
        errors: List[Dict[str, str]] = []
        for item in body.items:
            doc = by_id.get(item.content_id)
            if not doc:
                errors.append({"content_id": item.content_id, "detail": "ไม่พบงานส่งในรายวิชานี้"})
                continue
            score = round(max(0.0, min(100.0, float(item.score))), 2)
            grade = (item.grade or "").strip() or compute_grade(score)
            patch = {
                "instructor_score": score,
                "instructor_grade": grade,
                "instructor_feedback": _clean_text(item.feedback, 4000),
                "graded_by": u.email,
                "graded_at": now_s,
            }
            await db.contents.update_one({"id": doc["id"]}, {"$set": patch})
            updated.append({
                "content_id": doc["id"],
                "title": doc.get("title"),
                "instructor_score": score,
                "instructor_grade": grade,
            })

        return {
            "course_id": course_id,
            "updated_count": len(updated),
            "error_count": len(errors),
            "updated": updated,
            "errors": errors,
        }

    @router.get("/courses/{course_slug}/export.csv")
    async def export_course_csv(course_slug: str, u=Depends(_require_instructor)):
        course = await db.faculty_courses.find_one({"slug": course_slug}, {"_id": 0})
        if not course:
            raise HTTPException(404, "ไม่พบรายวิชานี้")
        subs = await db.coursework_submissions.find(
            {"course_slug": course_slug},
            {"_id": 0},
        ).sort([("submitted_at", -1), ("student_id", 1)]).to_list(2000)

        tmpl = course.get("template_type") or "general_submission"
        rubric = course.get("rubric") or []

        buf = io.StringIO()
        writer = csv.writer(buf)

        if tmpl == "graphic_rebrand":
            core_codes = ("S1", "S2", "S3", "S4", "S5", "CLIP")
            work_cols = [col for c in core_codes for col in (f"{c}_url", f"{c}_desc")]
            headers = [
                "student_id", "student_name", "section", "members_count", "members_list", "email", "status",
                "brand_type", "brand_name", "goal_statement",
                *work_cols, "extra_works", "clip_credits",
                *[f"rubric:{r['id']}({r['max_score']})" for r in rubric],
                "raw_score", "late_days", "late_penalty", "final_score", "grade", "submitted_at", "feedback",
            ]
            writer.writerow(headers)
            for s in subs:
                p = s.get("payload") or {}
                members = _extract_members(p, s)
                goal = f"จาก {p.get('goal_from', '')} ไป {p.get('goal_to', '')}".strip()
                works = [w for w in (p.get("works") or []) if isinstance(w, dict)]
                by_code = {str(w.get("code") or ""): w for w in works}
                work_vals = []
                for c in core_codes:
                    w = by_code.get(c) or {}
                    img_urls = [
                        str(im.get("url") or "").strip()
                        for im in (w.get("images") or [])
                        if isinstance(im, dict) and str(im.get("url") or "").strip()
                    ]
                    yt_u = str(w.get("youtube_url") or "").strip()
                    joined = ", ".join([*img_urls, *([yt_u] if yt_u else [])])
                    work_vals.extend([joined, w.get("description", "")])
                extras = " | ".join(
                    f"{w.get('code', '')} {w.get('title', '')}: "
                    f"{', '.join([*[str(im.get('url') or '').strip() for im in (w.get('images') or []) if isinstance(im, dict) and str(im.get('url') or '').strip()], *([str(w.get('youtube_url') or '').strip()] if w.get('youtube_url') else [])])}"
                    f" — {w.get('description', '')}"
                    for w in works if str(w.get("code") or "") not in core_codes
                )
                sc = s.get("scores") or {}
                writer.writerow([
                    s.get("student_id", ""), s.get("student_name", ""), s.get("section", ""),
                    len(members), _format_members_line(members),
                    s.get("user_email", ""),
                    s.get("status", ""), p.get("brand_type", ""), p.get("brand_name", ""), goal,
                    *work_vals, extras, p.get("clip_credits", ""),
                    *[sc.get(r["id"], "") for r in rubric],
                    s.get("raw_score", ""), s.get("late_days", 0), s.get("late_penalty", 0),
                    s.get("final_score", ""), s.get("grade", ""), s.get("submitted_at", ""), s.get("feedback", ""),
                ])
        elif tmpl == "qual_research_4topics":
            headers = [
                "leader_student_id", "leader_name", "section", "group_size", "members_list",
                "status", "topic_level", "topic_title", "work_url", "evidence_url",
                "insight_text",
                *[f"rubric:{r['id']}({r['max_score']})" for r in rubric],
                "raw_score", "late_days", "late_penalty", "final_score", "grade", "submitted_at", "feedback",
            ]
            writer.writerow(headers)
            for s in subs:
                p = s.get("payload") or {}
                members = _extract_members(p, s)
                sc = s.get("scores") or {}
                writer.writerow([
                    s.get("student_id", ""), s.get("student_name", ""), s.get("section", ""),
                    max(len(members), int(p.get("group_size") or 1)),
                    _format_members_line(members, p.get("members_text", "")),
                    s.get("status", ""),
                    p.get("topic_level", ""), p.get("topic_title", ""),
                    p.get("work_url", ""), p.get("evidence_url", ""), p.get("insight_text", ""),
                    *[sc.get(r["id"], "") for r in rubric],
                    s.get("raw_score", ""), s.get("late_days", 0), s.get("late_penalty", 0),
                    s.get("final_score", ""), s.get("grade", ""), s.get("submitted_at", ""), s.get("feedback", ""),
                ])
        elif tmpl == "digital_marketing_8w":
            headers = [
                "student_id", "student_name", "section", "email", "status",
                "seo_landing_url", "seo_keywords", "seo_rank",
                "topic", "baseline_mode", "target_audience", "platforms", "strategy_goal",
                "weeks_logged", *[f"W{i}" for i in range(1, 9)],
                "assigned_peer_code", "peer_root_cause", "peer_real_solution",
                *[f"rubric:{r['id']}({r['max_score']})" for r in rubric],
                "raw_score", "late_days", "late_penalty", "final_score", "grade", "submitted_at", "feedback",
            ]
            writer.writerow(headers)
            for s in subs:
                p = s.get("payload") or {}
                seo = p.get("seo") if isinstance(p.get("seo"), dict) else {}
                proj = p.get("project") if isinstance(p.get("project"), dict) else {}
                peer = p.get("peer_audit") if isinstance(p.get("peer_audit"), dict) else {}
                weeks = [w for w in (p.get("weeks") or []) if isinstance(w, dict)]
                by_wk = {int(w.get("week") or 0): w for w in weeks if w.get("week")}
                wk_cells = []
                for i in range(1, 9):
                    w = by_wk.get(i) or {}
                    m_txt = "; ".join(
                        f"{m.get('name', '')}={m.get('value', '')}"
                        for m in (w.get("metrics") or [])
                        if isinstance(m, dict) and (m.get("name") or m.get("value"))
                    )
                    imgs_txt = ", ".join(
                        str(im.get("url") or "").strip()
                        for im in (w.get("metric_images") or [])
                        if isinstance(im, dict) and im.get("url")
                    )
                    m_summary = str(w.get("metric_summary") or "").strip()
                    cell = " | ".join(part for part in [
                        w.get("what_done", ""),
                        f"Obj:{w.get('objective', '')}" if w.get("objective") else "",
                        f"MetricSummary:{m_summary}" if m_summary else "",
                        f"MetricImgs:[{imgs_txt}]" if imgs_txt else "",
                        f"M:[{m_txt}]" if m_txt else "",
                        f"Result:{w.get('interpretation', '')}" if w.get("interpretation") else "",
                    ] if part)
                    wk_cells.append(cell)
                sc = s.get("scores") or {}
                plats = proj.get("platforms")
                plat_str = ", ".join(plats) if isinstance(plats, list) else str(plats or "")
                writer.writerow([
                    s.get("student_id", ""), s.get("student_name", ""), s.get("section", ""),
                    s.get("user_email", ""), s.get("status", ""),
                    seo.get("landing_url", ""), seo.get("keywords", ""), seo.get("google_rank", ""),
                    proj.get("topic", ""), proj.get("baseline_mode", ""), proj.get("target_audience", ""),
                    plat_str, proj.get("strategy_goal", ""),
                    (s.get("metrics") or {}).get("weeks_logged", 0),
                    *wk_cells,
                    s.get("assigned_peer_code", ""), peer.get("root_cause", ""), peer.get("real_solution", ""),
                    *[sc.get(r["id"], "") for r in rubric],
                    s.get("raw_score", ""), s.get("late_days", 0), s.get("late_penalty", 0),
                    s.get("final_score", ""), s.get("grade", ""), s.get("submitted_at", ""), s.get("feedback", ""),
                ])
        elif tmpl == "market_research_full":
            headers = [
                "leader_student_id", "leader_name", "section", "members_count", "members_list", "email", "status",
                "research_topic", "population_type", "population_size", "yamane_min", "sample_collected", "sample_ok",
                "qual_folder_url", "survey_form_url", "raw_responses_url",
                "brand_study_url", "conjoint_study_url", "report_url", "presentation_url",
                "qual_insights", "executive_summary",
                *[f"rubric:{r['id']}({r['max_score']})" for r in rubric],
                "raw_score", "late_days", "late_penalty", "final_score", "grade", "submitted_at", "feedback",
            ]
            writer.writerow(headers)
            for s in subs:
                p = s.get("payload") or {}
                m_info = s.get("metrics") or {}
                members = _extract_members(p, s)
                sc = s.get("scores") or {}
                writer.writerow([
                    s.get("student_id", ""), s.get("student_name", ""), s.get("section", ""),
                    len(members), _format_members_line(members, p.get("members_text", "")),
                    s.get("user_email", ""), s.get("status", ""),
                    p.get("research_topic", ""), p.get("population_type", "infinite"),
                    p.get("population_size", ""), m_info.get("yamane_min", 400),
                    m_info.get("sample_collected", 0), m_info.get("sample_ok", False),
                    p.get("qual_folder_url", ""), p.get("survey_form_url", ""), p.get("raw_responses_url", ""),
                    p.get("brand_study_url", ""), p.get("conjoint_study_url", ""),
                    p.get("report_url", ""), p.get("presentation_url", ""),
                    p.get("qual_insights", ""), p.get("executive_summary", ""),
                    *[sc.get(r["id"], "") for r in rubric],
                    s.get("raw_score", ""), s.get("late_days", 0), s.get("late_penalty", 0),
                    s.get("final_score", ""), s.get("grade", ""), s.get("submitted_at", ""), s.get("feedback", ""),
                ])
        else:
            headers = [
                "student_id", "student_name", "section", "members_count", "members_list", "email", "status", "title", "work_url",
                *[f"rubric:{r['id']}({r['max_score']})" for r in rubric],
                "raw_score", "late_days", "late_penalty", "final_score", "grade", "submitted_at", "feedback",
            ]
            writer.writerow(headers)
            for s in subs:
                p = s.get("payload") or {}
                members = _extract_members(p, s)
                sc = s.get("scores") or {}
                writer.writerow([
                    s.get("student_id", ""), s.get("student_name", ""), s.get("section", ""),
                    len(members), _format_members_line(members),
                    s.get("user_email", ""), s.get("status", ""), p.get("title", ""), p.get("work_url", ""),
                    *[sc.get(r["id"], "") for r in rubric],
                    s.get("raw_score", ""), s.get("late_days", 0), s.get("late_penalty", 0),
                    s.get("final_score", ""), s.get("grade", ""), s.get("submitted_at", ""), s.get("feedback", ""),
                ])

        csv_bytes = ("\ufeff" + buf.getvalue()).encode("utf-8")
        return Response(
            content=csv_bytes,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="{course_slug}_submissions.csv"',
                "X-Robots-Tag": "noindex, nofollow",
            },
        )

    @router.post("/images")
    async def upload_coursework_image(body: CourseworkImageIn, u=Depends(get_current_user)):
        """Upload compressed metric screenshot / graph (JPEG/PNG/WEBP <= 1.5MB)."""
        if len(body.data_url) > 2_100_000:
            raise HTTPException(413, "รูปใหญ่เกิน 1.5 MB")
        m = re.match(r"^data:image/(jpeg|png|webp);base64,(.+)$", body.data_url, re.S)
        if not m:
            raise HTTPException(422, "รองรับเฉพาะรูป JPG / PNG / WEBP")
        try:
            raw = base64.b64decode(m.group(2), validate=True)
        except Exception:
            raise HTTPException(422, "ไฟล์รูปเสียหาย")
        if len(raw) > MAX_CW_IMAGE_BYTES:
            raise HTTPException(413, "รูปใหญ่เกิน 1.5 MB")
        mime = next((t for sig, t in _CW_IMAGE_MAGIC.items() if raw.startswith(sig)), None)
        if not mime or (mime == "image/webp" and raw[8:12] != b"WEBP") or not _decodes_as_image(raw, mime):
            raise HTTPException(422, "ไฟล์นี้ไม่ใช่รูปภาพที่อ่านได้")

        if not _is_instructor(u):
            since = _iso(_now() - timedelta(days=1))
            count = await db.coursework_images.count_documents({"owner_id": u.id, "created_at": {"$gte": since}})
            if count >= MAX_CW_IMAGES_PER_DAY:
                raise HTTPException(429, "อัปโหลดรูปครบโควตาวันนี้แล้ว")

        pid = uuid.uuid4().hex[:16]
        await db.coursework_images.insert_one({
            "id": pid,
            "owner_id": u.id,
            "mime": mime,
            "data": raw,
            "size": len(raw),
            "created_at": _iso(_now()),
        })
        return {"id": pid, "url": f"/api/coursework/images/{pid}", "size": len(raw)}

    @router.get("/images/{img_id}")
    async def get_coursework_image(img_id: str):
        if not re.fullmatch(r"[a-f0-9]{16}", img_id):
            raise HTTPException(404, "ไม่พบรูปนี้")
        doc = await db.coursework_images.find_one({"id": img_id}, {"_id": 0, "data": 1, "mime": 1})
        if not doc:
            raise HTTPException(404, "ไม่พบรูปนี้")
        return Response(
            bytes(doc["data"]),
            media_type=doc["mime"],
            headers={
                "Cache-Control": "public, max-age=31536000, immutable",
                "Content-Encoding": "identity",
            },
        )

    return router
