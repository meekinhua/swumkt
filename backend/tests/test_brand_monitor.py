"""Unit + live API + CLI tests for Secondary-Data Brand Image Monitor."""
import asyncio
import os
import subprocess
import sys
from pathlib import Path

import requests

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from lib import api_keys  # noqa: E402
from lib import brand_monitor_collector as BMC  # noqa: E402

BASE = os.environ.get("DORM_BASE", "http://localhost:8001").rstrip("/") + "/api"
ADMIN_CREDS = {
    "email": os.environ.get("ADMIN_EMAIL", "admin@swu.ac.th"),
    "password": os.environ.get("ADMIN_PASSWORD", "admin123"),
}


def _admin_headers():
    r = requests.post(f"{BASE}/auth/login", json=ADMIN_CREDS, timeout=15)
    assert r.status_code == 200, f"Admin login failed: {r.status_code} {r.text}"
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_scoring_and_peer_normalization_including_zero_wiki():
    b1 = BMC.score_brand_corpus(
        {"key": "brand_a", "name": "Brand A", "short_name": "A", "color": "#111111"},
        {
            "news_total": 40, "news_30d": 20, "news_7d": 8, "media_diversity": 10,
            "headlines": [
                {"title": "Brand A คว้ารางวัลนวัตกรรมยอดเยี่ยม ยอดขายพุ่ง", "source": "News1"},
                {"title": "Brand A เปิดตัวรุ่นใหม่ราคาคุ้มค่า", "source": "News2"},
            ],
        },
        {"web_top": ["Brand A รีวิว", "Brand A ราคา"], "youtube_top": ["Brand A"], "competitors_vs": ["Brand B"], "concerns": []},
        {"wiki_views_30d": 15000, "wiki_momentum_pct": 12.0, "wiki_daily": [{"date": "2026-11-30", "views": 500}]},
    )
    b2 = BMC.score_brand_corpus(
        {"key": "brand_b", "name": "Brand B (No Wiki)", "short_name": "B", "color": "#222222"},
        {
            "news_total": 12, "news_30d": 8, "news_7d": 1, "media_diversity": 4,
            "headlines": [
                {"title": "Brand B ถูกร้องเรียนปัญหาคุณภาพล่าช้า", "source": "News3"},
            ],
        },
        {"web_top": ["Brand B ปัญหา"], "youtube_top": [], "competitors_vs": ["Brand A"], "concerns": ["Brand B ปัญหา"]},
        {"wiki_views_30d": 0, "wiki_momentum_pct": 0.0, "wiki_daily": []},
    )
    ranked, summary = BMC.recompute_industry_summary([b1, b2])
    assert len(ranked) == 2
    assert ranked[0]["key"] == "brand_a"
    sob_sum = round(sum(x["scores"]["share_of_buzz"] for x in ranked), 1)
    assert abs(sob_sum - 100.0) <= 0.3
    # Zero-wiki brand still has meaningful Share of Buzz & non-zero dimensions
    assert ranked[1]["scores"]["share_of_buzz"] > 10.0
    assert ranked[0]["scores"]["sentiment_index"] > ranked[1]["scores"]["sentiment_index"]
    assert summary["leader"]["key"] == "brand_a"
    assert len(summary["insights"]) >= 4
    # Multi-source Brand Associations + POP/POD landscape
    ba1 = ranked[0]["brand_associations"]
    assert len(ba1["nodes"]) >= 3
    assert all({"term", "category", "sources", "weight", "evidence"}.issubset(n.keys()) for n in ba1["nodes"])
    assert sum(ba1["category_counts"].values()) >= len(ba1["nodes"])
    land = summary["association_landscape"]
    assert "shared_themes" in land and "unique_by_brand" in land
    assert set(land["unique_by_brand"].keys()) == {"brand_a", "brand_b"}


