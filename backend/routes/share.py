"""
Share — Social Media Preview (Open Graph / Twitter Card) endpoints
==================================================================
Crawlers (Facebook, LINE, Twitter, WhatsApp, Slack, Telegram, Discord) DO NOT
execute JavaScript. The React SPA's `useDocumentMeta` hook injects OG tags
client-side, so when the URL `/showcase/{token}` or `/learn/{slug}` is shared,
the bot only sees the static defaults from `index.html`.

This router serves a small, OG-rich HTML page at `/api/share/...` that:
  1. Includes per-resource OG / Twitter meta tags (title + CTA + image)
  2. Auto-redirects humans via `<meta http-equiv="refresh">` to the actual
     React route. Crawlers ignore meta-refresh and just keep the OG.

Usage from frontend:
  - "Copy showcase URL"  → copy `<origin>/api/share/showcase/{token}`
  - Article "Share"      → copy `<origin>/api/share/learn/{slug}`
"""

import base64
import binascii
import html as _html
import re
import json
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, Response

from lib.ttl_cache import async_ttl_cache

share_router = APIRouter(prefix="/share", tags=["Share"])

SWUMKT_LOGO_URL = (
    "https://customer-assets.emergentagent.com/job_swu-market/artifacts/"
    "ntstn8tz_SWUMKT%20Logo%20Concept%20-%20Edited.png"
)
SITE_NAME = "SWU · Marketing Research"

# Brand Health tiers — kept in sync with /app/frontend/src/lib/brandHealthVerdict.js
TIERS = [
    {"min": 80, "label": "Champion", "label_th": "ผู้นำตลาด",   "note": "Top of mind · สร้าง defensive moat ได้"},
    {"min": 65, "label": "Strong",   "label_th": "แข็งแกร่ง",   "note": "แบรนด์มี loyalty + identity ชัด"},
    {"min": 50, "label": "Healthy",  "label_th": "สุขภาพดี",     "note": "มี base ดี · ต้องปั้น edge เพิ่ม"},
    {"min": 35, "label": "At Watch", "label_th": "เฝ้าระวัง",    "note": "สัญญาณอ่อนใน 1-2 มิติ ต้องลงมือ"},
    {"min": 0,  "label": "At Risk",  "label_th": "เสี่ยง",        "note": "หลุดจากใจลูกค้าเร็ว · ต้อง reposition"},
]


def _tier_for(score: float) -> Dict[str, Any]:
    v = float(score or 0)
    for t in TIERS:
        if v >= t["min"]:
            return t
    return TIERS[-1]


def _esc(s: Any) -> str:
    if s is None:
        return ""
    return _html.escape(str(s), quote=True)


def _truncate(text: str, n: int = 200) -> str:
    text = (text or "").strip()
    if len(text) <= n:
        return text
    return text[: n - 1].rstrip() + "…"


def _strip_md(text: str) -> str:
    """Strip basic Markdown so excerpt is clean for OG description."""
    t = text or ""
    t = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", t)
    t = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", t)
    t = re.sub(r"^#+\s+", "", t, flags=re.MULTILINE)
    t = re.sub(r"(\*\*|__|[*_~`>])", "", t)
    t = re.sub(r"\s+", " ", t)
    return t.strip()


def _request_origin(request: Request) -> str:
    """Best-effort origin (scheme://host) honoring proxies, normalizing canonical swumkt.org."""
    proto = (
        request.headers.get("x-forwarded-proto")
        or request.headers.get("x-forwarded-protocol")
        or request.url.scheme
        or "https"
    ).split(",")[0].strip()
    host = (
        request.headers.get("x-forwarded-host")
        or request.headers.get("host")
        or request.url.netloc
    ).split(",")[0].strip()
    host_no_port = host.lower().split(":")[0]
    if host_no_port in ("swumkt.org", "www.swumkt.org"):
        return "https://swumkt.org"
    return f"{proto}://{host}"


