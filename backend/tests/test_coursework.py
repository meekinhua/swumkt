"""End-to-end tests for Faculty Coursework & Assignment Submission portal (URL + Text)."""
import os
import uuid

import pytest
import requests

BASE = os.environ.get("COURSEWORK_BASE", "http://localhost:8001").rstrip("/") + "/api"
ADMIN = ("admin@swu.ac.th", "admin123")


def _register(name):
    email = f"cwtest-{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "pw-123456", "full_name": name}, timeout=15)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}, email


def _login(email, pw):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": pw}, timeout=15)
    if r.status_code != 200:
        pytest.skip("seeded admin not present in this database")
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_intaka_courses_seeded_and_complete():
    r = requests.get(f"{BASE}/coursework/faculty/intaka-piriyakul", timeout=15)
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    slugs = [c["slug"] for c in items]
    assert len(slugs) == len(set(slugs)), "Course slugs must not duplicate"
    assert "graphic-for-marketing-69-1" in slugs
    assert "zbs04-69-1" in slugs

    gf = requests.get(f"{BASE}/coursework/courses/graphic-for-marketing-69-1", timeout=15).json()["course"]
    assert gf["template_type"] == "graphic_rebrand"
    assert gf["deadline_at"] == "2026-12-30T23:59:59+07:00"
    assert gf["hard_cutoff_at"] == "2027-01-03T23:59:59+07:00"
    assert sum(x["max_score"] for x in gf["rubric"]) == 100
    assert len(gf["review_videos"]) == 9

    zb = requests.get(f"{BASE}/coursework/courses/zbs04-69-1", timeout=15).json()["course"]
    assert zb["template_type"] == "qual_research_4topics"
    assert zb["submission_mode"] == "group"
    assert zb["max_group_size"] == 5
    assert sum(x["max_score"] for x in zb["rubric"]) == 100
    assert len(zb["prompts"]) == 4

    fac = requests.get(f"{BASE}/faculty", timeout=15).json()["items"]
    intaka = next(f for f in fac if f["slug"] == "intaka-piriyakul")
    assert intaka.get("course_count", 0) >= 2