def test_association_noise_filtering_and_industry_scoping():
    cfg = {"key": "mac", "name": "MAC Cosmetics", "short_name": "MAC", "suggest_term": "MAC"}
    news = {
        "headlines": [
            {"title": "M.A.C ออกลิปสติกคอลเลกชันใหม่ Microsoft Teams รีวิวแน่น", "source": "Beauty"},
            {"title": "MAC Cosmetics ราคาคุ้มค่า EV รถยนต์ไฟฟ้า รีวิวสวย", "source": "Tech"},
            {"title": "ข่าวหวย เลขเด็ดงวดนี้ ไม่เกี่ยวกับเครื่องสำอาง", "source": "Spam"},
        ]
    }
    suggest = {
        "web_top": ["MAC ที่อยู่", "MAC ใกล้ฉัน", "MAC ซีคอนบางแค", "MAC สาขา", "MAC Pro", "MAC ลิป"],
        "youtube_top": ["MAC รีวิว", "MAC ลิปแมท"],
        "review_top": ["MAC รองพื้น รีวิว"],
        "competitors_vs": ["loreal foundation", "loreal mascara", "hev"],
        "concerns": ["MAC แพ้ไหม ดีไหม"],
    }
    res = BMC.extract_brand_associations(cfg, news, suggest, industry_slug="cosmetics")
    terms = {n["term"] for n in res["nodes"]}
    low_terms = {t.lower() for t in terms}

    assert res["filtered_noise_count"] > 0
    for noisy in ("ที่อยู่", "ใกล้ฉัน", "ซีคอนบางแค", "สาขา", "pro", "m.a.c", "microsoft teams", "vs hev"):
        assert noisy not in low_terms, f"Noise leaked: {noisy}"
    # Industry-scoped concepts: EV & AI must NOT bleed into cosmetics
    assert "EV & พลังงานไฟฟ้า" not in terms
    assert "ชิป & ประสิทธิภาพ AI" not in terms
    # Rivals canonicalized to single "vs loreal"
    loreal_rivals = [t for t in low_terms if "loreal" in t]
    assert loreal_rivals == ["vs loreal"], loreal_rivals


