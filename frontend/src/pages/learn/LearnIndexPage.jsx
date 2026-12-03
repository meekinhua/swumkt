import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { Play, Search, Clock } from 'lucide-react';
import { Topbar, Footer, Eyebrow } from '@/pages/swumkt/SwumktComponents';
import useDocumentMeta from '@/hooks/useDocumentMeta';
import { SWU_LOGO_URL } from '@/pages/brand-equity/be-components';
import { useSiteText } from '@/hooks/useSiteText';
import { TRACK_META, extractYoutubeId, inferTrack, youtubeThumbUrl } from './marketingMeta';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const TRACK_TABS = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'academic', label: 'การตลาดวิชาการ' },
  { id: 'practical', label: 'ผู้ประกอบการ & SME' },
  { id: 'video', label: 'วิดีโอสอนการตลาด' },
];

const LearnIndexPage = () => {
  const t = useSiteText();

  const [articles, setArticles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await axios.get(`${API}/cms/posts/public?type=article,video&limit=200`);
        if (!alive) return;
        setArticles((r.data?.items || []).map(p => ({
          ...p,
          titleEn: p.title_en || '',
          category: p.category || 'Insights',
          readMin: p.read_min || 5,
          description: p.excerpt || '',
          image: p.cover_image || youtubeThumbUrl(extractYoutubeId(p)),
          track: inferTrack(p),
        })));
      } catch { /* keep empty */ }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return articles.filter((a) => {
      if (tab === 'video' && a.type !== 'video') return false;
      if ((tab === 'academic' || tab === 'practical') && a.track !== tab && a.track !== 'both') return false;
      if (!q) return true;
      return `${a.title} ${a.titleEn} ${a.category} ${a.description} ${(a.tags || []).join(' ')}`.toLowerCase().includes(q);
    });
  }, [articles, tab, query]);

  const [featured, ...rest] = filtered;

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://swumkt.org';
  const url = `${origin}/learn`;
  useDocumentMeta({
    title: t('seo.learn.title', 'ศูนย์ความรู้การตลาด · วิชาการ ผู้ประกอบการ & วิดีโอสอน | SWU MKT'),
    description: t('seo.learn.description', 'คลังความรู้การตลาดครบ 2 มิติจากสาขาการตลาด มศว — หลักวิชาการ (STP, 4Ps, SWOT, Brand Equity, Conjoint) การตลาด SME ภาคปฏิบัติ และวิดีโอสอนการตลาดฟรี'),
    image: t('seo.learn.ogImage', SWU_LOGO_URL),
    url,
    type: 'website',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: 'ศูนย์ความรู้การตลาด (Marketing Knowledge Hub) · SWU MKT',
      url,
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: articles.length,
        itemListElement: articles.map((a, i) => ({
          '@type': 'ListItem', position: i + 1,
          url: `${origin}/learn/${a.slug}`,
          name: a.title,
        })),
      },
    },
  });

  return (
    <div data-testid="learn-index">
      <Topbar active="learn" />

      <section style={{ borderBottom: '1px solid var(--ink)', padding: '64px 0 48px' }}>
        <div className="swu-container" style={{ padding: '0 24px' }}>
          <Eyebrow red>● {t('learn.eyebrow', 'Marketing Knowledge Hub')} · {articles.length} บทความ & วิดีโอ</Eyebrow>
          <h1 className="h-display" style={{ marginTop: 20, maxWidth: '16ch' }}>
            {t('learn.heading', 'คลังความรู้')}<br />
            <span className="italic-accent">{t('learn.headingAccent', 'การตลาด')}</span>.
          </h1>
          <p className="lede" style={{ fontSize: 18, marginTop: 22, maxWidth: '62ch' }}>
            {t('learn.lede',
              'รวมหลักการตลาดเชิงวิชาการ การตลาดภาคปฏิบัติสำหรับผู้ประกอบการ SME และวิดีโอสอนฟรี — เชื่อมตรงเข้ากับเครื่องมือวิจัยตลาดจริงของสาขาการตลาด มศว')}
          </p>

          {/* Pillar & Video Quick Callouts */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 24 }}>
            <Link to="/learn/marketing" className="btn-pill btn-pill--dark" data-testid="learn-pillar-link">
              คู่มือหลัก: การตลาดคืออะไร? (วิชาการ × SME) →
            </Link>
            <Link to="/learn/videos" className="btn-pill btn-pill--blue" data-testid="learn-videos-link">
              <Play size={14} aria-hidden="true" /> เข้าสู่ Video Academy (ดูฟรี) →
            </Link>
            <Link to="/market-research" className="btn-pill btn-pill--ghost">
              ทดลองเครื่องมือวิจัยตลาดฟรี →
            </Link>
          </div>

          {/* Filter Tabs + Search */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', marginTop: 28 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="tablist" aria-label="หมวดหมู่ความรู้การตลาด">
              {TRACK_TABS.map((tb) => {
                const active = tab === tb.id;
                return (
                  <button
                    key={tb.id}
                    type="button"
                    onClick={() => setTab(tb.id)}
                    data-testid={`learn-tab-${tb.id}`}
                    style={{
                      borderRadius: 999,
                      padding: '8px 16px',
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                      border: active ? '1px solid var(--ink)' : '1px solid var(--rule, #D4D4D8)',
                      background: active ? 'var(--ink)' : '#fff',
                      color: active ? '#fff' : 'var(--ink)',
                    }}
                  >
                    {tb.label}
                  </button>
                );
              })}
            </div>

            <div style={{ position: 'relative', minWidth: 'min(100%, 260px)', flex: '0 1 320px' }}>
              <Search size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-3)' }} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ค้นหาบทความ เช่น ตั้งราคา, STP, 4Ps..."
                aria-label="ค้นหาบทความการตลาด"
                data-testid="learn-search-input"
                style={{
                  width: '100%',
                  padding: '9px 14px 9px 34px',
                  borderRadius: 999,
                  border: '1px solid var(--rule, #D4D4D8)',
                  fontSize: 13.5,
                  outline: 'none',
                }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Featured article — full width */}
      {featured && (
        <section className="swu-container" style={{ padding: '40px 24px 0' }}>
          <Link to={`/learn/${featured.slug}`} className="ed-card"
                data-testid={`learn-featured-${featured.slug}`}
                style={{ borderTop: '1px solid var(--ink)', padding: '28px 0 36px',
                         textDecoration: 'none', color: 'inherit' }}>
            <div className="hero-grid"
                 style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 290px), 1fr))', gap: 40,
                          alignItems: 'start' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="ed-card__meta" style={{ fontSize: 11, flexWrap: 'wrap', gap: 8 }}>
                  <span className="ed-card__cat">● FEATURED · {featured.category}</span>
                  <span style={{
                    fontSize: 11, fontWeight: 600, padding: '2px 9px', borderRadius: 999,
                    background: TRACK_META[featured.track]?.bg, color: TRACK_META[featured.track]?.fg,
                  }}>
                    {TRACK_META[featured.track]?.short}
                  </span>
                  <span className="ed-card__time">{featured.readMin} MIN</span>
                </div>
                <h2 className="serif" style={{ fontSize: 'clamp(28px, 3.5vw, 44px)', lineHeight: 1.1,
                                                 letterSpacing: '-0.015em', margin: 0 }}>
                  {featured.title}
                </h2>
                {featured.titleEn && (
                  <p style={{ fontFamily: 'var(--mono)', fontSize: 12, fontStyle: 'italic',
                              color: 'var(--ink-3)', margin: 0 }}>
                    {featured.titleEn}
                  </p>
                )}
                <p style={{ fontSize: 16.5, lineHeight: 1.65, color: 'var(--ink-2)',
                            margin: 0, maxWidth: '52ch' }}>
                  {featured.description}
                </p>
                <span className="link-arrow link-arrow--red">
                  {featured.type === 'video' ? 'ดูวิดีโอ & บทเรียน →' : 'Read Article →'}
                </span>
              </div>
              {featured.image ? (
                <img src={featured.image} alt={featured.title}
                     style={{ width: '100%', height: 280, objectFit: 'cover',
                              borderRadius: 12, border: '1px solid var(--ink)' }} />
              ) : (
                <div className="imgph" style={{ height: 280 }}>
                  {featured.type === 'video' ? '▶ VIDEO CLASS' : `${featured.category} · GUIDE`}
                </div>
              )}
            </div>
          </Link>
        </section>
      )}

      {/* Article grid */}
      <section className="swu-container" style={{ padding: '40px 24px 64px' }}>
        {loading ? (
          <p className="meta">กำลังโหลดคลังความรู้...</p>
        ) : filtered.length === 0 ? (
          <div className="card-modern" style={{ padding: 32, textAlign: 'center' }}>
            <p style={{ margin: 0, color: 'var(--ink-2)' }}>ไม่พบบทความที่ตรงกับคำค้นหา</p>
          </div>
        ) : (
          <div className="article-grid"
               style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 290px), 1fr))', gap: 28 }}>
            {rest.map((a) => {
              const tr = TRACK_META[a.track] || TRACK_META.academic;
              return (
                <Link key={a.slug} to={`/learn/${a.slug}`} className="ed-card"
                      data-testid={`learn-card-${a.slug}`}
                      style={{ textDecoration: 'none', color: 'inherit' }}>
                  {a.image && (
                    <img src={a.image} alt={a.title}
                         loading="lazy" decoding="async"
                         style={{ width: '100%', height: 180, objectFit: 'cover',
                                  borderRadius: 8, marginBottom: 14, border: '1px solid var(--ink-2)' }} />
                  )}
                  <div className="ed-card__meta" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span className="ed-card__cat">
                      {a.type === 'video' ? '▶ VIDEO' : a.category}
                    </span>
                    <span style={{
                      fontSize: 10.5, fontWeight: 600, padding: '1px 8px', borderRadius: 999,
                      background: tr.bg, color: tr.fg,
                    }}>
                      {tr.short}
                    </span>
                    <span className="ed-card__time" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <Clock size={11} aria-hidden="true" /> {a.video_duration || `${a.readMin} MIN`}
                    </span>
                  </div>
                  <h3 className="ed-card__title">{a.title}</h3>
                  <p className="ed-card__excerpt">{a.description}</p>
                  <span className="ed-card__cta">{a.type === 'video' ? 'เข้าเรียนวิดีโอ →' : 'Read Article →'}</span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <Footer />
    </div>
  );
};

export default LearnIndexPage;