def test_graphic_zbs04_url_submissions_grading_csv_and_custom_course():
    stu_a, email_a = _register("นิสิต ก")
    stu_b, email_b = _register("นิสิต ข")
    admin_hdr = _login(*ADMIN)
    created_course_slug = None
    sub_ids = []

    try:
        # 1) Graphic submission (structured group members + per-work YouTube URLs + separate descriptions + credits)
        gf_payload = {
            "members": [
                {"student_id": "66109010999", "name": "นิสิต ก", "role": "Motion + Brand"},
                {"student_id": "66109010888", "name": "เพื่อน ก", "role": "Stills S1-S5"},
            ],
            "brand_type": "B",
            "brand_name": "ยาดมหงส์ไทย",
            "goal_from": "ของฝากผู้ใหญ่ดูเชย",
            "goal_to": "ไอเทมดีไซน์พกพาคนรุ่นใหม่",
            "works": [
                {"code": "S1", "title": "Brand Board", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "ปรับโทนเขียว-ทอง + คู่แข่ง"},
                {"code": "S2", "title": "Packaging ก่อน / หลัง", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "เทียบกระปุกเดิมกับแบบใหม่"},
                {"code": "S3", "title": "Key Visual", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "โปสเตอร์ภาพจำทันสมัย"},
                {"code": "S4", "title": "สัญลักษณ์ 3 ชิ้น", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "ไอคอนไร้ตัวอักษร 3 แบบ"},
                {"code": "S5", "title": "สื่อใช้งานจริง", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "โพสต์โซเชียล 3 ชิ้น"},
                {"code": "CLIP", "title": "คลิป Motion Graphic (15–30 วิ)", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "ตัดลงบีต 4 จุด + SFX 3 จุด"},
            ],
            "clip_credits": "ต้นแบบ: https://youtu.be/aaa, https://youtu.be/bbb | เพลง: Suno 120 BPM | AI: Antigravity",
        }
        r_gf = requests.put(
            f"{BASE}/coursework/courses/graphic-for-marketing-69-1/my-submission",
            json={"action": "submit", "student_id": "66109010999", "student_name": "นิสิต ก", "section": "B01", "payload": gf_payload},
            headers=stu_a,
            timeout=15,
        )
        assert r_gf.status_code == 200, r_gf.text
        gf_sub = r_gf.json()["submission"]
        sub_ids.append(gf_sub["id"])
        assert gf_sub["status"] == "submitted"
        assert gf_sub["metrics"]["members_count"] == 2
        assert gf_sub["metrics"]["urls_done"] == 6
        assert gf_sub["metrics"]["descs_done"] == 6
        assert gf_sub["metrics"]["completeness_pct"] == 100

        # Student B cannot view Student A's submission
        assert requests.get(f"{BASE}/coursework/submissions/{gf_sub['id']}", headers=stu_b, timeout=15).status_code == 403

        # 2) ZBS04 URL + Text submission (3 structured members -> quota 15 samples, >=8 strangers, >=3 competitors)
        zb_payload = {
            "group_size": 3,
            "members": [
                {"student_id": "66101", "name": "นิสิต ก", "role": "Behavior"},
                {"student_id": "66102", "name": "เพื่อน 1", "role": "Image"},
                {"student_id": "66103", "name": "เพื่อน 2", "role": "Competitor"},
            ],
            "topic_level": "Product",
            "topic_title": "ร้านกาแฟซื้อกลับย่านอโศกช่วงเช้า",
            "work_url": "https://drive.google.com/file/d/1ZbsWorkFileIdExample/view?usp=sharing",
            "evidence_url": "https://drive.google.com/drive/folders/1ZbsEvidenceFolderExample",
            "insight_text": "Pain: รอคิวเช้าเกิน 5 นาที -> จุดสู้: สั่งล่วงหน้ารับใน 90 วิ",
            "raw_data_text": "",
        }
        r_zb = requests.put(
            f"{BASE}/coursework/courses/zbs04-69-1/my-submission",
            json={"action": "submit", "student_id": "66101", "student_name": "นิสิต ก", "payload": zb_payload},
            headers=stu_a,
            timeout=15,
        )
        assert r_zb.status_code == 200, r_zb.text
        zb_sub = r_zb.json()["submission"]
        sub_ids.append(zb_sub["id"])
        assert zb_sub["metrics"]["members_count"] == 3
        assert zb_sub["metrics"]["quota"]["samples"] == 15
        assert zb_sub["metrics"]["quota"]["min_strangers"] == 8
        assert zb_sub["metrics"]["quota"]["min_competitors"] == 3
        assert zb_sub["metrics"]["completeness_pct"] == 100

        # 3) Instructor search (including teammate student_id) + grade + CSV export
        assert requests.get(f"{BASE}/coursework/courses/graphic-for-marketing-69-1/submissions", headers=stu_b, timeout=15).status_code == 403
        lst = requests.get(
            f"{BASE}/coursework/courses/graphic-for-marketing-69-1/submissions",
            params={"q": "66109010888"},
            headers=admin_hdr,
            timeout=15,
        )
        assert lst.status_code == 200
        assert any(s["id"] == gf_sub["id"] for s in lst.json()["items"])

        gr = requests.patch(
            f"{BASE}/coursework/submissions/{gf_sub['id']}/grade",
            json={
                "scores": {"goal_s1": 14, "stills_s2_s5": 31, "motion_clip": 30, "consistency": 9, "captions_complete": 5},
                "late_penalty": 0,
                "feedback": "คุมแบรนด์ดีมาก",
                "status": "graded",
            },
            headers=admin_hdr,
            timeout=15,
        )
        assert gr.status_code == 200, gr.text
        graded = gr.json()["submission"]
        assert graded["final_score"] == 89.0
        assert graded["grade"] == "A"

        csv_r = requests.get(f"{BASE}/coursework/courses/graphic-for-marketing-69-1/export.csv", headers=admin_hdr, timeout=15)
        assert csv_r.status_code == 200
        assert "66109010999" in csv_r.text
        assert "66109010888" in csv_r.text
        assert "เพื่อน ก" in csv_r.text
        assert "S1_url" in csv_r.text
        assert "เทียบกระปุกเดิมกับแบบใหม่" in csv_r.text
        assert "youtu.be" in csv_r.text

        # 4) Instructor creates custom future course
        c_new = requests.post(
            f"{BASE}/coursework/courses",
            json={
                "faculty_slug": "intaka-piriyakul",
                "course_code": "MKT-TEST-NEW",
                "semester": "2/2569",
                "title": "ทดสอบเพิ่มวิชาใหม่",
                "template_type": "general_submission",
            },
            headers=admin_hdr,
            timeout=15,
        )
        assert c_new.status_code == 200, c_new.text
        created_course_slug = c_new.json()["course"]["slug"]
    finally:
        from dotenv import load_dotenv
        from pymongo import MongoClient

        load_dotenv(".env")
        mongo_url = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
        db_name = os.environ.get("DB_NAME", "swumkt_dev")
        mc = MongoClient(mongo_url)
        mdb = mc[db_name]
        if sub_ids:
            mdb.coursework_submissions.delete_many({"id": {"$in": sub_ids}})
        if created_course_slug:
            mdb.faculty_courses.delete_one({"slug": created_course_slug})
        mdb.users.delete_many({"email": {"$in": [email_a, email_b]}})
        mc.close()