def _build_og_html(
    *,
    canonical_url: str,
    redirect_url: str,
    title: str,
    description: str,
    image_url: str,
    og_type: str = "article",
    body_eyebrow: str = "",
    body_h1: str = "",
    body_lede: str = "",
    cta_label: str = "Open →",
    json_ld: Optional[dict] = None,
) -> str:
    """Tiny HTML page rich with OG/Twitter tags + meta-refresh for humans.

    `canonical_url` must be the page a reader would bookmark, never this bridge:
    pointing it here tells Google the API URL is the real article and invites it
    to drop the page the site actually links to.
    """
    t = _esc(title)
    d = _esc(description)
    img = _esc(image_url)
    canon = _esc(canonical_url)
    redir = _esc(redirect_url)
    eyebrow = _esc(body_eyebrow)
    h1 = _esc(body_h1 or title)
    lede = _esc(body_lede or description)
    cta = _esc(cta_label)
    redir_js = redirect_url.replace("\\", "\\\\").replace("'", "\\'")
    ld = ""
    if json_ld:
        # </script> inside a JSON string would end the block early.
        blob = json.dumps(json_ld, ensure_ascii=False).replace("</", "<\\/")
        ld = '<script type="application/ld+json">' + blob + "</script>"


    return f"""<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{t}</title>
<meta name="description" content="{d}" />
<link rel="canonical" href="{canon}" />
{ld}

<!-- Open Graph (Facebook · LINE · WhatsApp · Discord · Slack) -->
<meta property="og:type" content="{_esc(og_type)}" />
<meta property="og:site_name" content="{_esc(SITE_NAME)}" />
<meta property="og:title" content="{t}" />
<meta property="og:description" content="{d}" />
<meta property="og:url" content="{canon}" />
<meta property="og:image" content="{img}" />
<meta property="og:image:secure_url" content="{img}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="{t}" />
<meta property="og:locale" content="th_TH" />

<!-- Twitter Card -->
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="{t}" />
<meta name="twitter:description" content="{d}" />
<meta name="twitter:image" content="{img}" />

<!-- Auto-redirect humans (bots ignore this) -->
<meta http-equiv="refresh" content="0; url={redir}" />
<style>
  *,*:before,*:after{{box-sizing:border-box}}
  body{{margin:0;font-family:'IBM Plex Sans Thai','IBM Plex Sans',-apple-system,system-ui,sans-serif;
       background:#F7F4EE;color:#14161A;min-height:100vh;display:flex;
       align-items:center;justify-content:center;padding:32px}}
  .card{{max-width:560px;width:100%;background:#fff;border:1px solid rgba(20,22,26,0.10);
        border-radius:14px;padding:32px;box-shadow:0 12px 40px rgba(0,0,0,.06)}}
  .eyebrow{{font-family:'IBM Plex Mono',monospace;font-size:11px;letter-spacing:.18em;
           text-transform:uppercase;color:#E22B37}}
  .eyebrow::before{{content:"●";margin-right:8px}}
  h1{{font-family:'IBM Plex Serif',Georgia,serif;font-size:30px;line-height:1.18;
      margin:14px 0 12px;letter-spacing:-.01em}}
  p.lede{{margin:0 0 24px;color:#5b5e63;line-height:1.55;font-size:15px}}
  a.cta{{display:inline-flex;align-items:center;gap:8px;background:#14161A;color:#fff;
        text-decoration:none;padding:13px 22px;border-radius:999px;font-weight:600;
        font-size:14px;letter-spacing:.02em}}
  a.cta:hover{{background:#3597E4}}
  .small{{margin-top:18px;color:#8E8E93;font-size:11px;
         font-family:'IBM Plex Mono',monospace;letter-spacing:.12em;text-transform:uppercase}}
</style>
</head>
<body>
<div class="card" data-testid="share-bridge-card">
  <div class="eyebrow">{eyebrow}</div>
  <h1>{h1}</h1>
  <p class="lede">{lede}</p>
  <a class="cta" href="{redir}" data-testid="share-bridge-cta">{cta}</a>
  <div class="small">SWU · Marketing Research</div>
</div>
<script>
  // Replace history so the bridge URL doesn't pollute the back stack.
  try {{ window.location.replace('{redir_js}'); }} catch (e) {{}}
</script>
</body>
</html>"""


def _org_ld(origin: str) -> dict:
    """The department as an entity Google can recognise and attribute work to."""
    return {
        "@type": "CollegeOrUniversity",
        "name": SITE_NAME,
        "alternateName": "สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ",
        "url": origin,
        "logo": SWUMKT_LOGO_URL,
        "parentOrganization": {
            "@type": "CollegeOrUniversity",
            "name": "มหาวิทยาลัยศรีนครินทรวิโรฒ",
            "url": "https://www.swu.ac.th",
        },
    }


_YT_PAT = re.compile(r"(?:v=|youtu\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})|^([A-Za-z0-9_-]{11})$")


def _extract_youtube_id(post: dict) -> Optional[str]:
    """Pull an 11-char YouTube video id from video_url or media[] items."""
    candidates = [post.get("video_url")]
    for m in post.get("media") or []:
        if isinstance(m, dict) and m.get("kind") == "youtube":
            candidates.append(m.get("src"))
    for raw in candidates:
        if not raw:
            continue
        m = _YT_PAT.search(str(raw).strip())
        if m:
            return m.group(1) or m.group(2)
    return None