def test_crisis_memory_12m_time_decay_and_thai_spacing():
    assert BMC._normalize_thai_spacing("ข่าว ม ศว โกง ข้อสอบ") == "ข่าว มศว โกงข้อสอบ"
    assert BMC._normalize_thai_spacing("ม ศว ด รา ม่า") == "มศว ดราม่า"

    assert BMC._crisis_decay_tier(10.0) == (1.0, "0-30d")
    assert BMC._crisis_decay_tier(120.0) == (0.6, "1-6m")
    assert BMC._crisis_decay_tier(260.0) == (0.3, "6-12m")
    assert BMC._crisis_decay_tier(400.0) == (0.0, "expired")

    cfg_swu = {"key": "swu", "name": "มศว · มหาวิทยาลัยศรีนครินทรวิโรฒ", "short_name": "มศว (SWU)", "query": "มศว", "color": "#D91E2A"}
    cfg_clean = {"key": "peer", "name": "Peer Univ", "short_name": "Peer", "query": "Peer Univ", "color": "#111111"}
    suggest_swu = {
        "web_top": ["มศว องครักษ์"], "youtube_top": [], "review_top": [],
        "news_top": ["ข่าว ม ศว โกง ข้อสอบ"], "drama_top": ["ม ศว ด รา ม่า", "หมอ ม ศว ด รา ม่า"],
        "competitors_vs": [], "concerns": [],
    }
    crisis_swu = {
        "crisis_headlines": [
            {"title": "มศว ตั้งกรรมการสอบปมโกงสอบท้องถิ่น", "source": "ThaiPBS", "age_days": 140.0, "decay_weight": 0.6, "window_tier": "1-6m", "crisis": True},
            {"title": "ผอ.สำนักทดสอบฯ มศว รับทราบข้อหาคดีทุจริตสอบ", "source": "Thairath", "age_days": 120.0, "decay_weight": 0.6, "window_tier": "1-6m", "crisis": True},
        ]
    }
    b_swu = BMC.score_brand_corpus(
        cfg_swu, {"news_total": 10, "news_30d": 10, "news_7d": 2, "media_diversity": 5, "headlines": []},
        suggest_swu, {"wiki_views_30d": 1000, "wiki_momentum_pct": 0.0, "wiki_daily": []},
        industry_slug="universities", crisis_news=crisis_swu,
    )
    b_peer = BMC.score_brand_corpus(
        cfg_clean, {"news_total": 10, "news_30d": 10, "news_7d": 2, "media_diversity": 5, "headlines": []},
        {"web_top": [], "youtube_top": [], "review_top": [], "news_top": [], "drama_top": [], "competitors_vs": [], "concerns": []},
        {"wiki_views_30d": 1000, "wiki_momentum_pct": 0.0, "wiki_daily": []},
        industry_slug="universities", crisis_news={"crisis_headlines": []},
    )
    assert b_swu["crisis_memory"]["count_12m"] == 2
    assert b_swu["crisis_memory"]["residual_6m"] == 2
    assert b_swu["scores"]["reputation_safety"] < b_peer["scores"]["reputation_safety"]

    risk_nodes = {n["term"]: n for n in b_swu["brand_associations"]["nodes"] if n["category"] == "risk_friction"}
    assert "ทุจริต & โกงสอบ / คดีความ" in risk_nodes
    assert "crisis_news" in risk_nodes["ทุจริต & โกงสอบ / คดีความ"]["sources"]
    assert "โกงข้อสอบ" in risk_nodes
    assert "drama_probe" in risk_nodes["โกงข้อสอบ"]["sources"]
    assert all("ประเด็นข่าวเชิงลบ" not in n["term"] for n in b_swu["brand_associations"]["nodes"])

    # Unmatched crisis headline must NOT create generic "ประเด็นข่าวเชิงลบ (12 ด.)" node
    b_unmatched = BMC.score_brand_corpus(
        cfg_clean, {"news_total": 10, "news_30d": 10, "news_7d": 2, "media_diversity": 5, "headlines": []},
        {"web_top": [], "youtube_top": [], "review_top": [], "news_top": [], "drama_top": [], "competitors_vs": [], "concerns": []},
        {"wiki_views_30d": 1000, "wiki_momentum_pct": 0.0, "wiki_daily": []},
        industry_slug="universities",
        crisis_news={"crisis_headlines": [{"title": "Peer Univ ถูกบอยคอตจากกลุ่มนิสิต", "source": "News", "age_days": 15.0, "decay_weight": 1.0, "window_tier": "0-30d", "crisis": True}]},
    )
    assert all("ประเด็นข่าวเชิงลบ" not in n["term"] for n in b_unmatched["brand_associations"]["nodes"])

    # False-positive crisis headline vs genuine crisis headline
    assert BMC._is_genuine_crisis_headline("วิกฤตคือโอกาส! รวิศนำทัพศรีจันทร์") is False
    assert BMC._is_genuine_crisis_headline("ผอ.สำนักทดสอบฯ มศว รับทราบ 7 ข้อหาคดีโกงสอบ") is True

    # 2-char Latin brand token boundary vs Thai slang prefix ("Kuว่าแล้ว...")
    assert BMC._filter_relevant_headlines(
        [{"title": "Kuว่าแล้ว พุทธอ่านเกมขาด"}],
        {"key": "ku", "name": "มหาวิทยาลัยเกษตรศาสตร์ (KU)", "short_name": "ม.เกษตร (KU)", "query": "มหาวิทยาลัยเกษตรศาสตร์"},
        allow_fallback=False,
    ) == []
    assert len(BMC._filter_relevant_headlines(
        [{"title": "MG IM5 รถไฟฟ้าเปิดราคาไทย"}],
        {"key": "mg", "name": "MG Motors Thailand", "short_name": "MG", "query": "รถยนต์ MG"},
        allow_fallback=False,
    )) == 1

    # News-prefix / tabloid tag noise filtered
    for tag in ("UPDATE", "NEWSCLIP", "CSI LA"):
        assert BMC._is_noise_association(tag, cfg_swu) is True