def test_grading_pack_batch_grade_legacy_and_scoped_api_keys():
    import sys
    from pathlib import Path
    from dotenv import load_dotenv
    from pymongo import MongoClient

    backend_dir = str(Path(__file__).resolve().parents[1])
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)
    from lib import api_keys  # noqa: E402

    load_dotenv(".env")
    mongo_url = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
    db_name = os.environ.get("DB_NAME", "swumkt_dev")
    mc = MongoClient(mongo_url)
    mdb = mc[db_name]

    stu, stu_email = _register("นิสิตทดสอบ Pack")
    cw_doc, cw_key = api_keys.build_key_document("pytest-cw-all", ["coursework.*"], "pytest")
    ro_doc, ro_key = api_keys.build_key_document("pytest-cw-ro", ["coursework.read"], "pytest")
    mdb[api_keys.COLLECTION].insert_many([dict(cw_doc), dict(ro_doc)])

    key_all_hdr = {"Authorization": f"Bearer {cw_key}"}
    key_ro_hdr = {"Authorization": f"Bearer {ro_key}"}

    sub_id = None
    leg_course_id = f"leg-course-{uuid.uuid4().hex[:8]}"
    leg_content_id = f"leg-content-{uuid.uuid4().hex[:8]}"

    try:
        # Submit a coursework entry
        gf_payload = {
            "members": [{"student_id": "66109099999", "name": "นิสิตทดสอบ Pack", "role": "All"}],
            "brand_type": "A",
            "brand_name": "ชาไทยมศว",
            "goal_from": "ตลาดนัด",
            "goal_to": "คาเฟ่พรีเมียม",
            "works": [
                {"code": "S1", "title": "Brand Board", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "s1 desc"},
                {"code": "S2", "title": "Packaging", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "s2 desc"},
                {"code": "S3", "title": "KV", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "s3 desc"},
                {"code": "S4", "title": "Icons", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "s4 desc"},
                {"code": "S5", "title": "Social", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "s5 desc"},
                {"code": "CLIP", "title": "Clip", "youtube_url": "https://youtu.be/dQw4w9WgXcQ", "description": "clip desc"},
            ],
            "clip_credits": "AI + Suno",
        }
        r_sub = requests.put(
            f"{BASE}/coursework/courses/graphic-for-marketing-69-1/my-submission",
            json={"action": "submit", "student_id": "66109099999", "student_name": "นิสิตทดสอบ Pack", "payload": gf_payload},
            headers=stu,
            timeout=15,
        )
        assert r_sub.status_code == 200, r_sub.text
        sub_id = r_sub.json()["submission"]["id"]

        # Seed a temporary legacy course + content
        mdb.courses.insert_one({
            "id": leg_course_id,
            "course_code": "MKT-LEG-TEST",
            "course_name": "Legacy Test Course",
            "semester": "1/2569",
            "instructor_id": "admin-test",
            "instructor_name": "อ.ทดสอบ",
            "is_active": True,
            "created_at": "2026-12-01T00:00:00+00:00",
        })
        mdb.contents.insert_one({
            "id": leg_content_id,
            "course_id": leg_course_id,
            "title": "Legacy Assignment 1",
            "content_type": "research",
            "summary": "สรุปรายงานเดิม",
            "created_by": stu_email,
            "group_members": [],
            "created_at": "2026-12-02T00:00:00+00:00",
        })

        # 1) coursework.* key can list ALL submission systems (new + legacy)
        r_sys = requests.get(f"{BASE}/coursework/all-systems", headers=key_all_hdr, timeout=15)
        assert r_sys.status_code == 200, r_sys.text
        sys_data = r_sys.json()
        assert any(c["slug"] == "graphic-for-marketing-69-1" for c in sys_data["coursework_courses"])
        assert any(c["id"] == leg_course_id for c in sys_data["legacy_courses"])

        # 2) coursework.* key pulls coursework grading-pack with extracted URLs & members
        r_pack = requests.get(
            f"{BASE}/coursework/courses/graphic-for-marketing-69-1/grading-pack",
            params={"status": "ungraded"},
            headers=key_all_hdr,
            timeout=15,
        )
        assert r_pack.status_code == 200, r_pack.text
        pack = r_pack.json()
        mine = next(x for x in pack["submissions"] if x["id"] == sub_id)
        assert len(mine["urls"]) >= 6
        assert mine["members"][0]["student_id"] == "66109099999"

        # 3) coursework.* key pushes batch grades back
        r_batch = requests.post(
            f"{BASE}/coursework/courses/graphic-for-marketing-69-1/grades/batch",
            json={
                "items": [{
                    "submission_id": sub_id,
                    "scores": {"goal_s1": 13, "stills_s2_s5": 30, "motion_clip": 28, "consistency": 8, "captions_complete": 5},
                    "late_penalty": 0,
                    "feedback": "ตรวจผ่าน CLI batch สำเร็จ",
                    "status": "graded",
                }]
            },
            headers=key_all_hdr,
            timeout=15,
        )
        assert r_batch.status_code == 200, r_batch.text
        b_res = r_batch.json()
        assert b_res["updated_count"] == 1
        assert b_res["updated"][0]["final_score"] == 84.0
        assert b_res["updated"][0]["grade"] == "A"

        # 4) Legacy grading pack + batch grade push via coursework.* key
        r_lpack = requests.get(f"{BASE}/coursework/legacy/{leg_course_id}/grading-pack", headers=key_all_hdr, timeout=15)
        assert r_lpack.status_code == 200, r_lpack.text
        assert r_lpack.json()["stats"]["total"] == 1

        r_lbatch = requests.post(
            f"{BASE}/coursework/legacy/{leg_course_id}/grades/batch",
            json={"items": [{"content_id": leg_content_id, "score": 78, "feedback": "ดีมาก (legacy batch)"}]},
            headers=key_all_hdr,
            timeout=15,
        )
        assert r_lbatch.status_code == 200, r_lbatch.text
        assert r_lbatch.json()["updated"][0]["instructor_grade"] == "B+"

        # 5) Scope isolation: read-only key cannot grade; coursework.* cannot read CMS/admin
        assert requests.get(f"{BASE}/coursework/all-systems", headers=key_ro_hdr, timeout=15).status_code == 200
        assert requests.post(
            f"{BASE}/coursework/courses/graphic-for-marketing-69-1/grades/batch",
            json={"items": []},
            headers=key_ro_hdr,
            timeout=15,
        ).status_code == 403
        assert requests.patch(f"{BASE}/cms/settings", json={"x": 1}, headers=key_all_hdr, timeout=15).status_code == 403
        assert requests.get(f"{BASE}/cms/keys", headers=key_all_hdr, timeout=15).status_code == 403
        assert requests.get(f"{BASE}/admin/users", headers=key_all_hdr, timeout=15).status_code == 403
    finally:
        mdb[api_keys.COLLECTION].delete_many({"id": {"$in": [cw_doc["id"], ro_doc["id"]]}})
        if sub_id:
            mdb.coursework_submissions.delete_one({"id": sub_id})
        mdb.contents.delete_one({"id": leg_content_id})
        mdb.courses.delete_one({"id": leg_course_id})
        mdb.users.delete_many({"email": stu_email})
        mc.close()


