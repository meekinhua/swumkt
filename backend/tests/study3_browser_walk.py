"""Browser acceptance walk for the Study 3 survey (WEBAPP_SPEC.md section 8, checks 1, 2, 5, 6
plus the section 2 mobile rules).

Runs on the host against the local stack, with Python Playwright + Chromium:

    python backend/tests/study3_browser_walk.py            # BASE defaults to http://localhost:18090
    STUDY3_PATH=/study3/ python backend/tests/study3_browser_walk.py   # walk the static copy instead

What it does
  * Walks every version (A/B/C) in both languages (zh/en) in preview mode at 360x780 and compares
    every rendered heading, paragraph, stem, option label, scale label and hotel table against
    survey_v0.5.json (check 1 + 2).
  * On every screen: no horizontal scroll at 360 px, every button at least 44 px high.
  * A real respondent path in test mode: a failed save does not advance, a reload in the middle of
    the scenario block resumes at the same hotel with earlier answers kept, browser back does not
    leave a hotel screen (check 5).
  * First load: lists every host and byte requested; must stay on the app's own host and under
    300 KB (check 6).
All sessions it creates are test sessions (is_test) tagged src=qa-walk-*, deleted at the end when
pymongo can reach the database.
"""
import json
import os
import re
import sys
import uuid
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

BASE = os.environ.get("STUDY3_BASE", "http://localhost:18090").rstrip("/")
# respondent URL path; /api/study3/survey is the backend-served copy that works whatever serves the frontend
PATH = os.environ.get("STUDY3_PATH", "/api/study3/survey")
INS = json.loads((Path(__file__).resolve().parent.parent / "data" / "study3" / "survey_v0.5.json").read_text(encoding="utf-8"))
TAG = f"qa-walk-{uuid.uuid4().hex[:6]}"
VIEW = {"width": 360, "height": 780}
FAIL: list = []
NOTES: list = []


def T(o, lang):
    return (o or {}).get(lang) or (o or {}).get("zh") or ""


def clean_label(opt, lang):
    t = T(opt["label"], lang)
    if opt.get("terminate"):
        t = re.sub(r"\s*[（(][^（()）]*[)）]\s*$", "", t)
    return re.sub(r"[：:]\s*_{2,}\s*$", "", t).strip()


def check(cond, msg):
    if not cond:
        FAIL.append(msg)
    return cond


SNAP_JS = """() => {
  const q = (s, r) => Array.from((r || document).querySelectorAll(s));
  const app = document.getElementById('app');
  const btns = q('#app button').filter(b => b.offsetParent !== null);
  return {
    h1: (q('#app h1')[0] || {}).textContent || '',
    infos: q('#app p.info').map(p => p.textContent),
    cards: q('#app .card').map(c => ({
      code: c.getAttribute('data-code'),
      stem: (c.querySelector('.stem') || {}).textContent || '',
      opts: q('button[data-v]', c).map(b => b.textContent),
      lbls: q('.lbls span', c).map(s => s.textContent),
      inputs: q('input', c).length,
    })),
    table: q('#app table.hotel tr').map(tr => [tr.querySelector('th').textContent, tr.querySelector('td').textContent]),
    pct: (q('#app .pct')[0] || {}).textContent || '',
    err: (q('#app .err')[0] || {}).textContent || '',
    nav: q('#app .nav button').map(b => b.textContent),
    scrollW: document.documentElement.scrollWidth,
    minBtn: btns.length ? Math.min(...btns.map(b => b.getBoundingClientRect().height)) : null,
  };
}"""


def snap(page):
    return page.evaluate(SNAP_JS)


def layout(page, s, where):
    check(s["scrollW"] <= VIEW["width"], f"{where}: horizontal scroll, scrollWidth={s['scrollW']}")
    if s["minBtn"] is not None:
        check(s["minBtn"] >= 44, f"{where}: button only {s['minBtn']:.1f}px high")
    return s["minBtn"]


def expected_scale(sc_key, lang):
    sc = INS["scales"][sc_key]
    n = sc["max"] - sc["min"] + 1
    labels = sc.get("labels") or []
    if sc_key == "stars5":
        return ["★"] * n, []
    if len(labels) == n:
        return [f"{l['value']}  {T(l['label'], lang)}" for l in labels], []
    return [str(v) for v in range(sc["min"], sc["max"] + 1)], [f"{l['value']} = {T(l['label'], lang)}" for l in labels]


