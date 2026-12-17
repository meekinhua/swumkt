"""Unit tests for the Online Seller Pricing Tool ("ตั้งราคา น่าทำไหม") backend & schemas."""
import asyncio
import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from lib import api_keys  # noqa: E402
from routes import pricing_tool as PT  # noqa: E402
from routes import share as SHARE  # noqa: E402
from starlette.requests import Request  # noqa: E402


class _Cursor:
    def __init__(self, rows):
        self._rows = [dict(r) for r in rows]

    def sort(self, field, direction=1):
        self._rows.sort(key=lambda x: str(x.get(field) or ""), reverse=(direction < 0))
        return self

    def limit(self, n):
        self._rows = self._rows[:n]
        return self

    async def to_list(self, n):
        return [dict(r) for r in self._rows[:n]]


class _FakeColl:
    def __init__(self):
        self.docs = []

    def _matches(self, doc, q):
        for k, v in (q or {}).items():
            if doc.get(k) != v:
                return False
        return True

    async def find_one(self, q, proj=None):
        for d in self.docs:
            if self._matches(d, q):
                out = dict(d)
                if proj and proj.get("_id") == 0:
                    out.pop("_id", None)
                return out
        return None

    def find(self, q=None, proj=None):
        return _Cursor([d for d in self.docs if self._matches(d, q)])

    async def insert_one(self, doc):
        self.docs.append(dict(doc))

    async def update_one(self, q, upd, upsert=False):
        for d in self.docs:
            if self._matches(d, q):
                d.update(upd.get("$set") or {})
                return type("Res", (), {"matched_count": 1, "modified_count": 1})()
        if upsert:
            base = dict(q or {})
            base.update(upd.get("$set") or {})
            self.docs.append(base)
            return type("Res", (), {"matched_count": 1, "modified_count": 1})()
        return type("Res", (), {"matched_count": 0, "modified_count": 0})()


class _FakeDB:
    def __init__(self):
        self.pricing_published_configs = _FakeColl()
        self.pricing_versions = _FakeColl()
        self.pricing_review_queue = _FakeColl()
        self.pricing_reports = _FakeColl()
        self.pricing_source_snapshots = _FakeColl()
        self.pricing_auto_update_state = _FakeColl()
        self.cms_site_settings = _FakeColl()
        self.cms_posts = _FakeColl()
        self.brand_studies = _FakeColl()
        self.faculty = _FakeColl()
        self.brand_monitor_industries = _FakeColl()


def _admin_user():
    return type("User", (), {"role": "admin", "email": "owner@swu.ac.th"})()


def _make_router_endpoints(db):
    async def _u():
        return _admin_user()
    router = PT.get_pricing_tool_routes(db, _u, _u)
    return {(tuple(sorted(r.methods)), r.path): r.endpoint for r in router.routes if hasattr(r, "endpoint")}


def test_seed_brief_schema_and_rates_projection():
    seed = PT._load_seed_json()
    assert seed["version"] == "2026-12-17.2"
    assert len(seed["categories"]) == 15
    assert len(seed["platforms"]) == 18

    flat = PT.flatten_rates_brief_format(seed)
    assert flat["version"] == "2026-12-17.2"
    tt_gen = next(r for r in flat["rates"] if r["id"] == "tiktok_shop.nonmall.general.commission")
    assert tt_gen["value"] == 10.70
    assert tt_gen["vat_included"] is True
    assert tt_gen["effective_from"] == "2026-07-05"
    assert tt_gen["confidence"] == "official"

    db = _FakeDB()
    r1 = asyncio.run(PT.seed_pricing_config(db))
    assert r1["seeded"] is True
    r2 = asyncio.run(PT.seed_pricing_config(db))
    assert r2["seeded"] is False
    assert len(db.pricing_versions.docs) == 1