def _article_ld(post: dict, canonical: str, image: str, origin: str) -> dict:
    """Article markup, with a byline whenever the post carries one.

    The author matters as much as the article: a department earns a reputation
    through names that can be looked up, so the field is emitted whenever the
    data has it rather than being dropped into a generic site credit.
    """
    title_seo = (post.get("seo_title") or post.get("title") or "")[:110]
    desc_seo = _truncate(post.get("seo_description") or post.get("excerpt") or "", 300)
    data = {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": title_seo,
        "description": desc_seo,
        "mainEntityOfPage": {"@type": "WebPage", "@id": canonical},
        "url": canonical,
        "image": [image] if image else [],
        "inLanguage": "th-TH",
        "publisher": _org_ld(origin),
        "isAccessibleForFree": True,
    }
    if post.get("seo_keywords"):
        data["keywords"] = post["seo_keywords"]
    if post.get("same_as"):
        data["about"] = {
            "@type": "Thing",
            "name": "การตลาด" if post.get("slug") == "marketing" else (post.get("title") or ""),
            **({"alternateName": post["title_en"]} if post.get("title_en") else {}),
            "sameAs": list(post["same_as"]),
        }
    if post.get("citations"):
        data["citation"] = list(post["citations"])
    for src, dst in (("published_at", "datePublished"), ("updated_at", "dateModified")):
        if post.get(src):
            data[dst] = str(post[src])
    yt_id = _extract_youtube_id(post)
    if yt_id:
        thumb = f"https://img.youtube.com/vi/{yt_id}/hqdefault.jpg"
        data["video"] = {
            "@type": "VideoObject",
            "name": data["headline"],
            "description": data["description"] or data["headline"],
            "thumbnailUrl": [thumb] + ([image] if image else []),
            "embedUrl": f"https://www.youtube.com/embed/{yt_id}",
            "contentUrl": f"https://www.youtube.com/watch?v={yt_id}",
            **({"uploadDate": str(post.get("published_at") or post.get("created_at"))} if (post.get("published_at") or post.get("created_at")) else {}),
        }
    faculty_authors = post.get("_faculty_authors") or []
    if faculty_authors:
        # A Person with a stable @id and url is what lets a search engine join
        # this article to the lecturer's profile page, their ORCID and their
        # other papers — a bare name joins to nothing.
        data["author"] = [
            {"@type": "Person", "@id": f"{origin}/people/{f['slug']}#person",
             "name": f.get("name_th") or f.get("name_en"),
             "alternateName": f.get("name_en"),
             "url": f"{origin}/people/{f['slug']}"}
            for f in faculty_authors]
    else:
        author = (post.get("author_name") or post.get("author") or "").strip()
        if author:
            data["author"] = {"@type": "Person", "name": author}
    return data


# Profile links worth emitting as `sameAs`: each is another page about the same
# person, which is how a search engine decides they are one entity.
_SAME_AS_KEYS = ("orcid", "scholar", "scopus", "researchgate", "openalex", "linkedin")


def _person_ld(f: dict, origin: str, image: str = "") -> dict:
    canonical = f"{origin}/people/{f['slug']}"
    org = {
        "@type": "CollegeOrUniversity",
        "name": f.get("department_th") or "ภาควิชาการตลาดและการจัดการ",
        "alternateName": f.get("department_en") or "Department of Marketing and Management",
        "parentOrganization": {
            "@type": "CollegeOrUniversity",
            "name": "มหาวิทยาลัยศรีนครินทรวิโรฒ",
            "alternateName": "Srinakharinwirot University",
            "url": "https://www.swu.ac.th",
        },
    }
    alt = [n for n in (f.get("name_en"), f.get("display_name_th"),
                       f.get("display_name_en")) if n]
    areas = [a.get("en") for a in (f.get("research_areas") or []) if a.get("en")] + \
            [a.get("th") for a in (f.get("research_areas") or []) if a.get("th")]
    data = {
        "@type": "Person",
        "@id": canonical + "#person",
        "name": f.get("name_th") or f.get("name_en"),
        "alternateName": alt,
        "honorificPrefix": f.get("title_th") or f.get("title_en"),
        "jobTitle": f.get("rank_en") or f.get("rank_th"),
        "url": canonical,
        "worksFor": org,
        "affiliation": org,
        "knowsAbout": areas,
        "sameAs": [v for k, v in (f.get("links") or {}).items()
                   if k in _SAME_AS_KEYS and v],
    }
    if image:
        data["image"] = image
    # No `email`: the profile page keeps the address out of its HTML so
    # scrapers cannot lift it, and this bridge is the page crawlers read
    # most. Emitting it here would undo that for no ranking benefit.
    return {k: v for k, v in data.items() if v not in (None, "", [], {})}


def _paper_ld(p: dict, origin: str, by_id: dict) -> dict:
    """ScholarlyArticle. Our own lecturers are referenced by @id, so the paper
    and the profile point at the same entity rather than at two strings."""
    ours = {}
    for i in p.get("faculty_ids", []):
        name = (by_id.get(i, {}).get("name_en") or "").strip().lower()
        if name:
            ours[name] = i
    authors = []
    for name in p.get("authors") or []:
        fid = ours.get((name or "").lower())
        if fid:
            authors.append({"@id": f"{origin}/people/{by_id[fid]['slug']}#person"})
        else:
            authors.append({"@type": "Person", "name": name})
    data = {
        "@type": "ScholarlyArticle",
        "headline": (p.get("title") or "")[:240],
        "name": p.get("title"),
        "author": authors,
        "datePublished": str(p["year"]) if p.get("year") else None,
        "url": p.get("url"),
        "isAccessibleForFree": bool(p.get("open_access")),
    }
    if p.get("venue"):
        data["isPartOf"] = {"@type": "Periodical", "name": p["venue"]}
    if p.get("doi"):
        data["identifier"] = {"@type": "PropertyValue", "propertyID": "DOI",
                              "value": p["doi"]}
        data["sameAs"] = f"https://doi.org/{p['doi']}"
    return {k: v for k, v in data.items() if v not in (None, "", [], {})}


# ============ FACTORY ============

