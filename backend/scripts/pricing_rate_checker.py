#!/usr/bin/env python3
"""Daily polite rate checker for "ตั้งราคา น่าทำไหม" (swumkt.org/pricing).

Rules (Brief §5):
  1. Run at most once per day per source with polite delays between requests.
  2. Never log in, never solve CAPTCHAs, never bypass anti-bot controls.
  3. Store SHA-256 content hashes + archived page snapshots locally in `.pricing_snapshots/`.
  4. Never publish rate changes directly to the live website; push diffs only into
     `POST /api/pricing/admin/queue` for owner approval.

Usage:
  python backend/scripts/pricing_rate_checker.py [--playwright] [--dry-run] [--api https://swumkt.org]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from routes.pricing_tool import _extract_khummai_diffs, _fetch_url_text_sync  # noqa: E402

BANGKOK_TZ = timezone(timedelta(hours=7))


def _load_credentials() -> Dict[str, str]:
    cred_path = Path.home() / ".swumkt" / "credentials.json"
    if not cred_path.exists():
        return {}
    try:
        return json.loads(cred_path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _fetch_playwright_text(url: str) -> Dict[str, Any]:
    """Optional browser fetch for JS-rendered help pages (Lazada / Shopee Edu). Fails cleanly if Playwright missing."""
    try:
        from playwright.sync_api import sync_playwright  # type: ignore
    except ImportError:
        return {"ok": False, "error": "Playwright not installed locally; open URL manually."}

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = browser.new_context(
                user_agent="SWUMKT-PricingRateChecker/1.0 (+https://swumkt.org/pricing)",
                locale="th-TH",
            )
            page = ctx.new_page()
            page.goto(url, wait_until="domcontentloaded", timeout=25000)
            page.wait_for_timeout(2500)
            body_text = page.inner_text("body")
            browser.close()
            raw = body_text.encode("utf-8", errors="replace")
            return {
                "ok": True,
                "status": 200,
                "sha256": hashlib.sha256(raw).hexdigest(),
                "text": body_text,
                "bytes": len(raw),
            }
    except Exception as exc:
        return {"ok": False, "error": f"Playwright failed cleanly: {str(exc)[:180]}"}


def main() -> int:
    parser = argparse.ArgumentParser(description="Polite daily fee rate checker for swumkt.org/pricing")
    parser.add_argument("--api", default="", help="Base API URL (defaults to credentials.json or https://swumkt.org)")
    parser.add_argument("--playwright", action="store_true", help="Also fetch JS-rendered help pages with Playwright")
    parser.add_argument("--dry-run", action="store_true", help="Do not post proposals to the review queue")
    args = parser.parse_args()

    creds = _load_credentials()
    base = (args.api or creds.get("api") or "https://swumkt.org").rstrip("/")
    api_base = base + "/api"
    api_key = creds.get("api_key") or creds.get("token") or ""

    # 1. Fetch active config from public endpoint
    req_cfg = urllib.request.Request(f"{api_base}/pricing/config", headers={"User-Agent": "SWUMKT-PricingRateChecker/1.0"})
    with urllib.request.urlopen(req_cfg, timeout=15) as r:
        cfg = json.loads(r.read().decode("utf-8"))

    snap_dir = BACKEND_DIR / ".pricing_snapshots"
    snap_dir.mkdir(exist_ok=True)
    today = datetime.now(BANGKOK_TZ).strftime("%Y-%m-%d")
    proposals: List[Dict[str, Any]] = []

    for idx, src in enumerate(cfg.get("sources") or []):
        if idx > 0:
            time.sleep(1.0)
        sid = src.get("id") or f"src_{idx}"
        mode = src.get("mode", "html")
        url = src.get("url") or ""
        if not url:
            continue

        if mode == "playwright":
            if not args.playwright:
                print(f"[SKIP] {sid}: requires --playwright")
                continue
            res = _fetch_playwright_text(url)
        else:
            res = _fetch_url_text_sync(url, timeout=10)

        if not res.get("ok"):
            print(f"[WARN] {sid}: {res.get('error')}")
            continue

        snap_file = snap_dir / f"{today}_{sid}.txt"
        snap_file.write_text(res.get("text", ""), encoding="utf-8")
        print(f"[OK]   {sid}: sha256={res['sha256'][:12]} bytes={res['bytes']}")

        if mode == "csv":
            diffs = _extract_khummai_diffs(res["text"], cfg)
            for df in diffs:
                df["source_id"] = sid
                df["source_url"] = url
                proposals.append(df)

    print(f"Found {len(proposals)} flagged rate differences vs live config.")
    if args.dry_run or not proposals:
        return 0

    if not api_key:
        print("No API key found in ~/.swumkt/credentials.json — skipping queue submission.")
        return 0

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "User-Agent": "SWUMKT-PricingRateChecker/1.0",
    }
    sent = 0
    for prop in proposals:
        req = urllib.request.Request(
            f"{api_base}/pricing/admin/queue",
            data=json.dumps(prop, ensure_ascii=False).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                if r.status == 200:
                    sent += 1
        except urllib.error.HTTPError as he:
            print(f"[ERR] queue submit failed ({he.code})")
    print(f"Submitted {sent}/{len(proposals)} proposals to review queue (pending owner approval).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
