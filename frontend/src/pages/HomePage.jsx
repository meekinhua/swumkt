import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import {
  useLanding,
  usePinnedAnnouncements,
  useBrandEquityShowcase,
} from '@/hooks/queries';
import {
  Topbar, Footer, Eyebrow, BrandLogo, ScoreRing, gradientForBrand
} from './swumkt/SwumktComponents';
import useDocumentMeta, { CANONICAL_ORIGIN } from '@/hooks/useDocumentMeta';
import { getBrandHealthTier, getWeakestDimension } from '@/lib/brandHealthVerdict';
import { SWU_LOGO_URL } from './brand-equity/be-components';
import SlideMedia from '../components/SlideMedia';
import { useSiteText, useSiteValue } from '@/hooks/useSiteText';
import {
  HOME_FAQ_ITEMS, MARKETING_PILLAR_GROUPS, TRACK_META, extractYoutubeId, inferTrack, youtubeThumbUrl,
} from './learn/marketingMeta';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Hardcoded fallback used when /cms/landing fails or hasn't loaded yet
const FALLBACK_TOOLS = [
  { tag: 'BRAND', t: 'Brand Health Check', s: 'วัด Brand Equity ตามกรอบ Aaker', p: '/brand-equity' },
  { tag: 'RESEARCH', t: 'Conjoint Analysis', s: 'Choice-Based Conjoint + D-Optimal', p: '/market-research/conjoint-analysis' },
  { tag: 'LEARN', t: 'Content Hub', s: 'ฐานความรู้การตลาด', p: '/learn' },
];

// Hardcoded fallback used when /cms/landing fails or hasn't loaded yet
const FALLBACK_HEADLINES = [
  {
    eyebrow: 'Consumer Foresight Lab · SWU MKT',
    heroPre: ['เห็นในสิ่งที่ตลาด', 'ยังมองไม่เห็น'],
    heroAccentIdx: 1,
    lede: 'แพลตฟอร์มวิจัยตลาดของสาขาการตลาด มศว.',
    mantra: ['วิจัย', 'เห็นก่อน', 'ชนะก่อน'],
    mantraAccentIdx: 1,
    image: 'https://images.unsplash.com/photo-1508009603885-50cf7c579365?crop=entropy&cs=srgb&fm=jpg&q=85&w=900',
    imageAlt: 'Bangkok night street',
    imageCaption: '● BANGKOK PULSE · LIVE',
  },
];

// Hero typography wrapper — wraps H1+lede in a clickable region when ctaUrl is set.
// External URLs (http(s)://) open in new tab via <a>; internal paths use react-router <Link>.
// When no ctaUrl, renders a plain <div> (no click affordance, no underline).
const HeroClickable = ({ href, children, testid }) => {
  if (!href) {
    return <div data-testid={testid}>{children}</div>;
  }
  const isExternal = /^https?:\/\//i.test(href);
  const sharedStyle = {
    display: 'block',
    color: 'inherit',
    textDecoration: 'none',
    cursor: 'pointer',
  };
  if (isExternal) {
    return (
      <a href={href}
         target="_blank"
         rel="noopener noreferrer"
         data-testid={testid}
         data-cta-external="true"
         style={sharedStyle}>
        {children}
      </a>
    );
  }
  return (
    <Link to={href}
          data-testid={testid}
          data-cta-internal="true"
          style={sharedStyle}>
      {children}
    </Link>
  );
};