def compare_items(s, pg, lang, u_order, where):
    title = T(INS["title"], lang)
    check(s["h1"] == title, f"{where}: h1 {s['h1']!r} != {title!r}")
    items = list(pg["items"])
    if pg.get("randomize_items") and u_order:
        m = {i["code"]: i for i in items}
        items = [m[c] for c in u_order]
    exp_infos = [T(l["text"], lang) for l in pg.get("lead_in") or []] + [T(i["stem"], lang) for i in items if i["type"] == "info"]
    check(s["infos"] == exp_infos, f"{where}: paragraphs differ\n   got {s['infos']}\n   exp {exp_infos}")
    q_items = [i for i in items if i["type"] != "info"]
    check([c["code"] for c in s["cards"]] == [i["code"] for i in q_items], f"{where}: item order {[c['code'] for c in s['cards']]}")
    for c, it in zip(s["cards"], q_items):
        check(c["stem"] == T(it["stem"], lang), f"{where} {it['code']}: stem {c['stem']!r} != {T(it['stem'], lang)!r}")
        if it["type"] == "single":
            exp = [clean_label(o, lang) for o in it["options"]]
            check(c["opts"] == exp, f"{where} {it['code']}: options {c['opts']} != {exp}")
        elif it["type"] == "scale":
            eo, el = expected_scale(it["scale"], lang)
            check(c["opts"] == eo, f"{where} {it['code']}: scale buttons {c['opts']} != {eo}")
            check(c["lbls"] == el, f"{where} {it['code']}: scale labels {c['lbls']} != {el}")
        elif it["type"] == "text":
            check(c["inputs"] == 1, f"{where} {it['code']}: text input missing")


def answer_items(page, pg, lang, use_other=False):
    for it in pg["items"]:
        card = page.locator(f'#app .card[data-code="{it["code"]}"]')
        if it["type"] == "single":
            if use_other and it.get("free_text_option_value") is not None:
                card.locator(f'button[data-v="{it["free_text_option_value"]}"]').click()
                inp = card.locator("input")
                check(inp.is_visible(), f"{it['code']}: 'Other' text box did not open")
                inp.fill("测试" if lang == "zh" else "test")
            else:
                v = next(o["value"] for o in it["options"] if not o.get("terminate"))
                card.locator(f'button[data-v="{v}"]').click()
        elif it["type"] == "scale":
            sc = INS["scales"][it["scale"]]
            card.locator(f'button[data-v="{sc["min"] + 1}"]').click()


def click_next(page, expect_change=True):
    before = page.locator("#app .pct").text_content()
    page.locator("#app .nav .btn.primary").click()
    if expect_change:
        page.wait_for_function("b => { const e = document.querySelector('#app .pct'); return !e || e.textContent !== b }", arg=before, timeout=15000)