def test_digital_marketing_8w_progressive_and_peer_audit():
    import sys
    from pathlib import Path
    from dotenv import load_dotenv
    from pymongo import MongoClient

    backend_dir = str(Path(__file__).resolve().parents[1])
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)
    from scripts import gradectl  # noqa: E402

    load_dotenv(".env")
    mongo_url = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
    db_name = os.environ.get("DB_NAME", "swumkt_dev")
    mc = MongoClient(mongo_url)
    mdb = mc[db_name]

    # 1) Seed check
    r_dm = requests.get(f"{BASE}/coursework/courses/digital-marketing-69-1", timeout=15)
    assert r_dm.status_code == 200, r_dm.text
    dm = r_dm.json()["course"]
    assert dm["template_type"] == "digital_marketing_8w"
    assert dm["submission_mode"] == "individual"
    assert sum(x["max_score"] for x in dm["rubric"]) == 100
    assert any("9lQ2WQiKpos" in v["url"] for v in dm["review_videos"])

    stu_1, email_1 = _register("นิสิต DM1")
    stu_2, email_2 = _register("นิสิต DM2")
    admin_hdr = _login(*ADMIN)
    sub_ids = []
    img_ids = []

    try:
        # 1b) Upload a real 1x1 PNG metric image & verify rejection of non-image junk
        tiny_png_b64 = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
        )
        r_bad_img = requests.post(
            f"{BASE}/coursework/images",
            json={"data_url": "data:image/png;base64,notreallyapng=="},
            headers=stu_1,
            timeout=15,
        )
        assert r_bad_img.status_code == 422

        r_img = requests.post(
            f"{BASE}/coursework/images",
            json={"data_url": tiny_png_b64},
            headers=stu_1,
            timeout=15,
        )
        assert r_img.status_code == 200, r_img.text
        img_id = r_img.json()["id"]
        img_url = r_img.json()["url"]
        img_ids.append(img_id)

        r_img_get = requests.get(f"{BASE}/coursework/images/{img_id}", timeout=15)
        assert r_img_get.status_code == 200
        assert r_img_get.headers.get("content-type", "").startswith("image/png")

        # 2) Student 1 submits partially (SEO + Week 1 + Week 2 with uploaded metric image & metric_summary)
        dm_payload_1 = {
            "seo": {
                "landing_url": "https://example.com/dm-clinic",
                "keywords": "คลินิกกายภาพบำบัด เสรีไทย",
                "google_rank": "page2_3",
                "seo_notes": "ปรับ H1 + Meta + Search Console",
                "proof_url": "https://drive.google.com/file/d/1DmSeoProof/view",
            },
            "project": {
                "topic": "คลินิกกายภาพบำบัด",
                "baseline_mode": "existing",
                "baseline_detail": "ยอดเพจเดิม 799 Likes",
                "target_audience": "คนทำงานวัย 28-45 ปวดคอ บ่า ไหล่",
                "platforms": ["TikTok", "Facebook"],
                "channel_url": "https://www.tiktok.com/@dmclinic",
                "strategy_goal": "hybrid",
                "content_types": ["storytelling", "tool_utility"],
            },
            "weeks": [
                {
                    "week": 1,
                    "focus_type": "Storytelling (แก้ Perception)",
                    "what_done": "ลงคลิปอธิบายการรักษาอาการออฟฟิศซินโดรม 2 คลิป",
                    "objective": "ดึงคนรู้จักเครื่องมือและสร้างความไว้ใจล่วงหน้า",
                    "metric_images": [
                        {"url": img_url, "caption": "TikTok Insight W1"},
                    ],
                    "metric_summary": "ยอดวิวออร์แกนิก 1,420 (ฐานเดิม 120) · Retention 3s 44%",
                    "interpretation": "ยอดขึ้นจาก 120 เป็น 1,420 ดูจาก Watch Time 3s ที่ 44% ถือว่า Hook ผ่าน",
                    "correction": "สัปดาห์หน้าเพิ่ม Call-to-Action ทักถามอาการ",
                    "evidence_url": "https://drive.google.com/file/d/1DmW1Graph/view",
                },
                {
                    "week": 2,
                    "focus_type": "Product Demo (Performance)",
                    "what_done": "ทำ Landing Page สรุปราคาและตารางนัด + ลิงก์จาก Bio",
                    "objective": "เปลี่ยนคนดูเป็นคนจองคิว",
                    "metric_images": [],
                    "metric_summary": "CTR เข้าหน้าเว็บ 1.2% แต่ Bounce Rate พุ่งถึง 78%",
                    "interpretation": "Bounce Rate 78% สูงมาก แปลว่าหน้าเว็บยังบอก Value ไม่ชัดและโหลดช้า",
                    "correction": "ปรับ Hero ให้เห็นราคาและอาการที่รักษาได้ทันที",
                },
            ],
            "peer_audit": {"result_summary": "", "root_cause": "", "real_solution": "", "verification_metrics": ""},
        }
        r_s1 = requests.put(
            f"{BASE}/coursework/courses/digital-marketing-69-1/my-submission",
            json={"action": "submit", "student_id": "66109011111", "student_name": "นิสิต DM1", "section": "B01", "payload": dm_payload_1},
            headers=stu_1,
            timeout=15,
        )
        assert r_s1.status_code == 200, r_s1.text
        s1_doc = r_s1.json()["submission"]
        sub_ids.append(s1_doc["id"])
        assert s1_doc["metrics"]["weeks_logged"] == 2
        assert s1_doc["metrics"]["has_seo"] is True
        assert s1_doc["metrics"]["total_metric_images"] >= 1

        # 3) Student 1 comes back later to add Week 3 incrementally
        dm_payload_1["weeks"].append({
            "week": 3,
            "what_done": "แก้หน้า Landing Page และเพิ่มเครื่องมือเช็กอาการเบื้องต้น",
            "objective": "ลด Bounce Rate และสร้าง Engagement",
            "metric_images": [],
            "metric_summary": "Bounce Rate ลดลงจาก 78% เหลือ 49%",
            "interpretation": "Bounce Rate ลดจาก 78% เหลือ 49% หลังปรับ Hero",
            "correction": "เริ่มยิงคลิปแนะนำเครื่องมือนี้ใน Week 4",
        })
        r_s1_w3 = requests.put(
            f"{BASE}/coursework/courses/digital-marketing-69-1/my-submission",
            json={"action": "submit", "student_id": "66109011111", "student_name": "นิสิต DM1", "section": "B01", "payload": dm_payload_1},
            headers=stu_1,
            timeout=15,
        )
        assert r_s1_w3.status_code == 200, r_s1_w3.text
        assert r_s1_w3.json()["submission"]["metrics"]["weeks_logged"] == 3

        # 4) Student 2 submits partial log with metric image & description
        dm_payload_2 = {
            "seo": {"landing_url": "https://example.com/cookie-shop", "keywords": "คุกกี้โฮมเมด อโศก", "google_rank": "page1"},
            "project": {
                "topic": "ร้านคุกกี้โฮมเมดกลับมาเปิดใหม่",
                "baseline_mode": "zero",
                "target_audience": "นิสิตและพนักงานออฟฟิศ Gen Z",
                "platforms": ["TikTok", "Instagram"],
                "strategy_goal": "engage",
            },
            "weeks": [
                {
                    "week": 1,
                    "what_done": "ลงคลิปเล่าเรื่องเบื้องหลังร้านที่เคยปิดและกำลังกลับมาเปิด",
                    "objective": "ตีซี้สร้างฐานแฟนกลุ่มแรกก่อนเปิดขาย",
                    "metric_images": [{"url": img_url, "caption": "Save+Share Insight"}],
                    "metric_summary": "Save + Share Rate 8.5% จาก TikTok Insight",
                    "interpretation": "คนแชร์และคอมเมนต์ถามวันเปิดขาย ดูจาก Save+Share 8.5%",
                }
            ],
        }
        r_s2 = requests.put(
            f"{BASE}/coursework/courses/digital-marketing-69-1/my-submission",
            json={"action": "submit", "student_id": "66109022222", "student_name": "นิสิต DM2", "payload": dm_payload_2},
            headers=stu_2,
            timeout=15,
        )
        assert r_s2.status_code == 200, r_s2.text
        sub_ids.append(r_s2.json()["submission"]["id"])

        # 5) Instructor assigns Phase 2 peer cases randomly (anonymous mode)
        r_pair = requests.post(
            f"{BASE}/coursework/courses/digital-marketing-69-1/peer-assign",
            json={"mode": "random", "reveal_author": False, "overwrite": True},
            headers=admin_hdr,
            timeout=15,
        )
        assert r_pair.status_code == 200, r_pair.text
        pair_res = r_pair.json()
        assert pair_res["assigned_count"] >= 2
        for p_item in pair_res["pairs"]:
            assert p_item["student_submission_id"] != p_item["peer_submission_id"]

        # 6) Student 1 fetches my-submission -> sees assigned_peer_case anonymously + Student 2's Week 1 metric image & summary
        r_my1 = requests.get(
            f"{BASE}/coursework/courses/digital-marketing-69-1/my-submission",
            headers=stu_1,
            timeout=15,
        )
        assert r_my1.status_code == 200
        my1_data = r_my1.json()
        peer_case = my1_data["assigned_peer_case"]
        assert peer_case is not None
        assert peer_case["project"]["topic"] == "ร้านคุกกี้โฮมเมดกลับมาเปิดใหม่"
        assert "นิสิต DM2" not in peer_case["author_label"]
        assert peer_case["weeks"][0]["metric_images"][0]["url"] == img_url
        assert "Save + Share Rate 8.5%" in peer_case["weeks"][0]["metric_summary"]

        # 7) Student 1 submits Phase 2 peer_audit AND adds Week 4 -> assignment preserved!
        dm_payload_1["weeks"].append({
            "week": 4,
            "what_done": "ปล่อย Tool เช็กท่ากายภาพบนเว็บ",
            "objective": "ดึงคนเข้าซ้ำและรับรู้แบรนด์",
            "metric_summary": "Tool Completions 64 ครั้ง · แอด LINE OA 19 คน",
            "interpretation": "มีคนลองใช้ 64 ครั้งและแอด LINE OA 19 คน",
        })
        dm_payload_1["peer_audit"] = {
            "result_summary": "ยอด Engage จาก Save+Share 8.5% ดีแล้ว แต่ยังไม่มีช่องทางเก็บ Leads เพื่อเตือนวันเปิดขาย",
            "root_cause": "ยังไม่มีตัวดักฐานลูกค้า (LINE OA / Pre-order list) ทำให้คนที่สนใจวันนี้หายไปก่อนวันเปิดร้าน",
            "real_solution": "ผูกปุ่ม Bio เป็น LINE OA สำหรับแจ้งเตือนเปิดเตาอบแรก + ใช้ CRM ทักเฉพาะคนที่ลงชื่อไว้",
            "verification_metrics": "จำนวนคนแอด LINE OA ต่อสัปดาห์ และ % การกลับมาซื้อรอบเปิดร้าน",
        }
        r_s1_p2 = requests.put(
            f"{BASE}/coursework/courses/digital-marketing-69-1/my-submission",
            json={"action": "submit", "student_id": "66109011111", "student_name": "นิสิต DM1", "section": "B01", "payload": dm_payload_1},
            headers=stu_1,
            timeout=15,
        )
        assert r_s1_p2.status_code == 200
        sub1_after = r_s1_p2.json()["submission"]
        assert sub1_after["metrics"]["weeks_logged"] == 4
        assert sub1_after["metrics"]["has_peer_audit"] is True
        assert sub1_after["assigned_peer_submission_id"] == sub_ids[1]

        # 8) Verify grading-pack, gradectl Markdown render, and CSV export
        r_pack = requests.get(f"{BASE}/coursework/courses/digital-marketing-69-1/grading-pack", headers=admin_hdr, timeout=15)
        assert r_pack.status_code == 200
        md = gradectl._render_coursework_markdown(r_pack.json())
        assert "Retention 3s 44%" in md
        assert img_url in md
        assert "ปัญหาที่แท้จริง (Root Cause)" in md
        assert "คลินิกกายภาพบำบัด เสรีไทย" in md

        r_csv = requests.get(f"{BASE}/coursework/courses/digital-marketing-69-1/export.csv", headers=admin_hdr, timeout=15)
        assert r_csv.status_code == 200
        assert "seo_landing_url" in r_csv.text
        assert "Bounce Rate ลดลงจาก 78% เหลือ 49%" in r_csv.text
        assert img_url in r_csv.text
        assert "peer_root_cause" in r_csv.text
    finally:
        if img_ids:
            mdb.coursework_images.delete_many({"id": {"$in": img_ids}})
        if sub_ids:
            mdb.coursework_submissions.delete_many({"id": {"$in": sub_ids}})
        mdb.faculty_courses.update_one(
            {"slug": "digital-marketing-69-1"},
            {"$unset": {"peer_assigned_at": "", "peer_reveal_author": ""}},
        )
        mdb.users.delete_many({"email": {"$in": [email_1, email_2]}})
        mc.close()


