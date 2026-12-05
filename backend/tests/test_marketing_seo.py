"""Tests for Marketing SEO Hub, Video Academy, dynamic sitemap, and Share OG metadata."""
import asyncio
import json
import os
import re
import sys
from pathlib import Path

import requests

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from lib import api_keys  # noqa: E402
from routes import cms as C  # noqa: E402
from routes import share as S  # noqa: E402

BASE = os.environ.get("DORM_BASE", "http://localhost:8001").rstrip("/") + "/api"
ADMIN_CREDS = {
    "email": os.environ.get("ADMIN_EMAIL", "admin@swu.ac.th"),
    "password": os.environ.get("ADMIN_PASSWORD", "admin123"),
}


class _FakeColl:
    def __init__(self, docs=None):
        self.docs = list(docs or [])

    async def find_one(self, query, proj=None):
        for d in self.docs:
            if query.get("slug") and d.get("slug") != query["slug"]:
                continue
            if query.get("deleted_at") == {"$exists": False} and "deleted_at" in d:
                continue
            return dict(d)
        return None

    async def insert_one(self, doc):
        self.docs.append(dict(doc))

    async def update_one(self, query, update):
        for d in self.docs:
            if d.get("id") == query.get("id"):
                d.update(update.get("$set") or {})
                return


class _FakeDB:
    def __init__(self, docs=None):
        self.cms_posts = _FakeColl(docs)


def test_marketing_seed_file_is_complete_and_valid():
    path = C.MARKETING_SEED_FILE
    assert path.exists()
    rows = json.loads(path.read_text(encoding="utf-8"))
    assert len(rows) == 12
    slugs = [r["slug"] for r in rows]
    assert len(slugs) == len(set(slugs))
    assert "marketing" in slugs
    videos = [r for r in rows if r["type"] == "video"]
    assert [v["slug"] for v in videos] == [
        "video-marketing-101",
        "video-stp-positioning-practice",
        "video-sme-pricing-and-brand",
    ]


def test_seed_marketing_hub_is_idempotent_and_preserves_edits():
    db = _FakeDB()
    res1 = asyncio.run(C.seed_marketing_hub_posts(db))
    assert res1 == {"inserted": 12, "updated": 0, "skipped": 0}
    assert len(db.cms_posts.docs) == 12

    # Simulate an admin editing the Pillar article's title/body and removing track
    pillar = next(d for d in db.cms_posts.docs if d["slug"] == "marketing")
    pillar["title"] = "Custom Admin Pillar Title"
    pillar["track"] = None

    res2 = asyncio.run(C.seed_marketing_hub_posts(db))
    assert res2 == {"inserted": 0, "updated": 1, "skipped": 11}
    assert pillar["title"] == "Custom Admin Pillar Title"
    assert pillar["track"] == "both"

    res3 = asyncio.run(C.seed_marketing_hub_posts(db))
    assert res3 == {"inserted": 0, "updated": 0, "skipped": 12}


