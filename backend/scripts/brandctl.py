#!/usr/bin/env python3
"""brandctl — external CLI for collecting, pushing, and live-editing Brand Image Monitor data.

Authentication works identically to `sitectl`:
  - Environment vars: `SWUMKT_API` (default https://swumkt.org), `SWUMKT_API_KEY` or `SWUMKT_TOKEN`
  - Or saved credentials from `sitectl login` at `~/.swumkt/credentials.json`

Examples:
  python backend/scripts/brandctl.py list --api http://localhost:8001
  python backend/scripts/brandctl.py collect automotive --out auto.json
  python backend/scripts/brandctl.py collect --all --push --api http://localhost:8001
  python backend/scripts/brandctl.py push automotive auto.json
  python backend/scripts/brandctl.py edit-brand universities swu --note "แคมเปญ TCAS ดันกระแสบวก" --add-assoc "มศว เปิดบ้าน"
  python backend/scripts/brandctl.py schedule --enable --interval-hours 12
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from lib.brand_monitor_collector import collect_industry_snapshot  # noqa: E402

DEFAULT_API = "https://swumkt.org"
CRED_PATH = Path.home() / ".swumkt" / "credentials.json"


def load_token() -> Tuple[Optional[str], str]:
    saved: Dict[str, Any] = {}
    if CRED_PATH.exists():
        try:
            saved = json.loads(CRED_PATH.read_text(encoding="utf-8"))
        except Exception:
            saved = {}
    api = os.environ.get("SWUMKT_API") or saved.get("api") or DEFAULT_API
    for env in ("SWUMKT_API_KEY", "SWUMKT_TOKEN"):
        if os.environ.get(env):
            return os.environ[env], api
    return saved.get("api_key") or saved.get("token"), api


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
        r = self.s.request(method, f"{self.base}/api{path}", headers=headers,
                           timeout=kw.pop("timeout", 120), **kw)
        if r.status_code in (401, 403):
            try:
                detail = r.json().get("detail", r.text[:200])
            except Exception:
                detail = r.text[:200]
            raise SystemExit(f"auth/permission error ({r.status_code}): {detail}")
        return r

    def get(self, path: str, **kw) -> Any:
        r = self.req("GET", path, **kw)
        r.raise_for_status()
        return r.json()


def _require_token(api: Api) -> None:
    if not api.token:
        raise SystemExit(
            "authentication required — set SWUMKT_API_KEY / SWUMKT_TOKEN or run `sitectl login`"
        )


def cmd_list(api: Api, a) -> int:
    doc = api.get("/brand-monitor/industries")
    if a.json:
        print(json.dumps(doc, ensure_ascii=False, indent=2))
        return 0
    cfg = doc.get("config") or {}
    print(f"Auto-refresh: {'ON' if cfg.get('auto_refresh_enabled', True) else 'OFF'} · "
          f"every {cfg.get('interval_hours', 12)}h · last auto run: {cfg.get('last_auto_run_at') or '—'}")
    print(f"{'slug':16} {'brands':6} {'refreshed':22} {'leader':26} name")
    for it in doc.get("items") or []:
        leader = ((it.get("latest_summary") or {}).get("leader") or {}).get("name") or "—"
        print(f"{it['slug']:16} {it.get('brand_count', 0):<6} "
              f"{str(it.get('last_refreshed_at') or 'never')[:19]:22} {leader[:25]:26} {it.get('name', '')}")
    return 0


def cmd_show(api: Api, a) -> int:
    doc = api.get(f"/brand-monitor/industries/{a.industry}")
    if a.json:
        print(json.dumps(doc, ensure_ascii=False, indent=2))
        return 0
    ind = doc["industry"]
    snap = doc.get("latest_snapshot")
    print(f"=== {ind.get('name')} ({ind['slug']}) ===")
    if not snap:
        print("(no snapshot yet — run: brandctl refresh " + ind["slug"] + ")")
        return 0
    print(f"Collected: {snap.get('collected_at')} · Source: {snap.get('source')} · Brands: {len(snap.get('brands') or [])}\n")
    print(f"{'#':2} {'brand':24} {'Image':6} {'Buzz%':6} {'Sent':6} {'Safe':6} {'Mom':6} {'Wiki30d':9} quadrant")
    for b in snap.get("brands") or []:
        sc = b.get("scores") or {}
        mt = b.get("metrics") or {}
        print(f"{b.get('rank', 0):<2} {b.get('short_name', b['key'])[:23]:24} "
              f"{sc.get('image_index', 0):<6.1f} {sc.get('share_of_buzz', 0):<6.1f} "
              f"{sc.get('sentiment_index', 0):<6.1f} {sc.get('reputation_safety', 0):<6.1f} "
              f"{sc.get('momentum_score', 0):<6.1f} {mt.get('wiki_views_30d', 0):<9,} {b.get('quadrant', '')}")
    print("\nInsights:")
    for ins in (snap.get("summary") or {}).get("insights") or []:
        print(f"  - {ins}")
    return 0


def cmd_collect(api: Api, a) -> int:
    if not a.all and not a.industry:
        raise SystemExit("pass <industry> or --all")
    if a.push:
        _require_token(api)

    targets: List[str]
    if a.all:
        rows = api.get("/brand-monitor/industries").get("items") or []
        targets = [r["slug"] for r in rows]
    else:
        targets = [a.industry]

    collected: List[Dict[str, Any]] = []
    for slug in targets:
        ind = api.get(f"/brand-monitor/industries/{slug}")["industry"]
        snap = asyncio.run(collect_industry_snapshot(ind, source="cli-local", actor="brandctl"))
        collected.append(snap)
        leader = (snap.get("summary") or {}).get("leader") or {}
        print(f"[collected] {slug}: {len(snap['brands'])} brands · leader={leader.get('name')} ({leader.get('score')})")
        if a.push:
            r = api.req("POST", f"/brand-monitor/industries/{slug}/snapshots/ingest", json={
                "collected_at": snap["collected_at"],
                "source": "cli-push",
                "actor": "brandctl",
                "brands": snap["brands"],
                "summary": snap["summary"],
            })
            r.raise_for_status()
            print(f"  [pushed] -> {api.base} snapshot_id={r.json().get('id')}")

    if a.out:
        out_data: Any = collected[0] if (len(collected) == 1 and not a.all) else collected
        Path(a.out).write_text(json.dumps(out_data, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"wrote {a.out}")
    return 0


def cmd_push(api: Api, a) -> int:
    _require_token(api)
    raw = json.loads(Path(a.file).read_text(encoding="utf-8"))
    if isinstance(raw, list):
        match = next((x for x in raw if x.get("industry_slug") == a.industry), None)
        if not match:
            raise SystemExit(f"industry {a.industry!r} not found in {a.file}")
        raw = match
    payload = {
        "collected_at": raw.get("collected_at"),
        "source": raw.get("source") or "cli-push",
        "actor": raw.get("actor") or "brandctl",
        "brands": raw["brands"],
        "summary": raw.get("summary"),
    }
    r = api.req("POST", f"/brand-monitor/industries/{a.industry}/snapshots/ingest", json=payload)
    r.raise_for_status()
    res = r.json()
    print(f"pushed snapshot {res.get('id')} for {a.industry} ({len(res.get('brands') or [])} brands)")
    return 0


def cmd_edit_brand(api: Api, a) -> int:
    _require_token(api)
    payload: Dict[str, Any] = {"persist": not a.no_persist}
    if a.note is not None:
        payload["analyst_note"] = a.note
    adj: Dict[str, Any] = {}
    if a.sentiment_adj is not None:
        adj["sentiment_index"] = a.sentiment_adj
    if a.image_adj is not None:
        adj["image_index"] = a.image_adj
    if adj:
        payload["score_adjustments"] = adj
    if a.add_assoc:
        payload["extra_associations"] = a.add_assoc
    if a.add_rival:
        payload["extra_competitors"] = a.add_rival
    if a.add_headline:
        parsed = []
        for raw in a.add_headline:
            parts = raw.split("|")
            parsed.append({
                "title": parts[0].strip(),
                "source": parts[1].strip() if len(parts) > 1 and parts[1].strip() else "CLI Curated",
                "sentiment": parts[2].strip() if len(parts) > 2 and parts[2].strip() else "neutral",
                "link": parts[3].strip() if len(parts) > 3 else "",
            })
        payload["extra_headlines"] = parsed

    r = api.req("PATCH", f"/brand-monitor/industries/{a.industry}/brands/{a.brand_key}", json=payload)
    r.raise_for_status()
    snap = r.json()
    b = next((x for x in (snap.get("brands") or []) if x.get("key") == a.brand_key), {})
    sc = b.get("scores") or {}
    print(f"updated {a.industry}/{a.brand_key} (persist={payload['persist']}): "
          f"image_index={sc.get('image_index')} sentiment={sc.get('sentiment_index')} rank={b.get('rank')}")
    return 0


def cmd_refresh(api: Api, a) -> int:
    _require_token(api)
    if a.all:
        r = api.req("POST", "/brand-monitor/refresh-all")
        r.raise_for_status()
        for item in r.json().get("refreshed") or []:
            print(f"[refreshed] {item['slug']} · leader={((item.get('leader') or {}).get('name'))}")
        return 0
    if not a.industry:
        raise SystemExit("pass <industry> or --all")
    r = api.req("POST", f"/brand-monitor/industries/{a.industry}/refresh")
    r.raise_for_status()
    snap = r.json()
    print(f"[refreshed] {a.industry} snapshot={snap['id']} leader={((snap.get('summary') or {}).get('leader') or {}).get('name')}")
    return 0


def cmd_brand_add(api: Api, a) -> int:
    _require_token(api)
    ind = api.get(f"/brand-monitor/industries/{a.industry}")["industry"]
    brands = list(ind.get("brands") or [])
    if any(b["key"] == a.key for b in brands):
        raise SystemExit(f"brand key {a.key!r} already exists in {a.industry}")
    brands.append({
        "key": a.key,
        "name": a.name,
        "short_name": a.short_name or a.name,
        "query": a.query or a.name,
        "suggest_term": a.suggest_term or a.query or a.name,
        "wiki_th": a.wiki_th,
        "wiki_en": a.wiki_en,
        "color": a.color or "#2563EB",
    })
    r = api.req("PUT", f"/brand-monitor/industries/{a.industry}", json={"brands": brands})
    r.raise_for_status()
    print(f"added {a.key} ({a.name}) to {a.industry}; run `brandctl refresh {a.industry}` to score it")
    return 0


def cmd_schedule(api: Api, a) -> int:
    if not a.enable and not a.disable and a.interval_hours is None:
        doc = api.get("/brand-monitor/config")
        print(json.dumps(doc, ensure_ascii=False, indent=2))
        return 0
    _require_token(api)
    payload: Dict[str, Any] = {}
    if a.enable:
        payload["auto_refresh_enabled"] = True
    if a.disable:
        payload["auto_refresh_enabled"] = False
    if a.interval_hours is not None:
        payload["interval_hours"] = a.interval_hours
    r = api.req("PUT", "/brand-monitor/config", json=payload)
    r.raise_for_status()
    print(json.dumps(r.json(), ensure_ascii=False, indent=2))
    return 0


def main(argv: Optional[List[str]] = None) -> int:
    token, default_api = load_token()
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--api", default=default_api, help=f"target instance (default {default_api})")
    common.add_argument("--json", action="store_true", help="print raw JSON")

    p = argparse.ArgumentParser(prog="brandctl", description="Secondary-Data Brand Image Monitor CLI")
    sub = p.add_subparsers(dest="cmd", required=True)

    ls = sub.add_parser("list", parents=[common], help="list monitored industries & scheduler status")
    ls.set_defaults(fn=cmd_list)

    sh = sub.add_parser("show", parents=[common], help="show ranked brand table & insights for an industry")
    sh.add_argument("industry")
    sh.set_defaults(fn=cmd_show)

    col = sub.add_parser("collect", parents=[common], help="collect secondary data locally on this machine")
    col.add_argument("industry", nargs="?")
    col.add_argument("--all", action="store_true", help="collect all active industries")
    col.add_argument("--out", help="save snapshot JSON to file")
    col.add_argument("--push", action="store_true", help="immediately push collected snapshot to API")
    col.set_defaults(fn=cmd_collect)

    ps = sub.add_parser("push", parents=[common], help="push a snapshot JSON file to the live API")
    ps.add_argument("industry")
    ps.add_argument("file")
    ps.set_defaults(fn=cmd_push)

    ed = sub.add_parser("edit-brand", parents=[common], help="live-edit notes/associations/rivals/adjustments")
    ed.add_argument("industry")
    ed.add_argument("brand_key")
    ed.add_argument("--note", help="analyst note text")
    ed.add_argument("--sentiment-adj", type=float, dest="sentiment_adj", help="delta on sentiment index")
    ed.add_argument("--image-adj", type=float, dest="image_adj", help="delta on overall image index")
    ed.add_argument("--add-assoc", action="append", dest="add_assoc", help="add search association tag (repeatable)")
    ed.add_argument("--add-rival", action="append", dest="add_rival", help="add perceived competitor (repeatable)")
    ed.add_argument("--add-headline", action="append", dest="add_headline", help="format: 'Title|Source|positive|https://...'")
    ed.add_argument("--no-persist", action="store_true", help="edit latest snapshot only without saving override rule")
    ed.set_defaults(fn=cmd_edit_brand)

    rf = sub.add_parser("refresh", parents=[common], help="trigger server-side secondary data refresh")
    rf.add_argument("industry", nargs="?")
    rf.add_argument("--all", action="store_true")
    rf.set_defaults(fn=cmd_refresh)

    br = sub.add_parser("brand", help="manage brand roster inside an industry").add_subparsers(dest="sub", required=True)
    ba = br.add_parser("add", parents=[common], help="add a brand to track in an industry")
    ba.add_argument("industry")
    ba.add_argument("--key", required=True)
    ba.add_argument("--name", required=True)
    ba.add_argument("--short-name", dest="short_name")
    ba.add_argument("--query")
    ba.add_argument("--suggest-term", dest="suggest_term")
    ba.add_argument("--wiki-th", dest="wiki_th")
    ba.add_argument("--wiki-en", dest="wiki_en")
    ba.add_argument("--color", default="#2563EB")
    ba.set_defaults(fn=cmd_brand_add)

    sc = sub.add_parser("schedule", parents=[common], help="view or update auto-refresh interval")
    grp = sc.add_mutually_exclusive_group()
    grp.add_argument("--enable", action="store_true")
    grp.add_argument("--disable", action="store_true")
    sc.add_argument("--interval-hours", type=int, dest="interval_hours", help="1..168 hours")
    sc.set_defaults(fn=cmd_schedule)

    args = p.parse_args(argv)
    api = Api(args.api, token)
    return args.fn(api, args)


if __name__ == "__main__":
    sys.exit(main())