def test_zero_redeploy_platform_formula_queue_and_rollback():
    db = _FakeDB()
    asyncio.run(PT.seed_pricing_config(db))
    eps = _make_router_endpoints(db)
    admin = _admin_user()

    # 1. Add a new platform live
    create_fn = eps[(("POST",), "/pricing/admin/platforms")]
    new_pl = PT.PlatformBody(
        id="line_shopping",
        name="LINE SHOPPING",
        group="marketplace",
        formula_type="marketplace",
        confidence="official",
        commission={"nonmall": {"general": 3.0}, "mall": {}},
        fee_components=[],
        addons=[],
    )
    res_add = asyncio.run(create_fn(new_pl, admin))
    assert res_add["ok"] is True
    assert any(p["id"] == "line_shopping" for p in res_add["config"]["platforms"])

    # 2. Edit formula rules live (change default rounding / ad)
    rules_fn = eps[(("PUT",), "/pricing/admin/formula-rules")]
    res_rules = asyncio.run(rules_fn(PT.FormulaRulesBody(default_ad_pct=12, default_rounding="ceil_baht"), admin))
    assert res_rules["config"]["formula_rules"]["default_ad_pct"] == 12
    assert res_rules["config"]["formula_rules"]["default_rounding"] == "ceil_baht"

    # 3. Enqueue proposal -> MUST stay pending & NEVER modify active config until approved
    q_fn = eps[(("POST",), "/pricing/admin/queue")]
    res_q = asyncio.run(q_fn(PT.QueueProposalBody(
        source_id="khummai_csv",
        platform_id="tiktok_shop",
        seller_type="nonmall",
        category_id="general",
        field="commission",
        old_value=10.70,
        proposed_value=12.50,
        source_quote="Test rate increase",
    ), admin))
    qid = res_q["item"]["id"]
    active_before = db.pricing_published_configs.docs[0]
    tt_before = next(p for p in active_before["platforms"] if p["id"] == "tiktok_shop")
    assert tt_before["commission"]["nonmall"]["general"] == 10.70

    # Approve with modified value 12.00
    app_fn = eps[(("POST",), "/pricing/admin/queue/{item_id}/approve")]
    res_app = asyncio.run(app_fn(qid, PT.QueueApproveBody(approved_value=12.00, note="Approved 12%"), admin))
    tt_after = next(p for p in res_app["config"]["platforms"] if p["id"] == "tiktok_shop")
    assert tt_after["commission"]["nonmall"]["general"] == 12.00

    # 4. Rollback to baseline 2026-12-17.2
    rb_fn = eps[(("POST",), "/pricing/admin/rollback/{version}")]
    res_rb = asyncio.run(rb_fn("2026-12-17.2", admin))
    tt_rb = next(p for p in res_rb["config"]["platforms"] if p["id"] == "tiktok_shop")
    assert tt_rb["commission"]["nonmall"]["general"] == 10.70
    assert all(p["id"] != "line_shopping" for p in res_rb["config"]["platforms"])

    # 5. Delete custom platform guard (add then delete)
    asyncio.run(create_fn(new_pl, admin))
    del_fn = eps[(("DELETE",), "/pricing/admin/platforms/{platform_id}")]
    res_del = asyncio.run(del_fn("line_shopping", admin))
    assert all(p["id"] != "line_shopping" for p in res_del["config"]["platforms"])

    # 6. Privacy-safe report submission (no cost/price stored)
    rep_fn = eps[(("POST",), "/pricing/reports")]
    res_rep = asyncio.run(rep_fn(PT.RateReportBody(channel="tiktok_shop", category="fashion", message="เรตแฟชั่นขยับ")))
    assert res_rep["ok"] is True
    assert db.pricing_reports.docs[0]["status"] == "open"


def test_pricing_api_key_scopes():
    assert api_keys.required_scope("GET", "/api/pricing/config") == "cms.read"
    assert api_keys.required_scope("GET", "/api/pricing/admin/state") == "cms.read"
    assert api_keys.required_scope("POST", "/api/pricing/admin/platforms") == "cms.settings.write"
    assert api_keys.required_scope("PUT", "/api/pricing/admin/formula-rules") == "cms.settings.write"
    assert api_keys.required_scope("DELETE", "/api/pricing/admin/platforms/x") == "cms.settings.write"