def test_youtube_id_extraction_and_video_json_ld():
    assert S._extract_youtube_id({"video_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}) == "dQw4w9WgXcQ"
    assert S._extract_youtube_id({"video_url": "https://youtu.be/abcDEF12345?t=9"}) == "abcDEF12345"
    assert S._extract_youtube_id({"media": [{"kind": "youtube", "src": "https://youtube.com/shorts/xyz12345678"}]}) == "xyz12345678"
    ld = S._article_ld(
        {
            "title": "วิดีโอสอนการตลาด",
            "excerpt": "ทดสอบ",
            "type": "video",
            "video_url": "https://youtu.be/dQw4w9WgXcQ",
            "published_at": "2026-12-03T00:00:00Z",
        },
        "https://swumkt.org/learn/video-marketing-101",
        "https://swumkt.org/logo.png",
        "https://swumkt.org",
    )
    assert ld["video"]["@type"] == "VideoObject"
    assert ld["video"]["embedUrl"] == "https://www.youtube.com/embed/dQw4w9WgXcQ"


def test_public_posts_video_and_track_filters_and_sitemap_and_share_live():
    r_vid = requests.get(f"{BASE}/cms/posts/public", params={"type": "video", "limit": 50}, timeout=10)
    assert r_vid.status_code == 200
    vid_slugs = {x["slug"] for x in r_vid.json()["items"]}
    assert {"video-marketing-101", "video-stp-positioning-practice", "video-sme-pricing-and-brand"}.issubset(vid_slugs)

    r_prac = requests.get(f"{BASE}/cms/posts/public", params={"type": "article,video", "track": "practical", "limit": 100}, timeout=10)
    assert r_prac.status_code == 200
    prac_items = r_prac.json()["items"]
    prac_slugs = {x["slug"] for x in prac_items}
    assert {"marketing", "sme-marketing-playbook", "pricing-strategy-sme", "video-sme-pricing-and-brand"}.issubset(prac_slugs)
    assert "4ps-marketing-mix" not in prac_slugs

    r_sm = requests.get(f"{BASE}/share/sitemap.xml", timeout=10)
    assert r_sm.status_code == 200
    locs = re.findall(r"<loc>(.*?)</loc>", r_sm.text)
    assert len(locs) == len(set(locs)), "Duplicate URLs found in /api/share/sitemap.xml"
    assert any(u.endswith("/learn/videos") for u in locs)
    assert any(u.endswith("/learn/marketing") for u in locs)
    assert any(u.endswith("/learn/video-marketing-101") for u in locs)

    for slug, expected_cta in [("marketing", "อ่านบทความเต็ม"), ("video-marketing-101", "ดูวิดีโอและบทเรียนเต็ม")]:
        sh = requests.get(f"{BASE}/share/learn/{slug}", timeout=10)
        assert sh.status_code == 200
        assert f'/learn/{slug}"' in sh.text
        assert expected_cta in sh.text


def _admin_headers():
    r = requests.post(f"{BASE}/auth/login", json=ADMIN_CREDS, timeout=15)
    assert r.status_code == 200, f"Admin login failed: {r.status_code} {r.text}"
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_api_keys_scopes_for_live_seo_and_seed():
    assert api_keys.required_scope("POST", "/api/cms/seed-marketing-hub") == "cms.posts.write"
    assert api_keys.required_scope("GET", "/api/cms/seo") == "cms.read"
    assert api_keys.required_scope("PATCH", "/api/cms/settings") == "cms.settings.write"
    assert api_keys.required_scope("DELETE", "/api/cms/settings") == "cms.settings.write"
    assert api_keys.required_scope("PUT", "/api/cms/posts/123") == "cms.posts.write"

    assert api_keys.scope_allows(["cms.posts.write"], "cms.posts.write")
    assert api_keys.scope_allows(["cms.read"], "cms.read")
    assert api_keys.scope_allows(["cms.settings.write"], "cms.settings.write")
    assert api_keys.scope_allows([api_keys.WILDCARD], "cms.posts.write")


def test_live_seo_endpoint_and_settings_override_roundtrip():
    hdrs = _admin_headers()

    seo_res = requests.get(f"{BASE}/cms/seo", timeout=10)
    assert seo_res.status_code == 200
    seo_doc = seo_res.json()
    assert {"home", "learn", "videos", "showcase", "brand_monitor", "if_layoff"}.issubset(set(seo_doc.get("pages", {}).keys()))
    showcase_seo = seo_doc["pages"]["showcase"]
    assert showcase_seo["path"] == "/showcase"
    assert ("แบรนด์" in showcase_seo["title"] or "Brand" in showcase_seo["title"])
    bm_seo = seo_doc["pages"]["brand_monitor"]
    assert bm_seo["path"] == "/brand-monitor"
    assert "36" in bm_seo["title"] or "แบรนด์" in bm_seo["title"]

    sh_sc = requests.get(f"{BASE}/share/page/showcase", timeout=10)
    assert sh_sc.status_code == 200
    assert 'href="https://' in sh_sc.text or 'canonical' in sh_sc.text
    assert "/showcase" in sh_sc.text
    assert "application/ld+json" in sh_sc.text

    sh_idx = requests.get(f"{BASE}/share/showcase-index", timeout=10)
    assert sh_idx.status_code == 200
    assert "Brand Image Monitor" in sh_idx.text
    assert "CollectionPage" in sh_idx.text
    assert "/showcase" in sh_idx.text

    r_sm_brand = requests.get(f"{BASE}/share/sitemap.xml", timeout=10)
    assert r_sm_brand.status_code == 200
    locs_brand = re.findall(r"<loc>(.*?)</loc>", r_sm_brand.text)
    assert len(locs_brand) == len(set(locs_brand))
    assert any(u.endswith("/showcase") for u in locs_brand)
    assert any(u.endswith("/brand-monitor") for u in locs_brand)
    assert any(u.endswith("/brand-monitor?industry=universities") for u in locs_brand)
    assert seo_doc["site"]["orgName"]
    assert any(p["slug"] == "marketing" for p in seo_doc.get("posts", []))
    default_home_title = seo_doc["pages"]["home"]["title"]

    test_title = "Pytest Live Home SEO Title — No Deploy"
    test_faq = "Pytest Live FAQ Heading — No Deploy"
    try:
        pr = requests.patch(
            f"{BASE}/cms/settings",
            json={"seo": {"home": {"title": test_title}}, "home": {"faqHeading": test_faq}},
            headers=hdrs,
            timeout=10,
        )
        assert pr.status_code == 200, pr.text

        after_seo = requests.get(f"{BASE}/cms/seo", timeout=10).json()
        assert after_seo["pages"]["home"]["title"] == test_title

        share_home = requests.get(f"{BASE}/share/page/home", timeout=10)
        assert share_home.status_code == 200
        assert test_title in share_home.text

        after_settings = requests.get(f"{BASE}/cms/settings", timeout=10).json()
        assert after_settings["home"]["faqHeading"] == test_faq
    finally:
        requests.delete(f"{BASE}/cms/settings", params={"path": "seo.home.title"}, headers=hdrs, timeout=10)
        requests.delete(f"{BASE}/cms/settings", params={"path": "home.faqHeading"}, headers=hdrs, timeout=10)

    reverted_seo = requests.get(f"{BASE}/cms/seo", timeout=10).json()
    assert reverted_seo["pages"]["home"]["title"] == default_home_title


def test_live_post_seo_override_and_restore():
    hdrs = _admin_headers()
    orig = requests.get(f"{BASE}/cms/posts/public/by-slug/marketing", timeout=10)
    assert orig.status_code == 200
    orig_doc = orig.json()
    post_id = orig_doc["id"]

    custom_title = "Pytest Custom Marketing SEO Title"
    custom_desc = "Pytest Custom Marketing Meta Description without rebuild."
    custom_kw = ["การตลาด", "pytest-seo"]
    try:
        up = requests.put(
            f"{BASE}/cms/posts/{post_id}",
            json={"seo_title": custom_title, "seo_description": custom_desc, "seo_keywords": custom_kw},
            headers=hdrs,
            timeout=10,
        )
        assert up.status_code == 200, up.text

        pub = requests.get(f"{BASE}/cms/posts/public/by-slug/marketing", timeout=10).json()
        assert pub["seo_title"] == custom_title
        assert pub["seo_description"] == custom_desc
        assert pub["seo_keywords"] == custom_kw

        seo_list = requests.get(f"{BASE}/cms/seo", timeout=10).json()["posts"]
        mkt_seo = next(p for p in seo_list if p["slug"] == "marketing")
        assert mkt_seo["seo_title"] == custom_title

        sh = requests.get(f"{BASE}/share/learn/marketing", timeout=10)
        assert sh.status_code == 200
        assert custom_title in sh.text
        assert custom_desc in sh.text
    finally:
        requests.put(
            f"{BASE}/cms/posts/{post_id}",
            json={
                "seo_title": orig_doc.get("seo_title") or "",
                "seo_description": orig_doc.get("seo_description") or "",
                "seo_keywords": orig_doc.get("seo_keywords") or [],
            },
            headers=hdrs,
            timeout=10,
        )


def test_marketing_pillar_knowledge_graph_citations_and_byline():
    """Verify /learn/marketing carries faculty attribution, Wikipedia/Wikidata sameAs, and APA citations."""
    r = requests.get(f"{BASE}/cms/posts/public/by-slug/marketing", timeout=10)
    assert r.status_code == 200, r.text
    post = r.json()
    assert post.get("seo_title")
    assert post.get("seo_description")
    assert any("th.wikipedia.org" in u for u in (post.get("same_as") or []))
    assert any("Q39809" in u for u in (post.get("same_as") or []))
    assert len(post.get("citations") or []) >= 10
    assert any(a.get("slug") == "intaka-piriyakul" for a in (post.get("authors") or []))
    assert "## บรรณานุกรมและเอกสารอ้างอิง" in (post.get("body_md") or "")

    sh = requests.get(f"{BASE}/share/learn/marketing", timeout=10)
    assert sh.status_code == 200, sh.text
    assert "Q39809" in sh.text
    assert "sameAs" in sh.text
    assert '"citation"' in sh.text