def test_market_research_full_submission_yamane_csv_and_gradectl():
    """Verify Market Research 69-1 seeding, Taro Yamane N/n checks, grading-pack/gradectl markdown & CSV export."""
    import sys
    from pathlib import Path
    from dotenv import load_dotenv
    from pymongo import MongoClient

    backend_dir = str(Path(__file__).resolve().parents[1])
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)
    from scripts import gradectl  # noqa: E402

    load_dotenv(".env")
    mc = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))
    mdb = mc[os.environ.get("DB_NAME", "swumkt_dev")]

    r_course = requests.get(f"{BASE}/coursework/courses/market-research-69-1", timeout=15)
    assert r_course.status_code == 200, r_course.text
    course = r_course.json()["course"]
    assert course["template_type"] == "market_research_full"
    assert course["submission_mode"] == "group"
    assert course["max_group_size"] == 6
    assert sum(int(item["max_score"]) for item in course["rubric"]) == 100
    video_urls = " ".join(v.get("url", "") for v in course.get("review_videos", []))
    assert "AM5MxrzMQaU" in video_urls
    assert "1zkx050P8z0HdL61dHQnQk8u0Kgn0TWEU" in video_urls

    stu_hdr, email = _register("นายทดสอบ วิจัยตลาด")
    admin_hdr = _login(*ADMIN)
    sub_id = None
    try:
        # 1) Submit with finite population N=500 -> Yamane min=223, sample=150 -> sample_ok=False
        payload_low = {
            "group_name": "MR Team Test",
            "members": [
                {"name": "นายทดสอบ วิจัยตลาด", "student_id": "6810990401", "role": "PM + Qual"},
                {"name": "นางสาวตัวอย่าง สอง", "student_id": "6810990402", "role": "Quant + Conjoint"},
            ],
            "research_topic": "พฤติกรรมการซื้อเครื่องดื่มชานมไข่มุกพรีเมียมของนิสิต มศว",
            "population_type": "finite",
            "population_size": 500,
            "population_desc": "นิสิตคณะบริหารธุรกิจ ชั้นปี 1-4 มศว ประสานมิตร",
            "sample_collected": 150,
            "qual_folder_url": "https://drive.google.com/drive/folders/mr-qual-test",
            "qual_insights": "ลูกค้าให้ความสำคัญกับความหวานและราคาแพ็กเกจมากกว่าท็อปปิ้ง",
            "survey_form_url": "https://docs.google.com/forms/d/e/test-mr/viewform",
            "raw_responses_url": "https://docs.google.com/spreadsheets/d/test-mr-raw",
            "brand_study_url": "https://swumkt.org/brand-equity?study=mr-test",
            "conjoint_study_url": "https://swumkt.org/conjoint?study=mr-test",
            "report_url": "https://drive.google.com/file/d/mr-final-report",
            "presentation_url": "https://youtu.be/AM5MxrzMQaU",
            "executive_summary": "ควรทำ: ออกไซส์ M ราคา 55 บาท | ไม่ควรทำ: ขึ้นราคาท็อปปิ้ง",
        }
        r_low = requests.put(
            f"{BASE}/coursework/courses/market-research-69-1/my-submission",
            json={"action": "submit", "student_id": "6810990401", "student_name": "นายทดสอบ วิจัยตลาด", "payload": payload_low},
            headers=stu_hdr,
            timeout=15,
        )
        assert r_low.status_code == 200, r_low.text
        sub_low = r_low.json()["submission"]
        sub_id = sub_low["id"]
        assert sub_low["metrics"]["yamane_min"] == 223
        assert sub_low["metrics"]["sample_ok"] is False
        assert sub_low["metrics"]["completeness_pct"] < 100

        # 2) Update to infinite population -> Yamane min=400, sample=450 -> sample_ok=True & 100%
        payload_ok = dict(payload_low)
        payload_ok["population_type"] = "infinite"
        payload_ok["population_size"] = None
        payload_ok["sample_collected"] = 450
        r_ok = requests.put(
            f"{BASE}/coursework/courses/market-research-69-1/my-submission",
            json={"action": "submit", "student_id": "6810990401", "student_name": "นายทดสอบ วิจัยตลาด", "payload": payload_ok},
            headers=stu_hdr,
            timeout=15,
        )
        assert r_ok.status_code == 200, r_ok.text
        sub_ok = r_ok.json()["submission"]
        assert sub_ok["id"] == sub_id
        assert sub_ok["metrics"]["yamane_min"] == 400
        assert sub_ok["metrics"]["sample_ok"] is True
        assert sub_ok["metrics"]["completeness_pct"] == 100

        # 3) Check grading-pack & gradectl Markdown rendering
        r_pack = requests.get(
            f"{BASE}/coursework/courses/market-research-69-1/grading-pack?submission_id={sub_id}",
            headers=admin_hdr,
            timeout=15,
        )
        assert r_pack.status_code == 200, r_pack.text
        md = gradectl._render_coursework_markdown(r_pack.json())
        assert "Taro Yamane Check" in md
        assert "`450 / 400` (`PASS`" in md
        assert "พฤติกรรมการซื้อเครื่องดื่มชานมไข่มุกพรีเมียม" in md
        assert "https://swumkt.org/brand-equity?study=mr-test" in md
        assert "https://swumkt.org/conjoint?study=mr-test" in md

        # 4) Check CSV export
        r_csv = requests.get(
            f"{BASE}/coursework/courses/market-research-69-1/export.csv",
            headers=admin_hdr,
            timeout=15,
        )
        assert r_csv.status_code == 200
        assert "research_topic" in r_csv.text
        assert "brand_study_url" in r_csv.text
        assert "conjoint_study_url" in r_csv.text
        assert "https://swumkt.org/conjoint?study=mr-test" in r_csv.text
    finally:
        if sub_id:
            mdb.coursework_submissions.delete_many({"id": sub_id})
        mdb.users.delete_many({"email": email})
        mc.close()


