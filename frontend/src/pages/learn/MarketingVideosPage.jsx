import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { Play, Clock, ArrowRight, Sparkles, BookOpen, BarChart3, ShieldCheck, GraduationCap } from 'lucide-react';
import { Topbar, Footer, Eyebrow } from '@/pages/swumkt/SwumktComponents';
import useDocumentMeta from '@/hooks/useDocumentMeta';
import { useSiteText } from '@/hooks/useSiteText';
import { SWU_LOGO_URL } from '@/pages/brand-equity/be-components';
import { TRACK_META, extractYoutubeId, inferTrack, youtubeThumbUrl } from './marketingMeta';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const TRACK_TABS = [
  { id: 'all', label: 'บทเรียนทั้งหมด' },
  { id: 'academic', label: 'พื้นฐาน & วิชาการ' },
  { id: 'practical', label: 'ผู้ประกอบการ & SME' },
];

const MarketingVideosPage = () => {
  const t = useSiteText();
  const [videos, setVideos] = useState([]);
  const [articles, setArticles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [track, setTrack] = useState('all');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [vRes, aRes] = await Promise.all([
          axios.get(`${API}/cms/posts/public?type=video&limit=100`),
          axios.get(`${API}/cms/posts/public?type=article&limit=12`),
        ]);
        if (!alive) return;
        setVideos(vRes.data?.items || []);
        setArticles(aRes.data?.items || []);
      } catch {
        /* keep empty fallback */
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  const filtered = useMemo(() => {
    if (track === 'all') return videos;
    return videos.filter((v) => {
      const tr = inferTrack(v);
      return tr === track || tr === 'both';
    });
  }, [videos, track]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://swumkt.org';
  const canonicalUrl = `${origin}/learn/videos`;

  const jsonLd = useMemo(() => {
    const graph = [
      {
        '@type': 'CollectionPage',
        name: 'วิดีโอสอนการตลาดฟรี — Marketing Video Academy | SWU MKT',
        description: 'รวมวิดีโอสอนการตลาดฟรีตั้งแต่พื้นฐานวิชาการ (STP, 4Ps, Brand Equity) จนถึงการตลาดภาคปฏิบัติสำหรับผู้ประกอบการ SME พร้อมเครื่องมือวิจัยตลาดให้ทดลองใช้จริง',
        url: canonicalUrl,
        inLanguage: 'th-TH',
      },
      {
        '@type': 'Course',
        name: 'หลักสูตรวิดีโอสอนการตลาด: วิชาการ × ภาคปฏิบัติผู้ประกอบการ',
        description: 'เรียนรู้การตลาดครบวงจรจากสาขาการตลาด มศว ตั้งแต่การเลือกกลุ่มเป้าหมาย STP การวาง Positioning กลยุทธ์ตั้งราคา และการสร้างแบรนด์ SME',
        provider: {
          '@type': 'CollegeOrUniversity',
          name: 'สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ (SWU MKT)',
          url: origin,
        },
        isAccessibleForFree: true,
        inLanguage: 'th-TH',
      },
      {
        '@type': 'ItemList',
        numberOfItems: videos.length,
        itemListElement: videos.map((v, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          url: `${origin}/learn/${v.slug}`,
          name: v.title,
        })),
      },
    ];
    videos.forEach((v) => {
      const yt = extractYoutubeId(v);
      if (yt) {
        graph.push({
          '@type': 'VideoObject',
          name: v.title,
          description: v.excerpt || v.title,
          thumbnailUrl: [youtubeThumbUrl(yt)],
          embedUrl: `https://www.youtube.com/embed/${yt}`,
          contentUrl: `https://www.youtube.com/watch?v=${yt}`,
          url: `${origin}/learn/${v.slug}`,
          ...(v.published_at ? { uploadDate: String(v.published_at) } : {}),
        });
      }
    });
    return { '@context': 'https://schema.org', '@graph': graph };
  }, [videos, canonicalUrl, origin]);

  useDocumentMeta({
    title: t('seo.videos.title', 'วิดีโอสอนการตลาดฟรี · เรียนการตลาดวิชาการ & SME | SWU MKT'),
    description: t('seo.videos.description', 'ดูวิดีโอสอนการตลาดฟรีจากสาขาการตลาด มศว ครอบคลุมทั้งพื้นฐานวิชาการ (STP, Positioning, 4Ps, Brand Equity) และการตลาดภาคปฏิบัติผู้ประกอบการ พร้อมเครื่องมือวิจัยตลาดใช้ฟรี'),
    image: t('seo.videos.ogImage', SWU_LOGO_URL),
    url: canonicalUrl,
    type: 'website',
    jsonLd,
  });

  const featuredLesson = filtered[0] || null;
  const featuredYt = extractYoutubeId(featuredLesson);

  return (
    <div data-testid="marketing-videos-page" style={{ background: '#FFFFFF' }}>
      <Topbar active="learn" />

      {/* HERO + VALUE PROP */}
      <section style={{ borderBottom: '1px solid var(--ink)', padding: '64px 0 56px', background: 'linear-gradient(180deg, #FFFFFF 0%, var(--paper) 100%)' }}>
        <div className="swu-container" style={{ padding: '0 24px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 18 }}>
            <Eyebrow red dot pulse>{t('videos.eyebrow', '● SWU MKT VIDEO ACADEMY · เรียนการตลาดฟรี')}</Eyebrow>
            <span className="chip" style={{ fontSize: 11 }}>{videos.length || 3} บทเรียนวิดีโอ</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 40, alignItems: 'center' }}>
            <div>
              <h1 className="h-display" style={{ fontSize: 'clamp(36px, 5vw, 64px)', lineHeight: 1.06, margin: 0 }}>
                {t('videos.heading', 'วิดีโอสอน')}<span className="italic-accent">{t('videos.headingAccent', 'การตลาด')}</span><br />
                {t('videos.headingLine2', 'เข้าใจง่าย ใช้ได้จริง.')}
              </h1>
              <p className="lede" style={{ fontSize: 18, marginTop: 22, maxWidth: '52ch', color: 'var(--ink-2)' }}>
                {t('videos.lede', 'ย่อยแก่นวิชาการตลาดระดับมหาวิทยาลัย (Kotler · Aaker · STP · Conjoint) ให้ผู้ประกอบการ SME นักศึกษา และนักการตลาดดูจบแล้วเอาไปวางแผน ตั้งราคา และวัดผลต่อได้ทันทีในแพลตฟอร์มเดียว')}
              </p>

              <div style={{ display: 'flex', gap: 12, marginTop: 28, flexWrap: 'wrap' }}>
                <a href="#video-curriculum" className="btn-pill btn-pill--blue" data-testid="video-hero-scroll-btn">
                  เลือกดูบทเรียนทั้งหมด ↓
                </a>
                <Link to="/market-research" className="btn-pill btn-pill--ghost" data-testid="video-hero-tools-btn">
                  ลองใช้เครื่องมือวิจัยตลาดฟรี →
                </Link>
                <Link to="/learn/marketing" className="btn-pill btn-pill--ghost">
                  อ่านคู่มือ Pillar: การตลาดคืออะไร
                </Link>
              </div>
            </div>

            {/* Featured / Latest Video Preview Card */}
            <div className="card-modern" style={{ padding: 20, background: '#fff' }} data-testid="video-hero-featured">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <span className="chip chip--red">● FEATURED CLASS</span>
                {featuredLesson?.video_duration && (
                  <span className="meta" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Clock size={13} aria-hidden="true" /> {featuredLesson.video_duration}
                  </span>
                )}
              </div>

              {featuredYt ? (
                <div style={{ position: 'relative', paddingTop: '56.25%', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--ink)', marginBottom: 14 }}>
                  <iframe
                    src={`https://www.youtube.com/embed/${featuredYt}`}
                    title={featuredLesson?.title || 'วิดีโอสอนการตลาด SWU MKT'}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }}
                  />
                </div>
              ) : (
                <div style={{
                  borderRadius: 12,
                  padding: '28px 20px',
                  marginBottom: 14,
                  background: 'linear-gradient(135deg, #14213D 0%, #243B67 100%)',
                  color: '#fff',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, opacity: 0.9, fontFamily: 'var(--mono)' }}>
                    <Play size={16} aria-hidden="true" /> MARKETING VIDEO LESSON · เตรียมอัปโหลดวิดีโอเต็ม
                  </div>
                  <div className="serif" style={{ fontSize: 22, lineHeight: 1.25 }}>
                    {featuredLesson?.title || 'วิดีโอสอนการตลาด EP.1: การตลาดคืออะไร?'}
                  </div>
                  <div style={{ fontSize: 13.5, opacity: 0.85, lineHeight: 1.5 }}>
                    กดเข้าดูโครงสร้างบทเรียน Timestamp สรุป Key Takeaways และแบบฝึกหัดใช้เครื่องมือจริงได้ทันที
                  </div>
                </div>
              )}

              {featuredLesson && (
                <Link to={`/learn/${featuredLesson.slug}`} className="link-arrow link-arrow--red" style={{ fontSize: 14, fontWeight: 600 }}>
                  เปิดหน้าบทเรียน & สรุปเนื้อหา →
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* CURRICULUM & VIDEO LIST */}
      <section id="video-curriculum" className="swu-container" style={{ padding: '56px 24px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, marginBottom: 28 }}>
          <div>
            <Eyebrow red>● VIDEO CURRICULUM</Eyebrow>
            <h2 className="h-section" style={{ marginTop: 10, fontSize: 'clamp(28px, 3.6vw, 42px)' }}>
              หลักสูตรวิดีโอสอนการตลาด
            </h2>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="tablist" aria-label="กรองสายบทเรียนวิดีโอ">
            {TRACK_TABS.map((tab) => {
              const active = track === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTrack(tab.id)}
                  data-testid={`video-track-${tab.id}`}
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
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '40px 0', color: 'var(--ink-3)', fontFamily: 'var(--mono)', fontSize: 13 }}>
            กำลังโหลดบทเรียนวิดีโอ...
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-modern" style={{ padding: 32, textAlign: 'center' }}>
            <p style={{ margin: 0, color: 'var(--ink-2)' }}>ยังไม่มีวิดีโอในหมวดนี้ — ลองเลือกดู "บทเรียนทั้งหมด" หรืออ่านบทความการตลาดได้เลยครับ</p>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 310px), 1fr))', gap: 20 }}>
            {filtered.map((v) => {
              const yt = extractYoutubeId(v);
              const thumb = youtubeThumbUrl(yt) || v.cover_image;
              const tr = TRACK_META[inferTrack(v)] || TRACK_META.both;
              return (
                <Link
                  key={v.slug}
                  to={`/learn/${v.slug}`}
                  className="card-modern"
                  data-testid="video-lesson-card"
                  style={{ textDecoration: 'none', color: 'inherit', display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: 0 }}
                >
                  <div style={{ position: 'relative', aspectRatio: '16 / 9', background: '#14213D', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                    {thumb ? (
                      <img src={thumb} alt={v.title} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ padding: 20, textAlign: 'center', color: '#fff' }}>
                        <div style={{ width: 48, height: 48, borderRadius: 999, background: 'rgba(255,255,255,0.16)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
                          <Play size={22} aria-hidden="true" />
                        </div>
                        <div style={{ fontSize: 12, fontFamily: 'var(--mono)', letterSpacing: '0.08em', opacity: 0.9 }}>
                          {v.category || 'VIDEO LESSON'}
                        </div>
                      </div>
                    )}
                    {v.video_duration && (
                      <span style={{
                        position: 'absolute', right: 10, bottom: 10, background: 'rgba(20, 33, 61, 0.9)', color: '#fff',
                        padding: '3px 9px', borderRadius: 6, fontSize: 12, fontFamily: 'var(--mono)', fontWeight: 600,
                      }}>
                        {v.video_duration}
                      </span>
                    )}
                  </div>

                  <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 11.5, fontWeight: 600, padding: '2px 10px', borderRadius: 999, background: tr.bg, color: tr.fg, border: `1px solid ${tr.border}` }}>
                        {tr.short}
                      </span>
                      <span className="meta" style={{ fontSize: 11 }}>{yt ? '▶ มีวิดีโอแล้ว' : 'โครงสร้างบทเรียนพร้อมอ่าน'}</span>
                    </div>

                    <h3 className="serif" style={{ fontSize: 20, lineHeight: 1.25, margin: 0 }}>{v.title}</h3>
                    <p style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: 0 }}>
                      {(v.excerpt || '').slice(0, 140)}
                    </p>
                    <span className="link-arrow link-arrow--red" style={{ marginTop: 'auto', paddingTop: 6, fontSize: 13.5, fontWeight: 600 }}>
                      เข้าเรียน + ดูสรุปบทเรียน →
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* SELF-SELLING BAND 1: USE REAL MARKETING TOOLS FREE */}
      <section style={{ background: 'var(--paper)', borderTop: '1px solid var(--ink)', borderBottom: '1px solid var(--ink)', padding: '64px 0' }} data-testid="video-self-sell-tools">
        <div className="swu-container" style={{ padding: '0 24px' }}>
          <div style={{ maxWidth: 680, marginBottom: 32 }}>
            <Eyebrow red>{t('videos.toolsEyebrow', '● PRACTICE WHAT YOU LEARN · ทำจริงทันที')}</Eyebrow>
            <h2 className="h-section" style={{ marginTop: 10, fontSize: 'clamp(28px, 3.6vw, 44px)' }}>
              {t('videos.toolsHeading', 'เรียนจบแล้ว ไม่ต้องหยุดแค่ทฤษฎี —')}{' '}
              <span className="italic-accent">{t('videos.toolsAccent', 'ลองใช้เครื่องมือวิจัยตลาดฟรี')}</span>
            </h2>
            <p className="lede" style={{ fontSize: 16, marginTop: 14 }}>
              {t('videos.toolsLede', 'สิ่งที่ทำให้ SWU MKT แตกต่างจากการดูคลิปทั่วไป คือผู้ประกอบการและนักศึกษาสามารถสร้างแบบสำรวจจริง วัดแบรนด์จริง และทดสอบราคาจริงได้ทันทีบนเว็บนี้')}
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }}>
            <Link to="/brand-equity" className="card-modern" style={{ textDecoration: 'none', color: 'inherit', padding: 22, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="chip">BRAND HEALTH</span>
              <h3 className="serif" style={{ fontSize: 22, margin: 0 }}>วัดสุขภาพแบรนด์ (Brand Equity)</h3>
              <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55, margin: 0 }}>
                เช็ก 4 มิติตามกรอบ Aaker รู้ทันทีว่าลูกค้าจำแบรนด์ได้ไหม และจุดไหนที่ทำให้ยอดขายแพ้คู่แข่ง
              </p>
              <span className="meta" style={{ marginTop: 'auto', color: 'var(--logo-blue)' }}>เริ่มวัดแบรนด์ฟรี →</span>
            </Link>

            <Link to="/market-research/conjoint-analysis" className="card-modern" style={{ textDecoration: 'none', color: 'inherit', padding: 22, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="chip">PRICING · CONJOINT</span>
              <h3 className="serif" style={{ fontSize: 22, margin: 0 }}>ทดสอบราคา & ฟีเจอร์ (WTP)</h3>
              <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55, margin: 0 }}>
                ออกแบบ Choice-Based Conjoint ให้ตลาดโหวตจริงก่อนผลิต เพื่อตั้งราคาที่ได้กำไรสูงสุด
              </p>
              <span className="meta" style={{ marginTop: 'auto', color: 'var(--logo-blue)' }}>ออกแบบ Conjoint ฟรี →</span>
            </Link>

            <Link to="/market-research/customer-journey" className="card-modern" style={{ textDecoration: 'none', color: 'inherit', padding: 22, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="chip">CUSTOMER EXPERIENCE</span>
              <h3 className="serif" style={{ fontSize: 22, margin: 0 }}>Customer Journey Lab</h3>
              <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55, margin: 0 }}>
                ติดตามทุกจุดสัมผัสและหาจุดที่ลูกค้าเทออเดอร์ เพื่ออุดรอยรั่วและเพิ่มลูกค้าซื้อซ้ำ
              </p>
              <span className="meta" style={{ marginTop: 'auto', color: 'var(--logo-blue)' }}>วิเคราะห์ Journey ฟรี →</span>
            </Link>
          </div>
        </div>
      </section>

      {/* SELF-SELLING BAND 2: WHY SWU MKT + CONVERSION CTA */}
      <section className="swu-container" style={{ padding: '64px 24px' }} data-testid="video-self-sell-authority">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 40, alignItems: 'center' }}>
          <div>
            <Eyebrow red>{t('videos.authorityEyebrow', '● WHY SWU MARKETING')}</Eyebrow>
            <h2 className="h-section" style={{ marginTop: 10, fontSize: 'clamp(28px, 3.6vw, 42px)' }}>
              {t('videos.authorityHeading', 'เรียนกับเครือข่ายวิชาการและงานวิจัยจริงจาก มศว')}
            </h2>
            <p style={{ fontSize: 16, lineHeight: 1.7, color: 'var(--ink-2)', marginTop: 14 }}>
              {t('videos.authorityLede', 'แพลตฟอร์มนี้สร้างโดยคณาจารย์และนักวิจัยสาขาการตลาด คณะบริหารธุรกิจเพื่อสังคม มหาวิทยาลัยศรีนครินทรวิโรฒ เพื่อเชื่อมองค์ความรู้การตลาดจากห้องเรียนสู่ผู้ประกอบการไทยอย่างเปิดกว้าง')}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 24 }}>
              <Link to="/register" className="btn-pill btn-pill--blue" data-testid="video-cta-register">
                <Sparkles size={15} aria-hidden="true" /> สมัครสมาชิกทดลองเครื่องมือฟรี
              </Link>
              <Link to="/showcase" className="btn-pill btn-pill--ghost">
                <BarChart3 size={15} aria-hidden="true" /> ดูผลงานวิจัยจริง (Showcase)
              </Link>
              <Link to="/about/swu-marketing" className="btn-pill btn-pill--ghost">
                <GraduationCap size={15} aria-hidden="true" /> รู้จักสาขาการตลาด มศว
              </Link>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 14 }}>
            <Link to="/people" className="card-modern" style={{ textDecoration: 'none', color: 'inherit', padding: 18, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <ShieldCheck size={22} color="#1B75BC" aria-hidden="true" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>คณาจารย์และทีมนักวิจัยตัวจริง</div>
                  <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>ดูโปรไฟล์ความเชี่ยวชาญและผลงานตีพิมพ์ระดับนานาชาติ</div>
                </div>
              </div>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>

            <Link to="/learn" className="card-modern" style={{ textDecoration: 'none', color: 'inherit', padding: 18, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <BookOpen size={22} color="#C8102E" aria-hidden="true" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>คลังบทความการตลาด 2 มิติ (วิชาการ × ผู้ประกอบการ)</div>
                  <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>พร้อมอ่านแล้ว {articles.length || 15}+ บทความเจาะลึก</div>
                </div>
              </div>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
};

export default MarketingVideosPage;