def test_multi_source_enrichment_pantip_bing_appstore_global():
    cfg = {"key": "shopee", "name": "Shopee Thailand", "short_name": "Shopee", "suggest_term": "Shopee", "app_query": "Shopee"}
    news = {"news_total": 15, "news_30d": 10, "news_7d": 3, "media_diversity": 5, "headlines": [{"title": "Shopee เปิดตัวแคมเปญใหญ่ 12.12", "source": "GNews"}]}
    suggest = {"web_top": ["Shopee ส่งฟรี"], "youtube_top": [], "competitors_vs": ["Lazada"], "concerns": []}
    wiki = {"wiki_views_30d": 5000, "wiki_momentum_pct": 10.0, "wiki_daily": []}
    pantip = {"pantip_total": 12, "threads": [
        {"title": "Shopee ค่าส่งแพงขึ้นไหมครับ แนะนำที - รีวิว", "source": "Pantip", "sentiment": "neutral", "crisis": False},
        {"title": "Shopee vs Lazada อะไรคุ้มกว่า", "source": "Pantip", "sentiment": "neutral", "crisis": False},
    ]}
    bing = {"bing_total": 8, "headlines": [
        {"title": "Shopee รุกตลาด Affiliate เติบโตแรง", "source": "BangkokBiz", "sentiment": "positive", "crisis": False, "engine": "bing"},
    ]}
    global_news = {"global_total": 20, "query": "Shopee Thailand", "headlines": [
        {"title": "Shopee expands Thailand fulfillment network with AI tools", "source": "Nikkei", "sentiment": "positive", "crisis": False},
    ]}
    app_high = {"app_name": "Shopee 12.12", "seller": "SHOPEE THAILAND", "rating": 4.8, "rating_count": 50000, "icon_url": "", "store_url": ""}
    app_low = {"app_name": "Shopee 12.12", "seller": "SHOPEE THAILAND", "rating": 2.4, "rating_count": 50000, "icon_url": "", "store_url": ""}

    res_high = BMC.score_brand_corpus(cfg, news, suggest, wiki, industry_slug="ecommerce", pantip=pantip, bing_news=bing, app_store=app_high, global_news=global_news)
    res_low = BMC.score_brand_corpus(cfg, news, suggest, wiki, industry_slug="ecommerce", pantip=pantip, bing_news=bing, app_store=app_low, global_news=global_news)
    res_none = BMC.score_brand_corpus(cfg, news, suggest, wiki, industry_slug="ecommerce", pantip=pantip, bing_news=bing, app_store=None, global_news=global_news)

    assert res_high["dimensions"]["experience"] > res_low["dimensions"]["experience"]
    assert res_none["dimensions"]["experience"] > res_low["dimensions"]["experience"]
    assert res_high["metrics"]["pantip_count"] == 2
    assert res_high["metrics"]["bing_news_count"] == 1
    assert res_high["metrics"]["global_news_count"] == 20
    assert res_high["metrics"]["app_rating"] == 4.8
    assert res_high["metrics"]["active_sources_count"] >= 6
    assert res_high["extra_sources"]["app_store"]["app_name"] == "Shopee 12.12"
    assert len(res_high["extra_sources"]["pantip_threads"]) == 2
    assert len(res_high["extra_sources"]["global_headlines"]) == 1

    all_srcs = {s for nd in res_high["brand_associations"]["nodes"] for s in nd["sources"]}
    assert "pantip" in all_srcs
    assert "bing_news" in all_srcs
    assert all("ประเด็นข่าวเชิงลบ" not in nd["term"] for nd in res_high["brand_associations"]["nodes"])

    # Strict App Store matcher rejects unrelated apps
    fake_results = [{"trackName": "Random Astrology App", "sellerName": "Astro Co", "averageUserRating": 4.9, "userRatingCount": 9000}]
    assert BMC._pick_best_app_store_match(fake_results, {"key": "amazon", "name": "Café Amazon", "short_name": "Café Amazon"}) is None
    real_results = [{"trackName": "K PLUS", "sellerName": "KASIKORNBANK PCL", "averageUserRating": 3.71, "userRatingCount": 35394, "artworkUrl100": "https://img", "trackViewUrl": "https://apps"}]
    picked = BMC._pick_best_app_store_match(real_results, {"key": "kbank", "name": "กสิกรไทย (KBank)", "short_name": "KBank", "app_query": "K PLUS"})
    assert picked is not None and picked["app_name"] == "K PLUS" and picked["rating"] == 3.71