def test_graphic_stills_image_upload_metrics_csv_and_gradectl():
    """Verify Graphic S1-S5 image upload + CLIP YouTube metrics, URL extraction, gradectl markdown & CSV export."""
    import sys
    from pathlib import Path
    from dotenv import load_dotenv
    from pymongo import MongoClient

    backend_dir = str(Path(__file__).resolve().parents[1])
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)
    from scripts import gradectl  # noqa: E402

    load_dotenv(".env")
    mc = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))
    mdb = mc[os.environ.get("DB_NAME", "swumkt_dev")]

    stu_hdr, email = _register("นิสิต กราฟิกรูปภาพ")
    admin_hdr = _login(*ADMIN)
    sub_id = None
    img_id = None
    try:
        tiny_png_b64 = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
        )
        r_img = requests.post(
            f"{BASE}/coursework/images",
            json={"data_url": tiny_png_b64},
            headers=stu_hdr,
            timeout=15,
        )
        assert r_img.status_code == 200, r_img.text
        img_id = r_img.json()["id"]
        img_url = r_img.json()["url"]

        gf_payload = {
            "members": [
                {"student_id": "6810990501", "name": "นิสิต กราฟิกรูปภาพ", "role": "S1-S5 + Motion"},
            ],
            "brand_type": "A",
            "brand_name": "น้ำผึ้งป่าชุมชน",
            "goal_from": "ของฝากตลาดนัดดูธรรมดา",
            "goal_to": "ของขวัญสุขภาพระดับพรีเมียม",
            "works": [
                {
                    "code": c,
                    "title": f"Work {c}",
                    "media_type": "image",
                    "images": [{"url": img_url, "caption": f"Cap {c}"}],
                    "description": f"อธิบายแนวคิด {c}",
                }
                for c in ("S1", "S2", "S3", "S4", "S5")
            ] + [
                {
                    "code": "CLIP",
                    "title": "คลิป Motion Graphic",
                    "media_type": "youtube",
                    "youtube_url": "https://youtu.be/dQw4w9WgXcQ",
                    "description": "ตัดลงบีต 4 จุด",
                }
            ],
            "clip_credits": "ต้นแบบ: 2 คลิป | เพลง: Suno 120 BPM | AI: HyperFrames",
        }

        r_sub = requests.put(
            f"{BASE}/coursework/courses/graphic-for-marketing-69-1/my-submission",
            json={"action": "submit", "student_id": "6810990501", "student_name": "นิสิต กราฟิกรูปภาพ", "section": "B02", "payload": gf_payload},
            headers=stu_hdr,
            timeout=15,
        )
        assert r_sub.status_code == 200, r_sub.text
        sub = r_sub.json()["submission"]
        sub_id = sub["id"]
        assert sub["metrics"]["stills_done"] == 5
        assert sub["metrics"]["has_clip"] is True
        assert sub["metrics"]["urls_done"] == 6
        assert sub["metrics"]["total_images"] == 5
        assert sub["metrics"]["completeness_pct"] == 100

        r_pack = requests.get(
            f"{BASE}/coursework/courses/graphic-for-marketing-69-1/grading-pack?submission_id={sub_id}",
            headers=admin_hdr,
            timeout=15,
        )
        assert r_pack.status_code == 200, r_pack.text
        pack = r_pack.json()
        assert any(u["url"] == img_url for u in pack["submissions"][0]["urls"])
        md = gradectl._render_coursework_markdown(pack)
        assert img_url in md
        assert "https://youtu.be/dQw4w9WgXcQ" in md
        assert "Cap S1" in md

        r_csv = requests.get(
            f"{BASE}/coursework/courses/graphic-for-marketing-69-1/export.csv",
            headers=admin_hdr,
            timeout=15,
        )
        assert r_csv.status_code == 200
        assert img_url in r_csv.text
        assert "น้ำผึ้งป่าชุมชน" in r_csv.text
    finally:
        if img_id:
            mdb.coursework_images.delete_many({"id": img_id})
        if sub_id:
            mdb.coursework_submissions.delete_many({"id": sub_id})
        mdb.users.delete_many({"email": email})
        mc.close()
