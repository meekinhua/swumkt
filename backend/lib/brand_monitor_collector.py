"""Secondary-data Brand Image Monitor collector & bilingual scoring engine.

Fetches public internet signals for a peer group of brands (no primary survey needed):
  1. Google News TH RSS (`news.google.com/rss/search`) — media buzz, 7d/30d recency, publisher diversity, headlines
  2. Google Search & YouTube Suggest (`suggestqueries.google.com/complete/search`) — top-of-mind associations,
     "vs" perceived competitors, and consumer friction/consideration queries ("ดีไหม", "ปัญหา")
  3. Wikimedia REST Daily Pageviews (`wikimedia.org/api/rest_v1/metrics/pageviews`) — 30-day mindshare trend
     (gracefully omitted when a brand lacks a Wikipedia page so local/SME brands compete fairly on news & search)

Deterministic scoring yields:
  - Image Index (0-100)
  - Share of Buzz (% summing to 100 across peers in the industry)
  - Sentiment Score (-100..+100) & Sentiment Index (0-100)
  - Reputation Safety (0-100)
  - Momentum Score (0-100)
  - 6 Brand Image Dimensions (0-100): innovation, quality_trust, value_price, buzz_virality, experience, reputation_safety
  - 2x2 Quadrant ("Leader", "Rising Challenger", "Niche Favorite", "Under Pressure")
"""
from __future__ import annotations

import asyncio
import email.utils
import math
import re
import uuid
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote, unquote

import httpx

from lib.tsa_industries_seed import TSA_GROUPS, TSA_INDUSTRIES

USER_AGENT = "SWUMKT-BrandMonitor/1.0 (+https://swumkt.org)"

# ---------------------------------------------------------------------------
# Default 4 Flagship Industries (Thailand) — full 36 TSA industries live in tsa_industries_seed
# ---------------------------------------------------------------------------

DEFAULT_INDUSTRIES: List[Dict[str, Any]] = TSA_INDUSTRIES[:4]

# ---------------------------------------------------------------------------
# Bilingual Marketing Sentiment & Dimension Lexicons
# ---------------------------------------------------------------------------

POS_WORDS = (
    "ดี", "ยอดเยี่ยม", "อันดับ 1", "อันดับหนึ่ง", "ยอดขายพุ่ง", "คว้ารางวัล", "รางวัล", "น่าเชื่อถือ",
    "คุ้มค่า", "มาตรฐาน", "นิยม", "ฮิต", "ขายดี", "เติบโต", "สำเร็จ", "โดดเด่น", "นวัตกรรม",
    "เปิดใหม่", "ร่วมมือ", "ทันสมัย", "ประหยัด", "หรู", "ติดทน", "สวย", "ปัง", "คุณภาพ",
    "ทุน", "อินเตอร์", "รับรอง", "เกียรติยศ", "ปลื้ม", "ชื่นชม", "แนะนำ", "ไว้วางใจ",
    "award", "best", "top", "growth", "launch", "popular", "flagship", "record", "win",
    "success", "innovation", "leader", "luxury", "quality", "trust", "viral", "hit",
)

NEG_WORDS = (
    "ปัญหา", "ร้องเรียน", "ดราม่า", "พัง", "ขาดทุน", "ลดราคา", "ช้า", "แย่", "แพง", "ผิดหวัง",
    "ห่วย", "หลอก", "โกง", "เสื่อม", "ร่วง", "ลดลง", "แพ้", "ระคายเคือง", "ไม่ติดทน", "ไม่คุ้ม",
    "ติดขัด", "ค้าง", "ดับ", "วิกฤต", "ถูกวิจารณ์", "เตือนภัย", "ปิดตัว", "ปลด",
    "รำคาญ", "เข้าไม่ได้", "เด้ง", "ล่ม", "รีเซ็ต", "รีเซ็ท", "โฆษณาเยอะ", "เอาโฆษณาออก",
    "หักเงิน", "ยกเลิกยาก", "ถูกระงับ", "ดีเลย์", "เลื่อนไฟลท์", "โดนโกง", "ค้างบ่อย",
    "ดูไม่ได้", "กระตุก", "ช้ามาก",
    "problem", "issue", "fail", "slow", "expensive", "drop", "loss", "bad", "worst",
    "complaint", "bug", "crash", "delay", "overheat", "disappoint",
)

CRISIS_WORDS = (
    "ฟ้อง", "เรียกคืน", "ฉ้อโกง", "อันตราย", "ไฟไหม้", "ถล่ม", "บอยคอต", "แบน",
    "อย. เตือน", "สารอันตราย", "ทุจริต", "ปลอม", "ระเบิด",
    "recall", "lawsuit", "scandal", "boycott", "fraud", "ban", "hazard", "toxic", "unsafe",
)

DIM_KEYWORDS: Dict[str, Tuple[str, ...]] = {
    "innovation": (
        "ai", "ev", "นวัตกรรม", "เทคโนโลยี", "รุ่นใหม่", "เปิดตัว", "อัจฉริยะ", "hybrid", "วิจัย",
        "innovation", "tech", "new", "smart", "concept", "future", "flagship", "pro", "ultra",
    ),
    "quality_trust": (
        "คุณภาพ", "มาตรฐาน", "รับรอง", "อันดับ", "รางวัล", "น่าเชื่อถือ", "แท้", "ปลอดภัย", "ทน",
        "quality", "certified", "award", "rank", "standard", "reliable", "original", "pro",
    ),
    "value_price": (
        "คุ้ม", "ราคา", "ประหยัด", "โปรโมชัน", "โปร", "งบ", "ส่วนลด", "ผ่อน", "ถูก",
        "price", "value", "deal", "budget", "cost", "worth", "free", "scholarship", "ทุน",
    ),
    "experience": (
        "บริการ", "ศูนย์", "ใช้งานง่าย", "สะดวก", "ดูแล", "ประทับใจ", "รีวิว", "คอมมูนิตี้", "กิจกรรม",
        "service", "experience", "support", "review", "design", "campus", "comfort", "สี", "เนื้อ",
    ),
}

DEFAULT_DIMENSIONS = ("innovation", "quality_trust", "value_price", "buzz_virality", "experience", "reputation_safety")


def _classify_text_sentiment(text: str) -> Tuple[str, int, bool]:
    """Return ('positive'|'neutral'|'negative', raw_score, crisis_hit)."""
    low = (text or "").lower()
    pos_hits = sum(1 for w in POS_WORDS if w in low)
    neg_hits = sum(1 for w in NEG_WORDS if w in low)
    crisis_hits = sum(1 for w in CRISIS_WORDS if w in low)
    net = pos_hits - neg_hits - (2 * crisis_hits)
    if net > 0:
        return "positive", net, crisis_hits > 0
    if net < 0 or crisis_hits > 0:
        return "negative", net, crisis_hits > 0
    return "neutral", 0, False