def test_self_publisher_and_offtopic_news_excluded():
    cfg = {"key": "trueid", "name": "TrueID", "short_name": "TrueID", "query": "TrueID", "suggest_term": "TrueID", "exclude_domains": ["trueid.net"]}
    fake_portal_items = [
        {"title": f"5 เทศกาลคริสต์มาสโตเกียว {i}", "source": "TrueID" if i % 2 == 0 else "TrueID Food", "link": "https://news.trueid.net/detail/1", "age_days": 2.0}
        for i in range(10)
    ]
    social_spam_items = [
        {"title": "TrueID (@TrueID_TH)", "source": "X", "link": "https://x.com/TrueID_TH", "age_days": 1.0},
    ] + [
        {"title": f"โปรโมชัน TrueID รอบที่ {i}", "source": "X" if i % 2 == 0 else "Instagram", "link": f"https://x.com/p/{i}", "age_days": 2.0}
        for i in range(5)
    ]
    real_earned = [
        {"title": "ผ่าธุรกิจ TrueID 5 ปี ขาดทุนฉ่ำกว่า 1 หมื่นล้าน", "source": "BangkokBiz", "link": "https://bangkokbiznews.com/1", "age_days": 5.0},
    ]
    news = {"news_total": 100, "news_30d": 88, "news_7d": 35, "media_diversity": 4, "headlines": fake_portal_items + social_spam_items + real_earned}
    pantip = {"pantip_total": 5, "threads": [
        {"title": "กล่อง trueid เอาโฆษณาออกทำไง รำคาญมาก เข้าหน้า Home ไม่ได้", "source": "Pantip", "age_days": 3.0},
    ]}
    res = BMC.score_brand_corpus(cfg, news, {"web_top": ["TrueID TV"], "youtube_top": [], "competitors_vs": [], "concerns": []}, {"wiki_views_30d": 0, "wiki_momentum_pct": 0.0, "wiki_daily": []}, industry_slug="streaming", pantip=pantip)

    assert res["metrics"]["owned_media_filtered"] == 11
    assert res["metrics"]["news_30d"] <= 8
    assert res["metrics"]["press_diversity"] == 1
    assert all((h.get("source") or "") not in ("TrueID", "TrueID Food") for h in res["headlines"])
    assert all(h.get("title") != "TrueID (@TrueID_TH)" for h in res["headlines"])
    assert res["headlines"][0]["source"] == "BangkokBiz"
    assert res["extra_sources"]["pantip_threads"][0]["sentiment"] == "negative"


def test_brand_monitor_api_key_scopes_isolated():
    assert api_keys.required_scope("GET", "/api/brand-monitor/industries") == "brand_monitor.read"
    assert api_keys.required_scope("POST", "/api/brand-monitor/industries/automotive/refresh") == "brand_monitor.write"
    assert api_keys.required_scope("POST", "/api/brand-monitor/industries/automotive/snapshots/ingest") == "brand_monitor.write"
    assert api_keys.required_scope("PATCH", "/api/brand-monitor/industries/universities/brands/swu") == "brand_monitor.write"

    assert api_keys.scope_allows(["brand_monitor.*"], "brand_monitor.read")
    assert api_keys.scope_allows(["brand_monitor.*"], "brand_monitor.write")
    assert not api_keys.scope_allows(["brand_monitor.*"], "cms.posts.write")
    assert not api_keys.scope_allows(["cms.*"], "brand_monitor.write")
    assert not api_keys.scope_allows(["dorm.*"], "brand_monitor.write")


def test_live_industries_refresh_ingest_patch_and_config_roundtrip():
    hdrs = _admin_headers()

    r_list = requests.get(f"{BASE}/brand-monitor/industries", timeout=15)
    assert r_list.status_code == 200
    slugs = {x["slug"] for x in r_list.json().get("items", [])}
    assert {"universities", "automotive", "smartphones", "cosmetics"}.issubset(slugs)

    # Trigger live secondary-data collection on universities
    r_ref = requests.post(f"{BASE}/brand-monitor/industries/universities/refresh", headers=hdrs, timeout=60)
    assert r_ref.status_code == 200, r_ref.text
    snap = r_ref.json()
    assert snap["industry_slug"] == "universities"
    assert len(snap["brands"]) >= 6
    assert any((b.get("metrics") or {}).get("news_30d", 0) > 0 for b in snap["brands"])
    assert any(len((b.get("associations") or {}).get("web", [])) > 0 for b in snap["brands"])
    assert all(len((b.get("brand_associations") or {}).get("nodes", [])) > 0 for b in snap["brands"])
    assert all("crisis_memory" in b for b in snap["brands"])
    swu_b = next(b for b in snap["brands"] if b["key"] == "swu")
    assert swu_b["crisis_memory"]["count_12m"] > 0
    swu_terms = " ".join(n["term"] for n in swu_b["brand_associations"]["nodes"])
    assert ("โกงสอบ" in swu_terms or "ทุจริต" in swu_terms), swu_terms
    assert "association_landscape" in snap["summary"]

    # Live patch analyst note on SWU then restore
    orig_ind = requests.get(f"{BASE}/brand-monitor/industries/universities", timeout=15).json()["industry"]
    orig_swu_note = ((orig_ind.get("brand_overrides") or {}).get("swu") or {}).get("analyst_note", "")
    try:
        r_patch = requests.patch(
            f"{BASE}/brand-monitor/industries/universities/brands/swu",
            json={"analyst_note": "Pytest live note — no deploy", "persist": True},
            headers=hdrs,
            timeout=15,
        )
        assert r_patch.status_code == 200, r_patch.text
        swu_doc = next(b for b in r_patch.json()["brands"] if b["key"] == "swu")
        assert swu_doc["analyst_note"] == "Pytest live note — no deploy"
    finally:
        requests.patch(
            f"{BASE}/brand-monitor/industries/universities/brands/swu",
            json={"analyst_note": orig_swu_note, "persist": True},
            headers=hdrs,
            timeout=15,
        )

    # Test external CLI ingest roundtrip
    r_ing = requests.post(
        f"{BASE}/brand-monitor/industries/universities/snapshots/ingest",
        json={"source": "pytest-cli-push", "actor": "pytest", "brands": snap["brands"]},
        headers=hdrs,
        timeout=15,
    )
    assert r_ing.status_code == 200, r_ing.text
    assert r_ing.json()["source"] == "pytest-cli-push"

    # Config roundtrip
    orig_cfg = requests.get(f"{BASE}/brand-monitor/config", timeout=10).json()
    try:
        r_cfg = requests.put(
            f"{BASE}/brand-monitor/config",
            json={"auto_refresh_enabled": True, "interval_hours": 8},
            headers=hdrs,
            timeout=10,
        )
        assert r_cfg.status_code == 200
        assert r_cfg.json()["interval_hours"] == 8
    finally:
        requests.put(
            f"{BASE}/brand-monitor/config",
            json={
                "auto_refresh_enabled": orig_cfg.get("auto_refresh_enabled", True),
                "interval_hours": orig_cfg.get("interval_hours", 12),
            },
            headers=hdrs,
            timeout=10,
        )