def walk_preview(browser, version, lang):
    ctx = browser.new_context(viewport=VIEW, is_mobile=True, has_touch=True, locale="zh-CN")
    page = ctx.new_page()
    page.goto(f"{BASE}{PATH}?preview={version}&lang={lang}&src={TAG}")
    page.wait_for_selector("#app .nav")
    where0 = f"[{version}/{lang}]"
    min_btn = 999
    flow = {p["page_id"]: p for p in INS["flow"]}
    sc = INS["scenario"]
    u_order = None
    for pg in INS["flow"]:
        pid = pg["page_id"]
        if pg.get("kind") == "scenario_block":
            s = snap(page)
            min_btn = min(min_btn, layout(page, s, f"{where0} p4_intro") or 999)
            check(s["infos"] == [T(sc["intro"], lang)], f"{where0} p4_intro: intro text differs")
            click_next(page)
            # preview shows profiles 1..9 in order; check every table against scenario.versions
            vers = {p["profile"]: p["levels"] for p in sc["versions"][version]}
            for pos in range(1, 10):
                s = snap(page)
                w = f"{where0} hotel {pos}"
                min_btn = min(min_btn, layout(page, s, w) or 999)
                check(s["h1"] == f"{T(sc['hotel_label'], lang)} {pos}", f"{w}: heading {s['h1']!r}")
                exp_tab = [[T(a["label"], lang), T(sc["levels"][a["key"]][vers[pos][a["key"]]], lang)] for a in sc["attributes"]]
                check(s["table"] == exp_tab, f"{w}: table differs\n   got {s['table']}\n   exp {exp_tab}")
                check([c["stem"] for c in s["cards"]] == [T(r["stem"], lang) for r in sc["rating_items"]], f"{w}: rating stems differ")
                eo, el = expected_scale("satisfaction7", lang)
                check(s["cards"][0]["opts"] == eo and s["cards"][0]["lbls"] == el, f"{w}: satisfaction scale differs")
                check(s["cards"][1]["opts"] == ["★"] * 5, f"{w}: star row differs")
                check(len(s["nav"]) == 1, f"{w}: back button shown on a hotel screen")
                page.locator('#app .card[data-code="ra"] button[data-v="5"]').click()
                page.locator('#app .card[data-code="rb"] button[data-v="4"]').click()
                click_next(page)
            s = snap(page)
            min_btn = min(min_btn, layout(page, s, f"{where0} att") or 999)
            att = sc["attention_check"]
            check(s["cards"][0]["stem"] == T(att["stem"], lang), f"{where0} att: stem differs")
            check(s["cards"][0]["opts"] == ["1", "2", "3", "4", "5"] and s["cards"][0]["lbls"] == [], f"{where0} att: not plain 1-5")
            page.locator('#app .card[data-code="ATT"] button[data-v="2"]').click()
            click_next(page)
            s = snap(page)
            min_btn = min(min_btn, layout(page, s, f"{where0} mc") or 999)
            mc = INS["manipulation_check"]
            check(s["infos"] == [T(mc["lead_in"], lang)], f"{where0} mc: lead-in differs")
            exp_codes = [m["code"] for m in mc["versions"][version]]
            check(sorted(c["code"] for c in s["cards"]) == sorted(exp_codes), f"{where0} mc: codes {[c['code'] for c in s['cards']]}")
            by_code = {m["code"]: m for m in mc["versions"][version]}
            eo, el = expected_scale(mc["scale"], lang)
            for c in s["cards"]:
                m = by_code.get(c["code"])
                if m:
                    check(c["stem"] == T(sc["levels"][m["attribute"]][m["level"]], lang), f"{where0} mc {c['code']}: statement differs")
                    check(c["opts"] == eo and c["lbls"] == el, f"{where0} mc {c['code']}: scale differs")
                page.locator(f'#app .card[data-code="{c["code"]}"] button[data-v="4"]').click()
            click_next(page)
            continue
        if pg.get("kind") == "end":
            s = snap(page)
            min_btn = min(min_btn, layout(page, s, f"{where0} end") or 999)
            check(s["infos"] == [T(l["text"], lang) for l in pg["lead_in"]], f"{where0} end: thank-you text differs")
            check(s["pct"] == "100%", f"{where0} end: progress {s['pct']}")
            link = page.locator("#app input.link").input_value()
            check(link == f"{BASE}{PATH}?src={TAG}", f"{where0} end: share link {link!r}")
            break
        s = snap(page)
        w = f"{where0} {pid}"
        min_btn = min(min_btn, layout(page, s, w) or 999)
        if pid == "p8_values":
            u_order = [c["code"] for c in s["cards"]]
        compare_items(s, pg, lang, u_order if pg.get("randomize_items") else None, w)
        want_back = pid in ("p6_kano", "p7_travel", "p8_values", "p9_about")
        check((len(s["nav"]) == 2) == want_back, f"{w}: back button {'missing' if want_back else 'should not be shown'}")
        if pid == "p0_consent":
            # empty submit must highlight the first unanswered item and not advance
            page.locator("#app .nav .btn.primary").click()
            s2 = snap(page)
            check(page.locator("#app .card.missing").count() == 1 and s2["pct"] == s["pct"], f"{w}: empty submit not blocked")
        answer_items(page, pg, lang, use_other=(pid == "p1_screen"))
        click_next(page)
        if pid == "p6_kano":  # back from p7 to p6 keeps the answers, then forward again
            page.locator("#app .nav .btn.ghost").click()
            page.wait_for_selector('#app .card[data-code="K1a"]')
            check(page.locator('#app .card[data-code="K1a"] button.sel').count() == 1, f"{where0}: Kano answers lost after Back")
            click_next(page)
    ctx.close()
    return min_btn


