import React, { useState, useEffect, useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import axios from 'axios';
import ReactMarkdown from 'react-markdown';
import { Play, Clock, ListOrdered, Sparkles } from 'lucide-react';
import { Topbar, Footer, Eyebrow } from '@/pages/swumkt/SwumktComponents';
import useDocumentMeta, { CANONICAL_ORIGIN } from '@/hooks/useDocumentMeta';
import { useSiteValue } from '@/hooks/useSiteText';
import { SWU_LOGO_URL } from '@/pages/brand-equity/be-components';
import ShareBar from '@/components/ShareBar';
import { FacultyLink, API_ORIGIN } from '@/pages/people/peopleShared';
import { copyToClipboard } from '@/lib/clipboard';
import { youtubeId } from '@/components/SlideMedia';
import { TRACK_META, extractYoutubeId, getToolCta, inferTrack, youtubeThumbUrl } from './marketingMeta';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const CmsArticleView = () => {
  const { slug } = useParams();
  const [post, setPost] = useState(null);
  const [related, setRelated] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setNotFound(false);
    (async () => {
      try {
        const r = await axios.get(`${API}/cms/posts/public/by-slug/${encodeURIComponent(slug)}`);
        if (!alive) return;
        setPost(r.data);
      } catch {
        if (alive) setNotFound(true);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [slug]);

  useEffect(() => {
    let alive = true;
    axios.get(`${API}/cms/posts/public?type=article,video&limit=40`)
      .then((r) => {
        if (!alive) return;
        setRelated(r.data?.items || []);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const url = post ? `${CANONICAL_ORIGIN}/learn/${post.slug}` : '';
  const mainYtId = extractYoutubeId(post);
  const coverAbs = !post?.cover_image
    ? (youtubeThumbUrl(mainYtId) || SWU_LOGO_URL)
    : /^https?:/i.test(post.cover_image) ? post.cover_image
    : post.cover_image.startsWith('/') ? `${API_ORIGIN}${post.cover_image}`
    : SWU_LOGO_URL;

  const headings = useMemo(() => {
    const out = [];
    const lines = String(post?.body_md || '').split(/\r?\n/);
    lines.forEach((ln) => {
      const m = /^##\s+(.+)$/.exec(ln.trim());
      if (m) {
        out.push({ idx: out.length, text: m[1].replace(/\*\*/g, '').trim(), id: `sec-${out.length}` });
      }
    });
    return out;
  }, [post?.body_md]);

  const relatedCluster = useMemo(() => {
    if (!post) return [];
    const myTrack = inferTrack(post);
    const pool = related.filter((x) => x.slug !== post.slug);
    const scored = pool.map((x) => {
      const xt = inferTrack(x);
      let s = 0;
      if (xt === myTrack || xt === 'both') s += 3;
      if (x.slug === 'marketing') s += 2;
      if (x.type === 'video' && post.type !== 'video') s += 2;
      return { x, s };
    }).sort((a, b) => b.s - a.s);
    return scored.slice(0, 4).map((i) => i.x);
  }, [related, post]);

  const toolCtaOverrides = useSiteValue()('toolCtas', null);
  const toolCta = useMemo(() => getToolCta(post, toolCtaOverrides), [post, toolCtaOverrides]);
  const trackInfo = TRACK_META[inferTrack(post)] || TRACK_META.academic;

  useDocumentMeta(notFound ? {
    title: 'ไม่พบบทความที่ต้องการ (404) · SWU MKT',
    description: 'ไม่พบบทความที่คุณกำลังค้นหาในคลังความรู้การตลาด มศว',
    robots: 'noindex, follow',
  } : post ? {
    title: post.seo_title || `${post.title} · SWU MKT`,
    description: post.seo_description || post.excerpt || '',
    image: coverAbs,
    url,
    type: 'article',
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Article',
          headline: (post.seo_title || post.title || '').slice(0, 110),
          description: post.seo_description || post.excerpt || '',
          image: coverAbs,
          ...(Array.isArray(post.seo_keywords) && post.seo_keywords.length ? { keywords: post.seo_keywords } : {}),
          inLanguage: 'th',
          ...(Array.isArray(post.same_as) && post.same_as.length ? {
            about: {
              '@type': 'Thing',
              name: post.slug === 'marketing' ? 'การตลาด' : post.title,
              ...(post.title_en ? { alternateName: post.title_en } : {}),
              sameAs: post.same_as,
            },
          } : {}),
          ...(Array.isArray(post.citations) && post.citations.length ? { citation: post.citations } : {}),
          author: (post.authors || []).length
            ? post.authors.map(a => ({
                '@type': 'Person',
                '@id': `${CANONICAL_ORIGIN}/people/${a.slug}#person`,
                name: a.name_th || a.display_name_th,
                ...(a.name_en ? { alternateName: a.name_en } : {}),
                url: `${CANONICAL_ORIGIN}/people/${a.slug}`,
              }))
            : { '@type': 'Organization', name: 'SWU Marketing Research' },
          publisher: {
            '@type': 'Organization',
            name: 'SWU Marketing Research',
            logo: { '@type': 'ImageObject', url: SWU_LOGO_URL },
          },
          ...(mainYtId ? {
            video: {
              '@type': 'VideoObject',
              name: post.title,
              description: post.excerpt || post.title,
              thumbnailUrl: [youtubeThumbUrl(mainYtId)],
              embedUrl: `https://www.youtube.com/embed/${mainYtId}`,
              contentUrl: `https://www.youtube.com/watch?v=${mainYtId}`,
              ...(post.published_at ? { uploadDate: String(post.published_at) } : {}),
            },
          } : {}),
          datePublished: post.published_at,
          dateModified: post.updated_at,
          mainEntityOfPage: url,
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'หน้าแรก', item: `${CANONICAL_ORIGIN}/` },
            { '@type': 'ListItem', position: 2, name: 'เรียนรู้', item: `${CANONICAL_ORIGIN}/learn` },
            { '@type': 'ListItem', position: 3, name: post.title, item: url },
          ],
        },
      ],
    },
  } : { title: 'Article · SWU MKT' });

  if (notFound) {
    return (
      <div data-testid="cms-article-not-found" style={{ overflowX: 'clip' }}>
        <Topbar active="learn" />
        <main className="swu-container" style={{ padding: '96px 24px', maxWidth: 720, textAlign: 'center' }}>
          <div className="meta" style={{ color: 'var(--be-red)', letterSpacing: '0.16em', marginBottom: 14 }}>
            ERROR 404 · ARTICLE NOT FOUND
          </div>
          <h1 className="h-article" style={{ fontSize: 'clamp(28px, 4.5vw, 44px)', margin: '0 0 16px' }}>
            ไม่พบบทความที่ต้องการ
          </h1>
          <p style={{ fontSize: 16, lineHeight: 1.7, color: 'var(--ink-2)', margin: '0 0 28px' }}>
            ไม่พบบทความในหมวดนี้ อาจมีการย้ายหรือปรับปรุงลิงก์ คุณสามารถกลับไปเลือกอ่านบทความจากคลังความรู้การตลาดได้ครับ
          </p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Link to="/learn" className="btn-pill btn-pill--blue">กลับไปคลังความรู้ (/learn) →</Link>
            <Link to="/learn/marketing" className="btn-pill btn-pill--ghost">อ่านคู่มือ: การตลาดคืออะไร →</Link>
          </div>
        </main>
        <Footer />
      </div>
    );
  }
  if (loading || !post) {
    return (
      <div data-testid="cms-article-loading">
        <Topbar active="learn" />
        <div className="swu-container" style={{ padding: '120px 32px', textAlign: 'center' }}>
          <p className="meta" style={{ color: 'var(--ink-3)' }}>กำลังโหลดบทความ...</p>
        </div>
        <Footer />
      </div>
    );
  }

  let h2Counter = 0;

  return (
    <div data-testid={`cms-article-${slug}`} style={{ overflowX: 'clip' }}>
      <Topbar active="learn" />

      {/* Breadcrumb */}
      <div className="swu-container" style={{ padding: '24px 24px 0' }}>
        <div className="meta" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <Link to="/" style={{ color: 'inherit' }}>HOME</Link>
          <span>/</span>
          <Link to="/learn" style={{ color: 'inherit' }}>LEARN</Link>
          {post.type === 'video' && (
            <>
              <span>/</span>
              <Link to="/learn/videos" style={{ color: 'inherit' }}>VIDEOS</Link>
            </>
          )}
          <span>/</span>
          <span style={{ color: 'var(--be-red)' }}>{post.category || 'INSIGHTS'}</span>
        </div>
      </div>

      {/* Article header */}
      <section className="swu-container" style={{ padding: '32px 24px 40px', maxWidth: 920 }}>
        <div style={{ display: 'flex', gap: 10, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
          <Eyebrow red>● {post.category || 'INSIGHTS'}</Eyebrow>
          <span style={{
            fontSize: 11.5, fontWeight: 600, padding: '2px 10px', borderRadius: 999,
            background: trackInfo.bg, color: trackInfo.fg, border: `1px solid ${trackInfo.border}`,
          }}>
            {trackInfo.label}
          </span>
          <span className="meta" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Clock size={12} aria-hidden="true" /> {post.video_duration || `${post.read_min || 5} MIN READ`}
          </span>
          {post.published_at && (
            <span className="meta">PUBLISHED {String(post.published_at).slice(0, 10)}</span>
          )}
          <button
            type="button"
            onClick={() => {
              const u = `${window.location.origin}/api/share/learn/${post.slug}`;
              copyToClipboard(u, { successMessage: 'คัดลอกลิงก์บทความ พร้อม social preview แล้ว' });
            }}
            data-testid="cms-article-share-top"
            className="meta"
            style={{
              marginLeft: 'auto', background: 'transparent', border: '1px solid var(--ink)',
              borderRadius: 999, padding: '6px 14px', cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink)',
            }}
            title="Copy share link with social preview"
          >
            SHARE
          </button>
        </div>

        <h1 className="h-article" style={{ fontSize: 'clamp(32px, 5vw, 54px)', lineHeight: 1.15 }}>
          {post.title}
        </h1>
        {post.title_en && (
          <p style={{ fontFamily: 'var(--mono)', fontSize: 14, fontStyle: 'italic', color: 'var(--ink-3)', margin: '18px 0 0' }}>
            {post.title_en}
          </p>
        )}
        {post.excerpt && (
          <p className="lede" style={{ fontSize: 18, marginTop: 22, color: 'var(--ink-2)' }}>
            {post.excerpt}
          </p>
        )}
        {(post.authors || []).length > 0 && (
          <p data-testid="article-byline" style={{ margin: '20px 0 0', fontSize: 15, color: 'var(--ink-2)' }}>
            โดย{' '}
            {post.authors.map((a, i) => (
              <React.Fragment key={a.slug}>
                {i > 0 && (i === post.authors.length - 1 ? ' และ ' : ', ')}
                <FacultyLink person={a} />
              </React.Fragment>
            ))}
          </p>
        )}
      </section>

      {/* Hero Video Player or Preparing Banner for type === 'video' */}
      {(mainYtId || post.type === 'video') && (
        <div className="swu-container" style={{ padding: '0 24px 40px', maxWidth: 920 }} data-testid="article-video-hero">
          {mainYtId ? (
            <div style={{ position: 'relative', paddingTop: '56.25%', borderRadius: 16, overflow: 'hidden', border: '1px solid var(--ink)', background: '#000' }}>
              <iframe
                src={`https://www.youtube.com/embed/${mainYtId}`}
                title={post.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }}
              />
            </div>
          ) : (
            <div style={{
              borderRadius: 16,
              padding: '28px 24px',
              background: 'linear-gradient(135deg, #14213D 0%, #243B67 100%)',
              color: '#fff',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
            }}>
              <div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontFamily: 'var(--mono)', fontSize: 12, opacity: 0.9 }}>
                  <Play size={15} aria-hidden="true" /> SWU MKT VIDEO CLASS {post.video_duration ? `· ${post.video_duration}` : ''}
                </div>
                <div className="serif" style={{ fontSize: 22, marginTop: 6 }}>
                  วิดีโอบทเรียนกำลังเตรียมอัปโหลด — สามารถอ่านโครงสร้างบทเรียน สรุปเนื้อหา และลองเครื่องมือจริงด้านล่างได้เลย
                </div>
              </div>
              <Link to="/learn/videos" className="btn-pill btn-pill--blue" style={{ background: '#fff', color: '#14213D' }}>
                ดูวิดีโอสอนทั้งหมด →
              </Link>
            </div>
          )}
        </div>
      )}

      {/* Cover image (only if not duplicated as fallback video thumb) */}
      {post.cover_image && (
        <div className="swu-container" style={{ padding: '0 24px 44px', maxWidth: 920 }}>
          <figure style={{ margin: 0 }}>
            <img src={post.cover_image} alt={post.title}
                 style={{ width: '100%', maxHeight: 500, objectFit: 'cover', borderRadius: 16, border: '1px solid var(--ink)' }} />
            {post.cover_caption && (
              <figcaption style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--ink-3)', marginTop: 10, textTransform: 'uppercase', letterSpacing: '0.14em' }}>
                {post.cover_caption}
              </figcaption>
            )}
          </figure>
        </div>
      )}

      {/* Media gallery — extra multi-image + additional YouTube embeds */}
      {(post.media || []).length > 0 && (
        <section className="swu-container" data-testid="cms-article-media" style={{ padding: '0 24px 44px', maxWidth: 920 }}>
          <div className="meta" style={{ marginBottom: 14, color: 'var(--ink-3)' }}>● MEDIA ({(post.media || []).length})</div>
          <div style={{ display: 'grid', gap: 20, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))' }}>
            {(post.media || []).map((m, i) => {
              if (m.kind === 'youtube') {
                const id = youtubeId(m.src);
                if (!id || id === mainYtId) return null;
                return (
                  <figure key={i} data-testid={`cms-media-yt-${i}`} style={{ margin: 0, gridColumn: '1 / -1', minWidth: 0 }}>
                    <div style={{ position: 'relative', paddingTop: '56.25%', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--ink)' }}>
                      <iframe src={`https://www.youtube.com/embed/${id}`} title={m.alt || `YouTube video ${i + 1}`} allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }} />
                    </div>
                  </figure>
                );
              }
              if (!m.src) return null;
              return (
                <figure key={i} data-testid={`cms-media-img-${i}`} style={{ margin: 0, minWidth: 0 }}>
                  <img src={m.src} alt={m.alt || `รูปประกอบ ${i + 1}`} loading="lazy" style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', borderRadius: 12, border: '1px solid var(--ink)', display: 'block' }} />
                </figure>
              );
            })}
          </div>
        </section>
      )}

      {/* Table of Contents */}
      {headings.length >= 2 && (
        <aside className="swu-container" style={{ padding: '0 24px 28px', maxWidth: 760 }} data-testid="article-toc">
          <div style={{ background: 'var(--paper)', border: '1px solid var(--rule, #D4D4D8)', borderRadius: 12, padding: '16px 20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontFamily: 'var(--mono)', fontWeight: 700, marginBottom: 10, color: 'var(--ink)' }}>
              <ListOrdered size={15} aria-hidden="true" /> สารบัญเนื้อหา ({headings.length} หัวข้อ)
            </div>
            <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 6 }}>
              {headings.map((h) => (
                <li key={h.id} style={{ fontSize: 14.5, lineHeight: 1.5 }}>
                  <a href={`#${h.id}`} style={{ color: 'var(--ink-2)', textDecoration: 'none' }}>{h.text}</a>
                </li>
              ))}
            </ol>
          </div>
        </aside>
      )}

      {/* Body */}
      <section className="swu-container" style={{ padding: '0 24px 56px', maxWidth: 760 }}>
        <article className="cms-article-body" data-testid="cms-article-body" style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
          <ReactMarkdown
            components={{
              h1: ({ node, ...p }) => (
                <h1 className="serif" style={{ fontSize: 'clamp(26px, 3.4vw, 38px)', letterSpacing: '-0.015em', lineHeight: 1.15, margin: '44px 0 20px' }} {...p} />
              ),
              h2: ({ node, ...p }) => {
                const secId = `sec-${h2Counter++}`;
                return <h2 id={secId} className="serif" style={{ fontSize: 'clamp(22px, 2.6vw, 30px)', letterSpacing: '-0.01em', lineHeight: 1.2, margin: '38px 0 16px', scrollMarginTop: 84 }} {...p} />;
              },
              h3: ({ node, ...p }) => (
                <h3 className="serif" style={{ fontSize: 'clamp(19px, 2vw, 23px)', margin: '28px 0 12px', fontWeight: 600 }} {...p} />
              ),
              p: ({ node, ...p }) => (
                <p style={{ fontSize: 17, lineHeight: 1.78, color: 'var(--ink)', margin: '0 0 22px' }} {...p} />
              ),
              ul: ({ node, ...p }) => <ul style={{ paddingLeft: 24, margin: '0 0 22px' }} {...p} />,
              ol: ({ node, ...p }) => <ol style={{ paddingLeft: 24, margin: '0 0 22px' }} {...p} />,
              li: ({ node, ...p }) => <li style={{ fontSize: 17, lineHeight: 1.78, color: 'var(--ink)', marginBottom: 8 }} {...p} />,
              blockquote: ({ node, ...p }) => (
                <blockquote style={{ borderLeft: '4px solid var(--be-red)', padding: '12px 22px', margin: '28px 0', background: 'rgba(229,57,53,0.04)', fontStyle: 'italic', fontSize: 17.5, lineHeight: 1.7, color: 'var(--ink)' }} {...p} />
              ),
              a: ({ node, href, children, ...p }) => {
                if (href && href.startsWith('/')) {
                  return <Link to={href} style={{ color: 'var(--be-red)', borderBottom: '1px solid var(--be-red)', textDecoration: 'none', overflowWrap: 'anywhere' }}>{children}</Link>;
                }
                return <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--be-red)', borderBottom: '1px solid var(--be-red)', overflowWrap: 'anywhere' }} {...p}>{children}</a>;
              },
              strong: ({ node, ...p }) => <strong style={{ fontWeight: 600, color: 'var(--ink)' }} {...p} />,
              code: ({ node, ...p }) => <code style={{ background: '#f3f3f1', padding: '2px 6px', borderRadius: 4, fontSize: 14, fontFamily: 'var(--mono)' }} {...p} />,
              hr: () => <hr style={{ border: 'none', borderTop: '1px solid var(--ink-3)', margin: '36px 0' }} />,
              table: ({ node, ...p }) => (
                <div style={{ overflowX: 'auto', maxWidth: '100%', margin: '0 0 22px' }}>
                  <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 420 }} {...p} />
                </div>
              ),
            }}
          >
            {post.body_md || ''}
          </ReactMarkdown>
        </article>
      </section>

      {/* Academic Citation & Knowledge Graph Entity Binding Card */}
      {(post.slug === 'marketing' || (post.same_as || []).length > 0 || (post.citations || []).length > 0) && (() => {
        const yearStr = (post.published_at || new Date().toISOString()).slice(0, 4);
        const authorTxt = (post.authors || []).length
          ? post.authors.map((a) => a.display_name_th || a.name_th).join(', ')
          : 'สาขาวิชาการตลาด คณะบริหารธุรกิจเพื่อสังคม มหาวิทยาลัยศรีนครินทรวิโรฒ';
        const canonUrl = `${CANONICAL_ORIGIN}/learn/${post.slug}`;
        const apaCitation = `${authorTxt}. (${yearStr}). ${post.title}. SWU MKT · คณะบริหารธุรกิจเพื่อสังคม มหาวิทยาลัยศรีนครินทรวิโรฒ. ${canonUrl}`;
        const sameAsLabel = (u) => {
          if (u.includes('th.wikipedia.org')) return 'วิกิพีเดียภาษาไทย: การตลาด';
          if (u.includes('en.wikipedia.org')) return 'Wikipedia: Marketing';
          if (u.includes('wikidata.org')) return 'Wikidata (Q39809)';
          return u;
        };
        return (
          <section className="swu-container" style={{ padding: '0 24px 36px', maxWidth: 760 }} data-testid="article-academic-cite">
            <div style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 14, padding: '20px 22px', display: 'grid', gap: 14 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div style={{ fontFamily: 'var(--mono)', fontSize: 11.5, fontWeight: 700, letterSpacing: '0.08em', color: '#1E3A8A' }}>
                  ● ACADEMIC CITATION &amp; KNOWLEDGE GRAPH
                </div>
                <button
                  type="button"
                  data-testid="article-copy-apa"
                  onClick={() => copyToClipboard(apaCitation, { successMessage: 'คัดลอกรูปแบบอ้างอิง APA แล้ว' })}
                  className="btn-pill btn-pill--ghost"
                  style={{ padding: '5px 14px', fontSize: 12.5, borderColor: '#94A3B8' }}
                >
                  คัดลอกอ้างอิง APA
                </button>
              </div>
              <div style={{ fontSize: 13.5, lineHeight: 1.65, color: '#334155', background: '#fff', border: '1px solid #E2E8F0', borderRadius: 10, padding: '12px 14px', overflowWrap: 'anywhere' }}>
                <strong style={{ display: 'block', fontSize: 12, color: '#64748B', marginBottom: 4 }}>วิธีอ้างอิงบทความนี้ (APA Style):</strong>
                {apaCitation}
              </div>
              {Array.isArray(post.same_as) && post.same_as.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: '#475569' }}>เชื่อมโยงสารานุกรมสากล (sameAs):</span>
                  {post.same_as.map((u) => (
                    <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="chip"
                       style={{ fontSize: 12, textDecoration: 'none', color: '#1D4ED8', background: '#EFF6FF', borderColor: '#BFDBFE' }}>
                      {sameAsLabel(u)} ↗
                    </a>
                  ))}
                </div>
              )}
            </div>
          </section>
        );
      })()}

      {/* Self-Selling Conversion Box (for organic SEO & video visitors) */}
      <section className="swu-container" style={{ padding: '0 24px 56px', maxWidth: 760 }} data-testid="article-self-sell-cta">
        <div style={{ background: 'linear-gradient(135deg, #14213D 0%, #1F355E 100%)', color: '#fff', borderRadius: 16, padding: '28px 24px' }}>
          <div style={{ fontFamily: 'var(--mono)', fontSize: 11, letterSpacing: '0.12em', color: '#93C5FD', textTransform: 'uppercase' }}>
            ● {toolCta.eyebrow}
          </div>
          <h2 className="serif" style={{ fontSize: 'clamp(24px, 3vw, 30px)', margin: '10px 0 8px', color: '#fff', lineHeight: 1.2 }}>
            {toolCta.title}
          </h2>
          <p style={{ fontSize: 15, lineHeight: 1.65, color: '#E2E8F0', margin: '0 0 20px', maxWidth: '58ch' }}>
            {toolCta.desc}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <Link to={toolCta.path} className="btn-pill btn-pill--blue" style={{ background: '#00A9CE', color: '#fff' }}>
              <Sparkles size={14} aria-hidden="true" /> {toolCta.cta}
            </Link>
            <Link to={toolCta.secondaryPath} className="btn-pill btn-pill--ghost" style={{ borderColor: 'rgba(255,255,255,0.4)', color: '#fff' }}>
              {toolCta.secondaryCta}
            </Link>
            <Link to="/register" className="btn-pill btn-pill--ghost" style={{ borderColor: 'rgba(255,255,255,0.25)', color: '#fff' }}>
              สมัครใช้งานฟรี →
            </Link>
          </div>
        </div>
      </section>

      {/* Related Articles & Video Lessons Cluster */}
      {relatedCluster.length > 0 && (
        <section className="swu-container" style={{ padding: '0 24px 56px', maxWidth: 920 }} data-testid="article-related-grid">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="meta" style={{ color: 'var(--be-red)' }}>● อ่านและดูต่อในเรื่องที่เกี่ยวข้อง</div>
              <h2 className="serif" style={{ fontSize: 26, margin: '4px 0 0' }}>บทความ & วิดีโอการตลาดแนะนำ</h2>
            </div>
            <Link to="/learn/videos" className="link-arrow link-arrow--red" style={{ fontSize: 13.5 }}>
              ไปหน้า Video Academy →
            </Link>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 240px), 1fr))', gap: 16 }}>
            {relatedCluster.map((rx) => {
              const rTrack = TRACK_META[inferTrack(rx)] || TRACK_META.academic;
              return (
                <Link key={rx.slug} to={`/learn/${rx.slug}`} className="card-modern" style={{ textDecoration: 'none', color: 'inherit', padding: 18, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span className="chip" style={{ fontSize: 10 }}>{rx.type === 'video' ? '▶ VIDEO' : rx.category}</span>
                    <span style={{ fontSize: 10.5, fontWeight: 600, padding: '1px 7px', borderRadius: 999, background: rTrack.bg, color: rTrack.fg }}>
                      {rTrack.short}
                    </span>
                  </div>
                  <h3 className="serif" style={{ fontSize: 17, lineHeight: 1.25, margin: 0 }}>{rx.title}</h3>
                  <span className="meta" style={{ marginTop: 'auto', color: 'var(--logo-blue)' }}>
                    {rx.type === 'video' ? 'ดูวิดีโอ →' : 'อ่านต่อ →'}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Tags */}
      {(post.tags || []).length > 0 && (
        <section className="swu-container" style={{ padding: '0 24px 48px', maxWidth: 760 }}>
          <div className="meta" style={{ marginBottom: 12 }}>● TAGS</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(post.tags || []).map(t => <span key={t} className="chip" style={{ fontSize: 12 }}>{t}</span>)}
          </div>
        </section>
      )}

      {/* Share + Back to Learn */}
      <section className="swu-container" style={{ padding: '0 24px 80px', maxWidth: 760, display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', justifyContent: 'space-between' }}>
        <ShareBar kind="learn" idOrSlug={post.slug} title={post.title} compact />
        <Link to="/learn" className="btn-pill btn-pill--ghost" data-testid="cms-article-back">← All Articles</Link>
        <button
          type="button"
          onClick={() => {
            const u = `${window.location.origin}/api/share/learn/${post.slug}`;
            copyToClipboard(u, { successMessage: 'คัดลอกลิงก์บทความ พร้อม social preview แล้ว' });
          }}
          data-testid="cms-article-share-bottom"
          className="btn-pill btn-pill--blue"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', border: 'none' }}
        >
          แชร์บทความนี้ →
        </button>
      </section>

      <Footer />
    </div>
  );
};

export default CmsArticleView;