def test_brandctl_cli_smoke():
    script = str(BACKEND_DIR / "scripts" / "brandctl.py")
    for args in (["--help"], ["collect", "--help"], ["edit-brand", "--help"]):
        res = subprocess.run([sys.executable, script, *args], capture_output=True, text=True, timeout=15)
        assert res.returncode == 0, res.stderr


def test_app_store_anti_collision_and_no_app():
    assert BMC._pick_best_app_store_match(
        [{"trackName": "foodpanda: Food & Groceries", "sellerName": "Delivery Hero", "averageUserRating": 4.49, "userRatingCount": 1480000}],
        {"key": "robinhood", "name": "Robinhood Delivery", "app_query": "Robinhood Ride & Food"},
    ) is None
    assert BMC._pick_best_app_store_match(
        [{"trackName": "LINE MAN: Food Delivery & more", "sellerName": "LINE MAN Wongnai", "averageUserRating": 4.86, "userRatingCount": 923000}],
        {"key": "cjmore", "name": "CJ MORE (ซีเจ มอร์)", "short_name": "CJ MORE"},
    ) is None
    assert BMC._pick_best_app_store_match(
        [{"trackName": "PapaMama ฝึกเขียน จับคู่ กขค", "sellerName": "Indie Dev", "averageUserRating": 3.29, "userRatingCount": 7}],
        {"key": "mama", "name": "MAMA (มาม่า)", "short_name": "มาม่า"},
    ) is None
    assert BMC._pick_best_app_store_match(
        [{"trackName": "Bumrungrad", "sellerName": "Bumrungrad Hospital", "averageUserRating": 4.12, "userRatingCount": 104}],
        {"key": "medpark", "name": "โรงพยาบาลเมดพาร์ค (MedPark)", "short_name": "รพ.เมดพาร์ค"},
    ) is None
    assert BMC._pick_best_app_store_match(
        [{"trackName": "Agoda: Cheap Flights & Hotels", "sellerName": "Agoda Company", "averageUserRating": 4.83, "userRatingCount": 618000}],
        {"key": "b2hotel", "name": "B2 Hotel (โรงแรมบีทู)", "short_name": "B2 Hotel"},
    ) is None
    assert BMC._pick_best_app_store_match(
        [{"trackName": "SCB EASY", "sellerName": "The Siam Commercial Bank PCL", "averageUserRating": 3.41, "userRatingCount": 26000}],
        {"key": "scg", "name": "SCG (เอสซีจี)", "short_name": "SCG", "wiki_en": "Siam_Cement_Group"},
    ) is None
    assert BMC._pick_best_app_store_match(
        [{"trackName": "MTL Click", "sellerName": "Muang Thai Life Assurance", "averageUserRating": 4.18, "userRatingCount": 1863}],
        {"key": "thailife", "name": "ไทยประกันชีวิต", "exclude_keywords": ["เมืองไทยประกันชีวิต", "muang thai life", "mtl click"]},
    ) is None
    assert BMC._pick_best_app_store_match(
        [{"trackName": "Dairy Queen - Saudi Arabia", "sellerName": "Alshaya", "averageUserRating": 2.64, "userRatingCount": 11}],
        {"key": "dairyqueen", "name": "Dairy Queen Thailand", "short_name": "Dairy Queen"},
    ) is None
    true_apps = [
        {"trackName": "TrueID", "sellerName": "True Digital Group", "averageUserRating": 4.84, "userRatingCount": 810000},
        {"trackName": "True iService", "sellerName": "True Corporation", "averageUserRating": 4.21, "userRatingCount": 12000},
    ]
    picked_true = BMC._pick_best_app_store_match(
        true_apps,
        {"key": "true5g", "name": "True5G (ทรู)", "app_query": "True iService", "exclude_keywords": ["trueid"]},
    )
    assert picked_true is not None and picked_true["app_name"] == "True iService"
    # no_app flag skips fetch cleanly
    assert asyncio.run(BMC.fetch_app_store_rating(None, {"key": "mama", "name": "MAMA", "no_app": True})) is None