def _clamp(val: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return round(max(lo, min(hi, float(val))), 1)


def _norm_wiki_title(title: Optional[str]) -> Optional[str]:
    if not title:
        return None
    clean = unquote(str(title).strip()).replace(" ", "_")
    return quote(clean, safe="") if clean else None


# ---------------------------------------------------------------------------
# Async External Fetchers (never raise — return degraded dict on error)
# ---------------------------------------------------------------------------

def _parse_rss_items(xml_text: str, now: datetime, limit: int) -> Tuple[int, List[Dict[str, Any]], set]:
    root = ET.fromstring(xml_text)
    items = root.findall(".//item")
    headlines: List[Dict[str, Any]] = []
    sources = set()

    for item in items[:limit]:
        raw_title = (item.findtext("title") or "").strip()
        link = (item.findtext("link") or "").strip()
        pub_raw = (item.findtext("pubDate") or "").strip()
        src_el = item.find("source")
        src_name = (src_el.text or "").strip() if src_el is not None else ""
        clean_title = raw_title
        if " - " in raw_title:
            parts = raw_title.rsplit(" - ", 1)
            if not src_name:
                src_name = parts[1].strip()
            if src_name and parts[1].strip() == src_name:
                clean_title = parts[0].strip()

        pub_iso = None
        age_days = None
        if pub_raw:
            try:
                dt = email.utils.parsedate_to_datetime(pub_raw)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                pub_iso = dt.astimezone(timezone.utc).isoformat()
                age_days = (now - dt.astimezone(timezone.utc)).total_seconds() / 86400.0
            except Exception:
                pass

        if src_name:
            sources.add(src_name)
        sent, _, crisis = _classify_text_sentiment(clean_title)
        headlines.append({
            "title": clean_title or raw_title,
            "source": src_name or "Google News",
            "published_at": pub_iso,
            "age_days": round(age_days, 1) if age_days is not None else None,
            "link": link,
            "sentiment": sent,
            "crisis": crisis,
        })
    return len(items), headlines, sources


def _apply_exclude_domains(query: str, exclude_domains: Optional[List[str]]) -> str:
    q = re.sub(r"\s+", " ", (query or "").strip())
    if not q or not exclude_domains:
        return q
    suffixes = []
    for dom in exclude_domains:
        d = re.sub(r"^https?://", "", str(dom or "").strip().lower()).split("/")[0].lstrip(".")
        if d and f"-site:{d}" not in q.lower():
            suffixes.append(f"-site:{d}")
    return f"{q} {' '.join(suffixes)}".strip() if suffixes else q


async def fetch_google_news_rss(
    client: httpx.AsyncClient,
    query: str,
    limit: int = 35,
    exclude_domains: Optional[List[str]] = None,
) -> Dict[str, Any]:
    full_q = _apply_exclude_domains(query, exclude_domains)
    url = f"https://news.google.com/rss/search?q={quote(full_q)}&hl=th&gl=TH&ceid=TH:th"
    now = datetime.now(timezone.utc)
    try:
        r = await client.get(url)
        r.raise_for_status()
        total, headlines, sources = _parse_rss_items(r.text, now, limit)
    except Exception as e:
        return {"news_total": 0, "news_7d": 0, "news_30d": 0, "media_diversity": 0, "headlines": [], "error": str(e)}

    n7 = sum(1 for h in headlines if h.get("age_days") is not None and h["age_days"] <= 7.5)
    n30 = sum(1 for h in headlines if h.get("age_days") is not None and h["age_days"] <= 30.5)

    # If feed holds 100 items, estimate 30d proportional to parsed slice when total > limit
    if total > len(headlines) and headlines:
        ratio = total / float(len(headlines))
        n30 = max(n30, int(round(n30 * min(ratio, 2.5))))

    return {
        "news_total": total,
        "news_7d": n7,
        "news_30d": n30,
        "media_diversity": len(sources),
        "headlines": headlines,
    }


def _crisis_decay_tier(age_days: Optional[float]) -> Tuple[float, str]:
    """Return (decay_weight, window_tier) for 12-month Reputation & Crisis Memory."""
    if age_days is None:
        return 0.4, "1-6m"
    if age_days <= 30.5:
        return 1.0, "0-30d"
    if age_days <= 182.5:
        return 0.6, "1-6m"
    if age_days <= 366.0:
        return 0.3, "6-12m"
    return 0.0, "expired"


_HARD_CRISIS_SIGNALS = (
    "โกงสอบ", "โกงข้อสอบ", "ทุจริต", "ฉ้อโกง", "ป.ป.ช", "รับทราบข้อหา", "กองปราบ",
    "ถูกฟ้อง", "ฟ้องร้อง", "ฟ้อง ", "ศาลสั่ง", "ศาลปกครอง", "บุกค้น", "เรียกคืน",
    "recall", "lawsuit", "boycott", "บอยคอต", "อย. เตือน", "สารอันตราย", "ไฟไหม้",
)
_BENIGN_FALSE_POSITIVE_CUES = (
    "วิกฤตคือโอกาส", "เปิดตัวหนังสือ", "จัดงาน", "เสวนา", "ชวนร่วมงาน", "workshop", "นักวิชาการ",
)
_REAL_CRISIS_SIGNALS = _HARD_CRISIS_SIGNALS + (
    "ดราม่า", "โกง", "ร้องเรียน", "ข้อหา", "คดี", "แบน", "ถล่ม", "ปลอม", "อันตราย",
    "น้ำท่วม", "แพ้", "ระคายเคือง", "scandal", "fraud", "defect",
    "หั่นเป้าผลิต", "เลิกขาย", "ปิดโรงงาน", "ขาดแคลน", "ละเมิดลิขสิทธิ์", "ลอกดีไซน์", "ขโมยความลับ",
)


def _is_genuine_crisis_headline(title: str) -> bool:
    """Filter out celebratory/academic headlines (e.g. 'วิกฤตคือโอกาส') unless a hard crisis cue appears."""
    low = (title or "").lower()
    if not low.strip():
        return False
    has_hard = any(sig in low for sig in _HARD_CRISIS_SIGNALS)
    if any(benign in low for benign in _BENIGN_FALSE_POSITIVE_CUES) and not has_hard:
        return False
    return any(sig in low for sig in _REAL_CRISIS_SIGNALS)


async def fetch_crisis_news_rss(
    client: httpx.AsyncClient,
    query: str,
    limit: int = 25,
    exclude_domains: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Track B universal reputation/crisis news probe with 12-month time-decay window."""
    q_clean = re.sub(r"\s+", " ", (query or "").strip())
    if not q_clean:
        return {"crisis_count_12m": 0, "crisis_weighted_score": 0.0, "active_30d": 0, "residual_6m": 0, "residual_12m": 0, "crisis_headlines": []}
    crisis_q = _apply_exclude_domains(
        f"{q_clean} (ดราม่า OR โกง OR ทุจริต OR ร้องเรียน OR เรียกคืน OR ฟ้อง OR ข้อหา OR บอยคอต)",
        exclude_domains,
    )
    url = f"https://news.google.com/rss/search?q={quote(crisis_q)}&hl=th&gl=TH&ceid=TH:th"
    now = datetime.now(timezone.utc)
    try:
        r = await client.get(url)
        r.raise_for_status()
        _, raw_items, _ = _parse_rss_items(r.text, now, limit)
    except Exception:
        return {"crisis_count_12m": 0, "crisis_weighted_score": 0.0, "active_30d": 0, "residual_6m": 0, "residual_12m": 0, "crisis_headlines": []}

    kept: List[Dict[str, Any]] = []
    active_30d = 0
    residual_6m = 0
    residual_12m = 0
    for h in raw_items:
        if not _is_genuine_crisis_headline(h.get("title", "")):
            continue
        w, tier = _crisis_decay_tier(h.get("age_days"))
        if w <= 0.0 or tier == "expired":
            continue
        if tier == "0-30d":
            active_30d += 1
        elif tier == "1-6m":
            residual_6m += 1
        else:
            residual_12m += 1
        h["decay_weight"] = w
        h["window_tier"] = tier
        h["crisis"] = True
        kept.append(h)

    return {
        "crisis_count_12m": len(kept),
        "crisis_weighted_score": round(sum(x["decay_weight"] for x in kept), 2),
        "active_30d": active_30d,
        "residual_6m": residual_6m,
        "residual_12m": residual_12m,
        "crisis_headlines": kept,
    }


async def _fetch_suggest_list(client: httpx.AsyncClient, q: str, ds: Optional[str] = None) -> List[str]:
    url = f"https://suggestqueries.google.com/complete/search?client=firefox&hl=th&q={quote(q)}"
    if ds:
        url += f"&ds={quote(ds)}"
    try:
        r = await client.get(url)
        r.raise_for_status()
        data = r.json()
        if isinstance(data, list) and len(data) > 1 and isinstance(data[1], list):
            return [str(x).strip() for x in data[1] if str(x).strip()]
    except Exception:
        pass
    return []


_RIVAL_STRIP_SUFFIX = (
    "foundation", "mascara", "lipstick", "lip tint", "skin tint", "cushion", "serum", "primer",
    "sunscreen", "shampoo", "hair color", "kajal", "powder", "blush", "gloss", "liner",
    "อันไหนดีกว่ากัน", "ตัวไหนดี", "ไหนดีกว่า", "ดีกว่ากัน", "ซึ่งดีกว่า", "which is better",
    "ดี ไหม", "ดีไหม", "มือ สอง", "มือสอง", "pantip", "รีวิว", "ราคา", "สเปค", "spec",
    "2024", "2025", "2026", "2027",
)
_RIVAL_GENERIC_DENY = {
    "hev", "phev", "ev", "bev", "ice", "hybrid", "android", "ios", "pro", "max", "ultra",
    "plus", "mini", "which is better", "อันไหนดีกว่ากัน", "มือสอง", "ดีไหม", "ดี ไหม",
}


def _clean_rival_name(raw_rival: str, base_low: str) -> Optional[str]:
    r = re.sub(r"\s+", " ", (raw_rival or "").strip(" -|,:/"))
    for suf in sorted(_RIVAL_STRIP_SUFFIX, key=len, reverse=True):
        r = re.sub(r"(?:^|\s)" + re.escape(suf) + r"(?:\s|$)", " ", r, flags=re.IGNORECASE)
        r = re.sub(r"\s+", " ", r).strip(" -|,:/")
    low = r.lower()
    if not r or len(r) < 2 or low == base_low or low in _RIVAL_GENERIC_DENY:
        return None
    if low in base_low and len(base_low) >= len(low) + 2:
        return None
    return r


_THAI_SPACE_REPAIRS: Tuple[Tuple[str, str], ...] = (
    (r"ม\s+ศ\s*ว|ม\s*ศ\s+ว", "มศว"),
    (r"ด\s*รา\s*ม่า", "ดราม่า"),
    (r"ดี\s+ไหม", "ดีไหม"),
    (r"มือ\s+สอง", "มือสอง"),
    (r"โกง\s+ข้อสอบ", "โกงข้อสอบ"),
    (r"โกง\s+สอบ", "โกงสอบ"),
    (r"ลด\s+ราคา", "ลดราคา"),
    (r"เคลียร์\s+โน\s+ส", "เคลียร์โนส"),
)


def _normalize_thai_spacing(text: str) -> str:
    s = re.sub(r"\s+", " ", (text or "").strip())
    for pat, repl in _THAI_SPACE_REPAIRS:
        s = re.sub(pat, repl, s, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", s).strip()


async def fetch_google_suggest(client: httpx.AsyncClient, base_query: str) -> Dict[str, Any]:
    base = _normalize_thai_spacing(base_query)
    if not base:
        return {
            "web_top": [], "youtube_top": [], "review_top": [],
            "news_top": [], "drama_top": [], "competitors_vs": [], "concerns": [], "raw_count": 0,
        }

    web_task = _fetch_suggest_list(client, f"{base} ")
    yt_task = _fetch_suggest_list(client, f"{base} ", ds="yt")
    vs_task = _fetch_suggest_list(client, f"{base} vs ")
    rev_task = _fetch_suggest_list(client, f"{base} รีวิว")
    news_task = _fetch_suggest_list(client, f"{base} ข่าว")
    drama_task = _fetch_suggest_list(client, f"{base} ดราม่า")
    good_task = _fetch_suggest_list(client, f"{base} ดีไหม")
    issue_task = _fetch_suggest_list(client, f"{base} ปัญหา")

    web_res, yt_res, vs_res, rev_res, news_res, drama_res, good_res, issue_res = await asyncio.gather(
        web_task, yt_task, vs_task, rev_task, news_task, drama_task, good_task, issue_task
    )

    # Extract & canonicalize rival names from "<brand> vs <rival>"
    rivals: List[str] = []
    seen_rivals = set()
    base_low = base.lower()
    for s in vs_res:
        ns = _normalize_thai_spacing(s)
        low = ns.lower()
        if " vs " in low:
            after = ns.split(" vs ", 1)[-1] if " vs " in ns else low.split(" vs ", 1)[-1]
            rival = _clean_rival_name(after, base_low)
            if rival and rival.lower() not in seen_rivals:
                seen_rivals.add(rival.lower())
                rivals.append(rival)

    concerns: List[str] = []
    seen_c = set()
    for s in good_res + issue_res:
        ns = _normalize_thai_spacing(s)
        if ns.lower() not in seen_c:
            seen_c.add(ns.lower())
            concerns.append(ns)

    norm_list = lambda rows, lim: [_normalize_thai_spacing(x) for x in rows[:lim] if _normalize_thai_spacing(x)]
    return {
        "web_top": norm_list(web_res, 10),
        "youtube_top": norm_list(yt_res, 10),
        "review_top": norm_list(rev_res, 8),
        "news_top": norm_list(news_res, 8),
        "drama_top": norm_list(drama_res, 8),
        "competitors_vs": rivals[:8],
        "concerns": concerns[:10],
        "raw_count": len(set(web_res + yt_res + vs_res + rev_res + news_res + drama_res + concerns)),
    }


async def fetch_wiki_summary(
    client: httpx.AsyncClient,
    wiki_th: Optional[str],
    wiki_en: Optional[str],
) -> Dict[str, str]:
    """Fetch brief public Wikipedia description/extract for brand identity associations."""
    targets = []
    if wiki_th:
        targets.append(("th.wikipedia.org", _norm_wiki_title(wiki_th)))
    if wiki_en:
        targets.append(("en.wikipedia.org", _norm_wiki_title(wiki_en)))
    for host, norm in targets:
        if not norm:
            continue
        url = f"https://{host}/api/rest_v1/page/summary/{norm}"
        try:
            r = await client.get(url, timeout=4.0)
            if r.status_code == 200:
                data = r.json()
                desc = str(data.get("description") or "").strip()
                extract = str(data.get("extract") or "").strip()[:500]
                if desc or extract:
                    return {"description": desc, "extract": extract, "source_lang": host.split(".")[0]}
        except Exception:
            continue
    return {"description": "", "extract": "", "source_lang": ""}


async def _fetch_single_wiki_views(client: httpx.AsyncClient, project: str, title: Optional[str], start_str: str, end_str: str) -> Dict[str, int]:
    norm = _norm_wiki_title(title)
    if not norm:
        return {}
    url = (
        f"https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/"
        f"{project}/all-access/user/{norm}/daily/{start_str}/{end_str}"
    )
    try:
        r = await client.get(url)
        if r.status_code != 200:
            return {}
        data = r.json()
        out: Dict[str, int] = {}
        for item in data.get("items") or []:
            ts = str(item.get("timestamp") or "")[:8]
            if len(ts) == 8:
                iso_d = f"{ts[:4]}-{ts[4:6]}-{ts[6:8]}"
                out[iso_d] = out.get(iso_d, 0) + int(item.get("views") or 0)
        return out
    except Exception:
        return {}


async def fetch_wiki_pageviews(
    client: httpx.AsyncClient,
    wiki_th: Optional[str],
    wiki_en: Optional[str],
    days: int = 30,
) -> Dict[str, Any]:
    if not wiki_th and not wiki_en:
        return {"wiki_views_30d": 0, "wiki_momentum_pct": 0.0, "wiki_daily": []}

    end_d = datetime.now(timezone.utc).date() - timedelta(days=1)
    start_d = end_d - timedelta(days=max(2, days) - 1)
    start_str = start_d.strftime("%Y%m%d")
    end_str = end_d.strftime("%Y%m%d")

    th_map, en_map = await asyncio.gather(
        _fetch_single_wiki_views(client, "th.wikipedia", wiki_th, start_str, end_str),
        _fetch_single_wiki_views(client, "en.wikipedia", wiki_en, start_str, end_str),
    )

    all_dates = sorted(set(th_map.keys()) | set(en_map.keys()))
    daily = [{"date": d, "views": th_map.get(d, 0) + en_map.get(d, 0)} for d in all_dates]
    total_views = sum(x["views"] for x in daily)
    mom_pct = 0.0
    if len(daily) >= 10:
        mid = len(daily) // 2
        prev_sum = sum(x["views"] for x in daily[:mid])
        recent_sum = sum(x["views"] for x in daily[mid:])
        if prev_sum >= 10:
            mom_pct = round(((recent_sum - prev_sum) / float(prev_sum)) * 100.0, 1)
            mom_pct = max(-95.0, min(250.0, mom_pct))

    return {
        "wiki_views_30d": total_views,
        "wiki_momentum_pct": mom_pct,
        "wiki_daily": daily,
    }


_PANTIP_SKIP_TITLES = (
    "pantip - learn, share",
    "การบริหารจัดการ",
    "pantip.com",
)


async def fetch_pantip_rss(client: httpx.AsyncClient, query: str, limit: int = 20) -> Dict[str, Any]:
    """Fetch public Pantip community discussions mentioning the brand via RSS."""
    q_clean = re.sub(r"\s+", " ", (query or "").strip())
    if not q_clean:
        return {"pantip_total": 0, "threads": []}
    url = f"https://news.google.com/rss/search?q={quote('site:pantip.com ' + q_clean)}&hl=th&gl=TH&ceid=TH:th"
    now = datetime.now(timezone.utc)
    try:
        r = await client.get(url)
        r.raise_for_status()
        total, raw_items, _ = _parse_rss_items(r.text, now, limit + 6)
    except Exception:
        return {"pantip_total": 0, "threads": []}

    threads: List[Dict[str, Any]] = []
    for h in raw_items:
        title = re.sub(r"\s*[-–|]\s*Pantip\s*$", "", str(h.get("title") or ""), flags=re.IGNORECASE).strip()
        low = title.lower()
        if len(title) < 6 or any(sk in low for sk in _PANTIP_SKIP_TITLES):
            continue
        sent, _, crisis = _classify_text_sentiment(title)
        threads.append({
            **h,
            "title": title,
            "source": "Pantip",
            "sentiment": sent,
            "crisis": crisis,
        })
        if len(threads) >= limit:
            break
    return {"pantip_total": total, "threads": threads}


async def fetch_bing_news_rss(
    client: httpx.AsyncClient,
    query: str,
    limit: int = 15,
    exclude_domains: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Fetch Thai news headlines from Bing News RSS as a second search-news engine."""
    q_clean = _apply_exclude_domains(query, exclude_domains)
    if not q_clean:
        return {"bing_total": 0, "headlines": []}
    url = f"https://www.bing.com/news/search?q={quote(q_clean)}&format=rss&mkt=th-TH"
    now = datetime.now(timezone.utc)
    try:
        r = await client.get(url)
        r.raise_for_status()
        root = ET.fromstring(r.text)
    except Exception:
        return {"bing_total": 0, "headlines": []}

    items = root.findall(".//item")
    headlines: List[Dict[str, Any]] = []
    for item in items[:limit]:
        title = (item.findtext("title") or "").strip()
        link = (item.findtext("link") or "").strip()
        pub_raw = (item.findtext("pubDate") or "").strip()
        src_name = (
            item.findtext("{https://www.bing.com/news/search}Source")
            or item.findtext("source")
            or "Bing News"
        ).strip()
        if not title:
            continue
        pub_iso = None
        age_days = None
        if pub_raw:
            try:
                dt = email.utils.parsedate_to_datetime(pub_raw)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                pub_iso = dt.astimezone(timezone.utc).isoformat()
                age_days = (now - dt.astimezone(timezone.utc)).total_seconds() / 86400.0
            except Exception:
                pass
        sent, _, crisis = _classify_text_sentiment(title)
        headlines.append({
            "title": title,
            "source": src_name or "Bing News",
            "published_at": pub_iso,
            "age_days": round(age_days, 1) if age_days is not None else None,
            "link": link,
            "sentiment": sent,
            "crisis": crisis,
            "engine": "bing",
        })
    return {"bing_total": len(items), "headlines": headlines}


_APP_TOKEN_IGNORE = {
    "มหาวิทยาลัย", "รถยนต์", "มือถือ", "เครื่องสำอาง", "thailand", "ไทย", "กาแฟ",
    "ธนาคาร", "สายการบิน", "การบิน", "auto", "motor", "motors", "cosmetics", "university",
    "bank", "banks", "group", "company", "pcl", "limited", "inc", "corp", "corporation",
    "mobile", "official", "air", "airways", "airline", "airlines", "thai", "all", "cafe",
    "coffee", "plus", "store", "shop", "skin", "game", "games", "heroes", "smart", "google",
    # Generic category / geo words that caused false App Store matches
    "food", "hospital", "hotel", "hotels", "more", "siam", "delivery", "ride", "online",
    "center", "city", "metro", "life", "reader", "book", "bangkok", "express", "insurance",
    "assurance", "leasing", "credit", "card", "gold", "jewelry", "paint", "cement", "water",
    "snack", "snacks", "milk", "baby", "care", "skincare", "beauty", "electronics", "tv",
    "channel", "broadcasting", "entertainment", "hall", "arena", "stadium", "ministry",
    "department", "office", "authority", "agency", "police", "senate", "public", "service",
    "services", "national", "royal", "telecom", "communication", "communications", "internet",
    "fibre", "fiber", "property", "asset", "land", "house", "houses", "home", "living",
    "mall", "market", "markets", "supermarket", "hypermarket", "restaurant", "restaurants",
    "pizza", "chicken", "burger", "bakery", "tea", "beer", "drink", "drinks", "clinic",
    "health", "medical", "resort", "resorts", "camp", "mountain", "zoo", "safari", "park",
    "garden", "saudi", "arabia", "ประกันชีวิต", "ประกันภัย", "โรงพยาบาล", "โรงแรม", "สินเชื่อ",
    "บัตรเครดิต", "รถไฟฟ้า", "สถานี", "กระทรวง", "กรม", "สำนักงาน", "ห้างทอง", "สีทาบ้าน",
    "กระเบื้อง", "วัสดุก่อสร้าง", "เครื่องใช้ไฟฟ้า", "ขนส่ง", "พัสดุ", "เดลิเวอรี", "ส่งอาหาร",
    "ร้านอาหาร", "ซูเปอร์มาร์เก็ต", "ศูนย์การค้า", "คอนโด", "บ้าน", "สกินแคร์", "เครื่องดื่ม",
}

_APP_FOREIGN_COUNTRY_CUES = (
    "saudi", "arabia", "india", "malaysia", "indonesia", "philippines", "vietnam",
    "singapore", "myanmar", "cambodia", "laos", "japan", "korea", "china", "taiwan",
    "hong kong", "usa", "uk", "canada", "australia", "brazil", "mexico", "europe",
    "germany", "france", "spain", "italy", "russia", "turkey", "egypt", "uae", "dubai",
    "kuwait", "qatar", "oman", "bahrain", "jordan", "pakistan", "nigeria",
)


def _app_token_matches(k: str, hay_raw: str, hay_al: str) -> bool:
    if not k:
        return False
    if len(k) <= 4:
        return bool(re.search(rf"(?<![a-z0-9ก-๙]){re.escape(k)}(?![a-z0-9ก-๙])", hay_raw))
    return k in hay_al


def _pick_best_app_store_match(results: List[Dict[str, Any]], brand_cfg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Select the highest-reviewed Thai App Store app strictly matching the brand identity."""
    if not results or brand_cfg.get("no_app"):
        return None
    ignored = {_norm_alnum(g) for g in _APP_TOKEN_IGNORE}
    explicit_app_q = str(brand_cfg.get("app_query") or "").strip()
    app_q_norm = _norm_alnum(explicit_app_q)
    ex_kws = [str(x).strip().lower() for x in (brand_cfg.get("exclude_keywords") or []) if str(x).strip()]
    ex_kws_al = [_norm_alnum(x) for x in ex_kws if _norm_alnum(x)]

    app_req_tokens: List[str] = []
    match_keys: List[str] = []
    if explicit_app_q:
        clean_aq = re.sub(r"\([^)]*\)", "", explicit_app_q).strip()
        for part in clean_aq.split():
            k = _norm_alnum(part)
            if len(k) >= 2 and k not in ignored and k not in app_req_tokens:
                app_req_tokens.append(k)
        if len(app_q_norm) >= 3 and app_q_norm not in ignored:
            match_keys.append(app_q_norm)
        for k in app_req_tokens:
            if k not in match_keys:
                match_keys.append(k)
    else:
        raw_tokens: List[str] = []
        raw_tokens.extend(_brand_tokens_set(brand_cfg))
        if brand_cfg.get("wiki_en"):
            raw_tokens.append(unquote(str(brand_cfg["wiki_en"])).replace("_", " "))
        for tok in raw_tokens:
            clean_tok = re.sub(r"\([^)]*\)", "", str(tok or "")).strip()
            full_k = _norm_alnum(clean_tok)
            if len(full_k) >= 2 and full_k not in ignored and full_k not in match_keys:
                match_keys.append(full_k)
            for part in clean_tok.split():
                k = _norm_alnum(part)
                if len(k) >= 4 and k not in ignored and k not in match_keys:
                    match_keys.append(k)

    if not match_keys:
        return None

    best: Optional[Dict[str, Any]] = None
    best_score: Tuple[int, int] = (-1, -1)
    for item in results:
        if str(item.get("primaryGenreName") or "").lower() == "games":
            continue
        rating = float(item.get("averageUserRating") or 0.0)
        cnt = int(item.get("userRatingCount") or 0)
        if rating <= 0.0 or cnt < 5:
            continue
        track = str(item.get("trackName") or "")
        seller = str(item.get("sellerName") or "")
        track_low = track.lower()
        hay_raw = f"{track} {seller}".lower()
        hay_al = _norm_alnum(hay_raw)

        # Reject foreign country localized store apps (e.g., "Dairy Queen - Saudi Arabia")
        if ("thailand" not in track_low and "ไทย" not in track_low) and any(
            re.search(rf"\b{re.escape(cue)}\b", track_low) for cue in _APP_FOREIGN_COUNTRY_CUES
        ):
            continue

        # Reject competitor / excluded keywords
        if any(ek in hay_raw for ek in ex_kws) or any(ek_al in hay_al for ek_al in ex_kws_al if len(ek_al) >= 3):
            continue

        if explicit_app_q:
            matched = bool(app_q_norm and len(app_q_norm) >= 4 and app_q_norm in hay_al) or (
                bool(app_req_tokens) and all(_app_token_matches(k, hay_raw, hay_al) for k in app_req_tokens)
            )
        else:
            matched = any(_app_token_matches(k, hay_raw, hay_al) for k in match_keys)
        if not matched:
            continue

        direct_app_hit = 1 if (app_q_norm and app_q_norm in _norm_alnum(track)) else 0
        cand_score = (direct_app_hit, cnt)
        if cand_score > best_score:
            best_score = cand_score
            best = {
                "app_name": track,
                "seller": seller,
                "rating": round(rating, 2),
                "rating_count": cnt,
                "icon_url": str(item.get("artworkUrl100") or item.get("artworkUrl60") or ""),
                "store_url": str(item.get("trackViewUrl") or ""),
            }
    return best


async def fetch_app_store_rating(client: httpx.AsyncClient, brand_cfg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Fetch official Apple App Store Thailand consumer rating via public iTunes Search API."""
    if brand_cfg.get("no_app"):
        return None
    term = (
        brand_cfg.get("app_query")
        or brand_cfg.get("suggest_term")
        or brand_cfg.get("short_name")
        or brand_cfg.get("name")
        or ""
    ).strip()
    if not term:
        return None
    url = f"https://itunes.apple.com/search?term={quote(term)}&country=th&entity=software&limit=5"
    for attempt in range(2):
        try:
            r = await client.get(url)
            if r.status_code in (403, 429) and attempt == 0:
                await asyncio.sleep(0.6)
                continue
            r.raise_for_status()
            data = r.json()
            return _pick_best_app_store_match(data.get("results") or [], brand_cfg)
        except Exception:
            if attempt == 0:
                await asyncio.sleep(0.4)
                continue
            return None
    return None


_GLOBAL_EN_IGNORE = {
    "thailand", "thai", "bangkok", "the", "of", "and", "for", "in", "on", "to", "at", "by", "with",
    "group", "company", "inc", "pcl", "ltd", "limited", "corp", "corporation", "app", "tv", "online",
    "cosmetics", "skincare", "chips", "milk", "powder", "loan", "tank", "property", "coffee", "water",
    "card", "credit", "police", "streaming", "broadcasting", "delivery", "public", "service",
    "restaurants", "restaurant", "channel", "princess", "royal", "first", "choice", "department",
    "relations", "national", "hotels", "hotel", "telecommunications", "commission", "center",
    "convention", "mall", "living", "market", "supermarket", "bullion", "paint", "cement", "food",
    "foods", "beer", "tea", "ice", "cream", "bakery", "bread", "jelly", "squid", "airline", "airlines",
    "airways", "hospital", "international", "bank", "financial", "capital", "auto", "motors",
    "insurance", "life", "assurance", "telecom", "electronics", "real", "estate", "asset", "land",
    "house", "houses", "home", "gold", "jewelry", "clinic", "health", "medical", "university",
}

_GLOBAL_FOREIGN_HOMONYMS = (
    "vietnam", "syria", "greece", "greek", "cyprus", "arkansas", "charlotte", "corinth",
    "palais garnier", "opéra", "opera", "princess diana", "thai princess", "miss intercontinental",
    "nfl", "cricket", "nepal", "pineapple express", "dos pueblos", "saudi arabia",
    "rams coaches", "tri star", "fertility tourism", "high school", "maura higgins",
    "yogurt soda", "loveza", "thai chuay thai", "san antonio", "channel 4", "crtc",
)


def _derive_global_en_query(brand_cfg: Dict[str, Any]) -> str:
    if brand_cfg.get("global_query"):
        return str(brand_cfg["global_query"]).strip()
    if brand_cfg.get("wiki_en"):
        raw_wiki = unquote(str(brand_cfg["wiki_en"])).replace("_", " ")
        # Preserve Thailand / Bangkok disambiguation before stripping parenthetical suffixes
        raw_wiki = re.sub(r"\(\s*(Thailand|Bangkok)\s*\)", r" \1", raw_wiki, flags=re.IGNORECASE)
        cleaned = re.sub(r"\([^)]*\)", "", raw_wiki).strip(" ,")
        cleaned = re.sub(r"\s+", " ", cleaned)
        if len(cleaned) >= 3:
            words = cleaned.split()
            if len(words) == 1 and "thailand" not in cleaned.lower():
                return f"{cleaned} Thailand"
            return cleaned
    for field in ("short_name", "suggest_term", "name"):
        val = str(brand_cfg.get(field) or "")
        ascii_parts = re.findall(r"[A-Za-z0-9][A-Za-z0-9.+&-]{1,}", val)
        if ascii_parts:
            phrase = " ".join(ascii_parts[:3]).strip()
            if len(phrase) >= 3:
                return f"{phrase} Thailand" if len(ascii_parts[:3]) == 1 else phrase
    return ""


def _filter_global_en_headlines(
    headlines: List[Dict[str, Any]],
    brand_cfg: Dict[str, Any],
    en_query: str,
) -> List[Dict[str, Any]]:
    """Drop wrong-entity EN homonyms (e.g. U2 rock band, Palais Garnier, foreign ministries)."""
    if not headlines:
        return []
    ex_kws = [str(x).strip().lower() for x in (brand_cfg.get("exclude_keywords") or []) if str(x).strip()]
    q_low = (en_query or "").lower()
    raw_parts = [re.sub(r"^[^A-Za-z0-9]+|[^A-Za-z0-9.+&-]+$", "", p) for p in q_low.split()]
    distinctive = [p for p in raw_parts if len(p) >= 2 and p not in _GLOBAL_EN_IGNORE]
    thailand_scoped = any(geo in q_low for geo in ("thailand", "thai", "bangkok"))

    # Also build exact core multi-word brand phrase if present (excluding trailing geo/category suffixes)
    core_words = [p for p in raw_parts if p and p not in {"thailand", "thai", "bangkok", "tv", "app", "cosmetics", "skincare", "chips", "milk", "powder", "loan", "tank", "property", "coffee", "water", "streaming", "broadcasting", "delivery", "police", "group", "card"}]
    core_phrase = " ".join(core_words) if len(core_words) >= 2 else ""

    kept: List[Dict[str, Any]] = []
    for h in headlines:
        title = str(h.get("title") or "").strip()
        if not title:
            continue
        low = title.lower()
        src_low = str(h.get("source") or "").lower()
        t_al = _norm_alnum(title)
        if _is_self_published(h, brand_cfg):
            continue
        if any(ek in low for ek in ex_kws):
            continue
        has_th_ctx = any(geo in low for geo in ("thailand", "thai", "bangkok"))
        # Always drop hard non-brand foreign homonyms unless Thailand/Thai/Bangkok explicitly co-occurs (except Palais Garnier / IMDb / U2)
        if any(hw in low or hw in src_low for hw in ("palais garnier", "miss intercontinental", "princess diana", "imdb", "you & u2", "u2:")) or (
            any(hw in low for hw in _GLOBAL_FOREIGN_HOMONYMS) and not has_th_ctx
        ):
            continue

        if distinctive:
            # For multi-word entities whose tokens could be common words ("first choice", "the mall", "dos life", "cafe amazon", "line man", "central the 1")
            if core_phrase and len(core_words) >= 2 and all(len(w) <= 6 for w in core_words):
                phrase_hit = (core_phrase in low) or (_norm_alnum(core_phrase) in t_al)
                if not phrase_hit and not has_th_ctx:
                    continue
            tok_hit = False
            for tok in distinctive:
                tok_al = _norm_alnum(tok)
                if len(tok) <= 4 or re.fullmatch(r"[a-z0-9.+&-]{2,4}", tok):
                    if re.search(rf"(?<![a-z0-9.]){re.escape(tok)}(?![a-z0-9.])", low):
                        tok_hit = True
                        break
                elif tok in low or (tok_al and tok_al in t_al):
                    tok_hit = True
                    break
            if not tok_hit:
                continue
            # If the distinctive match is a short/ambiguous single English word on a Thailand-scoped query, require Thailand context OR full core phrase
            if thailand_scoped and len(distinctive) == 1 and len(_norm_alnum(distinctive[0])) <= 7:
                single = _norm_alnum(distinctive[0])
                ambig = {
                    "tops", "promise", "index", "aurora", "eves", "3plus", "31", "ap", "4u2",
                    "bem", "b2", "nt", "mg", "leo", "one", "3", "7", "s26", "ch3", "ch7",
                    "sec", "fda", "tat", "bot", "cib", "nbt", "tmd", "prd",
                }
                if single in ambig and not has_th_ctx and not (core_phrase and (_norm_alnum(core_phrase) in t_al)):
                    continue

        kept.append(h)
    return kept


async def fetch_global_news_en_rss(client: httpx.AsyncClient, brand_cfg: Dict[str, Any], limit: int = 15) -> Dict[str, Any]:
    """Fetch international English-language press mentions via Google News US/EN RSS."""
    en_q = _derive_global_en_query(brand_cfg)
    if not en_q:
        return {"global_total": 0, "query": "", "headlines": []}
    full_q = _apply_exclude_domains(en_q, brand_cfg.get("exclude_domains"))
    url = f"https://news.google.com/rss/search?q={quote(full_q)}&hl=en-US&gl=US&ceid=US:en"
    now = datetime.now(timezone.utc)
    try:
        r = await client.get(url)
        r.raise_for_status()
        total, headlines, _ = _parse_rss_items(r.text, now, limit)
    except Exception:
        return {"global_total": 0, "query": en_q, "headlines": []}
    return {"global_total": total, "query": en_q, "headlines": headlines}


# ---------------------------------------------------------------------------
# Scoring, Overrides, Peer Normalization & Thai Insights
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Multi-Source Brand Association Extraction (News + Web + YT + Wiki + 'vs')
# ---------------------------------------------------------------------------

ASSOC_CATEGORIES = ("attribute", "benefit", "price_value", "experience", "risk_friction", "competitor")

# Industry-scoped concept clusters: (label, category, allowed_industries_or_None, keywords)
ASSOC_CONCEPT_LEXICON: List[Tuple[str, str, Optional[Tuple[str, ...]], Tuple[str, ...]]] = [
    # Automotive ONLY
    ("EV & พลังงานไฟฟ้า", "attribute", ("automotive",), ("รถยนต์ไฟฟ้า", "รถไฟฟ้า", "แบตเตอรี่", r"\bev\b", r"\bbev\b", "ชาร์จ")),
    ("รถยนต์ Hybrid", "attribute", ("automotive",), ("ไฮบริด", r"\bhybrid\b", "e:hev", r"\bphev\b")),
    ("SUV & รถครอบครัว", "attribute", ("automotive",), (r"\bsuv\b", "ครอสโอเวอร์", "เอสยูวี", r"\bmpv\b", "7 ที่นั่ง")),
    ("ศูนย์บริการ & ตัวแทน", "experience", ("automotive",), ("ศูนย์บริการ", "ดีลเลอร์", "โชว์รูม", "ทดลองขับ", "test drive")),
    # Smartphones ONLY
    ("กล้อง & การถ่ายภาพ", "attribute", ("smartphones",), ("กล้อง", "camera", "ถ่ายภาพ", "telephoto", "leica", "zeiss")),
    ("ชิป & ประสิทธิภาพ AI", "attribute", ("smartphones",), (r"\bai\b", "ชิป", "snapdragon", "bionic", "dimensity", "gaming")),
    ("แบตเตอรี่ & ชาร์จไว", "attribute", ("smartphones",), ("แบตเตอรี่", "ชาร์จไว", "mah", "fast charge")),
    ("จอภาพ & ดีไซน์", "attribute", ("smartphones",), ("amoled", "พับได้", r"\bfold\b", "120hz")),
    # Universities ONLY
    ("TCAS & การรับสมัครเรียน", "attribute", ("universities",), ("tcas", "admission", "สอบเข้า", "เปิดรับสมัคร", "รับตรง")),
    ("หลักสูตรนานาชาติ", "attribute", ("universities",), ("นานาชาติ", "อินเตอร์", "international", "แลกเปลี่ยน")),
    ("วิจัย & วิชาการ", "benefit", ("universities",), ("วิจัย", "วิชาการ", "นโยบาย", "ศาสตราจารย์", "research")),
    ("ทุนการศึกษา & โอกาส", "price_value", ("universities",), ("ทุนการศึกษา", "ให้ทุน", "กยศ")),
    ("ชีวิตในรั้วมหาวิทยาลัย", "experience", ("universities",), ("open house", "เปิดบ้าน", "รับปริญญา", "กิจกรรมนิสิต", "นักศึกษา")),
    # Cosmetics ONLY
    ("เมคอัพ & ลิปสติก", "attribute", ("cosmetics",), ("ลิป", "lip", "บลัช", "blush", "แป้ง", "รองพื้น", "มาสคาร่า")),
    ("สกินแคร์ & กันแดด", "attribute", ("cosmetics",), ("กันแดด", "เซรั่ม", "serum", "sunscreen", "บำรุงผิว")),
    ("ติดทน & คุมมัน", "benefit", ("cosmetics",), ("ติดทน", "กันน้ำ", "คุมมัน", "บางเบา", "ปกปิด")),
    # Universal concepts (None = all industries)
    ("นวัตกรรม & เทคโนโลยีใหม่", "benefit", None, ("นวัตกรรม", "เทคโนโลยี", "innovation", "รุ่นใหม่", "อัจฉริยะ", "flagship")),
    ("รางวัล & จัดอันดับโลก", "benefit", None, ("รางวัล", "อันดับ", "award", "rank", "มาตรฐาน", "รับรอง")),
    ("ยอดขาย & การเติบโต", "benefit", None, ("ยอดขาย", "เติบโต", "ส่งมอบ", "ครองตลาด", "market share")),
    ("ราคา & ความคุ้มค่า", "price_value", None, ("ราคา", "คุ้มค่า", "ตารางผ่อน", "ดาวน์", "งบ", "จับต้องได้")),
    ("โปรโมชัน & ส่วนลด", "price_value", None, ("โปรโมชัน", "โปรโมชั่น", "ส่วนลด", "ดอกเบี้ย", "ผ่อน 0%", "motor show", "motor expo")),
    ("รีวิวผู้ใช้จริง", "experience", None, ("รีวิว", "review", "unbox", "swatches")),
    # Specific Risk & Friction clusters (Track B + routine corpus)
    ("ทุจริต & โกงสอบ / คดีความ", "risk_friction", None, ("โกงสอบ", "โกงข้อสอบ", "ทุจริต", "ป.ป.ช", "ฉ้อโกง", "รับทราบข้อหา", "กองปราบ")),
    ("คดีฟ้องร้อง & ข้อพิพาทกฎหมาย", "risk_friction", None, ("ฟ้องร้อง", "ถูกฟ้อง", "ฟ้อง", "ศาลสั่ง", "ศาลปกครอง", "บุกค้น", "ละเมิดลิขสิทธิ์", "ลอกดีไซน์", "ขโมยความลับ", "lawsuit")),
    ("น้ำท่วม & ปัญหาพื้นที่วิทยาเขต", "risk_friction", ("universities",), ("น้ำท่วม", "น้ำขัง", "รถติด", "จราจรติดขัด")),
    ("ต้นทุนพุ่ง & ซัพพลายเชน", "risk_friction", ("automotive", "smartphones", "cosmetics"), ("ขาดแคลน", "หั่นเป้าผลิต", "เลิกขาย", "ปิดโรงงาน", "ขึ้นราคา", "ต้นทุนพุ่ง")),
    ("ดราม่าลดราคา & สงครามราคา", "risk_friction", ("automotive", "smartphones", "cosmetics"), ("ลดราคาแรง", "สงครามราคา", "หั่นราคา", "ดราม่าลดราคา", "ดราม่า ลดราคา")),
    ("ปัญหาศูนย์บริการ & อะไหล่", "risk_friction", ("automotive", "smartphones"), ("รออะไหล่", "ปัญหาอะไหล่", "ดราม่าศูนย์", "ศูนย์บริการช้า", "ซ่อมนาน")),
    ("ดราม่าองค์กร & กระแสสังคม", "risk_friction", None, ("ดราม่า", "ถล่ม", "บอยคอต", "แบน", "ถูกวิจารณ์")),
    ("ข้อร้องเรียน & ปัญหาใช้งาน", "risk_friction", None, ("ร้องเรียน", "defect", "ค้าง", "พัง", "แพ้", "ระคายเคือง", "ปัญหาเยอะ")),
    ("ความปลอดภัย & เรียกคืน", "risk_friction", None, ("เรียกคืน", "recall", "ไฟไหม้", "สารอันตราย", "อย. เตือน")),
]

_SPAM_HEADLINE_WORDS = (
    "หวย", "เลขเด็ด", "ดวงรายวัน", "ยาเสพติด", "ตำรวจจับ", "วิสามัญ", "ฆาตกรรม", "แทงกัน", "ลอตเตอรี่",
)

_NOISE_EXACT = {
    "the", "and", "for", "with", "from", "this", "that", "new", "thailand", "news",
    "pantip", "youtube", "google", "http", "https", "com", "official", "channel",
    "review", "reviews", "2024", "2025", "2026", "2027", "vs",
    # Bare utility / nav / filler tokens
    "ดีไหม", "ดี ไหม", "ปัญหา", "รีวิว", "ราคา", "รุ่น", "คณะ", "สี", "ศูนย์", "มือสอง", "มือ สอง",
    "เช็ค", "วิธี", "ที่อยู่", "แผนที่", "เบอร์โทร", "ติดต่อ", "ใกล้ฉัน", "สาขา", "เปิดกี่โมง",
    "เข้าสู่ระบบ", "login", "website", "เว็บ", "logo", "โลโก้", "ตัวย่อ", "ภาษาอังกฤษ",
    "คืออะไร", "สมัครงาน", "รับสมัครงาน", "careers", "กรุงเทพ",
    "pro", "max", "ultra", "plus", "mini", "fe", "5g", "4g", "group", "collection",
    "brand", "university", "college", "beauty review", "global", "international", "company",
    "microsoft", "microsoft teams", "teams", "wi-fi", "wifi", "ais", "true", "dtac",
    "grab", "grabspark", "expo", "event", "hev", "phev", "ev",
}

_NOISE_SUBSTRINGS = (
    "ที่อยู่", "แผนที่", "เบอร์โทร", "ใกล้ฉัน", "เข้าสู่ระบบ", "รับสมัครงาน", "เปิดกี่โมง",
    "pantip", "wikipedia", "facebook", "instagram", "tiktok", "line ", "youtube",
    "ซีคอน", "เซ็นทรัล", "เดอะมอลล์", "ฟิวเจอร์พาร์ค", "สยาม", "แฟชั่นไอส์แลนด์",
    "พารากอน", "ไอคอนสยาม", "เมกะบางนา", "ปิ่นเกล้า", "บางแค", "ลาดพร้าว",
    "beauty review", "microsoft", "grabspark",
)


def _norm_alnum(s: str) -> str:
    return re.sub(r"[^0-9a-zก-๙]+", "", (s or "").lower())


def _brand_tokens_set(brand_cfg: Dict[str, Any]) -> List[str]:
    tokens: List[str] = []
    for f in ("suggest_term", "short_name", "name", "query"):
        raw = str(brand_cfg.get(f) or "")
        for part in re.split(r"[·()/,]+", raw):
            p = part.strip()
            if len(p) >= 2:
                tokens.append(p)
        for word in raw.split():
            w = word.strip("·()/,")
            if len(w) >= 2:
                tokens.append(w)
    return sorted(set(tokens), key=len, reverse=True)


_NOISE_EXACT.update({
    "ข่าว", "ข่าวล่าสุด", "มีข่าวอะไร", "ข่าววันนี้", "ดราม่า", "วันนี้", "ล่าสุด", "ประสาน",
    "update", "newsclip", "parliament", "breaking", "live", "clip", "video",
    "csi la", "the reporters", "thairath", "matichon", "khaosod", "mgr", "pptv", "workpoint", "new mg",
})


def _strip_brand_tokens(text: str, brand_cfg: Dict[str, Any]) -> str:
    clean = _normalize_thai_spacing(text)
    if not clean:
        return ""
    out = clean
    for tok in _brand_tokens_set(brand_cfg):
        out = re.sub(re.escape(tok), " ", out, flags=re.IGNORECASE)
        if 2 <= len(tok) <= 4 and re.fullmatch(r"[ก-๙]+", tok):
            out = re.sub(r"\s*".join(re.escape(ch) for ch in tok), " ", out)
    out = re.sub(r"\s+", " ", out).strip(" -·|,:/")
    # Strip generic leading/trailing query noise like "ข่าว ..." -> "..."
    out = re.sub(r"^(?:ข่าวล่าสุด|ข่าว|อัปเดต)\s+", "", out, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", out).strip(" -·|,:/")


def _is_noise_association(term: str, brand_cfg: Dict[str, Any]) -> bool:
    t = re.sub(r"\s+", " ", (term or "").strip(" -·|,:/"))
    if not t or len(t) < 2 or t.isdigit():
        return True
    low = t.lower()
    if low in _NOISE_EXACT:
        return True
    if any(sub in low for sub in _NOISE_SUBSTRINGS):
        return True
    # Pure measurement/size like "150มล", "100ml", "50g", "2026"
    if re.fullmatch(r"[\d.,]+\s*(?:มล|กรัม|ml|g|gb|tb|mm|cm|บาท|ปี)?", low):
        return True
    # Punct-stripped self-brand match (catches "M.A.C", "L'Oreal", "4U2", etc.)
    t_al = _norm_alnum(t)
    if not t_al or len(t_al) < 2:
        return True
    for bt in _brand_tokens_set(brand_cfg):
        bt_al = _norm_alnum(bt)
        if bt_al and (t_al == bt_al or (len(bt_al) >= 3 and t_al in bt_al)):
            return True
    return False


_SOCIAL_PLATFORM_SOURCES = {"x", "twitter", "facebook", "instagram", "youtube", "tiktok"}

_SELF_PUB_TOKEN_IGNORE = {
    "มหาวิทยาลัย", "รถยนต์", "มือถือ", "เครื่องสำอาง", "thailand", "ไทย", "กลุ่ม",
    "thai", "news", "ข่าว", "กรุงเทพ", "bangkok", "air", "auto", "smart",
    "group", "store", "bank", "cafe", "coffee", "plus", "shop",
}


def _is_self_published(headline: Dict[str, Any], brand_cfg: Dict[str, Any]) -> bool:
    """Detect owned-media / self-publisher items (e.g. TrueID portal, Grab blog, Chula PR)."""
    title = str(headline.get("title") or "").strip()
    src = str(headline.get("source") or "").strip()
    link = str(headline.get("link") or "").strip().lower()
    src_low = src.lower()
    src_al = _norm_alnum(src)
    title_low = title.lower()

    if src_low in _SOCIAL_PLATFORM_SOURCES:
        if re.fullmatch(r".{1,40}\(\s*@[A-Za-z0-9_.-]+\s*\)", title):
            return True
        if "ttid.co" in title_low or "@trueid" in title_low:
            return True

    for dom in (brand_cfg.get("exclude_domains") or []):
        d = re.sub(r"^https?://", "", str(dom or "").strip().lower()).split("/")[0].lstrip(".")
        if not d:
            continue
        if d in link or d in src_low or d in title_low:
            return True
        stem = _norm_alnum(d.split(".")[0])
        if len(stem) >= 4 and src_al and stem in src_al:
            return True

    if not src_al:
        return False

    ignored = {_norm_alnum(x) for x in _SELF_PUB_TOKEN_IGNORE}
    for tok in _brand_tokens_set(brand_cfg):
        bk = _norm_alnum(tok)
        if len(bk) < 2 or bk in ignored:
            continue
        if re.fullmatch(r"[a-z]{2}", bk):
            if re.search(rf"(?<![a-z0-9ก-๙]){re.escape(bk)}(?![a-z0-9ก-๙])", src_low):
                return True
        elif len(bk) >= 3 and bk in src_al:
            return True
    return False


def _filter_relevant_headlines(
    headlines: List[Dict[str, Any]],
    brand_cfg: Dict[str, Any],
    allow_fallback: bool = True,
    exclude_self_published: bool = True,
) -> List[Dict[str, Any]]:
    """Drop tabloid/spam, excluded keywords, owned-media self-publishers, and off-topic headlines."""
    if not headlines:
        return []
    ex_kws = [str(x).strip().lower() for x in (brand_cfg.get("exclude_keywords") or []) if str(x).strip()]
    brand_keys = [_norm_alnum(tok) for tok in _brand_tokens_set(brand_cfg) if len(_norm_alnum(tok)) >= 2]
    # Generic category words from query must never count as the brand token match
    generic_q = {
        "รถยนต์", "มือถือ", "เครื่องสำอาง", "มหาวิทยาลัย", "กลุ่ม", "thai", "thailand", "ไทย",
        "ประกัน", "ประกันชีวิต", "ประกันภัย", "ธนาคาร", "โรงพยาบาล", "โรงแรม", "สินเชื่อ",
        "บัตรเครดิต", "สกินแคร์", "เครื่องดื่ม", "ขนส่ง", "พัสดุ", "เดลิเวอรี", "ส่งอาหาร",
        "ละคร", "เรตติ้ง", "ทีวี", "ช่อง", "แอป", "ซิม", "กาแฟ", "นมผง", "มันฝรั่ง",
        "สาหร่าย", "บะหมี่", "เบียร์", "น้ำดื่ม", "เยลลี่", "ถังเก็บน้ำ", "กระเบื้อง", "สุขภัณฑ์",
        "วัสดุก่อสร้าง", "เครื่องใช้ไฟฟ้า", "เครื่องกรองน้ำ", "โน้ตบุ๊ก", "กล้อง", "คอนโด", "บ้าน",
        "ช้อปปิ้ง", "ซูเปอร์มาร์เก็ต", "เครื่องประดับ", "กาวซีเมนต์", "โรงหนัง", "รถไฟฟ้า",
        "สุขภาพ", "ดาราศาสตร์", "สีทาบ้าน", "รีสอร์ท", "ร้านอาหาร", "พิซซ่า", "ห้างทอง",
        "มาร์เก็ตเพลส", "ซีรีส์", "เน็ตบ้าน", "โฮม", "แคมป์", "ห้าง", "กรมประชาสัมพันธ์",
        "ครีมอาบน้ำ", "แชมพู", "ยาสีฟัน", "สบู่", "อาหารเสริม", "สายการบิน", "ฟุตบอล",
        "คอนเสิร์ต", "ทองคำ", "ปูน", "ถั่ว", "ขนม", "ขนมปัง", "ปลาหมึก", "ชาเขียว", "เฟอร์นิเจอร์",
    }
    brand_keys = [bk for bk in brand_keys if bk not in {_norm_alnum(g) for g in generic_q}]

    short_latin_keys = [bk for bk in brand_keys if re.fullmatch(r"[a-z]{2,3}", bk)]
    other_brand_keys = [bk for bk in brand_keys if bk not in short_latin_keys]

    kept: List[Dict[str, Any]] = []
    non_self: List[Dict[str, Any]] = []
    for h in headlines:
        title = str(h.get("title") or "")
        low = title.lower()
        link_low = str(h.get("link") or "").lower()
        if any(sp in low for sp in _SPAM_HEADLINE_WORDS):
            continue
        if any(ek in low or ek in link_low for ek in ex_kws):
            continue
        if exclude_self_published and _is_self_published(h, brand_cfg):
            continue
        non_self.append(h)
        if brand_keys:
            t_al = _norm_alnum(title)
            matched_other = any(bk in t_al for bk in other_brand_keys)
            matched_short = any(
                re.search(rf"(?<![a-z0-9ก-๙]){re.escape(bk)}(?![a-z0-9ก-๙])", low)
                for bk in short_latin_keys
            )
            if not (matched_other or matched_short):
                continue
        kept.append(h)

    if allow_fallback and len(kept) < max(2, int(len(headlines) * 0.15)):
        return non_self
    return kept


def _classify_assoc_category(term: str, default_cat: str = "attribute") -> str:
    low = (term or "").lower()
    if any(k in low for k in ("ปัญหา", "ดีไหม", "ดราม่า", "พัง", "แพ้", "ร้องเรียน", "recall", "อันตราย")):
        return "risk_friction"
    if any(k in low for k in ("ราคา", "ผ่อน", "โปรโม", "คุ้ม", "ทุน", "งบ", "ส่วนลด", "price", "value")):
        return "price_value"
    if any(k in low for k in ("รีวิว", "review", "unbox", "ลอง", "บริการ", "ศูนย์", "สาขา", "swatches", "open house")):
        return "experience"
    if any(k in low for k in ("ดี", "อันดับ", "รางวัล", "คุณภาพ", "ทน", "นวัตกรรม", "ประหยัด", "ติดทน", "สวย", "ยอดขาย")):
        return "benefit"
    return default_cat


def extract_brand_associations(
    brand_cfg: Dict[str, Any],
    news: Dict[str, Any],
    suggest: Dict[str, Any],
    wiki_summary: Optional[Dict[str, str]] = None,
    override: Optional[Dict[str, Any]] = None,
    industry_slug: Optional[str] = None,
    crisis_news: Optional[Dict[str, Any]] = None,
    pantip: Optional[Dict[str, Any]] = None,
    bing_news: Optional[Dict[str, Any]] = None,
    global_news: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Extract normalized, noise-filtered multi-source Brand Association nodes (incl. 12m crisis memory)."""
    ov = override or {}
    wiki_sum = wiki_summary or {}
    extra_hl = list(ov.get("extra_headlines") or [])
    raw_news_hl = list(news.get("headlines") or [])
    headlines = extra_hl + _filter_relevant_headlines(raw_news_hl, brand_cfg, allow_fallback=False, exclude_self_published=True)

    raw_crisis = list((crisis_news or {}).get("crisis_headlines") or [])
    crisis_headlines = _filter_relevant_headlines(raw_crisis, brand_cfg, allow_fallback=False, exclude_self_published=True) if raw_crisis else []

    bucket: Dict[str, Dict[str, Any]] = {}
    filtered_noise_count = max(0, len(raw_news_hl) - max(0, len(headlines) - len(extra_hl))) + max(0, len(raw_crisis) - len(crisis_headlines))

    def _add(term: str, category: str, source: str, evidence: str = "", weight_bonus: float = 0.0, sentiment: Optional[str] = None):
        nonlocal filtered_noise_count
        t = re.sub(r"\s+", " ", (term or "").strip(" -·|,:/"))
        # Skip noise check ONLY for explicitly formatted "vs <rival>" and analyst overrides
        if source != "analyst" and not (category == "competitor" and t.lower().startswith("vs ")):
            if _is_noise_association(t, brand_cfg):
                filtered_noise_count += 1
                return
        k = t.lower()
        entry = bucket.get(k)
        sent = sentiment or _classify_text_sentiment(f"{t} {evidence}")[0]
        if not entry:
            bucket[k] = {
                "term": t,
                "category": category if category in ASSOC_CATEGORIES else "attribute",
                "sources": [source],
                "count": 1,
                "bonus": float(weight_bonus),
                "sentiment": sent,
                "evidence": (evidence or t)[:140],
            }
        else:
            entry["count"] += 1
            entry["bonus"] = max(entry["bonus"], float(weight_bonus))
            if source not in entry["sources"]:
                entry["sources"].append(source)
            if evidence and (len(entry["evidence"]) < len(evidence) <= 140):
                entry["evidence"] = evidence[:140]
            if sent == "negative" or (sent == "positive" and entry["sentiment"] == "neutral"):
                entry["sentiment"] = sent

    # 1. Analyst / CLI overrides (highest priority)
    for a in (ov.get("extra_associations") or []):
        _add(str(a), _classify_assoc_category(str(a), "benefit"), "analyst", f"Analyst override: {a}", weight_bonus=28.0)
    for c in (ov.get("extra_competitors") or []):
        _add(f"vs {str(c).strip()}", "competitor", "analyst", f"Analyst rival: {c}", weight_bonus=24.0, sentiment="neutral")

    # 2. Headlines concept mining + frequent alphanumeric series/entity tokens
    latin_counts: Dict[str, Dict[str, Any]] = {}
    brand_al = _norm_alnum(" ".join(str(brand_cfg.get(f) or "") for f in ("name", "short_name", "query", "suggest_term")))

    for h in headlines[:30]:
        title = str(h.get("title") or "").strip()
        if not title:
            continue
        low = title.lower()
        for label, cat, allowed_inds, kws in ASSOC_CONCEPT_LEXICON:
            if allowed_inds and industry_slug and industry_slug not in allowed_inds:
                continue
            if any((re.search(kw, low) if kw.startswith(r"\b") else (kw in low)) for kw in kws):
                _add(label, cat, "news", evidence=title, weight_bonus=4.0)

        for m in re.findall(r"\b[A-Za-z][A-Za-z0-9.+-]{2,}(?:\s+[A-Za-z0-9]{1,6})?\b", title):
            tok = m.strip()
            tl = tok.lower()
            t_al = _norm_alnum(tok)
            if tl in _NOISE_EXACT or (t_al and t_al in brand_al) or len(tok) < 3:
                continue
            row = latin_counts.setdefault(tl, {"label": tok, "count": 0, "sample": title})
            row["count"] += 1

    for info in latin_counts.values():
        if info["count"] >= 2:
            _add(info["label"], "attribute", "news", evidence=info["sample"], weight_bonus=min(16.0, info["count"] * 3.5))

    # 3. Google Web Suggest
    for q in (suggest.get("web_top") or [])[:10]:
        concept = _strip_brand_tokens(q, brand_cfg)
        _add(concept, _classify_assoc_category(concept, "attribute"), "web", evidence=q, weight_bonus=6.0)

    # 4. YouTube Suggest
    for q in (suggest.get("youtube_top") or [])[:10]:
        concept = _strip_brand_tokens(q, brand_cfg)
        _add(concept, _classify_assoc_category(concept, "experience"), "youtube", evidence=q, weight_bonus=5.0)

    # 5. Review probes ("<brand> รีวิว")
    for q in (suggest.get("review_top") or [])[:8]:
        concept = _strip_brand_tokens(q, brand_cfg)
        _add(concept, _classify_assoc_category(concept, "experience"), "review", evidence=q, weight_bonus=4.0)

    # 6. Friction / Doubts ("ดีไหม", "ปัญหา") + Controversy ("ข่าว", "ดราม่า")
    for q in (suggest.get("concerns") or [])[:8]:
        concept = _strip_brand_tokens(q, brand_cfg)
        _add(concept, "risk_friction", "concerns", evidence=q, weight_bonus=5.0, sentiment="negative")

    for q in list(suggest.get("drama_top") or [])[:8] + list(suggest.get("news_top") or [])[:8]:
        concept = _strip_brand_tokens(q, brand_cfg)
        # Keep only specific controversy/topic phrases from news/drama probes
        low_c = concept.lower()
        is_risk = any(k in low_c for k in ("ดราม่า", "โกง", "ทุจริต", "ปัญหา", "ร้องเรียน", "คดี", "ฟ้อง", "ลดราคา", "ศูนย์"))
        if is_risk or (concept in (suggest.get("drama_top") or [])):
            _add(concept, "risk_friction", "drama_probe", evidence=q, weight_bonus=12.0, sentiment="negative")

    # 6b. Track B: 12-month Crisis News Memory (time-decayed residual risk)
    for ch in crisis_headlines[:25]:
        title = str(ch.get("title") or "").strip()
        if not title or not _is_genuine_crisis_headline(title):
            continue
        low = title.lower()
        dw = float(ch.get("decay_weight") or 0.5)
        for label, cat, allowed_inds, kws in ASSOC_CONCEPT_LEXICON:
            if cat != "risk_friction":
                continue
            if allowed_inds and industry_slug and industry_slug not in allowed_inds:
                continue
            if any((re.search(kw, low) if kw.startswith(r"\b") else (kw in low)) for kw in kws):
                _add(label, "risk_friction", "crisis_news", evidence=title, weight_bonus=6.0 + min(22.0, dw * 14.0), sentiment="negative")

    # 7. Canonicalized Competitors ("vs")
    seen_rivals = set()
    base_low = str(brand_cfg.get("suggest_term") or brand_cfg.get("short_name") or "").lower()
    for c in (suggest.get("competitors_vs") or [])[:8]:
        clean_r = _clean_rival_name(c, base_low)
        if not clean_r:
            filtered_noise_count += 1
            continue
        rl = clean_r.lower()
        if rl not in seen_rivals:
            seen_rivals.add(rl)
            _add(f"vs {clean_r}", "competitor", "vs", evidence=f"Google Compare: {clean_r}", weight_bonus=8.0, sentiment="neutral")

    # 7b. Pantip Community Discussions ("A vs B" rivals + concept mining)
    pantip_threads = _filter_relevant_headlines(list((pantip or {}).get("threads") or []), brand_cfg, allow_fallback=False)
    for pt in pantip_threads[:20]:
        title = str(pt.get("title") or "").strip()
        if not title:
            continue
        low = title.lower()
        for label, cat, allowed_inds, kws in ASSOC_CONCEPT_LEXICON:
            if allowed_inds and industry_slug and industry_slug not in allowed_inds:
                continue
            if any((re.search(kw, low) if kw.startswith(r"\b") else (kw in low)) for kw in kws):
                _add(label, cat, "pantip", evidence=title, weight_bonus=6.0)
        # Detect "Brand A vs Brand B" comparisons inside Pantip titles
        if " vs " in low:
            parts_vs = re.split(r"\s+vs\s+", title, flags=re.IGNORECASE)
            brand_keys_low = {_norm_alnum(tok) for tok in _brand_tokens_set(brand_cfg) if len(_norm_alnum(tok)) >= 2}
            for seg_idx in range(len(parts_vs) - 1):
                left_seg, right_seg = parts_vs[seg_idx], parts_vs[seg_idx + 1]
                l_al, r_al = _norm_alnum(left_seg), _norm_alnum(right_seg)
                left_is_self = any(bk in l_al for bk in brand_keys_low)
                right_is_self = any(bk in r_al for bk in brand_keys_low)
                rival_raw = right_seg.split("::")[-1].split()[0:2] if left_is_self else (left_seg.split("::")[-1].split()[-2:] if right_is_self else [])
                if rival_raw and not (left_is_self and right_is_self):
                    clean_r = _clean_rival_name(" ".join(rival_raw), base_low)
                    if clean_r and clean_r.lower() not in seen_rivals and not _is_noise_association(clean_r, brand_cfg):
                        seen_rivals.add(clean_r.lower())
                        _add(f"vs {clean_r}", "competitor", "pantip", evidence=title, weight_bonus=8.0, sentiment="neutral")

    # 7c. Bing News TH headlines (concept mining)
    bing_items = _filter_relevant_headlines(list((bing_news or {}).get("headlines") or []), brand_cfg, allow_fallback=False)
    for bh in bing_items[:15]:
        title = str(bh.get("title") or "").strip()
        if not title:
            continue
        low = title.lower()
        for label, cat, allowed_inds, kws in ASSOC_CONCEPT_LEXICON:
            if allowed_inds and industry_slug and industry_slug not in allowed_inds:
                continue
            if any((re.search(kw, low) if kw.startswith(r"\b") else (kw in low)) for kw in kws):
                _add(label, cat, "bing_news", evidence=title, weight_bonus=4.0)

    # 7d. Global English News headlines (top 15 entity-verified international press mentions)
    en_query_str = str((global_news or {}).get("query") or _derive_global_en_query(brand_cfg))
    global_items = _filter_global_en_headlines(list((global_news or {}).get("headlines") or []), brand_cfg, en_query_str)
    for gh in global_items[:15]:
        title = str(gh.get("title") or "").strip()
        if not title:
            continue
        low = title.lower()
        for label, cat, allowed_inds, kws in ASSOC_CONCEPT_LEXICON:
            if allowed_inds and industry_slug and industry_slug not in allowed_inds:
                continue
            if any((re.search(kw, low) if kw.startswith(r"\b") else (kw in low)) for kw in kws):
                _add(label, cat, "global_news", evidence=title, weight_bonus=3.5)

    # 8. Wikipedia Summary identity cue
    wiki_desc = str(wiki_sum.get("description") or "").strip()
    if wiki_desc and len(wiki_desc) >= 4:
        _add(wiki_desc[:70], "attribute", "wiki", evidence=wiki_sum.get("extract") or wiki_desc, weight_bonus=6.0, sentiment="neutral")

    # Score, balance diversity (cap numeric SKU codes <= 3 & category <= 6)
    candidates: List[Dict[str, Any]] = []
    for item in bucket.values():
        raw_w = 34.0 + min(28.0, item["count"] * 7.5) + ((len(item["sources"]) - 1) * 16.0) + item["bonus"]
        weight = _clamp(raw_w, 20.0, 99.0)
        candidates.append({
            "term": item["term"],
            "category": item["category"],
            "sources": item["sources"],
            "source_count": len(item["sources"]),
            "mentions": item["count"],
            "weight": weight,
            "sentiment": item["sentiment"],
            "evidence": item["evidence"],
        })

    candidates.sort(key=lambda x: (-x["weight"], -x["source_count"], -x["mentions"], x["term"]))

    nodes: List[Dict[str, Any]] = []
    cat_counts: Dict[str, int] = {c: 0 for c in ASSOC_CATEGORIES}
    sku_count = 0
    for nd in candidates:
        cat = nd["category"]
        is_sku = bool(re.match(r"^[a-z0-9.\s-]+$", nd["term"].lower()) and re.search(r"\d", nd["term"]))
        if is_sku and sku_count >= 3 and len(candidates) > 6:
            filtered_noise_count += 1
            continue
        if cat_counts.get(cat, 0) >= 6:
            continue
        if is_sku:
            sku_count += 1
        cat_counts[cat] = cat_counts.get(cat, 0) + 1
        nodes.append(nd)
        if len(nodes) >= 20:
            break

    return {
        "nodes": nodes,
        "category_counts": cat_counts,
        "wiki_description": wiki_desc,
        "filtered_noise_count": filtered_noise_count,
    }


def score_brand_corpus(
    brand_cfg: Dict[str, Any],
    news: Dict[str, Any],
    suggest: Dict[str, Any],
    wiki: Dict[str, Any],
    override: Optional[Dict[str, Any]] = None,
    wiki_summary: Optional[Dict[str, str]] = None,
    industry_slug: Optional[str] = None,
    crisis_news: Optional[Dict[str, Any]] = None,
    pantip: Optional[Dict[str, Any]] = None,
    bing_news: Optional[Dict[str, Any]] = None,
    app_store: Optional[Dict[str, Any]] = None,
    global_news: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Build single-brand raw metrics & corpus text analysis before peer normalization."""
    ov = override or {}
    extra_headlines = list(ov.get("extra_headlines") or [])
    extra_assocs = [str(x).strip() for x in (ov.get("extra_associations") or []) if str(x).strip()]
    extra_rivals = [str(x).strip() for x in (ov.get("extra_competitors") or []) if str(x).strip()]

    raw_google_headlines = list(news.get("headlines") or [])
    owned_google = sum(1 for h in raw_google_headlines if _is_self_published(h, brand_cfg))
    kept_google = _filter_relevant_headlines(
        raw_google_headlines, brand_cfg, allow_fallback=False, exclude_self_published=True
    )
    irrelevant_google = max(0, len(raw_google_headlines) - owned_google - len(kept_google))
    headlines = extra_headlines + kept_google
    for h in headlines:
        h.setdefault("engine", "google")
    seen_title_fp = {_norm_alnum(str(h.get("title") or ""))[:28] for h in headlines if _norm_alnum(str(h.get("title") or ""))}

    pantip_threads = _filter_relevant_headlines(
        list((pantip or {}).get("threads") or []), brand_cfg, allow_fallback=False, exclude_self_published=False
    )
    raw_bing = list((bing_news or {}).get("headlines") or [])
    owned_bing = sum(1 for h in raw_bing if _is_self_published(h, brand_cfg))
    bing_headlines = _filter_relevant_headlines(raw_bing, brand_cfg, allow_fallback=False, exclude_self_published=True)
    irrelevant_bing = max(0, len(raw_bing) - owned_bing - len(bing_headlines))
    owned_media_filtered = owned_google + owned_bing
    irrelevant_news_filtered = irrelevant_google + irrelevant_bing
    unique_bing: List[Dict[str, Any]] = []
    for bh in bing_headlines:
        bh.setdefault("engine", "bing")
        fp = _norm_alnum(str(bh.get("title") or ""))[:28]
        if fp and fp not in seen_title_fp:
            seen_title_fp.add(fp)
            unique_bing.append(bh)

    raw_global_hl = list((global_news or {}).get("headlines") or [])
    en_query_str = str((global_news or {}).get("query") or _derive_global_en_query(brand_cfg))
    global_headlines = _filter_global_en_headlines(raw_global_hl, brand_cfg, en_query_str)

    assoc_all = list(dict.fromkeys(
        extra_assocs + list(suggest.get("web_top") or []) + list(suggest.get("youtube_top") or [])
    ))
    competitors_all = list(dict.fromkeys(extra_rivals + list(suggest.get("competitors_vs") or [])))
    concerns_all = list(suggest.get("concerns") or [])

    # Sentiment breakdown across headlines (Google 1.5x, unique Bing 1.2x, Pantip 0.8x, Suggest 0.6x)
    pos_cnt = 0
    neu_cnt = 0
    neg_cnt = 0
    crisis_hits = 0
    weighted_net = 0.0
    weighted_den = 0.0

    for h in headlines[:30]:
        label, net, crisis = _classify_text_sentiment(h.get("title", ""))
        h["sentiment"] = label
        if label == "positive":
            pos_cnt += 1
        elif label == "negative":
            neg_cnt += 1
        else:
            neu_cnt += 1
        if crisis:
            crisis_hits += 1
        weighted_net += max(-3, min(3, net)) * 1.5
        weighted_den += 3.0

    for bh in unique_bing[:15]:
        label, net, crisis = _classify_text_sentiment(bh.get("title", ""))
        bh["sentiment"] = label
        if label == "positive":
            pos_cnt += 1
        elif label == "negative":
            neg_cnt += 1
        else:
            neu_cnt += 1
        if crisis:
            crisis_hits += 1
        weighted_net += max(-3, min(3, net)) * 1.2
        weighted_den += 2.4

    for pt in pantip_threads[:15]:
        label, net, crisis = _classify_text_sentiment(pt.get("title", ""))
        pt["sentiment"] = label
        if label == "positive":
            pos_cnt += 1
        elif label == "negative":
            neg_cnt += 1
        else:
            neu_cnt += 1
        if crisis:
            crisis_hits += 1
        weighted_net += max(-2, min(2, net)) * 0.8
        weighted_den += 1.6

    for txt in assoc_all[:15] + concerns_all[:8]:
        _, net, crisis = _classify_text_sentiment(txt)
        if crisis:
            crisis_hits += 1
        weighted_net += max(-2, min(2, net)) * 0.6
        weighted_den += 1.5

    if weighted_den <= 0:
        sentiment_score = 0.0
    else:
        # Map bounded [-1..+1] into [-100..+100], gently centered above neutral when media coverage is factual/benign
        ratio = weighted_net / weighted_den
        sentiment_score = round(max(-100.0, min(100.0, ratio * 110.0 + 8.0)), 1)

    sentiment_index = _clamp((sentiment_score + 100.0) / 2.0)

    # 12-month Reputation & Crisis Memory (filtered to genuine brand hits, time-decayed)
    raw_crisis_items = [
        h for h in ((crisis_news or {}).get("crisis_headlines") or [])
        if _is_genuine_crisis_headline(str(h.get("title") or ""))
    ]
    filtered_crisis = _filter_relevant_headlines(raw_crisis_items, brand_cfg, allow_fallback=False) if raw_crisis_items else []
    crisis_weighted = round(sum(float(h.get("decay_weight") or 0.5) for h in filtered_crisis), 2)
    crisis_mem = {
        "window_months": 12,
        "count_12m": len(filtered_crisis),
        "weighted_score": crisis_weighted,
        "active_30d": sum(1 for h in filtered_crisis if h.get("window_tier") == "0-30d"),
        "residual_6m": sum(1 for h in filtered_crisis if h.get("window_tier") == "1-6m"),
        "residual_12m": sum(1 for h in filtered_crisis if h.get("window_tier") == "6-12m"),
        "top_headlines": filtered_crisis[:6],
    }

    # Reputation safety: starts at 92, penalized by negative ratio, capped crisis hits & 12m crisis memory
    sent_denom = max(1, len(headlines[:30]) + len(unique_bing[:15]) + len(pantip_threads[:15]))
    neg_ratio = neg_cnt / float(sent_denom)
    crisis_mem_penalty = min(28.0, crisis_weighted * 1.8)
    reputation_safety = _clamp(
        92.0 - (neg_ratio * 42.0) - (min(5, crisis_hits) * 5.0) - crisis_mem_penalty,
        15.0,
        100.0,
    )

    # Attribute keyword hits for marketing dimensions (raw, blended with peer normalization later)
    corpus_text = " ".join(
        [h.get("title", "") for h in headlines[:30]]
        + [h.get("title", "") for h in unique_bing[:10]]
        + [pt.get("title", "") for pt in pantip_threads[:12]]
        + assoc_all
        + concerns_all
    ).lower()
    dim_hits = {
        k: sum(1 for kw in kws if kw in corpus_text)
        for k, kws in DIM_KEYWORDS.items()
    }

    # Recompute earned media counts strictly from filtered non-owned headlines
    press_kept = [
        h for h in kept_google
        if str(h.get("source") or "").strip().lower() not in _SOCIAL_PLATFORM_SOURCES
    ]
    social_kept = [
        h for h in kept_google
        if str(h.get("source") or "").strip().lower() in _SOCIAL_PLATFORM_SOURCES
    ]
    press_sources = {str(h.get("source") or "").strip() for h in press_kept if str(h.get("source") or "").strip()}
    social_sources = {str(h.get("source") or "").strip() for h in social_kept if str(h.get("source") or "").strip()}
    press_diversity = len(press_sources)

    keep_ratio = (len(kept_google) / float(len(raw_google_headlines))) if raw_google_headlines else 1.0
    has_age = any(h.get("age_days") is not None for h in kept_google)
    if has_age:
        press_7d = sum(1 for h in press_kept if h.get("age_days") is not None and h["age_days"] <= 7.5)
        press_30d = sum(1 for h in press_kept if h.get("age_days") is not None and h["age_days"] <= 30.5)
        social_7d = sum(1 for h in social_kept if h.get("age_days") is not None and h["age_days"] <= 7.5)
        social_30d = sum(1 for h in social_kept if h.get("age_days") is not None and h["age_days"] <= 30.5)

        raw_30d = int(news.get("news_30d") or 0)
        if raw_30d > len(raw_google_headlines) and len(press_kept) > 0:
            press_ratio = len(press_kept) / float(max(1, len(raw_google_headlines)))
            press_30d = max(press_30d, int(round(raw_30d * press_ratio)))

        social_30d_eff = min(8.0, social_30d * 0.25)
        social_7d_eff = min(4.0, social_7d * 0.25)
        effective_news_30d = float(press_30d) + social_30d_eff + len(extra_headlines)
        if press_diversity <= 2 and effective_news_30d > 10.0:
            effective_news_30d = min(effective_news_30d, 10.0 + (effective_news_30d - 10.0) * 0.25)
        effective_news_7d = float(press_7d) + social_7d_eff

        news_30d = int(round(effective_news_30d))
        news_7d = int(round(effective_news_7d))
        media_diversity = press_diversity + (1 if extra_headlines else 0)
        effective_diversity = media_diversity + min(2, len(social_sources)) * 0.4
    else:
        news_30d = int(round(int(news.get("news_30d") or 0) * keep_ratio)) + len(extra_headlines)
        news_7d = int(round(int(news.get("news_7d") or 0) * keep_ratio))
        media_diversity = int(round(int(news.get("media_diversity") or 0) * keep_ratio)) + (1 if extra_headlines else 0)
        effective_news_30d = (
            min(float(news_30d), 10.0 + (news_30d - 10) * 0.25)
            if (media_diversity <= 2 and news_30d > 10)
            else float(news_30d)
        )
        effective_news_7d = float(news_7d)
        effective_diversity = float(media_diversity)

    news_total = int(round(int(news.get("news_total") or 0) * keep_ratio)) + len(extra_headlines)
    wiki_views_30d = int(wiki.get("wiki_views_30d") or 0)
    wiki_mom_pct = float(wiki.get("wiki_momentum_pct") or 0.0)

    # Balanced buzz_raw so Thai SME / cosmetics brands without Wikipedia are never zeroed out
    suggest_richness = len(assoc_all) + len(competitors_all) * 0.8
    wiki_contrib = math.log10(wiki_views_30d + 1) * 4.5 if wiki_views_30d > 0 else 0.0
    pantip_contrib = min(len(pantip_threads), 20) * 1.4
    bing_contrib = min(len(bing_headlines), 15) * 1.2
    raw_global_total = int((global_news or {}).get("global_total") or len(raw_global_hl))
    if raw_global_hl:
        global_total_cnt = (
            int(round(raw_global_total * (len(global_headlines) / float(len(raw_global_hl)))))
            if global_headlines
            else 0
        )
    else:
        global_total_cnt = raw_global_total
    global_contrib = min(len(global_headlines), 25) * 0.8
    app_rating_val = float(app_store["rating"]) if (app_store and app_store.get("rating")) else None
    app_rating_cnt = int(app_store.get("rating_count") or 0) if app_store else 0
    app_contrib = min(8.0, math.log10(app_rating_cnt + 1) * 1.4) if (app_store and app_rating_cnt >= 50) else 0.0

    buzz_raw = (
        effective_news_30d * 2.2
        + min(news_total, 100) * 0.35
        + effective_diversity * 3.0
        + suggest_richness * 1.6
        + wiki_contrib
        + pantip_contrib
        + bing_contrib
        + global_contrib
        + app_contrib
    )

    exp_app_adj = ((app_rating_val - 3.0) / 2.0) * 14.0 if (app_rating_val is not None and app_rating_cnt >= 50) else 0.0
    qt_app_adj = ((app_rating_val - 3.5) / 1.5) * 8.0 if (app_rating_val is not None and app_rating_cnt >= 50) else 0.0

    recency_ratio = (effective_news_7d / float(max(1.0, effective_news_30d))) if effective_news_30d > 0 else 0.0
    wiki_mom_component = 50.0 + max(-35.0, min(40.0, wiki_mom_pct * 0.6))
    momentum_score = _clamp(
        42.0 + min(32.0, recency_ratio * 65.0) + (0.25 * (wiki_mom_component - 50.0)) + min(12.0, effective_news_7d * 1.5)
    )

    brand_assocs = extract_brand_associations(
        brand_cfg,
        news,
        suggest,
        wiki_summary=wiki_summary,
        override=ov,
        industry_slug=industry_slug,
        crisis_news={"crisis_headlines": filtered_crisis} if filtered_crisis else None,
        pantip={"threads": pantip_threads} if pantip_threads else None,
        bing_news={"headlines": bing_headlines} if bing_headlines else None,
        global_news={"query": en_query_str, "headlines": global_headlines} if global_headlines else None,
    )

    active_sources = sum(1 for cond in (
        news_total > 0,
        len(bing_headlines) > 0,
        len(pantip_threads) > 0,
        global_total_cnt > 0,
        bool(app_store),
        len(assoc_all) > 0,
        wiki_views_30d > 0,
        len(filtered_crisis) > 0,
    ) if cond)

    merged_headlines = (extra_headlines + press_kept[:8] + unique_bing[:5] + social_kept[:4])[:14]

    return {
        "key": brand_cfg["key"],
        "name": brand_cfg["name"],
        "short_name": brand_cfg.get("short_name") or brand_cfg["name"],
        "query": brand_cfg.get("query") or brand_cfg["name"],
        "color": brand_cfg.get("color") or "#2563EB",
        "metrics": {
            "news_total": news_total,
            "news_30d": news_30d,
            "news_7d": news_7d,
            "media_diversity": media_diversity,
            "press_diversity": press_diversity,
            "social_posts_discounted": len(social_kept),
            "wiki_views_30d": wiki_views_30d,
            "wiki_momentum_pct": wiki_mom_pct,
            "suggest_count": len(assoc_all),
            "association_count": len(brand_assocs.get("nodes") or []),
            "bing_news_count": len(bing_headlines),
            "pantip_count": len(pantip_threads),
            "global_news_count": global_total_cnt,
            "app_rating": app_rating_val,
            "app_rating_count": app_rating_cnt,
            "owned_media_filtered": owned_media_filtered,
            "irrelevant_news_filtered": irrelevant_news_filtered,
            "active_sources_count": active_sources,
            "buzz_raw": round(buzz_raw, 2),
        },
        "sentiment": {
            "score": sentiment_score,
            "index": sentiment_index,
            "positive": pos_cnt,
            "neutral": neu_cnt,
            "negative": neg_cnt,
            "crisis_hits": crisis_hits,
        },
        "scores": {
            "share_of_buzz": 0.0,
            "buzz_index": 0.0,
            "sentiment_index": sentiment_index,
            "reputation_safety": reputation_safety,
            "momentum_score": momentum_score,
            "image_index": 0.0,
        },
        "dimensions": {
            "innovation": _clamp(48.0 + dim_hits["innovation"] * 6.5),
            "quality_trust": _clamp(44.0 + dim_hits["quality_trust"] * 6.0 + (sentiment_index - 50.0) * 0.35 + qt_app_adj),
            "value_price": _clamp(46.0 + dim_hits["value_price"] * 6.5),
            "buzz_virality": 50.0,
            "experience": _clamp(46.0 + dim_hits["experience"] * 6.0 + (sentiment_index - 50.0) * 0.25 + exp_app_adj),
            "reputation_safety": reputation_safety,
        },
        "quadrant": "Leader",
        "rank": 1,
        "associations": {
            "web": list(dict.fromkeys(extra_assocs + list(suggest.get("web_top") or [])))[:10],
            "youtube": list(suggest.get("youtube_top") or [])[:10],
            "review": list(suggest.get("review_top") or [])[:8],
            "competitors": competitors_all[:8],
            "concerns": concerns_all[:10],
        },
        "brand_associations": brand_assocs,
        "crisis_memory": crisis_mem,
        "extra_sources": {
            "pantip_count": len(pantip_threads),
            "pantip_threads": pantip_threads[:6],
            "bing_count": len(bing_headlines),
            "bing_unique_count": len(unique_bing),
            "global_news_count": global_total_cnt,
            "global_news_query": (global_news or {}).get("query") or "",
            "global_headlines": global_headlines[:5],
            "app_store": app_store,
        },
        "headlines": merged_headlines,
        "wiki_daily": list(wiki.get("wiki_daily") or []),
        "analyst_note": ov.get("analyst_note") or "",
        "_score_adjustments": dict(ov.get("score_adjustments") or {}),
    }


def recompute_industry_summary(brands: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Normalize peer Share-of-Buzz, Image Index, Quadrants, Ranks, and Thai Executive Summary."""
    if not brands:
        return [], {
            "brand_count": 0,
            "leader": None,
            "top_buzz": None,
            "top_sentiment": None,
            "top_momentum": None,
            "peer_avg_image_index": 0.0,
            "insights": [],
        }

    buzz_raws = [float((b.get("metrics") or {}).get("buzz_raw") or 0.0) for b in brands]
    total_buzz = sum(buzz_raws)
    max_buzz = max(buzz_raws) if buzz_raws else 1.0
    min_buzz = min(buzz_raws) if buzz_raws else 0.0

    for b in brands:
        m = b.setdefault("metrics", {})
        sc = b.setdefault("scores", {})
        dims = b.setdefault("dimensions", {})
        sent = b.setdefault("sentiment", {})
        adj = b.get("_score_adjustments") or {}

        br = float(m.get("buzz_raw") or 0.0)
        sob = (br / total_buzz * 100.0) if total_buzz > 0 else (100.0 / len(brands))
        # Relative peer buzz index in 38..96 so leader stands out without making tail 0
        if max_buzz > min_buzz:
            rel = (br - min_buzz) / (max_buzz - min_buzz)
        else:
            rel = 0.5
        buzz_index = _clamp(42.0 + rel * 52.0)

        sent_idx = float(sc.get("sentiment_index", sent.get("index", 50.0)))
        safety = float(sc.get("reputation_safety", dims.get("reputation_safety", 80.0)))
        mom = float(sc.get("momentum_score", 50.0))

        # Apply optional analyst/CLI overrides
        if "sentiment_index" in adj:
            sent_idx = _clamp(sent_idx + float(adj["sentiment_index"]))
            sent["index"] = sent_idx
            sent["score"] = round((sent_idx * 2.0) - 100.0, 1)
        if "reputation_safety" in adj:
            safety = _clamp(safety + float(adj["reputation_safety"]))

        img_idx = _clamp(0.30 * buzz_index + 0.30 * sent_idx + 0.20 * safety + 0.20 * mom)
        if "image_index" in adj:
            img_idx = _clamp(img_idx + float(adj["image_index"]))

        sc["share_of_buzz"] = round(sob, 1)
        sc["buzz_index"] = buzz_index
        sc["sentiment_index"] = round(sent_idx, 1)
        sc["reputation_safety"] = round(safety, 1)
        sc["momentum_score"] = round(mom, 1)
        sc["image_index"] = img_idx

        dims["buzz_virality"] = buzz_index
        dims["reputation_safety"] = round(safety, 1)
        for d_k, d_adj in (adj.get("dimensions") or {}).items():
            if d_k in dims:
                dims[d_k] = _clamp(float(dims[d_k]) + float(d_adj))

    # Median split for 2x2 Quadrant Map
    sobs = sorted(b["scores"]["share_of_buzz"] for b in brands)
    sents = sorted(b["scores"]["sentiment_index"] for b in brands)
    mid = len(brands) // 2
    med_sob = sobs[mid] if len(brands) % 2 else (sobs[mid - 1] + sobs[mid]) / 2.0
    med_sent = sents[mid] if len(brands) % 2 else (sents[mid - 1] + sents[mid]) / 2.0

    for b in brands:
        high_b = b["scores"]["share_of_buzz"] >= med_sob
        high_s = b["scores"]["sentiment_index"] >= med_sent
        if high_b and high_s:
            b["quadrant"] = "Leader"
        elif (not high_b) and high_s:
            b["quadrant"] = "Niche Favorite"
        elif high_b and (not high_s):
            b["quadrant"] = "Rising Challenger"
        else:
            b["quadrant"] = "Under Pressure"

    brands.sort(key=lambda x: (-x["scores"]["image_index"], -x["scores"]["share_of_buzz"], x["short_name"]))
    for idx, b in enumerate(brands, start=1):
        b["rank"] = idx

    leader = brands[0]
    top_buzz = max(brands, key=lambda x: x["scores"]["share_of_buzz"])
    top_sent = max(brands, key=lambda x: x["scores"]["sentiment_index"])
    top_mom = max(brands, key=lambda x: x["scores"]["momentum_score"])
    avg_img = round(sum(b["scores"]["image_index"] for b in brands) / len(brands), 1)

    insights = [
        f"{leader['short_name']} ครองอันดับ 1 Image Index ({leader['scores']['image_index']:.1f}/100) — ค่าเฉลี่ยกลุ่มอยู่ที่ {avg_img:.1f}",
        f"ด้านการถูกพูดถึง (Share of Buzz): {top_buzz['short_name']} ครองส่วนแบ่งเสียงสูงสุด {top_buzz['scores']['share_of_buzz']:.1f}% จากข่าว {top_buzz['metrics']['news_30d']} ชิ้นใน 30 วัน",
        f"ด้านภาพลักษณ์เชิงบวก (Sentiment): {top_sent['short_name']} ได้คะแนนทัศนคติสูงสุด {top_sent['scores']['sentiment_index']:.1f}/100 และความปลอดภัยชื่อเสียง {top_sent['scores']['reputation_safety']:.1f}",
        f"โมเมนตัมมาแรง: {top_mom['short_name']} มีคะแนนแรงส่งล่าสุด {top_mom['scores']['momentum_score']:.1f}/100",
    ]
    rivals_sample = [r for b in brands for r in (b.get("associations") or {}).get("competitors", [])[:1]]
    if rivals_sample:
        insights.append(f"คำเปรียบเทียบที่คนค้นหาคู่กันบ่อย ('vs'): {', '.join(list(dict.fromkeys(rivals_sample))[:5])}")

    # POP (shared themes across >= 2 brands) & POD (distinctive per brand)
    term_map: Dict[str, Dict[str, Any]] = {}
    for b in brands:
        nodes = (b.get("brand_associations") or {}).get("nodes") or []
        seen_in_brand = set()
        for nd in nodes:
            tk = str(nd.get("term") or "").strip().lower()
            if not tk or tk in seen_in_brand:
                continue
            seen_in_brand.add(tk)
            row = term_map.setdefault(tk, {
                "term": nd.get("term"),
                "category": nd.get("category", "attribute"),
                "brand_keys": [],
                "brand_names": [],
                "weights": [],
            })
            row["brand_keys"].append(b["key"])
            row["brand_names"].append(b.get("short_name") or b["name"])
            row["weights"].append(float(nd.get("weight") or 50.0))

    shared_themes = [
        {
            "term": row["term"],
            "category": row["category"],
            "brand_keys": row["brand_keys"],
            "brand_names": row["brand_names"],
            "brand_count": len(row["brand_keys"]),
            "avg_weight": round(sum(row["weights"]) / len(row["weights"]), 1),
        }
        for row in term_map.values()
        if len(row["brand_keys"]) >= 2
    ]
    shared_themes.sort(key=lambda x: (-x["brand_count"], -x["avg_weight"], x["term"]))
    shared_keys = {t["term"].lower() for t in shared_themes[:10]}

    unique_by_brand: Dict[str, List[Dict[str, Any]]] = {}
    for b in brands:
        nodes = (b.get("brand_associations") or {}).get("nodes") or []
        unique = [n for n in nodes if str(n.get("term") or "").lower() not in shared_keys]
        if len(unique) < 2:
            unique = nodes
        unique_by_brand[b["key"]] = [
            {
                "term": n.get("term"),
                "category": n.get("category"),
                "weight": n.get("weight"),
                "sources": n.get("sources") or [],
                "sentiment": n.get("sentiment", "neutral"),
            }
            for n in unique[:4]
        ]

    leader_pods = [x["term"] for x in (unique_by_brand.get(leader["key"]) or [])[:3]]
    if leader_pods:
        insights.append(f"ภาพจำเด่นรอบตัวของ {leader['short_name']} (POD): {', '.join(leader_pods)}")

    top_crisis_brand = max(
        brands,
        key=lambda x: float((x.get("crisis_memory") or {}).get("weighted_score") or 0.0),
    )
    cm_top = top_crisis_brand.get("crisis_memory") or {}
    if float(cm_top.get("weighted_score") or 0.0) >= 3.0:
        insights.append(
            f"เฝ้าระวังภาพลักษณ์ 12 เดือน: {top_crisis_brand['short_name']} มีข่าวเชิงลบสะสม "
            f"{cm_top.get('count_12m', 0)} ข่าว (คะแนนถ่วงเวลา {cm_top.get('weighted_score')}, Safety {top_crisis_brand['scores']['reputation_safety']:.1f})"
        )

    summary = {
        "brand_count": len(brands),
        "leader": {"key": leader["key"], "name": leader["short_name"], "score": leader["scores"]["image_index"]},
        "top_buzz": {"key": top_buzz["key"], "name": top_buzz["short_name"], "share_of_buzz": top_buzz["scores"]["share_of_buzz"]},
        "top_sentiment": {"key": top_sent["key"], "name": top_sent["short_name"], "score": top_sent["scores"]["sentiment_index"]},
        "top_momentum": {"key": top_mom["key"], "name": top_mom["short_name"], "score": top_mom["scores"]["momentum_score"]},
        "peer_avg_image_index": avg_img,
        "median_share_of_buzz": round(med_sob, 1),
        "median_sentiment_index": round(med_sent, 1),
        "association_landscape": {
            "shared_themes": shared_themes[:10],
            "unique_by_brand": unique_by_brand,
        },
        "insights": insights,
    }
    return brands, summary


async def collect_industry_snapshot(
    industry_doc: Dict[str, Any],
    source: str = "manual",
    actor: str = "system",
) -> Dict[str, Any]:
    """Collect real-time secondary signals for all brands in an industry and build a scored snapshot."""
    brands_cfg = list(industry_doc.get("brands") or [])
    overrides = dict(industry_doc.get("brand_overrides") or {})
    sem = asyncio.Semaphore(4)

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(8.0, connect=5.0),
        follow_redirects=True,
        headers={"User-Agent": USER_AGENT},
    ) as client:
        async def _collect_one(b: Dict[str, Any]) -> Dict[str, Any]:
            async with sem:
                q_news = b.get("query") or b["name"]
                q_suggest = b.get("suggest_term") or q_news
                q_pantip = b.get("pantip_query") or b.get("suggest_term") or b.get("short_name") or q_news
                ex_domains = b.get("exclude_domains")
                news_task = fetch_google_news_rss(client, q_news, exclude_domains=ex_domains)
                crisis_task = fetch_crisis_news_rss(client, q_news, exclude_domains=ex_domains)
                suggest_task = fetch_google_suggest(client, q_suggest)
                wiki_task = fetch_wiki_pageviews(client, b.get("wiki_th"), b.get("wiki_en"))
                wiki_sum_task = fetch_wiki_summary(client, b.get("wiki_th"), b.get("wiki_en"))
                pantip_task = fetch_pantip_rss(client, q_pantip)
                bing_task = fetch_bing_news_rss(client, q_news, exclude_domains=ex_domains)
                app_task = fetch_app_store_rating(client, b)
                global_task = fetch_global_news_en_rss(client, b)
                (
                    news, crisis_news, suggest, wiki, wiki_sum,
                    pantip, bing_news, app_store, global_news,
                ) = await asyncio.gather(
                    news_task, crisis_task, suggest_task, wiki_task, wiki_sum_task,
                    pantip_task, bing_task, app_task, global_task,
                )
                return score_brand_corpus(
                    b,
                    news,
                    suggest,
                    wiki,
                    override=overrides.get(b["key"]),
                    wiki_summary=wiki_sum,
                    industry_slug=industry_doc.get("slug"),
                    crisis_news=crisis_news,
                    pantip=pantip,
                    bing_news=bing_news,
                    app_store=app_store,
                    global_news=global_news,
                )

        scored = await asyncio.gather(*[_collect_one(b) for b in brands_cfg])

    ranked, summary = recompute_industry_summary(list(scored))
    # Remove private transient adjustment key before DB persistence
    for b in ranked:
        b.pop("_score_adjustments", None)

    return {
        "id": str(uuid.uuid4()),
        "industry_slug": industry_doc["slug"],
        "industry_name": industry_doc.get("name") or industry_doc["slug"],
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "source": source,
        "actor": actor,
        "brands": ranked,
        "summary": summary,
    }