def get_share_routes(db, brand_aggregate_helper=None):
    """Factory — wires DB + (optional) BE composite-score helper.

    `brand_aggregate_helper(study, responses, normalized=...)` should return
    the same shape as `_aggregate_responses` from brand_equity.py.
    """

    # ---- sitemap generated from the database ------------------------------
    # The static frontend/public/sitemap.xml only lists category pages, so the
    # published articles and showcases were invisible to crawlers and nothing
    # published later could ever be added without a redeploy.

    STATIC_PATHS = [
        ("/", "weekly", "1.0"),
        ("/showcase", "daily", "0.95"),
        ("/learn", "daily", "0.9"),
        ("/learn/videos", "weekly", "0.9"),
        ("/people", "monthly", "0.9"),
        ("/publications", "weekly", "0.8"),
        ("/announcements", "weekly", "0.75"),
        ("/alumni", "weekly", "0.75"),
        ("/about/swu-marketing", "monthly", "0.8"),
        ("/brand-equity", "monthly", "0.7"),
        ("/brand-monitor", "daily", "0.95"),
        ("/natummai", "weekly", "0.85"),
        ("/pricing", "weekly", "0.9"),
    ]

    def _xml_escape(v: str) -> str:
        return (str(v).replace("&", "&amp;").replace("<", "&lt;")
                .replace(">", "&gt;").replace('"', "&quot;"))

    def _url_entry(loc: str, lastmod=None, changefreq=None, priority=None) -> str:
        out = ["  <url>", "    <loc>%s</loc>" % _xml_escape(loc)]
        if lastmod:
            out.append("    <lastmod>%s</lastmod>" % _xml_escape(str(lastmod)[:10]))
        if changefreq:
            out.append("    <changefreq>%s</changefreq>" % changefreq)
        if priority:
            out.append("    <priority>%s</priority>" % priority)
        out.append("  </url>")
        return "\n".join(out)

    @share_router.get("/sitemap.xml")
    async def sitemap_xml(request: Request):
        origin = _request_origin(request)
        seen_paths = {p for p, _, _ in STATIC_PATHS}
        rows = [_url_entry(origin + p, changefreq=cf, priority=pr)
                for p, cf, pr in STATIC_PATHS]

        posts = await db.cms_posts.find(
            {"status": "published", "deleted_at": {"$exists": False}},
            {"_id": 0, "slug": 1, "updated_at": 1, "published_at": 1},
        ).to_list(2000)
        for p in posts:
            if not p.get("slug"):
                continue
            rel = f"/learn/{p['slug']}"
            if rel in seen_paths:
                continue
            seen_paths.add(rel)
            is_pillar = p["slug"] == "marketing"
            rows.append(_url_entry(
                "%s/learn/%s" % (origin, p["slug"]),
                lastmod=p.get("updated_at") or p.get("published_at"),
                changefreq="weekly" if is_pillar else "monthly",
                priority="0.95" if is_pillar else "0.8"))

        # Published showcases. Public `/conjoint/results/{uuid}` pages are
        # intentionally omitted from the XML sitemap to preserve crawl budget for
        # evergreen marketing articles, `/natummai`, faculty profiles, and
        # Brand Equity showcases.
        showcase_sources = (
            (db.brand_studies,
             {"is_public_showcase": True, "deleted_at": {"$exists": False},
              "share_token": {"$nin": [None, ""]}},
             lambda it: f"/showcase/{it['share_token']}"),
        )
        for coll, query, path_for in showcase_sources:
            try:
                items = await coll.find(
                    query, {"_id": 0, "id": 1, "share_token": 1, "updated_at": 1},
                ).to_list(2000)
            except Exception:
                items = []
            for it in items:
                try:
                    loc = origin + path_for(it)
                except KeyError:
                    continue
                rows.append(_url_entry(loc, lastmod=it.get("updated_at"),
                                       changefreq="monthly", priority="0.7"))

        # Faculty profiles: the pages that make a named lecturer findable.
        for f in await db.faculty.find(
                {"status": "published", "deleted_at": {"$exists": False}},
                {"_id": 0, "slug": 1, "updated_at": 1}).to_list(500):
            if f.get("slug"):
                rows.append(_url_entry(f"{origin}/people/{f['slug']}",
                                       lastmod=f.get("updated_at"),
                                       changefreq="monthly", priority="0.8"))

        # Brand Image Monitor 36 industries: direct industry radar landing URLs
        try:
            bm_inds = await db.brand_monitor_industries.find(
                {"active": {"$ne": False}},
                {"_id": 0, "slug": 1, "last_refreshed_at": 1, "updated_at": 1},
            ).sort("sort_order", 1).to_list(200)
        except Exception:
            bm_inds = []
        for bm in bm_inds:
            sl = (bm.get("slug") or "").strip()
            if not sl:
                continue
            rel = f"/brand-monitor?industry={sl}"
            if rel in seen_paths:
                continue
            seen_paths.add(rel)
            rows.append(_url_entry(
                f"{origin}{rel}",
                lastmod=bm.get("last_refreshed_at") or bm.get("updated_at"),
                changefreq="daily",
                priority="0.8",
            ))

        body = ('<?xml version="1.0" encoding="UTF-8"?>\n'
                '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
                + "\n".join(rows) + "\n</urlset>\n")
        return Response(content=body, media_type="application/xml",
                        headers={"Cache-Control": "public, max-age=3600"})

    @share_router.get("/showcase/{share_token}", response_class=HTMLResponse)
    async def share_showcase(share_token: str, request: Request):
        origin = _request_origin(request)
        return HTMLResponse(await _share_showcase_cached(share_token, origin))

    @async_ttl_cache(ttl_seconds=120)
    async def _share_showcase_cached(share_token: str, origin: str) -> str:
        study = await db.brand_studies.find_one(
            {"share_token": share_token, "deleted_at": {"$exists": False}},
            {"_id": 0},
        )
        if not study:
            raise HTTPException(404, "Showcase not found")
        if not study.get("is_public_showcase"):
            raise HTTPException(403, "Not published as public showcase")

        brand = study.get("brand") or {}
        name = brand.get("name") or "Brand"
        category = brand.get("category") or ""
        logo_url = brand.get("logo_url")
        # FB/LINE reject base64 data URIs — only http(s) URL works.
        og_image = logo_url if (logo_url and logo_url.startswith("http")) else SWUMKT_LOGO_URL

        # Compute scores when possible
        scores = None
        try:
            response_count = await db.brand_responses.count_documents({"study_id": study["id"]})
            if response_count >= 10 and brand_aggregate_helper:
                responses = await db.brand_responses.find(
                    {"study_id": study["id"]}, {"_id": 0}
                ).to_list(5000)
                ai_cache = study.get("ai_cache") or {}
                agg = brand_aggregate_helper(
                    study, responses,
                    normalized=ai_cache.get("normalized_by_question") or {},
                )
                scores = (agg or {}).get("composite") or None
        except Exception:
            scores = None

        canonical = f"{origin}/api/share/showcase/{share_token}"
        redirect_url = f"{origin}/showcase/{share_token}"

        if scores and scores.get("overall") is not None:
            bes = round(float(scores.get("overall") or 0))
            tier = _tier_for(bes)
            title = f"{name} · Brand Health Score {bes}/100 — {tier['label']} ({tier['label_th']})"
            dim_bits = []
            for k, lbl in [
                ("awareness", "Awareness"),
                ("quality", "Quality"),
                ("identity", "Identity"),
                ("loyalty", "Loyalty"),
            ]:
                v = scores.get(k)
                if v is not None:
                    dim_bits.append(f"{lbl} {round(float(v))}")
            description = _truncate(
                f"{tier['note']} · {' · '.join(dim_bits)} — เปิดอ่านงานวิจัย Brand Equity ฉบับเต็ม (Aaker 4 มิติ) บน SWU MKT",
                280,
            )
            eyebrow = f"BRAND HEALTH · {tier['label'].upper()}"
            cta_label = "ดูผลวิจัยฉบับเต็ม →"
        else:
            cat_bit = f" · {category}" if category else ""
            title = f"{name}{cat_bit} · Brand Health Check"
            description = _truncate(
                f"งานวิจัย Brand Equity แบรนด์ {name} จาก SWU MKT — กำลังเก็บข้อมูลผู้บริโภค "
                f"ผ่าน Aaker framework 4 มิติ (Awareness · Quality · Identity · Loyalty). "
                f"ร่วมตอบ หรือดูผลฉบับเปิดได้ที่นี่",
                280,
            )
            eyebrow = "BRAND HEALTH · IN PUBLIC"
            cta_label = "เข้าดู Showcase →"

        return _build_og_html(
            canonical_url=canonical,
            redirect_url=redirect_url,
            title=title,
            description=description,
            image_url=og_image,
            og_type="article",
            body_eyebrow=eyebrow,
            body_h1=title,
            body_lede=description,
            cta_label=cta_label,
        )

    @share_router.get("/learn/{slug}", response_class=HTMLResponse)
    async def share_learn(slug: str, request: Request):
        origin = _request_origin(request)
        return HTMLResponse(await _share_learn_cached(slug, origin))

    @async_ttl_cache(ttl_seconds=300)
    async def _share_learn_cached(slug: str, origin: str) -> str:
        post = await db.cms_posts.find_one(
            {"slug": slug, "status": "published", "deleted_at": {"$exists": False}},
            {"_id": 0},
        )
        if not post:
            raise HTTPException(404, "Article not found")

        raw_title = (post.get("title") or "").strip() or "Knowledge Hub · SWU MKT"
        seo_title = (post.get("seo_title") or "").strip()
        excerpt = (post.get("seo_description") or post.get("excerpt") or "").strip()
        if not excerpt:
            excerpt = _strip_md(post.get("body_md") or "")
        excerpt = _truncate(excerpt, 240)
        if not excerpt:
            excerpt = "อ่านบทความ Marketing Research จาก SWU · เครื่องมืออ่านใจผู้บริโภค ก่อนตลาด"

        category = (post.get("category") or post.get("type") or "ARTICLE").upper()
        eyebrow = f"KNOWLEDGE HUB · {category}"

        # The bookmarkable page, not this bridge.
        canonical = f"{origin}/learn/{slug}"
        redirect_url = canonical

        yt_id = _extract_youtube_id(post)
        cover = post.get("cover_image") or ""
        if cover.startswith("http"):
            og_image = cover
        elif cover.startswith("data:image/"):
            og_image = f"{origin}/api/share/og-image/learn/{slug}"
        elif yt_id:
            og_image = f"https://img.youtube.com/vi/{yt_id}/hqdefault.jpg"
        else:
            og_image = SWUMKT_LOGO_URL

        title_line = seo_title or f"{raw_title} · SWU · Marketing Research"
        description = _truncate(excerpt, 260)

        if post.get("author_faculty_ids"):
            found = {f["id"]: f async for f in db.faculty.find(
                {"id": {"$in": post["author_faculty_ids"]}, "status": "published",
                 "deleted_at": {"$exists": False}},
                {"_id": 0, "id": 1, "slug": 1, "name_th": 1, "name_en": 1})}
            post["_faculty_authors"] = [found[i] for i in post["author_faculty_ids"]
                                        if i in found]

        article_ld = _article_ld(post, canonical, og_image, origin)
        article_node = {k: v for k, v in article_ld.items() if k != "@context"}
        breadcrumb_ld = {
            "@type": "BreadcrumbList",
            "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "หน้าแรก", "item": f"{origin}/"},
                {"@type": "ListItem", "position": 2, "name": "เรียนรู้", "item": f"{origin}/learn"},
                {"@type": "ListItem", "position": 3, "name": raw_title, "item": canonical},
            ],
        }

        return _build_og_html(
            canonical_url=canonical,
            redirect_url=redirect_url,
            title=title_line,
            description=description,
            image_url=og_image,
            og_type="article",
            body_eyebrow=eyebrow,
            body_h1=raw_title,
            body_lede=description,
            cta_label="ดูวิดีโอและบทเรียนเต็ม →" if (post.get("type") == "video" or yt_id) else "อ่านบทความเต็ม →",
            json_ld={"@context": "https://schema.org", "@graph": [article_node, breadcrumb_ld]},
        )

    # ---- faculty ------------------------------------------------------------

    def _faculty_image(f: dict, origin: str) -> str:
        photo = f.get("photo") or ""
        if photo.startswith("http"):
            return photo
        if photo.startswith("/"):
            return origin + photo
        if photo.startswith("data:image/"):
            from lib.inline_media import media_url, inline_image
            found = inline_image(photo)
            return origin + media_url("faculty", f["id"], "photo", found[1]) if found else SWUMKT_LOGO_URL
        return SWUMKT_LOGO_URL

    @share_router.get("/people/{slug}", response_class=HTMLResponse)
    async def share_people(slug: str, request: Request):
        origin = _request_origin(request)
        return HTMLResponse(await _share_people_cached(slug, origin))

    @async_ttl_cache(ttl_seconds=300)
    async def _share_people_cached(slug: str, origin: str) -> str:
        from routes.faculty import display_name
        f = await db.faculty.find_one(
            {"slug": slug, "status": "published", "deleted_at": {"$exists": False}},
            {"_id": 0})
        if not f:
            raise HTTPException(404, "Faculty member not found")
        f["display_name_th"] = display_name(f, "th")
        f["display_name_en"] = display_name(f, "en")

        papers = await db.faculty_papers.find(
            {"faculty_ids": f["id"], "status": "published", "deleted_at": {"$exists": False}},
            {"_id": 0}).sort([("year", -1)]).to_list(200)
        co_ids = list({i for p in papers for i in p.get("faculty_ids", [])})
        by_id = {c["id"]: c async for c in db.faculty.find(
            {"id": {"$in": co_ids}, "status": "published", "deleted_at": {"$exists": False}},
            {"_id": 0, "id": 1, "slug": 1, "name_en": 1, "name_th": 1})}

        canonical = f"{origin}/people/{slug}"
        image = _faculty_image(f, origin)
        # The logo stays as the share card's picture, but a Person's `image`
        # must be the person or nothing.
        person = _person_ld(f, origin, image if image != SWUMKT_LOGO_URL else "")
        graph = [
            {"@type": "ProfilePage", "@id": canonical, "url": canonical,
             "name": f["display_name_th"], "inLanguage": "th-TH",
             "mainEntity": {"@id": person["@id"]},
             "isPartOf": {"@type": "WebSite", "name": SITE_NAME, "url": origin}},
            person,
            {"@type": "BreadcrumbList", "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "หน้าแรก", "item": origin + "/"},
                {"@type": "ListItem", "position": 2, "name": "คณาจารย์", "item": origin + "/people"},
                {"@type": "ListItem", "position": 3, "name": f["display_name_th"], "item": canonical},
            ]},
        ] + [_paper_ld(p, origin, by_id) for p in papers[:40]]

        areas = ", ".join(a.get("th") for a in (f.get("research_areas") or [])[:3] if a.get("th"))
        n = len(papers)
        description = _truncate(
            f"{f['display_name_th']} ({f.get('name_en', '')}) — "
            f"{f.get('rank_th') or ''} {f.get('department_th') or ''} มหาวิทยาลัยศรีนครินทรวิโรฒ"
            + (f" · ความเชี่ยวชาญ: {areas}" if areas else "")
            + (f" · ผลงานตีพิมพ์ {n} เรื่อง" if n else ""), 280)

        return _build_og_html(
            canonical_url=canonical,
            redirect_url=canonical,
            title=f"{f['display_name_th']} · คณาจารย์ การตลาด มศว",
            description=description,
            image_url=image,
            og_type="profile",
            body_eyebrow="FACULTY · SWU MARKETING",
            body_h1=f["display_name_th"],
            body_lede=description,
            cta_label="ดูโปรไฟล์และผลงาน →",
            json_ld={"@context": "https://schema.org", "@graph": graph},
        )

    @share_router.get("/og-image/learn/{slug}")
    async def og_image_learn(slug: str):
        """Stream cover_image bytes when stored as base64 data URI."""
        post = await db.cms_posts.find_one(
            {"slug": slug, "status": "published", "deleted_at": {"$exists": False}},
            {"_id": 0, "cover_image": 1},
        )
        if not post:
            raise HTTPException(404, "Not found")
        cover = post.get("cover_image") or ""
        if cover.startswith("http"):
            return Response(status_code=302, headers={"Location": cover})
        if not cover.startswith("data:image/"):
            raise HTTPException(404, "No cover image")
        try:
            header, b64 = cover.split(",", 1)
            mime = header.split(";")[0].replace("data:", "") or "image/png"
            raw = base64.b64decode(b64, validate=False)
        except (ValueError, binascii.Error):
            raise HTTPException(500, "Invalid image data")
        return Response(content=raw, media_type=mime, headers={
            "Cache-Control": "public, max-age=86400",
        })

    @share_router.get("/showcase-index", response_class=HTMLResponse)
    async def share_showcase_index(request: Request):
        origin = _request_origin(request)
        return HTMLResponse(await _build_showcase_index_og(origin))

    @async_ttl_cache(ttl_seconds=60)
    async def _build_showcase_index_og(origin: str) -> str:
        """OG bridge for the unified public showcase landing (`/showcase`).
        Crawlers see rich preview; humans get meta-refreshed to the React page."""
        from routes.cms import DEFAULT_SEO_PAGES, DEFAULT_SITE_META
        # Aggregate light stats — same filters as /api/showcase/index
        be_count = await db.brand_studies.count_documents(
            {"is_public_showcase": True, "deleted_at": {"$exists": False}}
        )
        cj_count = await db.conjoint_studies.count_documents(
            {"is_public_result": True, "deleted_at": {"$exists": False}}
        )
        bm_rows = await db.brand_monitor_industries.find(
            {"active": {"$ne": False}},
            {"_id": 0, "slug": 1, "name": 1, "brands": 1},
        ).sort("sort_order", 1).to_list(100)
        bm_count = len(bm_rows)
        bm_brands_count = sum(len(r.get("brands") or []) for r in bm_rows)
        # Total BE responses across public studies
        be_ids_cur = db.brand_studies.find(
            {"is_public_showcase": True, "deleted_at": {"$exists": False}},
            {"_id": 0, "id": 1, "brand.name": 1},
        )
        be_rows = await be_ids_cur.to_list(500)
        be_ids = [r["id"] for r in be_rows]
        total_responses = 0
        if be_ids:
            total_responses = await db.brand_responses.count_documents(
                {"study_id": {"$in": be_ids}}
            )
        # Topic names — for the lede
        be_topics = [
            ((r.get("brand") or {}).get("name") or "").strip()
            for r in be_rows
        ]
        cj_cur = db.conjoint_studies.find(
            {"is_public_result": True, "deleted_at": {"$exists": False}},
            {"_id": 0, "brand_name": 1, "title": 1},
        )
        cj_rows = await cj_cur.to_list(500)
        cj_topics = [
            (r.get("brand_name") or r.get("title") or "").strip()
            for r in cj_rows
        ]
        unique_topics = {t.lower() for t in be_topics + cj_topics if t}
        # Featured sample for the lede (up to 4)
        sample = [t for t in (be_topics + cj_topics) if t][:4]
        sample_str = " · ".join(sample) if sample else ""

        stored = await db.cms_site_settings.find_one({"key": "site"}, {"_id": 0}) or {}
        seo_over = (stored.get("seo") or {}).get("showcase") or {}
        defaults = DEFAULT_SEO_PAGES["showcase"]
        site_over = (stored.get("seo") or {}).get("site") or {}
        org_name = (site_over.get("orgName") or DEFAULT_SITE_META["orgName"]).strip()

        canonical = f"{origin}/showcase"
        redirect_url = f"{origin}/showcase"

        default_title = (
            f"วิจัยแบรนด์ & ภาพลักษณ์แบรนด์ไทย · {be_count} Brand Equity · "
            f"{bm_count} หมวด Brand Image Monitor ({bm_brands_count} แบรนด์) | SWU MKT Showcase"
        )
        title = (seo_over.get("title") or default_title).strip()
        lede_parts = [
            "คลังวิจัยแบรนด์ไทยเปิดสาธารณะโดยสาขาการตลาด มศว",
            f"{be_count} Brand Equity · {bm_count} หมวด Brand Image Monitor ({bm_brands_count} แบรนด์ไทย) · {cj_count} Conjoint",
            f"{len(unique_topics)} topics · {total_responses}+ responses",
        ]
        if sample_str:
            lede_parts.append(f"ตัวอย่าง: {sample_str}")
        description = _truncate((seo_over.get("description") or " — ".join(lede_parts)).strip(), 280)
        og_img = (seo_over.get("ogImage") or "").strip() or SWUMKT_LOGO_URL

        json_ld = {
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            "name": title,
            "description": description,
            "url": canonical,
            "inLanguage": "th-TH",
            "about": ["Brand Equity", "Brand Image", "Brand Image Monitor", "Conjoint Analysis"],
            "publisher": {**_org_ld(origin), "name": org_name},
        }

        return _build_og_html(
            canonical_url=canonical,
            redirect_url=redirect_url,
            title=title,
            description=description,
            image_url=og_img,
            og_type="website",
            body_eyebrow=defaults["eyebrow"],
            body_h1="Marketing & brand research, publicly visible.",
            body_lede=description,
            cta_label="เข้าดู Showcase →",
            json_ld=json_ld,
        )

    @share_router.get("/page/{page_key}", response_class=HTMLResponse)
    async def share_page(page_key: str, request: Request):
        if page_key == "natummai":
            page_key = "if_layoff"
        if page_key not in ("home", "learn", "videos", "showcase", "brand_monitor", "if_layoff", "announcements", "alumni", "pricing"):
            raise HTTPException(404, "Unknown share page")
        origin = _request_origin(request)
        return HTMLResponse(await _share_page_cached(page_key, origin))

    @async_ttl_cache(ttl_seconds=120)
    async def _share_page_cached(page_key: str, origin: str) -> str:
        from routes.cms import DEFAULT_SEO_PAGES, DEFAULT_SITE_META
        stored = await db.cms_site_settings.find_one({"key": "site"}, {"_id": 0}) or {}
        seo_over = (stored.get("seo") or {}).get(page_key) or {}
        defaults = DEFAULT_SEO_PAGES[page_key]
        title = (seo_over.get("title") or defaults["title"]).strip()
        desc = _truncate((seo_over.get("description") or defaults["description"]).strip(), 280)
        og_img = (seo_over.get("ogImage") or "").strip() or (
            f"{origin}/images/na-tham-mai/avatar.jpg" if page_key == "pricing" else SWUMKT_LOGO_URL
        )
        path = defaults["path"]
        canonical = f"{origin}{path}"
        site_over = (stored.get("seo") or {}).get("site") or {}
        org_name = (site_over.get("orgName") or DEFAULT_SITE_META["orgName"]).strip()
        if page_key == "pricing":
            json_ld = {
                "@context": "https://schema.org",
                "@graph": [
                    {
                        "@type": "WebApplication",
                        "name": title,
                        "alternateName": "ตั้งราคา · น่าทำไหม (SWUMKT × น่าทำไหม)",
                        "description": desc,
                        "url": canonical,
                        "applicationCategory": "BusinessApplication",
                        "operatingSystem": "All",
                        "isAccessibleForFree": True,
                        "inLanguage": "th-TH",
                        "offers": {
                            "@type": "Offer",
                            "price": "0",
                            "priceCurrency": "THB",
                        },
                        "featureList": [
                            "คำนวณราคาขายและค่าธรรมเนียม TikTok Shop, Shopee, Lazada และขายเองในเพจ",
                            "คำนวณค่า GP เดลิเวอรี GrabFood, LINE MAN, ShopeeFood และ Robinhood พร้อมส่วนลดหน้าร้าน",
                            "คำนวณต้นทุนเข้าห้าง Modern Trade, Discount Store และค้าส่ง 7-Eleven, CJ MORE, Lotus's, Big C, Makro, GO Wholesale, Tops",
                            "เช็กกำไรสุทธิจากราคาขายปัจจุบันและหา ROAS เท่าทุน (Breakeven ROAS)",
                            "คำนวณฝั่งเครื่องผู้ใช้ 100% ไม่เก็บตัวเลขต้นทุนขึ้นเซิร์ฟเวอร์",
                        ],
                        "publisher": {**_org_ld(origin), "name": org_name},
                        "sameAs": ["https://www.youtube.com/@natummai"],
                    },
                    {
                        "@type": "BreadcrumbList",
                        "itemListElement": [
                            {"@type": "ListItem", "position": 1, "name": "หน้าแรก", "item": f"{origin}/"},
                            {"@type": "ListItem", "position": 2, "name": "น่าทำไหม (@natummai)", "item": f"{origin}/natummai"},
                            {"@type": "ListItem", "position": 3, "name": "ตั้งราคาขายออนไลน์", "item": canonical},
                        ],
                    },
                ],
            }
            cta_label = "เปิดเครื่องคิดเลขตั้งราคาฟรี →"
        else:
            ld_type = "WebSite" if page_key == "home" else "CollectionPage"
            json_ld = {
                "@context": "https://schema.org",
                "@type": ld_type,
                "name": title,
                "description": desc,
                "url": canonical,
                "inLanguage": "th-TH",
                "publisher": {**_org_ld(origin), "name": org_name},
            }
            cta_label = "เข้าชมหน้าเว็บ →"
        return _build_og_html(
            canonical_url=canonical,
            redirect_url=canonical,
            title=title,
            description=desc,
            image_url=og_img,
            og_type="website",
            body_eyebrow=defaults["eyebrow"],
            body_h1=title,
            body_lede=desc,
            cta_label=cta_label,
            json_ld=json_ld,
        )

    return share_router