def test_global_en_and_thai_homonym_filters():
    assert BMC._derive_global_en_query({"wiki_en": "Ministry_of_Finance_(Thailand)"}) == "Ministry of Finance Thailand"
    assert BMC._derive_global_en_query({"wiki_en": "National_Telecom_(Thailand)"}) == "National Telecom Thailand"
    assert BMC._derive_global_en_query({"wiki_en": "AP_(Thailand)"}) == "AP Thailand"

    assert BMC._filter_global_en_headlines(
        [{"title": "U2: Beauty and bombast - The Guardian", "source": "The Guardian"}],
        {"key": "4u2", "name": "4U2 Cosmetics", "exclude_keywords": ["u2:", "you & u2"]},
        "4U2 Cosmetics Thailand",
    ) == []
    assert BMC._filter_global_en_headlines(
        [{"title": "Palais Garnier Paris architecture exhibition", "source": "France24"}],
        {"key": "garnier", "name": "Garnier Thailand", "exclude_keywords": ["palais garnier"]},
        "Garnier Thailand skincare",
    ) == []
    assert BMC._filter_global_en_headlines(
        [{"title": "Vietnam Health Minister visits Hanoi clinic", "source": "VNA"}],
        {"key": "moph", "name": "กระทรวงสาธารณสุข"},
        "Ministry of Public Health Thailand",
    ) == []
    assert BMC._filter_global_en_headlines(
        [{"title": "Samsung Galaxy S26 launch rumors", "source": "SamMobile"}],
        {"key": "s26", "name": "S-26", "exclude_keywords": ["samsung", "galaxy"]},
        "S-26 milk powder Thailand",
    ) == []
    assert len(BMC._filter_global_en_headlines(
        [{"title": "Garrett and 4U2 Cosmetics expand retail presence in Bangkok", "source": "Nikkei Asia"}],
        {"key": "4u2", "name": "4U2 Cosmetics", "exclude_keywords": ["u2:", "you & u2"]},
        "4U2 Cosmetics Thailand",
    )) == 1

    # Thai News / Pantip anti-collision & generic category words must NOT match
    assert BMC._filter_relevant_headlines(
        [{"title": "เมืองไทยประกันชีวิต เปิดแผนรุกตลาด", "source": "Thairath"}],
        {"key": "thailife", "name": "ไทยประกันชีวิต", "exclude_keywords": ["เมืองไทยประกันชีวิต"]},
        allow_fallback=False,
    ) == []
    assert BMC._filter_relevant_headlines(
        [{"title": "เที่ยวมัณฑะเลย์ เมืองหลวงเก่าพม่า", "source": "Pantip"}],
        {"key": "lays", "name": "Lay's (เลย์)", "short_name": "เลย์", "exclude_keywords": ["มัณฑะเลย์"]},
        allow_fallback=False,
    ) == []
    assert BMC._filter_relevant_headlines(
        [{"title": "ดูทีวีออนไลน์ ช่อง 33 สด", "source": "TrueID", "link": "https://tv.trueid.net/th-th/live/ch3"}],
        {"key": "ch3", "name": "3 HD (ช่อง 3)", "query": "ช่อง 3 ละคร เรตติ้ง", "exclude_domains": ["trueid.net"], "exclude_keywords": ["ดูทีวีออนไลน์"]},
        allow_fallback=False,
    ) == []
    assert BMC._filter_relevant_headlines(
        [{"title": "แนะนำสกินแคร์ถูกและดีปี 2026", "source": "Jeban"}],
        {"key": "eves", "name": "EVE'S (อีฟส์)", "short_name": "EVE'S", "query": "EVE'S สกินแคร์"},
        allow_fallback=False,
    ) == []