def test_pricing_share_seo_and_sitemap():
    db = _FakeDB()
    share_router = SHARE.get_share_routes(db)
    eps = {(tuple(sorted(r.methods)), r.path): r.endpoint for r in share_router.routes if hasattr(r, "endpoint")}

    req_page = Request({
        "type": "http",
        "scheme": "https",
        "headers": [(b"host", b"swumkt.org")],
        "path": "/api/share/page/pricing",
        "query_string": b"",
    })
    share_fn = eps[(("GET",), "/share/page/{page_key}")]
    resp = asyncio.run(share_fn("pricing", req_page))
    assert resp.status_code == 200
    html = resp.body.decode("utf-8")
    assert '<link rel="canonical" href="https://swumkt.org/pricing" />' in html
    assert '"@type": "WebApplication"' in html
    assert '"@type": "BreadcrumbList"' in html
    assert "เปิดเครื่องคิดเลขตั้งราคาฟรี" in html

    req_map = Request({
        "type": "http",
        "scheme": "https",
        "headers": [(b"host", b"swumkt.org")],
        "path": "/api/share/sitemap.xml",
        "query_string": b"",
    })
    map_fn = eps[(("GET",), "/share/sitemap.xml")]
    map_resp = asyncio.run(map_fn(req_map))
    assert map_resp.status_code == 200
    xml = map_resp.body.decode("utf-8")
    assert "<loc>https://swumkt.org/pricing</loc>" in xml


def test_biweekly_auto_update_scheduler_and_safety_guard():
    db = _FakeDB()
    asyncio.run(PT.seed_pricing_config(db))
    eps = _make_router_endpoints(db)
    admin = _admin_user()

    # 1. Public /pricing/config exposes biweekly auto_update state
    cfg_fn = eps[(("GET",), "/pricing/config")]
    cfg_pub = asyncio.run(cfg_fn())
    assert cfg_pub["auto_update"]["enabled"] is True
    assert cfg_pub["auto_update"]["interval_days"] == 14
    assert cfg_pub["auto_update"]["last_checked_at"]
    assert cfg_pub["auto_update"]["next_check_at"]

    # 2. Biweekly check with mocked CSV:
    #    - safe diff: TikTok Shop general 10.70 -> 11.20 (+0.50pp <= 3pp) -> auto-applies & versions
    #    - anomaly: Shopee general 16.05 -> 21.50 (+5.45pp > 3pp) -> stays in review queue
    csv_mock = (
        "platform,category,fee_type,rate\n"
        "TikTok Shop,ของใช้ทั่วไป,commission,11.20\n"
        "Shopee,ของใช้ทั่วไป,commission,21.50\n"
    )

    def _fake_fetcher(url, timeout=8):
        if url.endswith(".csv"):
            return {"ok": True, "status": 200, "sha256": "abc123csv", "text": csv_mock, "bytes": len(csv_mock)}
        return {"ok": True, "status": 200, "sha256": "html123", "text": "<html>ok</html>", "bytes": 15}

    r_due = asyncio.run(PT.run_due_pricing_auto_update(db, fetcher=_fake_fetcher))
    assert r_due["ran"] is True
    assert r_due["auto_applied_count"] == 1
    assert r_due["created_proposals"] == 1
    assert len(db.pricing_versions.docs) == 2

    cfg_after = asyncio.run(cfg_fn())
    tt_after = next(p for p in cfg_after["platforms"] if p["id"] == "tiktok_shop")
    sh_after = next(p for p in cfg_after["platforms"] if p["id"] == "shopee")
    assert tt_after["commission"]["nonmall"]["general"] == 11.20
    assert sh_after["commission"]["nonmall"]["general"] == 16.05
    assert len(db.pricing_review_queue.docs) == 1
    q_item = db.pricing_review_queue.docs[0]
    assert q_item["platform_id"] == "shopee"
    assert q_item["status"] == "pending"
    assert "delta_gt_3pp" in q_item["flags"]

    # 3. Immediate re-run must skip because 14 days have not elapsed
    r_again = asyncio.run(PT.run_due_pricing_auto_update(db, fetcher=_fake_fetcher))
    assert r_again["ran"] is False
    assert r_again["reason"] == "not_due"

    # 4. Admin can tune interval_days and next_check_at recomputes
    upd_auto_fn = eps[(("PUT",), "/pricing/admin/auto-update")]
    res_auto = asyncio.run(upd_auto_fn(PT.AutoUpdateConfigBody(interval_days=7, enabled=True), admin))
    assert res_auto["ok"] is True
    assert res_auto["auto_update"]["interval_days"] == 7
    assert res_auto["auto_update"]["next_check_at"]
