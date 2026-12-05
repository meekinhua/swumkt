#!/usr/bin/env python3
"""gradectl — pull ALL submission systems into this workspace for AI/human grading & push grades back.

Covers both:
  1. New Faculty Coursework portal (`/api/coursework/*` — Graphic, ZBS04, general)
  2. Legacy Course Submissions (`/api/courses/*` + `/api/coursework/legacy/*`)

Authentication lookup order:
  1. `--key <token>` CLI flag
  2. `SWUMKT_API_KEY` or `SWUMKT_TOKEN` environment variables
  3. `~/.swumkt/grading.json` (written by `gradectl set-key` or `gradectl login`)
  4. `~/.swumkt/credentials.json` (shared with `sitectl` / `brandctl`)

Recommended API key scope (mint at `/admin/cms/setup`): `coursework.*`
(or `coursework.read` for read-only pulls + `coursework.grade` to push grades back).

Examples:
  python backend/scripts/gradectl.py set-key --key swk_... --api http://localhost:8001
  python backend/scripts/gradectl.py courses --api http://localhost:8001
  python backend/scripts/gradectl.py pull graphic-for-marketing-69-1
  python backend/scripts/gradectl.py pull --all --status ungraded
  python backend/scripts/gradectl.py push grading_inbox/graphic-for-marketing-69-1/grades.json --dry-run
  python backend/scripts/gradectl.py push grading_inbox/graphic-for-marketing-69-1/grades.json
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

DEFAULT_API = "https://swumkt.org"
SWUMKT_DIR = Path.home() / ".swumkt"
GRADING_CRED_PATH = SWUMKT_DIR / "grading.json"
SITE_CRED_PATH = SWUMKT_DIR / "credentials.json"
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INBOX_DIR = REPO_ROOT / "grading_inbox"


def _read_json(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _write_secret_json(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except Exception:
        pass


def load_auth(cli_api: Optional[str] = None, cli_key: Optional[str] = None) -> Tuple[Optional[str], str]:
    g_saved = _read_json(GRADING_CRED_PATH)
    s_saved = _read_json(SITE_CRED_PATH)
    api = (
        cli_api
        or os.environ.get("SWUMKT_API")
        or g_saved.get("api")
        or s_saved.get("api")
        or DEFAULT_API
    )
    if cli_key:
        return cli_key.strip(), api
    for env in ("SWUMKT_API_KEY", "SWUMKT_TOKEN"):
        if os.environ.get(env):
            return os.environ[env].strip(), api
    token = (
        g_saved.get("api_key")
        or g_saved.get("token")
        or s_saved.get("api_key")
        or s_saved.get("token")
    )
    return token, api


class Api:
    def __init__(self, base: str, token: Optional[str] = None):
        self.base = base.rstrip("/")
        self.token = token
        self.s = requests.Session()

    def req(self, method: str, path: str, **kw) -> requests.Response:
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        headers.update(kw.pop("headers", None) or {})
        r = self.s.request(
            method,
            f"{self.base}/api{path}",
            headers=headers,
            timeout=kw.pop("timeout", 60),
            **kw,
        )
        if r.status_code in (401, 403):
            try:
                detail = r.json().get("detail", r.text[:250])
            except Exception:
                detail = r.text[:250]
            raise SystemExit(
                f"auth/permission error ({r.status_code}): {detail}\n"
                "Tip: set SWUMKT_API_KEY (coursework.*), or run `gradectl.py set-key --key swk_...` / `gradectl.py login`."
            )
        return r

    def get(self, path: str, **kw) -> Any:
        r = self.req("GET", path, **kw)
        r.raise_for_status()
        return r.json()

    def post(self, path: str, payload: Any, **kw) -> Any:
        r = self.req("POST", path, json=payload, **kw)
        r.raise_for_status()
        return r.json()


def _require_token(api: Api) -> None:
    if not api.token:
        raise SystemExit(
            "authentication required — pass --key, set SWUMKT_API_KEY, or run `gradectl.py set-key` / `gradectl.py login`"
        )


def _compute_letter_grade(score: float) -> str:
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


def _safe_dir_name(text: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9._-]+", "-", (text or "course").strip()).strip("-")
    return clean or "course"


def _format_member_rows(members: List[Dict[str, Any]]) -> str:
    if not members:
        return "_(ไม่มีข้อมูลรายชื่อกลุ่ม)_"
    lines = ["| # | รหัสนิสิต | ชื่อ-นามสกุล | หน้าที่ |", "|---|---|---|---|"]
    for i, m in enumerate(members, 1):
        lines.append(
            f"| {i} | `{m.get('student_id') or '-'}` | {m.get('name') or '-'} | {m.get('role') or '-'} |"
        )
    return "\n".join(lines)


def _render_coursework_markdown(pack: Dict[str, Any], local_image_map: Optional[Dict[str, str]] = None) -> str:
    local_image_map = local_image_map or {}
    course = pack.get("course") or {}
    stats = pack.get("stats") or {}
    subs = pack.get("submissions") or []
    rubric = course.get("rubric") or []

    lines: List[str] = [
        f"# {course.get('course_code', '')} · {course.get('title', '')}",
        "",
        f"- **System:** `coursework` | **Slug:** `{course.get('slug', '')}` | **Semester:** `{course.get('semester', '')}`",
        f"- **Faculty:** `{course.get('faculty_slug', '')}` | **Template:** `{course.get('template_type', '')}`",
        f"- **Deadline:** `{course.get('deadline_at') or '-'}` | **Hard Cutoff:** `{course.get('hard_cutoff_at') or '-'}` | **Late Penalty:** `{course.get('late_penalty_per_day', 0)}/day`",
        f"- **Stats:** total={stats.get('total', 0)}, submitted={stats.get('submitted', 0)}, graded={stats.get('graded', 0)}, revision={stats.get('revision_requested', 0)}, ungraded={stats.get('ungraded', 0)}, draft={stats.get('draft', 0)}",
        f"- **Exported At:** `{pack.get('exported_at', '')}`",
        "",
        "## Rubric (เกณฑ์คะแนน)",
        "| id | หัวข้อ | คะแนนเต็ม |",
        "|---|---|---|",
    ]
    for r in rubric:
        lines.append(f"| `{r.get('id', '')}` | {r.get('label', '')} | {r.get('max_score', 0)} |")

    r_questions = course.get("review_questions") or []
    if r_questions:
        lines.extend(["", "## Review Questions (คำถามช่วยตรวจ)"])
        for q_text in r_questions:
            lines.append(f"- {q_text}")

    lines.extend(["", f"## Submissions ({len(subs)})", ""])
    if not subs:
        lines.append("_(ไม่มีงานส่งที่ตรงกับเงื่อนไข)_")
        return "\n".join(lines) + "\n"

    for idx, s in enumerate(subs, 1):
        p = s.get("payload") or {}
        metrics = s.get("metrics") or {}
        members = s.get("members") or []
        urls = s.get("urls") or []

        lines.append(f"### {idx}. `{s.get('student_id') or 'N/A'}` {s.get('student_name') or ''} (sec `{s.get('section') or '-'}`)")
        lines.append(
            f"- **submission_id:** `{s.get('id', '')}` | **status:** `{s.get('status', '')}` | "
            f"**submitted_at:** `{s.get('submitted_at') or '-'}` | **late_days:** `{s.get('late_days', 0)}` "
            f"(suggested penalty: `{s.get('suggested_late_penalty', 0)}`)"
        )
        lines.append(
            f"- **user_email:** `{s.get('user_email') or '-'}` | **completeness:** `{metrics.get('completeness_pct', 0)}%` | "
            f"**existing grade:** `{s.get('final_score') if s.get('final_score') is not None else '-'}` ({s.get('grade') or '-'})"
        )
        if metrics.get("missing_items"):
            lines.append(f"- **missing_items:** {', '.join(metrics['missing_items'])}")
        lines.append("")
        lines.append(_format_member_rows(members))
        lines.append("")

        tmpl = course.get("template_type")
        if tmpl == "graphic_rebrand":
            lines.append(f"- **Brand:** ({p.get('brand_type') or '-'}) **{p.get('brand_name') or '-'}**")
            lines.append(f"- **Goal:** จาก \"{p.get('goal_from') or '-'}\" -> \"{p.get('goal_to') or '-'}\"")
            works = [w for w in (p.get("works") or []) if isinstance(w, dict)]
            if works:
                lines.append("")
                for w in works:
                    lines.append(f"#### {w.get('code', '')} · {w.get('title', '')}")
                    imgs = [im for im in (w.get("images") or []) if isinstance(im, dict) and str(im.get("url") or "").strip()]
                    if imgs:
                        lines.append("- รูปภาพ:")
                        for i_im, im in enumerate(imgs, 1):
                            raw_u = str(im.get("url") or "").strip()
                            shown = local_image_map.get(raw_u) or raw_u
                            cap = str(im.get("caption") or "").strip()
                            lines.append(f"  - รูป #{i_im}: `{shown}`" + (f" — {cap}" if cap else ""))
                    if w.get("youtube_url") or w.get("code") == "CLIP":
                        lines.append(f"- YouTube URL: {w.get('youtube_url') or '_(ไม่มีลิงก์)_'}")
                    elif not imgs:
                        lines.append("- รูปภาพ: _(ยังไม่อัปโหลดรูป)_")
                    lines.append(f"- คำบรรยาย: {w.get('description') or '_(ไม่มีคำบรรยาย)_'}")
            if p.get("clip_credits"):
                lines.append(f"\n- **Credits:** {p.get('clip_credits')}")
        elif tmpl == "qual_research_4topics":
            quota = metrics.get("quota") or {}
            lines.append(f"- **Topic ({p.get('topic_level') or '-'}):** {p.get('topic_title') or '-'}")
            if quota:
                lines.append(
                    f"- **Quota Check ({metrics.get('members_count', 1)} คน):** "
                    f"samples >= {quota.get('samples')}, strangers >= {quota.get('min_strangers')}, "
                    f"self <= {quota.get('max_self')}, competitors >= {quota.get('min_competitors')}, "
                    f"reviews rec {quota.get('rec_reviews')}+"
                )
            if p.get("insight_text"):
                lines.extend(["", "**Insight 1-pager:**", "", str(p["insight_text"])])
            if p.get("raw_data_text"):
                lines.extend(["", "**Raw Data Text:**", "", str(p["raw_data_text"])])
        elif tmpl == "digital_marketing_8w":
            seo = p.get("seo") if isinstance(p.get("seo"), dict) else {}
            proj = p.get("project") if isinstance(p.get("project"), dict) else {}
            weeks = sorted(
                [w for w in (p.get("weeks") or []) if isinstance(w, dict)],
                key=lambda x: int(x.get("week") or 0),
            )
            peer = p.get("peer_audit") if isinstance(p.get("peer_audit"), dict) else {}

            lines.append("#### ส่วนที่ 1 · งาน SEO")
            lines.append(f"- **Landing Page:** {seo.get('landing_url') or '_(ยังไม่กรอก)_'}")
            lines.append(f"- **Target Keywords:** {seo.get('keywords') or '-'}")
            lines.append(f"- **Google Rank:** `{seo.get('google_rank') or '-'}`")
            if seo.get("seo_notes"):
                lines.append(f"- **On-page / Off-page / Bounce Rate:** {seo.get('seo_notes')}")
            if seo.get("proof_url"):
                lines.append(f"- **หลักฐานอันดับ/Search:** {seo.get('proof_url')}")

            lines.extend(["", "#### ส่วนที่ 2 · กรอบโครงงาน & บันทึก 8 สัปดาห์"])
            lines.append(f"- **Topic / Brand:** {proj.get('topic') or '-'}")
            lines.append(f"- **Baseline:** `{proj.get('baseline_mode') or '-'}` · {proj.get('baseline_detail') or '-'}")
            lines.append(f"- **Target Audience:** {proj.get('target_audience') or '-'}")
            plats = proj.get("platforms") or []
            lines.append(f"- **Platforms:** {', '.join(plats) if isinstance(plats, list) else plats}")
            lines.append(f"- **Strategy Goal:** `{proj.get('strategy_goal') or '-'}`")
            ctypes = proj.get("content_types") or []
            if ctypes:
                lines.append(f"- **Content Types:** {', '.join(ctypes) if isinstance(ctypes, list) else ctypes}")
            lines.append(f"- **Weeks Logged:** `{metrics.get('weeks_logged', 0)}/8`")

            for w in weeks:
                m_rows = [
                    m for m in (w.get("metrics") or [])
                    if isinstance(m, dict) and (m.get("name") or m.get("value"))
                ]
                m_imgs = [
                    im for im in (w.get("metric_images") or [])
                    if isinstance(im, dict) and str(im.get("url") or "").strip()
                ]
                m_summary = str(w.get("metric_summary") or "").strip()
                has_any = w.get("what_done") or w.get("objective") or w.get("interpretation") or m_rows or m_imgs or m_summary
                if not has_any:
                    continue
                lines.append(f"\n##### Week {w.get('week', '?')} ({w.get('focus_type') or '-'})")
                lines.append(f"- **ทำอะไรไป:** {w.get('what_done') or '-'}")
                lines.append(f"- **จุดประสงค์:** {w.get('objective') or '-'}")
                if m_summary:
                    lines.append(f"- **บรรยาย Metric:** {m_summary}")
                if m_imgs:
                    lines.append("- **รูป Metric / กราฟ:**")
                    for i_im, im in enumerate(m_imgs, 1):
                        raw_u = str(im.get("url") or "").strip()
                        shown = local_image_map.get(raw_u) or raw_u
                        cap = str(im.get("caption") or "").strip()
                        lines.append(f"  - รูป #{i_im}: `{shown}`" + (f" — {cap}" if cap else ""))
                if m_rows:
                    lines.append("")
                    lines.append("| Metric | ค่าที่วัดได้ | หมายเหตุ |")
                    lines.append("|---|---|---|")
                    for mr in m_rows:
                        lines.append(f"| {mr.get('name') or '-'} | `{mr.get('value') or '-'}` | {mr.get('note') or '-'} |")
                lines.append(f"- **ตีความผลลัพธ์ (จาก Metric):** {w.get('interpretation') or '-'}")
                if w.get('correction'):
                    lines.append(f"- **Correction / สัปดาห์ถัดไป:** {w.get('correction')}")
                if w.get('evidence_url'):
                    lines.append(f"- **หลักฐาน/กราฟ:** {w.get('evidence_url')}")

            lines.extend(["", f"#### ส่วนที่ 3 · รอบ 2 วิเคราะห์เคสเพื่อน ({s.get('assigned_peer_code') or 'ยังไม่แจกเคส'})"])
            if peer.get("result_summary") or peer.get("root_cause") or peer.get("real_solution"):
                lines.append(f"- **สรุปผลที่เพื่อนทำ:** {peer.get('result_summary') or '-'}")
                lines.append(f"- **ปัญหาที่แท้จริง (Root Cause):** {peer.get('root_cause') or '-'}")
                lines.append(f"- **ทางแก้ที่แก้จริง:** {peer.get('real_solution') or '-'}")
                if peer.get("verification_metrics"):
                    lines.append(f"- **Metric พิสูจน์ผลแก้:** {peer.get('verification_metrics')}")
            else:
                lines.append("_(ยังไม่ได้ส่งผลวิเคราะห์เคสเพื่อน)_")
        elif tmpl == "market_research_full":
            y_min = metrics.get("yamane_min", 400)
            s_got = metrics.get("sample_collected", 0)
            s_ok = "PASS" if metrics.get("sample_ok") else "BELOW_QUOTA"
            lines.append(f"- **Research Topic:** {p.get('research_topic') or '-'}")
            lines.append(f"- **Population:** `{p.get('population_type') or 'infinite'}` (N={p.get('population_size') or '-'}) · {p.get('population_desc') or '-'}")
            lines.append(f"- **Taro Yamane Check:** `{s_got} / {y_min}` (`{s_ok}` · แนะนำ `500+` เพื่อทำ Segment)")
            if p.get("qual_folder_url"):
                lines.append(f"- **Qual Raw Data Folder:** {p['qual_folder_url']}")
            if p.get("qual_insights"):
                lines.extend(["", "**Qual Key Insights:**", "", str(p["qual_insights"])])
            if p.get("survey_form_url"):
                lines.append(f"- **Google Form:** {p['survey_form_url']}")
            if p.get("raw_responses_url"):
                lines.append(f"- **Raw Responses Sheet/CSV:** {p['raw_responses_url']}")
            if p.get("survey_notes"):
                lines.append(f"- **Survey Design Notes:** {p['survey_notes']}")
            if p.get("brand_study_url"):
                lines.append(f"- **Brand Health Check (swumkt.org):** {p['brand_study_url']}")
            if p.get("conjoint_study_url"):
                lines.append(f"- **Conjoint Analysis (swumkt.org):** {p['conjoint_study_url']}")
            if p.get("report_url"):
                lines.append(f"- **Final Report / Slides:** {p['report_url']}")
            if p.get("presentation_url"):
                lines.append(f"- **Online Presentation Video:** {p['presentation_url']}")
            if p.get("executive_summary"):
                lines.extend(["", "**Executive Summary (ควรทำ / ไม่ควรทำ):**", "", str(p["executive_summary"])])
        else:
            if p.get("title"):
                lines.append(f"- **Title:** {p['title']}")
            if p.get("notes") or p.get("description") or p.get("text"):
                lines.extend(["", str(p.get("notes") or p.get("description") or p.get("text"))])

        if urls:
            lines.extend(["", "**All Links:**"])
            for u in urls:
                lines.append(f"- {u.get('label', 'Link')}: {u.get('url', '')}")

        if s.get("feedback"):
            lines.extend(["", f"**Current Feedback:** {s['feedback']}"])
        lines.extend(["", "---", ""])

    return "\n".join(lines)


def _render_legacy_markdown(pack: Dict[str, Any]) -> str:
    course = pack.get("course") or {}
    stats = pack.get("stats") or {}
    subs = pack.get("submissions") or []
    lines: List[str] = [
        f"# [Legacy] {course.get('course_code', '')} · {course.get('course_name') or course.get('title') or ''}",
        "",
        f"- **System:** `legacy` | **course_id:** `{course.get('id', '')}` | **Semester:** `{course.get('semester', '')}`",
        f"- **Instructor:** {course.get('instructor_name') or '-'}",
        f"- **Stats:** total={stats.get('total', 0)}, graded={stats.get('graded', 0)}, ungraded={stats.get('ungraded', 0)}",
        f"- **Exported At:** `{pack.get('exported_at', '')}`",
        "",
        f"## Submissions ({len(subs)})",
        "",
    ]
    if not subs:
        lines.append("_(ไม่มีงานส่งในรายวิชานี้)_")
        return "\n".join(lines) + "\n"

    for idx, s in enumerate(subs, 1):
        creator = s.get("creator_info") or {}
        members = s.get("group_member_details") or []
        lines.append(f"### {idx}. {s.get('title') or '(ไม่มีหัวข้อ)'}")
        lines.append(
            f"- **content_id:** `{s.get('id', '')}` | **type:** `{s.get('content_type', '')}` | "
            f"**created_at:** `{s.get('created_at') or '-'}`"
        )
        lines.append(
            f"- **Creator:** {creator.get('full_name') or '-'} (`{creator.get('student_id') or '-'}` · `{creator.get('email') or '-'}`)"
        )
        if members:
            m_str = ", ".join(f"{m.get('full_name') or '-'} ({m.get('student_id') or '-'})" for m in members)
            lines.append(f"- **Group Members:** {m_str}")
        if s.get("instructor_score") is not None:
            lines.append(f"- **Current Grade:** `{s.get('instructor_score')}` ({s.get('instructor_grade') or '-'})")
        if s.get("summary"):
            lines.extend(["", f"**Summary:** {s['summary']}"])
        body = s.get("body") or s.get("content") or ""
        if body:
            lines.extend(["", str(body)[:4000]])
        lines.extend(["", "---", ""])

    return "\n".join(lines)


def _build_coursework_grades_template(pack: Dict[str, Any]) -> Dict[str, Any]:
    course = pack.get("course") or {}
    rubric = course.get("rubric") or []
    rubric_max = {r["id"]: float(r.get("max_score") or 0) for r in rubric}
    items = []
    for s in pack.get("submissions") or []:
        existing_scores = s.get("scores") or {}
        sc = {rid: float(existing_scores.get(rid, 0) or 0) for rid in rubric_max}
        penalty = s.get("late_penalty")
        if penalty is None:
            penalty = s.get("suggested_late_penalty", 0)
        items.append({
            "submission_id": s["id"],
            "_student": f"{s.get('student_id') or ''} {s.get('student_name') or ''}".strip() or s.get("user_email") or s["id"],
            "_current_status": s.get("status"),
            "scores": sc,
            "late_penalty": float(penalty or 0),
            "feedback": s.get("feedback") or "",
            "status": "graded" if s.get("status") != "revision_requested" else "revision_requested",
        })
    return {
        "_meta": {
            "system": "coursework",
            "course_slug": course.get("slug"),
            "title": course.get("title"),
            "rubric_max": rubric_max,
            "pulled_at": pack.get("exported_at"),
        },
        "items": items,
    }


def _build_legacy_grades_template(pack: Dict[str, Any]) -> Dict[str, Any]:
    course = pack.get("course") or {}
    items = []
    for s in pack.get("submissions") or []:
        creator = s.get("creator_info") or {}
        items.append({
            "content_id": s["id"],
            "_student": f"{creator.get('student_id') or ''} {creator.get('full_name') or ''} · {s.get('title') or ''}".strip(),
            "score": float(s["instructor_score"]) if s.get("instructor_score") is not None else 0,
            "grade": s.get("instructor_grade") or "",
            "feedback": s.get("instructor_feedback") or "",
        })
    return {
        "_meta": {
            "system": "legacy",
            "course_id": course.get("id"),
            "title": course.get("course_name") or course.get("title"),
            "pulled_at": pack.get("exported_at"),
        },
        "items": items,
    }


def cmd_set_key(a) -> int:
    key = (a.key or "").strip()
    if not key.startswith("swk_"):
        raise SystemExit("API key must start with `swk_` (mint one at /admin/cms/setup)")
    api_base = (a.api or os.environ.get("SWUMKT_API") or DEFAULT_API).rstrip("/")
    client = Api(api_base, key)
    res = client.get("/coursework/all-systems")
    _write_secret_json(GRADING_CRED_PATH, {"api": api_base, "api_key": key})
    sm = res.get("summary") or {}
    print(f"Saved grading API key to {GRADING_CRED_PATH}")
    print(
        f"Verified against {api_base}: "
        f"{sm.get('coursework_course_count', 0)} coursework + {sm.get('legacy_course_count', 0)} legacy courses "
        f"({sm.get('total_ungraded', 0)} ungraded)"
    )
    return 0


def cmd_login(a) -> int:
    api_base = (a.api or os.environ.get("SWUMKT_API") or DEFAULT_API).rstrip("/")
    password = a.password or getpass.getpass(f"Password for {a.email}: ")
    r = requests.post(
        f"{api_base}/api/auth/login",
        json={"email": a.email, "password": password},
        timeout=30,
    )
    if r.status_code != 200:
        raise SystemExit(f"login failed ({r.status_code}): {r.text[:250]}")
    token = r.json()["access_token"]
    _write_secret_json(GRADING_CRED_PATH, {"api": api_base, "token": token, "email": a.email})
    print(f"Logged in to {api_base} as {a.email}; token saved to {GRADING_CRED_PATH}")
    return 0


def cmd_courses(api: Api, a) -> int:
    _require_token(api)
    doc = api.get("/coursework/all-systems")
    if a.json:
        print(json.dumps(doc, ensure_ascii=False, indent=2))
        return 0

    sm = doc.get("summary") or {}
    print(
        f"All Submission Systems · coursework={sm.get('coursework_course_count', 0)} · "
        f"legacy={sm.get('legacy_course_count', 0)} · "
        f"total_submissions={sm.get('total_submissions', 0)} · "
        f"total_ungraded={sm.get('total_ungraded', 0)}\n"
    )
    print("=== Faculty Coursework Portal (/people/:slug/courses/:slug) ===")
    print(f"{'slug':30} {'total':6} {'ungraded':9} {'graded':7} {'faculty':20} title")
    for c in doc.get("coursework_courses") or []:
        cnt = c.get("counts") or {}
        print(
            f"{c.get('slug', '')[:29]:30} {cnt.get('total', 0):<6} {cnt.get('ungraded', 0):<9} "
            f"{cnt.get('graded', 0):<7} {c.get('faculty_slug', '')[:19]:20} {c.get('title', '')}"
        )

    leg = doc.get("legacy_courses") or []
    print("\n=== Legacy Course Submissions (/courses/:id/submissions) ===")
    if not leg:
        print("(none)")
    else:
        print(f"{'id':38} {'total':6} {'ungraded':9} {'code':14} title")
        for c in leg:
            cnt = c.get("counts") or {}
            print(
                f"{c.get('id', '')[:37]:38} {cnt.get('total', 0):<6} {cnt.get('ungraded', 0):<9} "
                f"{str(c.get('course_code', ''))[:13]:14} {c.get('title', '')}"
            )
    return 0


def _write_grading_folder(
    out_dir: Path,
    pack: Dict[str, Any],
    md_text: str,
    template: Dict[str, Any],
    force: bool,
) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "pack.json").write_text(json.dumps(pack, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (out_dir / "SUBMISSIONS.md").write_text(md_text, encoding="utf-8")
    grades_path = out_dir / "grades.json"
    if grades_path.exists() and not force:
        latest_path = out_dir / "grades.latest.json"
        latest_path.write_text(json.dumps(template, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"  kept existing {grades_path} (wrote updated skeleton to {latest_path}; pass --force to overwrite)")
    else:
        grades_path.write_text(json.dumps(template, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return out_dir


_CW_IMG_RE = re.compile(r"/api/coursework/images/([a-f0-9]{16})")


def _download_pack_images(api: Api, pack: Dict[str, Any], target_dir: Path) -> Dict[str, str]:
    """Download any /api/coursework/images/<id> screenshots referenced in pack into target_dir/images/."""
    found_urls: List[str] = []
    for s in pack.get("submissions") or []:
        p = s.get("payload") or {}
        for wk in (p.get("works") or []):
            if isinstance(wk, dict):
                for im in (wk.get("images") or []):
                    if isinstance(im, dict) and str(im.get("url") or "").strip():
                        found_urls.append(str(im["url"]).strip())
        for w in (p.get("weeks") or []):
            if isinstance(w, dict):
                for im in (w.get("metric_images") or []):
                    if isinstance(im, dict) and str(im.get("url") or "").strip():
                        found_urls.append(str(im["url"]).strip())
        for u in (s.get("urls") or []):
            if isinstance(u, dict) and str(u.get("url") or "").strip():
                found_urls.append(str(u["url"]).strip())

    img_map: Dict[str, str] = {}
    ext_map = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
    for raw_u in found_urls:
        if raw_u in img_map:
            continue
        m = _CW_IMG_RE.search(raw_u)
        if not m:
            continue
        img_id = m.group(1)
        try:
            r = api.s.get(f"{api.base}/api/coursework/images/{img_id}", timeout=30)
            if r.status_code == 200 and r.content:
                ctype = (r.headers.get("content-type") or "").split(";")[0].strip().lower()
                ext = ext_map.get(ctype, ".jpg")
                img_dir = target_dir / "images"
                img_dir.mkdir(parents=True, exist_ok=True)
                fname = f"{img_id}{ext}"
                (img_dir / fname).write_bytes(r.content)
                img_map[raw_u] = f"./images/{fname}"
        except Exception:
            pass
    return img_map


def _pull_one(api: Api, system: str, identifier: str, a) -> None:
    base_out = Path(a.out) if a.out else DEFAULT_INBOX_DIR
    if system == "coursework":
        params: Dict[str, Any] = {"status": a.status}
        if a.include_draft:
            params["include_draft"] = "true"
        pack = api.get(f"/coursework/courses/{identifier}/grading-pack", params=params)
        sub_dir = _safe_dir_name(identifier)
        target_dir = base_out if (not a.all and a.out) else (base_out / sub_dir)
        img_map = _download_pack_images(api, pack, target_dir)
        md_text = _render_coursework_markdown(pack, img_map)
        tmpl = _build_coursework_grades_template(pack)
    elif system == "legacy":
        pack = api.get(f"/coursework/legacy/{identifier}/grading-pack")
        sub_dir = f"legacy-{_safe_dir_name(identifier)}"
        target_dir = base_out if (not a.all and a.out) else (base_out / sub_dir)
        md_text = _render_legacy_markdown(pack)
        tmpl = _build_legacy_grades_template(pack)
    else:
        raise SystemExit(f"unknown system: {system}")

    _write_grading_folder(target_dir, pack, md_text, tmpl, a.force)
    n_subs = len(pack.get("submissions") or [])
    print(f"[{system}] pulled {identifier} -> {target_dir} ({n_subs} submission(s))")


def cmd_pull(api: Api, a) -> int:
    _require_token(api)
    if not a.all and not a.target:
        raise SystemExit("pass <course_slug_or_id> or --all")

    systems = api.get("/coursework/all-systems")
    cw_list = systems.get("coursework_courses") or []
    leg_list = systems.get("legacy_courses") or []

    if a.all:
        for c in cw_list:
            _pull_one(api, "coursework", c["slug"], a)
        for c in leg_list:
            _pull_one(api, "legacy", c["id"], a)
        return 0

    sys_choice = a.system
    target = a.target.strip()
    if sys_choice == "auto":
        if any(c.get("slug") == target for c in cw_list):
            sys_choice = "coursework"
        else:
            leg_match = next(
                (c for c in leg_list if c.get("id") == target or c.get("course_code") == target),
                None,
            )
            if leg_match:
                sys_choice = "legacy"
                target = leg_match["id"]
            else:
                sys_choice = "coursework"

    _pull_one(api, sys_choice, target, a)
    return 0


def cmd_push(api: Api, a) -> int:
    grades_path = Path(a.grades_file)
    if not grades_path.exists():
        raise SystemExit(f"file not found: {grades_path}")
    data = json.loads(grades_path.read_text(encoding="utf-8"))
    meta = data.get("_meta") or {}
    system = meta.get("system") or "coursework"
    rubric_max: Dict[str, float] = meta.get("rubric_max") or {}
    items = data.get("items") or []
    if not items:
        print("No items in grades file.")
        return 0

    if system == "coursework":
        slug = meta.get("course_slug")
        if not slug:
            raise SystemExit("grades.json missing _meta.course_slug")
        payload_items = []
        print(f"=== Coursework Push Preview: {slug} ===")
        print(f"{'submission_id':38} {'raw':6} {'pen':5} {'final':6} {'grade':6} {'status':18} student")
        for it in items:
            sc = it.get("scores") or {}
            clean_sc: Dict[str, float] = {}
            for k, v in sc.items():
                val = float(v or 0)
                if k in rubric_max and (val < 0 or val > float(rubric_max[k])):
                    raise SystemExit(f"{it.get('submission_id')}: score {k}={val} exceeds rubric max {rubric_max[k]}")
                clean_sc[k] = val
            raw = round(sum(clean_sc.values()), 2)
            pen = round(max(0.0, float(it.get("late_penalty") or 0)), 2)
            final = round(max(0.0, raw - pen), 2)
            fb = str(it.get("feedback") or "").strip()
            if a.only_filled and raw == 0 and not fb:
                continue
            st = it.get("status") or "graded"
            lg = _compute_letter_grade(final) if st == "graded" else "-"
            print(
                f"{str(it['submission_id'])[:37]:38} {raw:<6.1f} {pen:<5.1f} {final:<6.1f} "
                f"{lg:<6} {st[:17]:18} {it.get('_student', '')}"
            )
            payload_items.append({
                "submission_id": it["submission_id"],
                "scores": clean_sc,
                "late_penalty": pen,
                "feedback": it.get("feedback") or "",
                "status": st,
            })

        if not payload_items:
            print("No filled items to push.")
            return 0
        if a.dry_run:
            print(f"\n[dry-run] Validated {len(payload_items)} grade(s). Nothing sent.")
            return 0

        _require_token(api)
        res = api.post(f"/coursework/courses/{slug}/grades/batch", {"items": payload_items})
        print(f"\nUpdated {res.get('updated_count', 0)} submission(s); errors={res.get('error_count', 0)}")
        for err in res.get("errors") or []:
            print(f"  ERROR {err.get('submission_id')}: {err.get('detail')}")
        return 0 if not res.get("error_count") else 1

    if system == "legacy":
        cid = meta.get("course_id")
        if not cid:
            raise SystemExit("grades.json missing _meta.course_id")
        payload_items = []
        print(f"=== Legacy Push Preview: {cid} ===")
        print(f"{'content_id':38} {'score':6} {'grade':6} student")
        for it in items:
            score = round(max(0.0, min(100.0, float(it.get("score") or 0))), 2)
            fb = str(it.get("feedback") or "").strip()
            if a.only_filled and score == 0 and not fb:
                continue
            grade = (it.get("grade") or "").strip() or _compute_letter_grade(score)
            print(f"{str(it['content_id'])[:37]:38} {score:<6.1f} {grade:<6} {it.get('_student', '')}")
            payload_items.append({
                "content_id": it["content_id"],
                "score": score,
                "grade": grade,
                "feedback": it.get("feedback") or "",
            })

        if not payload_items:
            print("No filled items to push.")
            return 0
        if a.dry_run:
            print(f"\n[dry-run] Validated {len(payload_items)} legacy grade(s). Nothing sent.")
            return 0

        _require_token(api)
        res = api.post(f"/coursework/legacy/{cid}/grades/batch", {"items": payload_items})
        print(f"\nUpdated {res.get('updated_count', 0)} legacy item(s); errors={res.get('error_count', 0)}")
        for err in res.get("errors") or []:
            print(f"  ERROR {err.get('content_id')}: {err.get('detail')}")
        return 0 if not res.get("error_count") else 1

    raise SystemExit(f"unknown system in _meta: {system}")


def cmd_export_csv(api: Api, a) -> int:
    _require_token(api)
    r = api.req("GET", f"/coursework/courses/{a.course_slug}/export.csv")
    r.raise_for_status()
    out_path = Path(a.out) if a.out else (DEFAULT_INBOX_DIR / f"{_safe_dir_name(a.course_slug)}_submissions.csv")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(r.content)
    print(f"Saved CSV -> {out_path} ({len(r.content)} bytes)")
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="gradectl", description="Pull and grade all SWUMKT submission systems locally")
    p.add_argument("--api", default=None, help=f"API base URL (default: SWUMKT_API or {DEFAULT_API})")
    p.add_argument("--key", default=None, help="Scoped API key (swk_...) or JWT token")

    sp = p.add_subparsers(dest="cmd", required=True)

    sk = sp.add_parser("set-key", help="Verify and save a coursework.* API key to ~/.swumkt/grading.json")
    sk.add_argument("--key", required=True, help="API key starting with swk_")

    lg = sp.add_parser("login", help="Log in with email/password and save JWT to ~/.swumkt/grading.json")
    lg.add_argument("--email", required=True)
    lg.add_argument("--password", default=None)

    cs = sp.add_parser("courses", help="List all coursework and legacy courses + ungraded counts")
    cs.add_argument("--json", action="store_true")

    pl = sp.add_parser("pull", help="Pull submissions into grading_inbox/ (pack.json, SUBMISSIONS.md, grades.json)")
    pl.add_argument("target", nargs="?", default=None, help="Course slug (coursework) or ID/code (legacy)")
    pl.add_argument("--all", action="store_true", help="Pull all coursework + legacy courses")
    pl.add_argument("--system", choices=("auto", "coursework", "legacy"), default="auto")
    pl.add_argument("--status", choices=("all", "ungraded", "submitted", "graded", "revision_requested", "draft"), default="all")
    pl.add_argument("--include-draft", action="store_true")
    pl.add_argument("--out", default=None, help="Output folder (default: grading_inbox/)")
    pl.add_argument("--force", action="store_true", help="Overwrite existing grades.json if present")

    ps = sp.add_parser("push", help="Validate and push graded scores + feedback from grades.json back to portal")
    ps.add_argument("grades_file", help="Path to grades.json")
    ps.add_argument("--dry-run", action="store_true", help="Validate and preview without sending")
    ps.add_argument("--only-filled", action="store_true", help="Skip rows with score=0 and empty feedback")

    ec = sp.add_parser("export-csv", help="Download coursework CSV export locally")
    ec.add_argument("course_slug")
    ec.add_argument("--out", default=None)

    return p


def main(argv: Optional[List[str]] = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.cmd == "set-key":
        return cmd_set_key(args)
    if args.cmd == "login":
        return cmd_login(args)

    token, api_base = load_auth(args.api, args.key)
    api = Api(api_base, token)
    if args.cmd == "courses":
        return cmd_courses(api, args)
    if args.cmd == "pull":
        return cmd_pull(api, args)
    if args.cmd == "push":
        return cmd_push(api, args)
    if args.cmd == "export-csv":
        return cmd_export_csv(api, args)
    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