def test_tsa_36_industries_seed_integrity():
    assert len(BMC.TSA_INDUSTRIES) == 36
    slugs = set()
    for ind in BMC.TSA_INDUSTRIES:
        assert ind["slug"] not in slugs
        slugs.add(ind["slug"])
        brands = ind.get("brands") or []
        assert 5 <= len(brands) <= 12, f"{ind['slug']} brand count {len(brands)}"
        keys = [b["key"] for b in brands]
        assert len(keys) == len(set(keys)), f"Duplicate keys in {ind['slug']}"
        assert "procoro" not in keys and "highwaycafe" not in keys


def test_seed_brand_monitor_deduplicates_and_is_atomic():
    from dotenv import load_dotenv
    from motor.motor_asyncio import AsyncIOMotorClient
    from routes import brand_monitor as BM_ROUTE

    load_dotenv(BACKEND_DIR / ".env")
    mongo_url = os.environ.get("MONGO_URL", "mongodb://localhost:27017")

    async def _run():
        client = AsyncIOMotorClient(mongo_url)
        tdb = client["swumkt_test_bm_dedup"]
        try:
            await tdb.brand_monitor_industries.drop()
            await tdb.brand_monitor_config.drop()
            # Simulate multi-worker duplicate rows on 'universities' and 'delivery'
            await tdb.brand_monitor_industries.insert_many([
                {
                    "slug": "universities",
                    "name": "มหาวิทยาลัยไทย (Higher Education)",
                    "group": "education_public",
                    "featured": True,
                    "sort_order": 1,
                    "active": True,
                    "brands": [{"key": "swu", "name": "มศว"}],
                    "latest_snapshot_id": None,
                    "brand_overrides": {"swu": {"analyst_note": "keep me"}},
                },
                {
                    "slug": "universities",
                    "name": "มหาวิทยาลัยไทย (Higher Education)",
                    "group": "education_public",
                    "featured": True,
                    "sort_order": 1,
                    "active": True,
                    "brands": [{"key": "swu", "name": "มศว"}],
                    "latest_snapshot_id": "snap-123",
                    "last_refreshed_at": "2026-12-04T02:53:00Z",
                    "brand_overrides": {},
                },
                {"slug": "delivery", "name": "เดลิเวอรี", "sort_order": 17, "active": True, "brands": [], "latest_snapshot_id": None},
                {"slug": "delivery", "name": "เดลิเวอรี", "sort_order": 17, "active": True, "brands": [], "latest_snapshot_id": None},
            ])
            await tdb.brand_monitor_config.insert_many([
                {"key": "global", "auto_refresh_enabled": True, "interval_hours": 12, "updated_at": "2026-12-04T01:00:00Z"},
                {"key": "global", "auto_refresh_enabled": True, "interval_hours": 12, "updated_at": "2026-12-04T02:00:00Z"},
            ])

            # Concurrent calls must clean existing duplicates + create unique indexes + seed without duplicates
            res_a, res_b = await asyncio.gather(
                BM_ROUTE.seed_brand_monitor_industries(tdb),
                BM_ROUTE.seed_brand_monitor_industries(tdb),
            )
            assert (res_a.get("removed_industries", 0) + res_b.get("removed_industries", 0)) >= 2

            rows = await tdb.brand_monitor_industries.find({}, {"_id": 0}).to_list(100)
            slugs = [r["slug"] for r in rows]
            assert len(rows) == 36
            assert len(slugs) == len(set(slugs)) == 36

            univ = next(r for r in rows if r["slug"] == "universities")
            assert univ["latest_snapshot_id"] == "snap-123"
            assert (univ.get("brand_overrides") or {}).get("swu", {}).get("analyst_note") == "keep me"

            cfgs = await tdb.brand_monitor_config.find({}, {"_id": 0}).to_list(20)
            assert len(cfgs) == 1
        finally:
            await client.drop_database("swumkt_test_bm_dedup")
            client.close()

    asyncio.run(_run())