const HomePage = () => {
  const t = useSiteText();
  const v = useSiteValue();
  const faqItems = v('home.faqItems', HOME_FAQ_ITEMS);
  const pillarGroups = v('home.pillarGroups', MARKETING_PILLAR_GROUPS);

  const [headIdx, setHeadIdx] = useState(0);

  // React Query: shared cache across pages, instant on revisit
  const { data: landingData } = useLanding();
  const { data: pinnedItems } = usePinnedAnnouncements();
  const { data: showcaseResp } = useBrandEquityShowcase();
  const landing = landingData || null;
  const pinnedAnnouncements = pinnedItems || [];
  const showcases = showcaseResp?.showcases || [];

  // Articles & video lessons from CMS
  const [articles, setArticles] = useState([]);
  const [videoLessons, setVideoLessons] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await axios.get(`${API}/cms/posts/public?type=article,video&limit=40`);
        if (!alive) return;
        const all = r.data?.items || [];
        setArticles(all.filter((p) => p.type !== 'video'));
        setVideoLessons(all.filter((p) => p.type === 'video'));
      } catch (e) { console.error(e); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, []);

  // Convert a pinned announcement post → hero slide shape so the existing renderer just works
  const announcementSlides = useMemo(() => {
    return (pinnedAnnouncements || []).map((p) => {
      // Prefer admin-defined short hero title (1-2 lines); fallback to truncated post.title
      const customLines = (p.hero_title_lines || [])
        .map(s => (s || '').trim())
        .filter(Boolean);
      const heroPre = customLines.length > 0
        ? customLines
        : [(p.title || '').slice(0, 80)];
      const rawAccent = typeof p.hero_accent_idx === 'number' ? p.hero_accent_idx : 1;
      const heroAccentIdx = Math.min(Math.max(rawAccent, 0), heroPre.length - 1);
      return {
        eyebrow: `📣 ${(p.category || 'ANNOUNCEMENT').toUpperCase()}`,
        heroPre,
        heroAccentIdx,
        lede: p.excerpt || '',
        mantra: ['ประชาสัมพันธ์', 'จาก SWU MKT'],
        mantraAccentIdx: 1,
        image: p.cover_image || '',
        imageAlt: p.title,
        imageCaption: p.category || 'PR',
        media: p.media || [],
        // CTA — admin-defined cta_url takes precedence; fallback ไปหน้ารายละเอียดข่าว /learn/{slug}
        ctaUrl: (p.cta_url && String(p.cta_url).trim()) || (p.slug ? `/learn/${p.slug}` : ''),
        _announcement: { id: p.id, slug: p.slug },
      };
    });
  }, [pinnedAnnouncements]);

  // Combine: pinned announcements first, then static landing slides
  const _STATIC_RAW = (landing?.slides && landing.slides.length > 0) ? landing.slides : FALLBACK_HEADLINES;
  // Normalise cta_url → ctaUrl so the renderer reads one consistent field
  const STATIC_HEADLINES = _STATIC_RAW.map((s) => ({
    ...s,
    ctaUrl: s.ctaUrl || (s.cta_url && String(s.cta_url).trim()) || '',
  }));
  const HEADLINES = announcementSlides.length > 0
    ? [...announcementSlides, ...STATIC_HEADLINES]
    : STATIC_HEADLINES;
  const TOOLS_LIVE = (landing?.tools && landing.tools.length > 0) ? landing.tools : FALLBACK_TOOLS;
  const KH = landing?.knowledge_hub || {
    eyebrow: '● Knowledge Hub', heading: 'อ่านเทรนด์', accent: 'ก่อนคนอื่น',
    lede: '', cta_label: 'อ่านทั้งหมด →', cta_path: '/learn',
  };
  const AB = landing?.about_band || {
    eyebrow: 'About SWU MKT', lede: '',
    cta_label: 'อ่านเรื่องเรา →', cta_path: '/about/swu-marketing',
  };
  const ROTATION_MS = landing?.rotation_ms || 5500;
  const [heroPaused, setHeroPaused] = useState(false);  // SlideMedia signals pause when user watches video / interacts

  // Auto-rotate hero copy — pauses when user is actively viewing media (YouTube playback)
  useEffect(() => {
    if (heroPaused) return undefined;
    const id = setInterval(() => {
      setHeadIdx((i) => (i + 1) % HEADLINES.length);
    }, ROTATION_MS);
    return () => clearInterval(id);
  }, [HEADLINES.length, ROTATION_MS, heroPaused]);

  // Warm the next slide so the transition doesn't flash blank. Only the next
  // one: the images are separate requests now, and preloading all of them on
  // load would compete with the hero for bandwidth.
  const nextHeroImage = HEADLINES[(headIdx + 1) % HEADLINES.length]?.image;
  useEffect(() => {
    if (nextHeroImage) { const i = new Image(); i.src = nextHeroImage; }
  }, [nextHeroImage]);

  const head = HEADLINES[headIdx] || HEADLINES[0];

  const origin = CANONICAL_ORIGIN;
  const url = `${origin}/`;
  const seoTitle = t('seo.home.title', 'SWU MKT · สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ | ศูนย์วิจัยและเครื่องมือการตลาด');
  const seoDesc = t('seo.home.description', 'แพลตฟอร์มวิชาการและเครื่องมือวิจัยตลาดจากสาขาการตลาด คณะบริหารธุรกิจเพื่อสังคม มศว — Brand Health Check, Brand Image Monitor, Conjoint Analysis, ผลงานวิจัยอาจารย์ และคลังความรู้การตลาด');
  const seoImg = t('seo.home.ogImage', SWU_LOGO_URL);
  useDocumentMeta({
    title: seoTitle,
    description: seoDesc,
    image: seoImg,
    url,
    type: 'website',
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebSite',
          name: t('seo.site.siteName', 'สาขาการตลาด มศว · SWU MKT Marketing Research Platform'),
          alternateName: ['SWU MKT', 'สาขาการตลาด มศว'],
          url,
        },
        {
          '@type': 'CollegeOrUniversity',
          name: t('seo.site.orgName', 'สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ'),
          alternateName: t('seo.site.orgNameEn', 'Department of Marketing, Srinakharinwirot University'),
          url: origin,
        },
      ],
    },
  });

  const totalRespondents = showcases.reduce((s, x) => s + (x.response_count || 0), 0);
  const readyCount = showcases.filter(x => x.ready_for_dashboard).length;

  // Apply featured config (mode: auto / random / fixed)
  const applyFeatured = (pool, getId, cfg, autoSorter) => {
    const c = cfg || { mode: 'auto', count: 4, ids: [] };
    const count = c.count || 4;
    if (c.mode === 'fixed' && c.ids?.length) {
      // Preserve admin's order, drop missing items
      return c.ids.map(id => pool.find(x => getId(x) === id)).filter(Boolean).slice(0, count);
    }
    if (c.mode === 'random') {
      // Shuffle pool (or only chosen ids if any) then take N
      const candidates = c.ids?.length
        ? c.ids.map(id => pool.find(x => getId(x) === id)).filter(Boolean)
        : [...pool];
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
      return candidates.slice(0, count);
    }
    // auto
    return [...pool].sort(autoSorter).slice(0, count);
  };

  const sortedBrands = applyFeatured(
    showcases,
    s => s.id,
    landing?.featured_brands,
    (a, b) => (b.response_count || 0) - (a.response_count || 0),
  );
  const featured = sortedBrands[0];
  const sideBrands = sortedBrands.slice(1, 5);

  const pickedArticles = useMemo(() => {
    const baseCfg = landing?.featured_articles || { mode: 'auto', count: 6, ids: [] };
    const cfg = { ...baseCfg, count: Math.max(baseCfg.count || 6, 6) };
    if (cfg.mode !== 'auto') {
      return applyFeatured(articles, a => a.slug, cfg, (a, b) => String(b.published_at || '').localeCompare(String(a.published_at || '')));
    }
    const sorted = [...articles].sort((a, b) => String(b.published_at || '').localeCompare(String(a.published_at || '')));
    const pillar = sorted.find(a => a.slug === 'marketing');
    const practical = sorted.filter(a => a.slug !== 'marketing' && inferTrack(a) === 'practical');
    const academic = sorted.filter(a => a.slug !== 'marketing' && inferTrack(a) !== 'practical');
    const mixed = [];
    if (pillar) mixed.push(pillar);
    const maxLen = Math.max(practical.length, academic.length);
    for (let i = 0; i < maxLen && mixed.length < 6; i++) {
      if (practical[i] && mixed.length < 6) mixed.push(practical[i]);
      if (academic[i] && mixed.length < 6) mixed.push(academic[i]);
    }
    return mixed;
  }, [articles, landing?.featured_articles]);

  const featuredArticles = pickedArticles.slice(0, 6).map(a => ({
    slug: a.slug,
    title: a.title,
    titleEn: a.title_en || '',
    category: a.category || 'Insights',
    track: inferTrack(a),
    readMin: a.read_min || 5,
    description: a.excerpt || '',
  }));

  // Editorial photographs (Knowledge Hub banner)
  const KNOWLEDGE_IMG = 'https://images.unsplash.com/photo-1719726793997-5f520d89f695?crop=entropy&cs=srgb&fm=jpg&q=85&w=1200';

  return (
    <div data-testid="home-page" style={{ background: '#FFFFFF' }}>
      <Topbar active="home" />

      {/* HERO — bento layout with type left, portrait right */}
      <section style={{ background: '#FFFFFF', position: 'relative', overflow: 'hidden' }}>
        {/* Soft dots background */}
        <div className="bg-dots-soft" aria-hidden
             style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}/>
        <div className="swu-container" style={{ padding: '56px 32px 88px', position: 'relative' }}>
          <div className="fade-up fade-up-1" style={{ marginBottom: 24 }}>
            <Eyebrow red dot pulse>
              <span key={`eb-${headIdx}`} className="rotate-in" data-testid="hero-eyebrow">
                {head.eyebrow}
              </span>
            </Eyebrow>
          </div>
          <div className="hero-grid"
               style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 0.9fr)',
                        gap: 56, alignItems: 'stretch' }}>

            {/* Left — typography */}
            <div className="fade-up fade-up-2">
              <h1
                data-testid="home-brand-h1"
                style={{
                  fontFamily: 'IBM Plex Mono, monospace',
                  fontSize: 12.5,
                  fontWeight: 700,
                  letterSpacing: '0.1em',
                  textTransform: 'uppercase',
                  color: 'var(--ink-2)',
                  margin: '0 0 12px',
                }}
              >
                SWU MKT · สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ
              </h1>
              <HeroClickable href={head.ctaUrl} testid="hero-cta-wrap">
                <h2 className="h-display rotator-shell"
                    data-testid="hero-h1"
                    style={{ fontSize: 'clamp(48px, 7vw, 96px)', minHeight: '3.4em' }}>
                  <span key={`h-${headIdx}`} className="rotate-in rotate-stack">
                    {head.heroPre.map((line, i) => (
                      <React.Fragment key={i}>
                        {i === head.heroAccentIdx ? (
                          <span className="italic-accent">{line}</span>
                        ) : (
                          <span>{line}</span>
                        )}
                        {i < head.heroPre.length - 1 && <br/>}
                      </React.Fragment>
                    ))}
                    <span>.</span>
                  </span>
                </h2>
                <p key={`l-${headIdx}`} className="lede rotate-in-slow"
                   data-testid="hero-lede"
                   style={{ marginTop: 32, maxWidth: '46ch', minHeight: '5.2em' }}>
                  {head.lede}
                </p>
                {head.ctaUrl && (
                  <div data-testid="hero-cta-hint"
                       style={{ marginTop: 16, fontFamily: 'IBM Plex Mono, monospace',
                                fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase',
                                color: 'var(--logo-red, #C8102E)', display: 'inline-flex',
                                alignItems: 'center', gap: 6 }}>
                    <span>อ่านต่อ</span>
                    <span aria-hidden>↗</span>
                  </div>
                )}
              </HeroClickable>
              <div style={{ display: 'flex', gap: 12, marginTop: 32, flexWrap: 'wrap' }}>
                <Link to={t('home.heroCtaPrimaryPath', '/showcase')}
                      className="btn-pill btn-pill--blue" data-testid="hero-showcase-btn">
                  {t('home.heroCtaPrimary', 'ดูผลงานทั้งหมด')} <span>→</span>
                </Link>
                <Link to={t('home.heroCtaSecondaryPath', '/register')}
                      className="btn-pill btn-pill--ghost" data-testid="hero-register-btn">
                  {t('home.heroCtaSecondary', 'เริ่มอ่านใจตลาดฟรี')}
                </Link>
              </div>
              {/* Rotation dots */}
              <div data-testid="hero-rotation-dots"
                   style={{ display: 'flex', gap: 8, marginTop: 24, alignItems: 'center' }}>
                {HEADLINES.map((_, i) => (
                  <button key={i}
                          onClick={() => setHeadIdx(i)}
                          aria-label={`Headline ${i + 1}`}
                          data-testid={`hero-dot-${i}`}
                          style={{
                            width: i === headIdx ? 28 : 8, height: 8,
                            borderRadius: 999,
                            border: 'none', cursor: 'pointer',
                            background: i === headIdx ? 'var(--logo-blue)' : 'rgba(26,26,26,0.18)',
                            transition: 'all .3s ease', padding: 0,
                          }}/>
                ))}
                <span className="meta" style={{ marginLeft: 8, fontSize: 10 }}>
                  {String(headIdx + 1).padStart(2, '0')} / {String(HEADLINES.length).padStart(2, '0')}
                </span>
              </div>
            </div>

            {/* Right — Photo + featured brand bento */}
            <div className="fade-up fade-up-3"
                 style={{ display: 'grid', gridTemplateRows: '0.9fr 1.1fr', gap: 16,
                          minHeight: 480 }}>
              {/* Photo cell — rotates sync'd with headline + supports multi-image + YouTube via slide.media[] */}
              <SlideMedia
                key={`media-${headIdx}`}
                media={head.media || []}
                fallbackImage={head.image}
                fallbackAlt={head.imageAlt}
                fallbackCaption={head.imageCaption}
                onPauseRequest={setHeroPaused}
                priority
                testid="hero-image-cell"
              />

              {/* Featured brand cell */}
              {loading ? (
                <div className="card-modern" style={{ display: 'flex',
                                                       alignItems: 'center', justifyContent: 'center' }}>
                  <span className="meta">Loading…</span>
                </div>
              ) : featured ? (
                <Link to={`/showcase/${featured.share_token}`}
                      data-testid="hero-featured-brand"
                      className="card-modern"
                      style={{ textDecoration: 'none', color: 'inherit',
                               padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <span className="corner-accent"/>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="chip chip--red">● FEATURED</span>
                    <span className="meta">N = {featured.response_count || 0}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <BrandLogo brand={{ name: featured.brand_name, logo_url: featured.logo_url }}
                               identity={{ visual_assets: featured.logo_asset ? [featured.logo_asset] : [] }}
                               size="lg" gradient={gradientForBrand(featured.id)}/>
                    <div style={{ minWidth: 0 }}>
                      <div className="serif" style={{ fontSize: 22, lineHeight: 1.1,
                                                        letterSpacing: '-0.01em',
                                                        whiteSpace: 'nowrap', overflow: 'hidden',
                                                        textOverflow: 'ellipsis' }}>
                        {featured.brand_name}
                      </div>
                      <div className="meta" style={{ marginTop: 4 }}>
                        {featured.category || 'general'}
                      </div>
                    </div>
                  </div>
                  {/* Score panel — Aaker 4 dimensions + Brand Equity Score + Health Verdict */}
                  {featured.scores && (() => {
                    const tier = getBrandHealthTier(featured.scores.overall);
                    const weakest = getWeakestDimension(featured.scores);
                    return (
                      <div data-testid="hero-featured-scores"
                           style={{ borderTop: '1px solid rgba(26,26,26,0.08)',
                                    paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {/* BES + verdict pill */}
                        <div style={{ display: 'flex', alignItems: 'flex-start',
                                       justifyContent: 'space-between', gap: 12 }}>
                          <div>
                            <div className="meta" style={{ fontSize: 9, color: 'var(--ink-3)' }}>
                              BRAND EQUITY SCORE
                            </div>
                            <div className="serif" data-testid="featured-bes"
                                  style={{ fontSize: 36, fontWeight: 600, lineHeight: 1,
                                            color: tier.color, letterSpacing: '-0.02em', marginTop: 4 }}>
                              {Number(featured.scores.overall || 0).toFixed(1)}
                              <span style={{ fontSize: 14, color: 'var(--ink-3)', marginLeft: 4,
                                              fontWeight: 400 }}>/100</span>
                            </div>
                          </div>
                          {/* Verdict pill */}
                          <div data-testid="featured-verdict"
                               style={{ background: tier.bg, border: `1px solid ${tier.border}`,
                                          borderRadius: 999, padding: '6px 12px',
                                          textAlign: 'right', flexShrink: 0 }}>
                            <div style={{ fontFamily: 'var(--mono)', fontSize: 9,
                                            color: tier.color, textTransform: 'uppercase',
                                            letterSpacing: '0.14em', fontWeight: 600 }}>
                              ● {tier.label}
                            </div>
                            <div className="serif" style={{ fontSize: 14, color: tier.color,
                                                                fontWeight: 600, marginTop: 1 }}>
                              {tier.labelTh}
                            </div>
                          </div>
                        </div>
                        {/* Tier note */}
                        <div style={{ fontSize: 11, lineHeight: 1.45, color: 'var(--ink-2)',
                                       fontStyle: 'italic', paddingLeft: 1 }}>
                          “{tier.note}”
                          {weakest && Number(weakest.value) < 50 && (
                            <span style={{ color: 'var(--ink-3)', fontStyle: 'normal',
                                              marginLeft: 6 }}>
                              · จุดที่ต้องดู: <strong style={{ color: 'var(--be-red)' }}>{weakest.labelTh}</strong>
                            </span>
                          )}
                        </div>
                        {/* 4 dimension mini bars */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)',
                                       gap: 8, fontSize: 10 }}>
                          {[
                            { k: 'awareness', label: 'Awareness', color: '#1B75BC' },
                            { k: 'quality', label: 'Perceived Quality', color: '#F59E0B' },
                            { k: 'identity', label: 'Identity vs Image', color: '#8B5CF6' },
                            { k: 'loyalty', label: 'Loyalty', color: '#10B981' },
                          ].map(d => {
                            // `_measured` (from the backend) lists the dimensions
                            // that actually produced a score. Missing ones are
                            // coerced to 0 for backward compatibility, and this
                            // card used to render that 0 as a real result — and
                            // getWeakestDimension then named it as the brand's
                            // weakest point.
                            const measured = featured.scores._measured;
                            const isMeasured = !Array.isArray(measured) || measured.includes(d.k);
                            const v = Number(featured.scores[d.k] || 0);
                            if (!isMeasured) {
                              return (
                                <div key={d.k} data-testid={`featured-score-${d.k}`}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between',
                                                  marginBottom: 3, alignItems: 'baseline' }}>
                                    <span style={{ fontFamily: 'var(--mono)', fontSize: 9,
                                                      color: 'var(--ink-2)', textTransform: 'uppercase',
                                                      letterSpacing: '0.06em' }}>
                                      {d.label}
                                    </span>
                                    <span className="serif" style={{ fontSize: 13, fontWeight: 500,
                                                                        color: 'var(--ink-3)' }}>
                                      —
                                    </span>
                                  </div>
                                  <div style={{ height: 4, background: 'rgba(26,26,26,0.06)', borderRadius: 999 }}/>
                                  <div style={{ fontSize: 8.5, color: 'var(--ink-3)', marginTop: 2,
                                                  fontFamily: 'var(--mono)', letterSpacing: '0.06em' }}>
                                    ยังไม่ได้วัด
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <div key={d.k} data-testid={`featured-score-${d.k}`}>
                                <div style={{ display: 'flex', justifyContent: 'space-between',
                                                marginBottom: 3, alignItems: 'baseline' }}>
                                  <span style={{ fontFamily: 'var(--mono)', fontSize: 9,
                                                    color: 'var(--ink-2)', textTransform: 'uppercase',
                                                    letterSpacing: '0.06em' }}>
                                    {d.label}
                                  </span>
                                  <span className="serif" style={{ fontSize: 14, fontWeight: 600,
                                                                      color: d.color }}>
                                    {v.toFixed(0)}
                                  </span>
                                </div>
                                <div style={{ height: 4, background: 'rgba(26,26,26,0.06)', borderRadius: 999 }}>
                                  <div style={{ width: `${Math.max(0, Math.min(100, v))}%`,
                                                  height: '100%', background: d.color,
                                                  borderRadius: 999, transition: 'width .8s ease' }}/>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                  {sideBrands.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {sideBrands.slice(0, 4).map((b) => (
                        <span key={b.id} className="chip chip--gray"
                              style={{ fontSize: 9, padding: '3px 8px' }}>
                          {b.brand_name}
                        </span>
                      ))}
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between',
                                alignItems: 'center', marginTop: 'auto' }}>
                    <span className="meta" style={{ color: 'var(--logo-blue)' }}>
                      ● {featured.ready_for_dashboard ? 'PUBLIC' : 'AWAITING DATA'}
                    </span>
                    <span className="link-arrow link-arrow--red">View Report →</span>
                  </div>
                </Link>
              ) : (
                <div className="card-modern" style={{ textAlign: 'center', padding: 40 }}>
                  <span className="meta">No public showcases yet</span>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="hero-grad-rule"></div>
      </section>
      <section className="swu-container" style={{ padding: '0 32px' }}>
        <div className="stat-strip">
          <div className="stat-strip__item">
            <span className="stat-strip__num">{showcases.length}</span>
            <span className="stat-strip__label">Brands Studied</span>
          </div>
          <div className="stat-strip__item">
            <span className="stat-strip__num">{totalRespondents.toLocaleString()}</span>
            <span className="stat-strip__label">Respondents</span>
          </div>
          <div className="stat-strip__item">
            <span className="stat-strip__num">{articles.length}</span>
            <span className="stat-strip__label">Articles Published</span>
          </div>
        </div>
      </section>

      {/* TOOLS BENTO — modern rounded cards on paper bg */}
      <section style={{ background: 'var(--paper)', padding: '88px 0' }}>
        <div className="swu-container" style={{ padding: '0 32px' }}>
          <div className="hero-grid"
               style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr)',
                        gap: 56, marginBottom: 40, alignItems: 'end' }}>
            <div>
              <Eyebrow red>● {t('home.toolsEyebrow', 'Open Tools')}</Eyebrow>
              <h2 className="h-section" style={{ marginTop: 14 }}>
                {t('home.toolsHeading', 'เครื่องมืออ่านใจ')}<br/>
                {t('home.toolsHeadingLine2', 'ผู้บริโภค')}</h2>
            </div>
            <p className="lede" style={{ fontSize: 17 }}>
              {/* The count comes from the CMS-driven tool list — it used to read
                  "แปด" (eight) in the source and went wrong whenever a card
                  was added or removed. */}
              {t('home.toolsLede',
                 `${landing?.tools?.length ? `${landing.tools.length} เครื่องมือ` : 'เครื่องมือ'}มาตรฐานวิชาการ ออกแบบโดยอาจารย์และนักวิจัยจากสาขาการตลาด มศว. — ช่วยให้ SME นักศึกษา และนักการตลาดเห็นในสิ่งที่ตลาดยังไม่เห็น โดยไม่มีค่าใช้จ่าย`)}
            </p>
          </div>

          <div data-testid="home-tools-bento"
               style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 16 }}>
            {TOOLS_LIVE.map((tool, i) => (
              <Link key={`${tool.t}-${i}`} to={tool.p} className={`card-modern fade-up fade-up-${(i % 4) + 1}`}
                    data-testid={`home-tool-${(tool.t || '').replace(/\s+/g, '-').toLowerCase()}`}
                    style={{ textDecoration: 'none', color: 'inherit',
                             display: 'flex', flexDirection: 'column', gap: 10, minHeight: 180 }}>
                <span className="corner-accent"/>
                <span className="chip">{tool.tag}</span>
                <h3 className="serif" style={{ fontSize: 22, lineHeight: 1.18,
                                                 letterSpacing: '-0.01em', margin: '6px 0 0' }}>
                  {tool.t}
                </h3>
                <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5,
                            margin: 0, fontFamily: 'var(--sans)' }}>
                  {tool.s}
                </p>
                <span className="meta" style={{ marginTop: 'auto', color: 'var(--logo-blue)' }}>
                  Open Tool →
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* MARKETING PILLAR HUB — Academic × Practical SME */}
      <section style={{ background: '#FFFFFF', padding: '80px 0', borderTop: '1px solid var(--rule)' }}
               data-testid="home-marketing-pillars">
        <div className="swu-container" style={{ padding: '0 24px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 20, marginBottom: 36 }}>
            <div style={{ maxWidth: 680 }}>
              <Eyebrow red>{t('home.pillarsEyebrow', '● MARKETING KNOWLEDGE SYSTEM')}</Eyebrow>
              <h2 className="h-section" style={{ marginTop: 12, fontSize: 'clamp(32px, 4vw, 50px)' }}>
                {t('home.pillarsHeading', 'การตลาดครบ 2 มิติ:')}{' '}
                <span className="italic-accent">{t('home.pillarsAccent', 'วิชาการ')}</span>{' '}
                {t('home.pillarsHeadingSuffix', '× ภาคปฏิบัติผู้ประกอบการ')}
              </h2>
              <p className="lede" style={{ fontSize: 16.5, marginTop: 14 }}>
                {t('home.pillarsLede', 'เลือกเส้นทางความรู้ที่ตรงเป้าหมายของคุณ — ปูฐานทฤษฎีการตลาดและการวิจัยระดับมหาวิทยาลัย หรือหยิบคู่มือภาคปฏิบัติสำหรับเจ้าของธุรกิจไปลงมือทำได้ทันที')}
              </p>
            </div>
            <Link to={t('home.pillarsCtaPath', '/learn/marketing')} className="btn-pill btn-pill--dark" data-testid="home-pillar-cta">
              {t('home.pillarsCtaLabel', 'อ่านคู่มือหลัก: การตลาดคืออะไร? →')}
            </Link>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 20 }}>
            {pillarGroups.map((grp) => {
              const badge = grp.badge || TRACK_META[grp.key] || TRACK_META.both;
              return (
                <div key={grp.key} className="card-modern" data-testid={`home-pillar-${grp.key}`}
                     style={{ padding: 26, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="meta" style={{ color: 'var(--ink-3)', fontSize: 10.5 }}>{grp.eyebrow}</span>
                    <span style={{
                      fontSize: 11, fontWeight: 600, padding: '2px 10px', borderRadius: 999,
                      background: badge.bg, color: badge.fg, border: `1px solid ${badge.border}`,
                    }}>
                      {badge.short}
                    </span>
                  </div>
                  <h3 className="serif" style={{ fontSize: 26, lineHeight: 1.18, margin: 0 }}>{grp.title}</h3>
                  <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.6, margin: 0 }}>{grp.desc}</p>
                  <ul style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'grid', gap: 8 }}>
                    {(grp.links || []).map((lk) => (
                      <li key={`${lk.to}-${lk.label}`} style={{ borderTop: '1px solid rgba(26,26,26,0.08)', paddingTop: 8 }}>
                        <Link to={lk.to} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, textDecoration: 'none', color: 'var(--ink)', fontSize: 14, fontWeight: 500 }}>
                          <span>{lk.label}</span>
                          <span className="chip" style={{ fontSize: 9.5, flexShrink: 0 }}>{lk.tag}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <Link to={grp.ctaTo} className="link-arrow link-arrow--red" style={{ marginTop: 'auto', paddingTop: 10, fontSize: 13.5, fontWeight: 600 }}>
                    {grp.ctaLabel}
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* MARKETING VIDEO ACADEMY TEASER */}
      <section style={{ background: 'linear-gradient(135deg, #14213D 0%, #1C2E52 100%)', color: '#fff', padding: '72px 0' }}
               data-testid="home-video-academy">
        <div className="swu-container" style={{ padding: '0 24px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 20, marginBottom: 32 }}>
            <div style={{ maxWidth: 660 }}>
              <span className="eyebrow" style={{ color: '#93C5FD' }}>
                <span className="dot" style={{ background: '#00A9CE' }}></span>
                {t('home.videoEyebrow', 'SWU MKT VIDEO ACADEMY · เรียนฟรี')}
              </span>
              <h2 className="serif" style={{ fontSize: 'clamp(32px, 4vw, 48px)', lineHeight: 1.1, margin: '12px 0 10px', color: '#fff' }}>
                {t('home.videoHeading', 'วิดีโอสอนการตลาด')}{' '}
                <span className="italic-accent" style={{ color: '#FDA4AF' }}>{t('home.videoAccent', 'ตั้งแต่ศูนย์จนลงมือทำจริง')}</span>
              </h2>
              <p style={{ fontSize: 15.5, color: '#E2E8F0', lineHeight: 1.6, margin: 0 }}>
                {t('home.videoLede', 'คลาสวิดีโอสั้นกระชับจากหลักสูตรการตลาด มศว — เรียนรู้ STP, การตั้งราคา, การสร้างแบรนด์ SME พร้อมเชื่อมไปทดลองใช้เครื่องมือวิจัยตลาดจริงฟรีทันที')}
              </p>
            </div>
            <Link to={t('home.videoCtaPath', '/learn/videos')} className="btn-pill btn-pill--blue" style={{ background: '#00A9CE', color: '#fff' }} data-testid="home-videos-cta">
              {t('home.videoCtaLabel', 'เข้าสู่หน้า Video Academy →')}
            </Link>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }}>
            {(videoLessons.length > 0 ? videoLessons.slice(0, 3) : [
              { slug: 'video-marketing-101', category: 'VIDEO LESSON · EP.1', video_duration: '15:00', track: 'both', title: 'วิดีโอสอนการตลาด EP.1: การตลาดคืออะไร? ปูพื้นฐานความคิดใน 15 นาที', excerpt: 'เข้าใจความต่างของการขาย vs การตลาด และ Value Creation' },
              { slug: 'video-stp-positioning-practice', category: 'VIDEO LESSON · EP.2', video_duration: '18:00', track: 'academic', title: 'วิดีโอสอนการตลาด EP.2: เลือกลูกค้าให้ถูกคนด้วย STP & Positioning', excerpt: 'วิธีคัดเลือก Segment และวางจุดยืนแบรนด์ไม่ยิงแอดหว่าน' },
              { slug: 'video-sme-pricing-and-brand', category: 'VIDEO LESSON · EP.3', video_duration: '20:00', track: 'practical', title: 'วิดีโอสอนการตลาด EP.3: ตั้งราคาและสร้างแบรนด์ SME ไม่ลดราคา', excerpt: 'จัดแพ็กเกจ Good-Better-Best และวัด CAC/LTV จริง' },
            ]).map((v) => {
              const tr = TRACK_META[inferTrack(v)] || TRACK_META.both;
              const ytThumb = youtubeThumbUrl(extractYoutubeId(v));
              return (
                <Link key={v.slug} to={`/learn/${v.slug}`}
                      data-testid={`home-video-${v.slug}`}
                      style={{
                        textDecoration: 'none', color: '#fff', background: 'rgba(255,255,255,0.07)',
                        border: '1px solid rgba(255,255,255,0.16)', borderRadius: 14, padding: 18,
                        display: 'flex', flexDirection: 'column', gap: 10,
                      }}>
                  {ytThumb && (
                    <img src={ytThumb} alt={v.title} loading="lazy" style={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 8 }} />
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontFamily: 'var(--mono)', fontSize: 10.5, color: '#93C5FD' }}>▶ {v.category || 'VIDEO'}</span>
                    <span style={{ fontSize: 11, fontFamily: 'var(--mono)', color: '#CBD5E1' }}>{v.video_duration || '15:00'}</span>
                  </div>
                  <h3 className="serif" style={{ fontSize: 19, lineHeight: 1.25, margin: 0, color: '#fff' }}>{v.title}</h3>
                  <p style={{ fontSize: 13, color: '#CBD5E1', lineHeight: 1.5, margin: 0 }}>{(v.excerpt || '').slice(0, 100)}</p>
                  <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: tr.bg, color: tr.fg }}>
                      {tr.short}
                    </span>
                    <span style={{ fontSize: 12.5, color: '#7DD3FC', fontWeight: 600 }}>เข้าเรียน →</span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* KNOWLEDGE HUB — with banner image */}
      <section style={{ background: '#FFFFFF', padding: '88px 0' }}>
        <div className="swu-container" style={{ padding: '0 24px' }}>
          <div className="hero-grid"
               style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 0.9fr)',
                        gap: 56, alignItems: 'center', marginBottom: 48 }}>
            <div>
              <Eyebrow red>{KH.eyebrow || '● Knowledge Hub'}</Eyebrow>
              <h2 className="h-section" style={{ marginTop: 14, fontSize: 'clamp(40px, 5vw, 68px)' }}>
                {KH.heading}{KH.accent && <><br/><span className="italic-accent">{KH.accent}</span></>}.
              </h2>
              <p className="lede" style={{ fontSize: 17, marginTop: 22, maxWidth: '50ch' }}>
                {KH.lede}
              </p>
              <Link to={KH.cta_path || '/learn'} className="btn-pill btn-pill--dark"
                    data-testid="home-learn-all"
                    style={{ marginTop: 24 }}>
                {KH.cta_label || 'อ่านทั้งหมด →'}
              </Link>
            </div>
            <div className="img-frame" style={{ height: 340 }}>
              <img src={KNOWLEDGE_IMG} alt="Marketing knowledge hub"/>
            </div>
          </div>

          <div data-testid="home-articles-grid"
               style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }}>
            {featuredArticles.map((a, i) => {
              const tr = TRACK_META[a.track] || TRACK_META.academic;
              return (
                <Link key={a.slug} to={`/learn/${a.slug}`}
                      className={`card-modern fade-up fade-up-${(i % 4) + 1}`}
                      data-testid={`home-article-${a.slug}`}
                      style={{ textDecoration: 'none', color: 'inherit',
                               display: 'flex', flexDirection: 'column', gap: 10, padding: 22 }}>
                  <span className="corner-accent"/>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="chip">{a.category}</span>
                    <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: tr.bg, color: tr.fg }}>
                      {tr.short}
                    </span>
                  </div>
                  <h3 className="serif" style={{ fontSize: 19, lineHeight: 1.2,
                                                   letterSpacing: '-0.01em', margin: '4px 0 0' }}>
                    {a.title}
                  </h3>
                  <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5,
                              margin: 0, fontFamily: 'var(--sans)' }}>
                    {a.description.slice(0, 115)}…
                  </p>
                  <span className="meta" style={{ marginTop: 'auto', color: 'var(--logo-blue)' }}>
                    Read Article ({a.readMin} MIN) →
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* MARKETING FAQ (SEO FAQPage Structured Data match) */}
      <section style={{ background: 'var(--paper)', padding: '72px 0', borderTop: '1px solid var(--rule)' }}
               data-testid="home-marketing-faq">
        <div className="swu-container" style={{ padding: '0 24px', maxWidth: 920 }}>
          <Eyebrow red>{t('home.faqEyebrow', '● MARKETING FAQ')}</Eyebrow>
          <h2 className="h-section" style={{ marginTop: 10, fontSize: 'clamp(28px, 3.6vw, 42px)', marginBottom: 24 }}>
            {t('home.faqHeading', 'คำถามที่พบบ่อยเรื่องการตลาดและการวิจัยตลาด')}
          </h2>
          <div style={{ display: 'grid', gap: 12 }}>
            {faqItems.map((item, idx) => (
              <details key={idx} className="card-modern" style={{ padding: '16px 20px' }} data-testid={`home-faq-${idx}`}>
                <summary className="serif" style={{ fontSize: 18, fontWeight: 600, cursor: 'pointer', lineHeight: 1.35 }}>
                  {item.q}
                </summary>
                <p style={{ margin: '12px 0 0', fontSize: 14.5, lineHeight: 1.7, color: 'var(--ink-2)' }}>
                  {item.a}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* DARK ABOUT BAND */}
      <section style={{ background: 'var(--ink)', color: 'var(--paper)', padding: '88px 0' }}
               data-testid="home-about-band">
        <div className="swu-container">
          <div className="hero-grid"
               style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 64,
                        alignItems: 'start' }}>
            <div>
              <span className="eyebrow" style={{ color: 'var(--paper)' }}>
                <span className="dot"></span>{AB.eyebrow || 'About SWU MKT'}
              </span>
              <h2 key={`mantra-${headIdx}`} className="serif rotate-in"
                  data-testid="home-mantra"
                  style={{ fontSize: 'clamp(40px, 5vw, 64px)', lineHeight: 1.05,
                           letterSpacing: '-0.02em', marginTop: 18, color: '#fff',
                           minHeight: '1.2em' }}>
                {head.mantra.map((w, i) => (
                  <React.Fragment key={i}>
                    {i === head.mantraAccentIdx ? (
                      <span className="italic-accent">{w}</span>
                    ) : (
                      <span>{w}</span>
                    )}
                    {i < head.mantra.length - 1 && <span style={{ color: 'var(--be-red)', margin: '0 0.35em' }}>·</span>}
                  </React.Fragment>
                ))}
                <span>.</span>
              </h2>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginTop: 28 }}>
              <p style={{ fontSize: 17, lineHeight: 1.65, color: '#c9c5bd', maxWidth: '52ch' }}>
                {AB.lede}
              </p>
              <Link to={AB.cta_path || '/about/swu-marketing'} className="btn btn--red"
                    data-testid="home-about-link"
                    style={{ alignSelf: 'flex-start', marginTop: 8 }}>
                {AB.cta_label || 'อ่านเรื่องเรา →'}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
};

export default HomePage;