def resume_and_failed_save(browser):
    ctx = browser.new_context(viewport=VIEW, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.goto(f"{BASE}{PATH}?test=1&lang=zh&src={TAG}")
    page.wait_for_selector("#app .nav")
    for pid in ("p0_consent", "p1_screen", "p2_expect", "p3_importance"):
        answer_items(page, next(p for p in INS["flow"] if p["page_id"] == pid), "zh")
        click_next(page)
    click_next(page)  # intro
    for _ in range(3):
        page.locator('#app .card[data-code="ra"] button[data-v="6"]').click()
        page.locator('#app .card[data-code="rb"] button[data-v="3"]').click()
        click_next(page)
    hotel = T(INS["scenario"]["hotel_label"], "zh")
    check(page.locator("#app h1").text_content() == f"{hotel} 4", "resume: did not reach hotel 4")
    # failed save must not advance
    page.route("**/api/study3/sessions/*/page", lambda r: r.abort())
    page.locator('#app .card[data-code="ra"] button[data-v="2"]').click()
    page.locator('#app .card[data-code="rb"] button[data-v="2"]').click()
    page.locator("#app .nav .btn.primary").click()
    page.wait_for_selector("#app .err", timeout=10000)
    s = snap(page)
    check(s["h1"] == f"{hotel} 4" and s["err"] != "", f"failed save advanced or showed no error: {s['h1']!r} {s['err']!r}")
    check(page.locator("#app .nav .btn.primary").is_enabled(), "failed save left the Next button disabled")
    page.unroute("**/api/study3/sessions/*/page")
    # reload mid-block resumes at the same hotel, earlier answers kept
    sid = page.evaluate("localStorage.getItem('study3_v05_sid_test')")
    page.reload()
    page.wait_for_selector("#app .nav")
    check(page.locator("#app h1").text_content() == f"{hotel} 4", f"reload resumed at {page.locator('#app h1').text_content()!r}")
    st = page.evaluate("sid => fetch('/api/study3/sessions/' + sid).then(r => r.json())", sid)
    v = st["bundle"]["version"]
    order = [h["profile"] for h in st["bundle"]["hotels"]]
    got = {p: (st["answers"].get(f"{v}{p}a"), st["answers"].get(f"{v}{p}b")) for p in order[:4]}
    check(all(got[p] == (6, 3) for p in order[:3]) and got[order[3]] == (None, None), f"answers after reload: {got}")
    check([f"p4_h{i}" in st["saved_pages"] for i in range(1, 5)] == [True, True, True, False], f"saved pages: {st['saved_pages']}")
    NOTES.append(f"resume run: version {v}, profile_order {order}")
    # browser back must not leave a hotel screen
    page.go_back()
    page.wait_for_timeout(400)
    check(page.locator("#app h1").text_content() == f"{hotel} 4", "browser back left the hotel screen")
    ctx.close()


def first_load_weight(browser, lang="zh"):
    ctx = browser.new_context(viewport=VIEW, is_mobile=True)
    page = ctx.new_page()
    seen = []

    def on_resp(r):
        try:
            size = len(r.body())
        except Exception:
            size = 0
        seen.append((r.request.method, r.url, r.status, size, r.headers.get("content-encoding", "")))

    page.on("response", on_resp)
    page.goto(f"{BASE}{PATH}?test=1&lang={lang}&src={TAG}", wait_until="networkidle")
    page.wait_for_selector("#app .nav")
    page.wait_for_timeout(500)
    sw = page.evaluate("navigator.serviceWorker ? navigator.serviceWorker.getRegistrations().then(r => r.length) : 0")
    ctx.close()
    own = urlparse(BASE).netloc
    total = 0
    print("\n  First load, every request:")
    for m, url, status, size, enc in seen:
        total += size
        u = urlparse(url)
        print(f"    {m:4} {status} {size:>7} B  {u.netloc}{u.path}{'  [' + enc + ']' if enc else ''}")
        check(u.netloc == own or u.scheme == "data", f"third-party request: {url}")
        check(not re.search(r"manifest|service-worker|static/js/main", u.path), f"unexpected bundle/SW request: {u.path}")
    print(f"    total (decoded bodies) {total / 1024:.1f} KB; service workers registered: {sw}")
    check(total < 300 * 1024, f"first load {total} B is over 300 KB")
    check(sw == 0, "a service worker is registered on the survey page")
    return total


def cleanup():
    try:
        from pymongo import MongoClient
        url = os.environ.get("STUDY3_MONGO", "mongodb://localhost:27018")
        db = MongoClient(url, serverSelectionTimeoutMS=3000)[os.environ.get("DB_NAME", "swumkt_dev")]
        n = db.study3_sessions.delete_many({"src": TAG, "is_test": True}).deleted_count
        print(f"  cleanup: removed {n} test sessions tagged {TAG}")
    except Exception as e:  # cleanup is best effort; the sessions are is_test and excluded anyway
        print(f"  cleanup skipped ({e.__class__.__name__}); test sessions tagged {TAG} remain, excluded from stats")


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            weight = first_load_weight(browser)
            mins = {}
            for v in "ABC":
                for lang in ("zh", "en"):
                    mins[(v, lang)] = walk_preview(browser, v, lang)
                    print(f"  walked {v}/{lang}: smallest button {mins[(v, lang)]:.1f}px")
            resume_and_failed_save(browser)
        finally:
            browser.close()
            cleanup()
    for n in NOTES:
        print("  note:", n)
    print(f"\n  first-load weight {weight / 1024:.1f} KB; smallest button anywhere {min(mins.values()):.1f}px")
    if FAIL:
        print(f"\nFAILED ({len(FAIL)}):")
        for f in FAIL:
            print("  -", f)
        sys.exit(1)
    print("\nALL BROWSER CHECKS PASSED")


if __name__ == "__main__":
    main()
