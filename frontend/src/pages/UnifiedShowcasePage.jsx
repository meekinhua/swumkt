import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { BeTopbar, BeLoading, SWU_LOGO_URL } from './brand-equity/be-components';
import copyToClipboard from '../lib/clipboard';
import './brand-equity/brand-equity-styles.css';
import { useSiteText } from '@/hooks/useSiteText';
import useDocumentMeta from '@/hooks/useDocumentMeta';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const getStudyHref = (item) => {
  if (!item) return '/showcase';
  if (item.method === 'brand_equity') return `/showcase/${item.share_token}`;
  if (item.method === 'brand_monitor') return item.url || `/brand-monitor?industry=${item.slug || item.id}`;
  return `/conjoint/results/${item.id}`;
};

const SHOWCASE_BRAND_FAQ = [
  {
    q: 'เช็กภาพลักษณ์แบรนด์และเปรียบเทียบคะแนนแบรนด์ไทยได้ที่ไหน?',
    a: 'สามารถดูได้ฟรีในหน้า Showcase นี้ทันที ทั้งส่วน Brand Image Monitor ที่ติดตามภาพลักษณ์ 36 หมวดอุตสาหกรรม 269 แบรนด์ไทยแบบเรียลไทม์ และคลังงานวิจัย Brand Equity ที่เปิดผลสำรวจเทียบคู่แข่งไว้แบบสาธารณะ',
  },
  {
    q: 'Brand Equity ต่างจาก Brand Image Monitor อย่างไร?',
    a: 'Brand Equity วัดความแข็งแรงของแบรนด์เชิงลึกจากแบบสอบถาม 4 มิติตามกรอบ David Aaker (Awareness · Perceived Quality · Identity vs Image · Loyalty) ส่วน Brand Image Monitor วัดภาพจำ กระแสข่าว ความนิยมแอป และวิกฤต 12 เดือนจาก Secondary Data บนอินเทอร์เน็ตโดยไม่ต้องแจกแบบสอบถาม',
  },
  {
    q: 'ข้อมูลภาพลักษณ์แบรนด์ 36 หมวดมาจากแหล่งไหนบ้าง?',
    a: 'รวบรวมจากแหล่งข้อมูลสาธารณะ 8 ช่องทาง ได้แก่ Google News ภาษาไทย, Bing News, กระทู้ชุมชน Pantip, ข่าวต่างประเทศ (Global EN Press), Google & YouTube Suggest (คำค้นหา/คู่แข่ง vs/ปัญหา), เรตติ้ง Apple App Store Thailand, Wikipedia Pageviews และความจำข่าววิกฤตย้อนหลัง 12 เดือน โดยคัดกรองสื่อค่ายตัวเองออกอัตโนมัติ',
  },
  {
    q: 'เจ้าของแบรนด์ SME หรือนิสิตสามารถสร้างงานวิจัยแบรนด์เองฟรีได้ไหม?',
    a: 'ทำได้ฟรี 100% บนแพลตฟอร์ม SWU MKT ทั้งเครื่องมือสร้างแบบสอบถาม Brand Health Check (/brand-equity) สำหรับเก็บข้อมูลลูกค้าจริง และเครื่องมือ Brand Image Monitor (/brand-monitor) ที่กดโหมด Custom Compare เพื่อเทียบแบรนด์ที่สนใจได้ทันที',
  },
];

// ────────────────────────────────────────────────────────────────────────────
// Editorial Monogram — deterministic logo fallback
// ────────────────────────────────────────────────────────────────────────────
const MONO_PALETTE = ['#0E5538', '#C8102E', '#1D3557', '#0A0A0A', '#B45309', '#4338CA', '#0369A1', '#6D28D9'];

const hashStr = (s = '') => Array.from(String(s)).reduce((a, c) => a + c.charCodeAt(0), 0);

const BrandMark = ({ topic, logoUrl, size = 56 }) => {
  const t = String(topic || '').trim();
  const initial = (t || '?').charAt(0).toUpperCase();
  const bg = MONO_PALETTE[hashStr(t) % MONO_PALETTE.length];

  return (
    <div
      style={{
        width: size, height: size, flexShrink: 0,
        border: '1px solid rgba(10,10,10,0.10)',
        overflow: 'hidden', position: 'relative',
      }}
      data-testid="brand-mark"
    >
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={t}
          loading="lazy"
          decoding="async"
          width={size}
          height={size}
          style={{ width: '100%', height: '100%', objectFit: 'cover',
                   background: '#fff', transition: 'transform 400ms ease' }}
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
        />
      ) : (
        <div style={{
          width: '100%', height: '100%',
          background: `linear-gradient(135deg, ${bg} 0%, rgba(10,10,10,0.65) 100%)`,
          color: '#FAFAFA',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'IBM Plex Serif, serif',
          fontSize: Math.round(size * 0.42), fontWeight: 600,
          letterSpacing: '-0.02em',
          position: 'relative',
        }}>
          <span style={{ position: 'relative', zIndex: 1 }}>{initial}</span>
          {/* Subtle noise overlay */}
          <div style={{
            position: 'absolute', inset: 0,
            background: 'radial-gradient(circle at 30% 20%, rgba(255,255,255,0.15) 0%, transparent 60%)',
            pointerEvents: 'none',
          }}/>
        </div>
      )}
    </div>
  );
};

// ────────────────────────────────────────────────────────────────────────────
// Method tag
// ────────────────────────────────────────────────────────────────────────────
const METHOD_STYLE = {
  brand_equity:  { bg: 'rgba(14,85,56,0.10)',  fg: '#0E5538', accent: '#0E5538', fallbackShort: 'BE' },
  conjoint:      { bg: 'rgba(200,16,46,0.10)', fg: '#C8102E', accent: '#C8102E', fallbackShort: 'CJ' },
  brand_monitor: { bg: 'rgba(29,78,216,0.10)', fg: '#1D4ED8', accent: '#1D4ED8', fallbackShort: 'BM' },
};

const MethodTag = ({ method, short }) => {
  const st = METHOD_STYLE[method] || METHOD_STYLE.conjoint;
  return (
    <span
      data-testid={`method-tag-${method}`}
      style={{
        display: 'inline-flex', alignItems: 'center',
        padding: '4px 9px', fontSize: 10, letterSpacing: '0.14em',
        fontWeight: 700, fontFamily: 'JetBrains Mono, monospace',
        background: st.bg,
        color:      st.fg,
        textTransform: 'uppercase',
      }}
    >
      {short || st.fallbackShort}
    </span>
  );
};

// ────────────────────────────────────────────────────────────────────────────
// Study card — asymmetric 3-col grid
// ────────────────────────────────────────────────────────────────────────────
const ShowcaseCard = ({ item, accent }) => {
  const st = METHOD_STYLE[item.method] || METHOD_STYLE.conjoint;
  const href = getStudyHref(item);
  const subline = item.method === 'brand_equity'
    ? `${item.response_count || 0} responses${item.competitors?.length ? ' · ' + item.competitors.slice(0, 2).join(' · ') : ''}`
    : item.method === 'brand_monitor'
      ? `${item.brands_count || 0} แบรนด์${item.leader?.name ? ` · นำโดย ${item.leader.name} (${item.leader.score})` : ''}`
      : `${item.attributes_count || 0} attributes${item.category ? ' · ' + item.category : ''}`;

  return (
    <Link
      to={href}
      data-testid={`showcase-card-${item.method}-${item.id}`}
      className="group"
      style={{
        textAlign: 'left', cursor: 'pointer', background: '#FFFFFF',
        border: '1px solid rgba(10,10,10,0.15)',
        padding: 0, minHeight: 260, position: 'relative',
        display: 'flex', flexDirection: 'column',
        textDecoration: 'none', color: 'inherit',
        transition: 'all 320ms cubic-bezier(.2,.8,.2,1)',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = 'translateY(-4px)';
        e.currentTarget.style.boxShadow = '0 16px 40px rgba(0,0,0,0.08)';
        e.currentTarget.style.borderColor = 'rgba(10,10,10,0.55)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = 'none';
        e.currentTarget.style.boxShadow = 'none';
        e.currentTarget.style.borderColor = 'rgba(10,10,10,0.15)';
      }}
    >
      {/* Top accent line */}
      <div style={{ height: 3, background: st.accent, flexShrink: 0 }}/>

      <div style={{ padding: '24px 24px 20px', display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <MethodTag method={item.method} short={item.method_short} />
          {item.ready === false && (
            <span style={{ fontSize: 9, color: '#8A8A8A', fontFamily: 'JetBrains Mono', letterSpacing: '0.12em' }}>
              COLLECTING
            </span>
          )}
          {accent && (
            <span style={{ fontSize: 9, color: '#0A0A0A', fontFamily: 'JetBrains Mono',
                           letterSpacing: '0.12em', fontWeight: 700 }}>
              {accent}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
          <BrandMark topic={item.topic} logoUrl={item.logo_url} size={56}/>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 style={{
              fontFamily: 'IBM Plex Serif, serif',
              fontSize: 22, fontWeight: 500, margin: 0,
              lineHeight: 1.15, letterSpacing: '-0.01em',
              color: '#0A0A0A', overflow: 'hidden',
              display: '-webkit-box', WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
            }}>
              {item.topic || item.title || '(untitled)'}
            </h3>
            {item.category && (
              <div style={{ fontSize: 10, color: '#8A8A8A', fontFamily: 'JetBrains Mono',
                            letterSpacing: '0.10em', marginTop: 4, textTransform: 'uppercase' }}>
                {item.category}
              </div>
            )}
          </div>
        </div>

        <p style={{ margin: 0, fontSize: 13, color: '#4A4A4A', lineHeight: 1.55, flex: 1 }}>
          {item.description || subline}
        </p>
      </div>

      <div style={{
        padding: '14px 24px', borderTop: '1px solid rgba(10,10,10,0.10)',
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        fontSize: 10, color: '#4A4A4A',
        fontFamily: 'JetBrains Mono, monospace', letterSpacing: '0.14em',
        textTransform: 'uppercase',
      }}>
        <span>{item.method_label}</span>
        <span style={{ transition: 'transform 280ms ease' }} className="group-hover:translate-x-1">
          OPEN →
        </span>
      </div>
    </Link>
  );
};

// ────────────────────────────────────────────────────────────────────────────
// Featured topic — full-width Tetris split panel
// ────────────────────────────────────────────────────────────────────────────
const FeaturedTopicCard = ({ topic }) => (
  <div
    data-testid={`featured-topic-${topic.topic}`}
    style={{
      gridColumn: '1 / -1',
      display: 'grid', gridTemplateColumns: 'minmax(0,1fr)',
      gap: 1, background: 'rgba(10,10,10,0.15)',
      border: '1px solid rgba(10,10,10,0.15)',
      overflow: 'hidden', margin: '8px 0',
    }}
    className="md:!grid-cols-[5fr_7fr]"
  >
    {/* LEFT: editorial intro */}
    <div style={{
      background: '#FAFAFA', padding: '36px 32px',
      display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
      gap: 24, position: 'relative', minHeight: 260,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <BrandMark topic={topic.topic} logoUrl={topic.logo_url} size={72}/>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 10, fontFamily: 'JetBrains Mono', color: '#0A0A0A',
                        letterSpacing: '0.18em', fontWeight: 700, marginBottom: 8 }}>
            ★ FEATURED · {topic.methods_count} METHODS
          </div>
          <h2 style={{
            margin: 0, fontFamily: 'IBM Plex Serif, serif',
            fontSize: 'clamp(28px, 3.6vw, 40px)', fontWeight: 600,
            lineHeight: 1.05, letterSpacing: '-0.02em', color: '#0A0A0A',
          }}>{topic.topic}</h2>
          {topic.category && (
            <div style={{ fontSize: 11, color: '#4A4A4A', marginTop: 6, fontFamily: 'JetBrains Mono',
                          letterSpacing: '0.10em', textTransform: 'uppercase' }}>
              {topic.category}
            </div>
          )}
        </div>
      </div>
      <p style={{ fontSize: 14, color: '#4A4A4A', lineHeight: 1.65, margin: 0,
                  paddingTop: 24, borderTop: '1px solid rgba(10,10,10,0.10)' }}>
        ศึกษาด้วย <strong style={{ color: '#0A0A0A' }}>{topic.methods_count} วิธีต่างกัน</strong> — เทียบกันได้ว่า survey-based กับ choice-based ให้ insight อะไรไม่เหมือนกันบน topic เดียว
      </p>
    </div>

    {/* RIGHT: method tiles */}
    <div style={{
      background: '#FFFFFF', padding: '36px 32px',
      display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12,
    }}>
      {topic.studies.map(s => (
        <Link
          key={`${s.method}-${s.id}`}
          to={getStudyHref(s)}
          data-testid={`featured-method-${s.method}-${s.id}`}
          style={{
            padding: '20px 18px', background: '#FAFAFA',
            border: '1px solid rgba(10,10,10,0.15)',
            textAlign: 'left', cursor: 'pointer',
            display: 'flex', flexDirection: 'column', gap: 10,
            textDecoration: 'none', color: 'inherit',
            transition: 'all 240ms ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = '#FFFFFF';
            e.currentTarget.style.borderColor = '#0A0A0A';
            e.currentTarget.style.transform = 'translateY(-2px)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = '#FAFAFA';
            e.currentTarget.style.borderColor = 'rgba(10,10,10,0.15)';
            e.currentTarget.style.transform = 'none';
          }}
        >
          <MethodTag method={s.method} short={s.method_short}/>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#0A0A0A',
                        fontFamily: 'IBM Plex Sans Thai, sans-serif' }}>
            {s.method_label}
          </div>
          <div style={{ fontSize: 11, color: '#4A4A4A', fontFamily: 'JetBrains Mono',
                        letterSpacing: '0.08em' }}>
            {s.method === 'brand_equity'
              ? `${s.response_count || 0} RESPONSES`
              : `${s.attributes_count || 0} ATTRIBUTES`}
          </div>
          <div style={{ marginTop: 'auto', fontSize: 10, color: '#0A0A0A',
                        fontFamily: 'JetBrains Mono', letterSpacing: '0.14em', fontWeight: 700 }}>
            OPEN →
          </div>
        </Link>
      ))}
    </div>
  </div>
);

// ────────────────────────────────────────────────────────────────────────────
// Methods primer — dark slab
// ────────────────────────────────────────────────────────────────────────────
const MethodsPrimer = () => (
  <section style={{
    marginTop: 80, padding: '64px 32px',
    background: '#0A0A0A', color: '#FAFAFA',
    display: 'grid', gap: 48,
    gridTemplateColumns: 'minmax(0,1fr)',
  }} className="md:!grid-cols-[4fr_8fr] md:!p-16 md:!gap-16">
    <div>
      <div style={{ fontSize: 10, fontFamily: 'JetBrains Mono', letterSpacing: '0.18em',
                     opacity: 0.6, marginBottom: 12, fontWeight: 700 }}>
        METHODS PRIMER · 01 — 03
      </div>
      <h3 style={{ fontFamily: 'IBM Plex Serif, serif', fontSize: 'clamp(28px, 4vw, 44px)',
                   fontWeight: 500, margin: 0, lineHeight: 1.08, letterSpacing: '-0.02em',
                   color: '#FAFAFA' }}>
        เลือกใช้วิธีไหน<br/>กับงานวิจัยของคุณ?
      </h3>
      <p style={{ fontSize: 13, lineHeight: 1.7, marginTop: 24, opacity: 0.7, maxWidth: 360 }}>
        สามวิธีจับคนละมุมของตลาด — survey วัดสถานะปัจจุบัน,
        conjoint ทำนาย trade-off และ Brand Monitor ส่องสัญญาณจริงจากอินเทอร์เน็ตแบบเรียลไทม์
      </p>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 32 }}>
      <div style={{ borderTop: '2px solid rgba(244,240,234,0.3)', paddingTop: 20 }}>
        <div style={{ fontSize: 11, fontFamily: 'JetBrains Mono', letterSpacing: '0.18em',
                       color: '#7FB39A', marginBottom: 14, fontWeight: 700 }}>
          01 · BRAND EQUITY
        </div>
        <h4 style={{ fontSize: 22, margin: '0 0 16px', fontFamily: 'IBM Plex Serif, serif',
                     fontWeight: 500, letterSpacing: '-0.01em', color: '#FAFAFA' }}>
          Aaker 4-Dimension Framework
        </h4>
        <p style={{ fontSize: 13, opacity: 0.78, lineHeight: 1.7, margin: 0 }}>
          วัด <strong style={{ color: '#FAFAFA' }}>สถานะ</strong> ของแบรนด์ผ่าน 4 มิติ:
          Awareness · Perceived Quality · Identity vs Image · Loyalty.
          เหมาะกับงานที่ต้องการ snapshot ภาพรวมและเทียบกับคู่แข่งบนแกนเดียวกัน
        </p>
      </div>
      <div style={{ borderTop: '2px solid rgba(244,240,234,0.3)', paddingTop: 20 }}>
        <div style={{ fontSize: 11, fontFamily: 'JetBrains Mono', letterSpacing: '0.18em',
                       color: '#E89BA3', marginBottom: 14, fontWeight: 700 }}>
          02 · CONJOINT ANALYSIS
        </div>
        <h4 style={{ fontSize: 22, margin: '0 0 16px', fontFamily: 'IBM Plex Serif, serif',
                     fontWeight: 500, letterSpacing: '-0.01em', color: '#FAFAFA' }}>
          Choice-Based Trade-off
        </h4>
        <p style={{ fontSize: 13, opacity: 0.78, lineHeight: 1.7, margin: 0 }}>
          วัด <strong style={{ color: '#FAFAFA' }}>trade-off</strong> ของผู้บริโภคโดยให้เลือก profile
          ที่มี attribute ต่างกัน. ระบบคำนวณ <em>part-worth utilities</em>
          ทำให้รู้ว่า attribute ไหนสำคัญสุด และตั้งราคา/ออกแบบสินค้าใหม่ได้แม่นยำ
        </p>
      </div>
      <div style={{ borderTop: '2px solid rgba(244,240,234,0.3)', paddingTop: 20 }}>
        <div style={{ fontSize: 11, fontFamily: 'JetBrains Mono', letterSpacing: '0.18em',
                       color: '#93C5FD', marginBottom: 14, fontWeight: 700 }}>
          03 · BRAND IMAGE MONITOR
        </div>
        <h4 style={{ fontSize: 22, margin: '0 0 16px', fontFamily: 'IBM Plex Serif, serif',
                     fontWeight: 500, letterSpacing: '-0.01em', color: '#FAFAFA' }}>
          Secondary Data Radar (ไม่ต้องเก็บแบบสอบถาม)
        </h4>
        <p style={{ fontSize: 13, opacity: 0.78, lineHeight: 1.7, margin: 0 }}>
          ติดตาม <strong style={{ color: '#FAFAFA' }}>ภาพจำและกระแสจริง</strong> จากข่าวออนไลน์,
          Google/YouTube Suggest, Wikipedia, แผนภาพ Brand Associations (POP/POD)
          และความจำวิกฤตย้อนหลัง 12 เดือนแบบอัตโนมัติ
        </p>
      </div>
    </div>
  </section>
);

// ────────────────────────────────────────────────────────────────────────────
// Editor's Pick — magazine-cover hero between page hero and catalog
// ────────────────────────────────────────────────────────────────────────────
const EditorPickHero = ({ pick, study }) => {
  const isBE = study.method === 'brand_equity';
  const href = getStudyHref(study);
  const headline = pick.headline || study.topic || study.title || '(featured)';
  const subhead  = pick.subhead  || study.description || (isBE
    ? `Brand Equity study · ${study.response_count || 0} responses${study.category ? ' · ' + study.category : ''}`
    : `Conjoint Analysis · ${study.attributes_count || 0} attributes${study.category ? ' · ' + study.category : ''}`);
  const imgSrc = pick.image_base64
    ? `data:${pick.image_mime || 'image/png'};base64,${pick.image_base64}`
    : (pick.image_url || null);

  return (
    <section
      data-testid="showcase-editor-pick"
      style={{
        marginTop: 64, position: 'relative',
        display: 'grid', gap: 0,
        gridTemplateColumns: 'minmax(0, 1fr)',
        background: '#FFFFFF',
        border: '1px solid rgba(10,10,10,0.15)',
        overflow: 'hidden',
      }}
      className="md:!grid-cols-[6fr_6fr]"
    >
      {/* IMAGE side */}
      <div style={{
        position: 'relative', minHeight: 320,
        background: imgSrc ? '#0A0A0A' : `linear-gradient(135deg, ${isBE ? '#0E5538' : '#C8102E'} 0%, #1D3557 100%)`,
        overflow: 'hidden',
      }}>
        {imgSrc && (
          <img src={imgSrc} alt={headline}
               style={{ width: '100%', height: '100%', objectFit: 'cover',
                        position: 'absolute', inset: 0,
                        opacity: 0.92,
                        transition: 'transform 700ms ease, opacity 400ms ease' }}/>
        )}
        {/* Diagonal stripe overlay for editorial feel */}
        <div style={{
          position: 'absolute', inset: 0,
          background: 'linear-gradient(135deg, transparent 0%, transparent 55%, rgba(10,10,10,0.45) 100%)',
        }}/>
        <div style={{
          position: 'absolute', top: 20, left: 20,
          display: 'flex', gap: 8, alignItems: 'center',
          background: '#0A0A0A', color: '#FFFFFF',
          padding: '7px 12px', fontSize: 10,
          fontFamily: 'JetBrains Mono, monospace',
          letterSpacing: '0.18em', fontWeight: 700,
        }}>
          <span style={{ width: 6, height: 6, background: '#F6C445', borderRadius: '50%' }}/>
          EDITOR'S PICK · 01
        </div>
      </div>

      {/* TEXT side */}
      <div style={{
        padding: '40px 32px 32px',
        display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
        gap: 20, position: 'relative', minHeight: 320,
      }}>
        <div style={{
          position: 'absolute', top: 0, left: 0, right: 0, height: 4,
          background: isBE ? '#0E5538' : '#C8102E',
        }}/>
        <div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 18 }}>
            <MethodTag method={study.method} short={study.method_short}/>
            {study.category && (
              <span style={{ fontSize: 10, color: '#8A8A8A', fontFamily: 'JetBrains Mono',
                             letterSpacing: '0.14em', textTransform: 'uppercase' }}>
                {study.category}
              </span>
            )}
          </div>
          <h2 style={{
            margin: 0, fontFamily: 'IBM Plex Serif, serif',
            fontSize: 'clamp(28px, 4vw, 44px)', fontWeight: 500,
            lineHeight: 1.05, letterSpacing: '-0.025em', color: '#0A0A0A',
          }}>
            {headline}
          </h2>
          <p style={{ marginTop: 18, marginBottom: 0, fontSize: 15,
                      color: '#4A4A4A', lineHeight: 1.65,
                      fontFamily: 'IBM Plex Sans Thai, sans-serif' }}>
            {subhead}
          </p>
        </div>
        <Link
          to={href}
          data-testid="editor-pick-open-btn"
          style={{
            alignSelf: 'flex-start',
            padding: '13px 22px', fontSize: 11, fontWeight: 700,
            fontFamily: 'JetBrains Mono, monospace', letterSpacing: '0.18em',
            background: '#0A0A0A', color: '#FFFFFF', border: 'none',
            textDecoration: 'none', display: 'inline-block',
            cursor: 'pointer', transition: 'all 200ms ease',
            textTransform: 'uppercase',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = isBE ? '#0E5538' : '#C8102E'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = '#0A0A0A'; }}
        >
          ดูงานวิจัยฉบับเต็ม →
        </Link>
      </div>
    </section>
  );
};

// ────────────────────────────────────────────────────────────────────────────
// MAIN
// ────────────────────────────────────────────────────────────────────────────
const UnifiedShowcasePage = () => {
  const t = useSiteText();

  const [data, setData] = useState(null);
  const [landing, setLanding] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('brand_equity');
  const [bmGroup, setBmGroup] = useState('featured');
  const [searchParams] = useSearchParams();

  useEffect(() => {
    const initialTab = searchParams.get('tab');
    if (initialTab && ['all', 'brand_equity', 'conjoint', 'brand_monitor'].includes(initialTab)) {
      setTab(initialTab);
    }
    (async () => {
      try {
        const [r, l] = await Promise.all([
          axios.get(`${API}/showcase/index`),
          axios.get(`${API}/cms/landing`),
        ]);
        setData(r.data);
        setLanding(l.data);
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    })();
  }, [searchParams]);

  const showcaseTitle = t(
    'seo.showcase.title',
    'วิจัยแบรนด์ & ภาพลักษณ์แบรนด์ไทย (Brand Equity · Brand Image Monitor · Conjoint) | SWU MKT Showcase',
  );
  const showcaseDesc = t(
    'seo.showcase.description',
    'รวมคลังวิจัยแบรนด์ไทยเปิดสาธารณะ วัดคุณค่าแบรนด์ (Brand Equity ตามกรอบ Aaker), ส่องภาพลักษณ์แบรนด์เรียลไทม์ 36 หมวด 269 แบรนด์ (Brand Image Monitor) และ Conjoint Analysis โดยสาขาการตลาด มศว',
  );
  const showcaseKeywords =
    'แบรนด์, ภาพลักษณ์แบรนด์, วิจัยแบรนด์, วัดแบรนด์, คุณค่าแบรนด์, Brand Equity, Brand Image Monitor, วิเคราะห์แบรนด์ไทย, เปรียบเทียบแบรนด์, Conjoint Analysis, การตลาด มศว';
  const showcaseUrl = typeof window !== 'undefined' ? `${window.location.origin}/showcase` : 'https://swumkt.org/showcase';

  const showcaseJsonLd = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://swumkt.org';
    const beList = data?.brand_equity || [];
    const bmList = data?.brand_monitor || [];
    const cjList = data?.conjoint || [];
    const listPool = [
      ...beList.slice(0, 10),
      ...bmList.filter((x) => x.featured).slice(0, 10),
      ...cjList.slice(0, 10),
    ].slice(0, 30);

    return {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'CollectionPage',
          name: showcaseTitle,
          description: showcaseDesc,
          url: showcaseUrl,
          inLanguage: 'th-TH',
          keywords: showcaseKeywords,
          about: [
            'Brand Equity',
            'Brand Image',
            'Brand Positioning',
            'Brand Monitoring',
            'Conjoint Analysis',
            'Market Research Thailand',
          ],
          publisher: {
            '@type': 'Organization',
            name: 'สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ (SWU Marketing)',
            url: origin,
            logo: {
              '@type': 'ImageObject',
              url: SWU_LOGO_URL,
            },
          },
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'หน้าหลัก · การตลาด มศว', item: `${origin}/` },
            { '@type': 'ListItem', position: 2, name: 'Showcase วิจัยแบรนด์ & การตลาด', item: showcaseUrl },
          ],
        },
        ...(listPool.length > 0
          ? [{
              '@type': 'ItemList',
              name: 'คลังงานวิจัยแบรนด์ไทยและ Brand Image Monitor',
              numberOfItems: listPool.length,
              itemListElement: listPool.map((it, idx) => ({
                '@type': 'ListItem',
                position: idx + 1,
                name: it.topic || it.title || it.slug || 'Brand Research',
                url: `${origin}${getStudyHref(it)}`,
              })),
            }]
          : []),
        {
          '@type': 'FAQPage',
          mainEntity: SHOWCASE_BRAND_FAQ.map((f) => ({
            '@type': 'Question',
            name: f.q,
            acceptedAnswer: {
              '@type': 'Answer',
              text: f.a,
            },
          })),
        },
      ],
    };
  }, [data, showcaseTitle, showcaseDesc, showcaseKeywords, showcaseUrl]);

  useDocumentMeta({
    title: showcaseTitle,
    description: showcaseDesc,
    keywords: showcaseKeywords,
    url: showcaseUrl,
    image: t('seo.showcase.ogImage', SWU_LOGO_URL),
    type: 'website',
    jsonLd: showcaseJsonLd,
  });

  if (loading) {
    return (
      <div style={{ background: '#FFFFFF', minHeight: '100vh' }}>
        <BeTopbar subtitle="PUBLIC SHOWCASE" active="showcase" />
        <BeLoading text="กำลังโหลด showcase..."/>
      </div>
    );
  }
  if (!data) return null;

  const featured = data.featured_topics || [];
  const beItems  = data.brand_equity || [];
  const cjItems  = data.conjoint || [];
  const bmItems  = data.brand_monitor || [];
  const bmGroups = data.brand_monitor_groups || [];
  const totals   = data.totals || {};
  const visibleBmItems = (() => {
    if (bmGroup === 'all') return bmItems;
    if (bmGroup === 'featured') {
      const f = bmItems.filter((x) => x.featured);
      return f.length > 0 ? f : bmItems.slice(0, 8);
    }
    return bmItems.filter((x) => x.group === bmGroup);
  })();
  const pick     = landing?.showcase_editor_pick;
  const pickStudy = (() => {
    if (!pick?.enabled || !pick?.study_id) return null;
    if (pick.study_method === 'brand_equity') return beItems.find(b => b.id === pick.study_id) || null;
    if (pick.study_method === 'conjoint')     return cjItems.find(c => c.id === pick.study_id) || null;
    return null;
  })();

  const filteredCombined = (() => {
    if (tab === 'brand_equity')  return beItems;
    if (tab === 'conjoint')      return cjItems;
    if (tab === 'brand_monitor') return bmItems;
    return [...beItems, ...cjItems, ...bmItems].sort((a, b) =>
      (b.updated_at || '').localeCompare(a.updated_at || '')
    );
  })();

  const handleShare = () => {
    const origin = window.location.origin;
    copyToClipboard(`${origin}/api/share/showcase-index`, {
      successMessage: 'คัดลอกลิงก์แชร์แล้ว — paste ลง FB / LINE / Slack ได้',
    });
  };

  return (
    <div style={{ background: '#FFFFFF', minHeight: '100vh', color: '#0A0A0A' }}>
      <BeTopbar subtitle="PUBLIC SHOWCASE" active="showcase" />

      <div style={{ maxWidth: 1440, margin: '0 auto', padding: '0 24px' }} className="md:!px-12">

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* HERO — bento split (text 8 / stats 4)                           */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        <section
          data-testid="showcase-hero"
          style={{
            display: 'grid', gap: 1, background: 'rgba(10,10,10,0.15)',
            borderBottom: '1px solid rgba(10,10,10,0.15)',
            gridTemplateColumns: 'minmax(0, 1fr)',
            marginTop: 32, paddingBottom: 0,
          }}
          className="md:!grid-cols-[8fr_4fr]"
        >
          {/* Text panel */}
          <div style={{ background: '#FAFAFA', padding: '48px 32px 48px 0' }}
               className="md:!pr-12 md:!py-20">
            <div style={{ fontSize: 11, fontFamily: 'JetBrains Mono', letterSpacing: '0.20em',
                           color: '#0A0A0A', fontWeight: 700, marginBottom: 24,
                           display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ width: 32, height: 1, background: '#0A0A0A' }}/>
              {t('showcase.eyebrow', 'PUBLIC RESEARCH SHOWCASE')}
              <span style={{ color: '#8A8A8A' }}>· {t('showcase.eyebrowNote', 'OPEN ACCESS')}</span>
            </div>
            <h1 style={{
              fontFamily: 'IBM Plex Serif, serif',
              fontSize: 'clamp(40px, 7vw, 88px)',
              lineHeight: 0.98, fontWeight: 500, margin: 0,
              letterSpacing: '-0.035em', color: '#0A0A0A',
            }}>
              Marketing<br/>
              research,<br/>
              <span style={{ fontStyle: 'italic', fontWeight: 400 }}>publicly</span>
              <span style={{
                display: 'inline-block', width: '0.4em', height: '0.4em',
                background: '#C8102E', marginLeft: 8, marginBottom: 6,
                verticalAlign: 'middle',
              }}/>
              <br/>
              <span style={{ color: '#4A4A4A' }}>visible.</span>
            </h1>
            <p style={{
              fontSize: 16, color: '#4A4A4A', lineHeight: 1.6,
              maxWidth: 580, margin: '32px 0 0',
              fontFamily: 'IBM Plex Sans Thai, sans-serif',
            }}>
              คลังวิจัยแบรนด์ไทยจากนักศึกษา <strong style={{ color: '#0A0A0A' }}>SWU Marketing</strong> —
              วัดคุณค่าแบรนด์ (Brand Equity), ส่องภาพลักษณ์แบรนด์ 36 หมวดจาก Secondary Data (Brand Image Monitor) และ Conjoint Analysis — เปิดให้ดูฟรี ไม่ต้อง login
            </p>
            <div style={{ marginTop: 32, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <button
                data-testid="showcase-share-btn"
                onClick={handleShare}
                style={{
                  padding: '13px 22px', fontSize: 11, fontWeight: 700,
                  fontFamily: 'JetBrains Mono, monospace', letterSpacing: '0.18em',
                  background: '#0A0A0A', color: '#FAFAFA', border: 'none',
                  cursor: 'pointer', transition: 'all 200ms ease',
                  textTransform: 'uppercase',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = '#C8102E'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = '#0A0A0A'; }}
                onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(0.98)'; }}
                onMouseUp={(e) => { e.currentTarget.style.transform = 'none'; }}
              >
                ⤴ Share this page
              </button>
              <Link
                to="/brand-monitor"
                data-testid="showcase-open-brand-monitor"
                style={{
                  padding: '13px 22px', fontSize: 11, fontWeight: 700,
                  fontFamily: 'JetBrains Mono, monospace', letterSpacing: '0.18em',
                  background: '#1D4ED8', color: '#FFFFFF',
                  border: '1px solid #1D4ED8',
                  textDecoration: 'none', transition: 'all 200ms ease',
                  textTransform: 'uppercase',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = '#1E40AF'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = '#1D4ED8'; }}
              >
                Brand Monitor Radar →
              </Link>
              <Link
                to="/"
                style={{
                  padding: '13px 22px', fontSize: 11, fontWeight: 700,
                  fontFamily: 'JetBrains Mono, monospace', letterSpacing: '0.18em',
                  background: 'transparent', color: '#0A0A0A',
                  border: '1px solid rgba(10,10,10,0.30)',
                  textDecoration: 'none', transition: 'all 200ms ease',
                  textTransform: 'uppercase',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = '#0A0A0A'; e.currentTarget.style.color = '#FAFAFA'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#0A0A0A'; }}
              >
                ← Back home
              </Link>
            </div>
          </div>

          {/* Stats panel — 2x2 grid with internal borders */}
          <div style={{
            display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1,
            background: 'rgba(10,10,10,0.15)',
          }}>
            {[
              { label: 'TOPICS',       value: totals.topics || 0,        key: 'topics' },
              { label: 'BE STUDIES',   value: totals.brand_equity || 0,  key: 'be-studies' },
              { label: 'CJ STUDIES',   value: totals.conjoint || 0,      key: 'cj-studies' },
              { label: 'RESPONSES',    value: totals.responses || 0,     key: 'be-responses' },
            ].map((s, i) => (
              <div
                key={s.key}
                data-testid={`hero-stat-${s.key}`}
                style={{
                  background: '#FAFAFA', padding: '28px 24px',
                  display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
                  minHeight: 130, position: 'relative',
                }}
              >
                <div style={{
                  fontSize: 'clamp(36px, 4vw, 56px)', fontWeight: 500,
                  color: '#0A0A0A', lineHeight: 1,
                  fontFamily: 'IBM Plex Serif, serif',
                  letterSpacing: '-0.02em', marginBottom: 8,
                }}>
                  {s.value}
                </div>
                <div style={{
                  fontSize: 10, fontFamily: 'JetBrains Mono, monospace',
                  letterSpacing: '0.18em', color: '#4A4A4A', fontWeight: 700,
                }}>
                  {s.label}
                </div>
                <div style={{
                  position: 'absolute', top: 16, right: 16,
                  fontSize: 9, color: '#8A8A8A', fontFamily: 'JetBrains Mono',
                }}>0{i+1}</div>
              </div>
            ))}
          </div>
        </section>

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* EDITOR'S PICK — between hero and featured/catalog              */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        {pickStudy && (
          <EditorPickHero
            pick={landing.showcase_editor_pick}
            study={pickStudy}
          />
        )}

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* FEATURED — full-width split panel                               */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        {featured.length > 0 && (
          <section style={{ marginTop: 72 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, marginBottom: 24,
                          flexWrap: 'wrap', borderBottom: '1px solid rgba(10,10,10,0.15)',
                          paddingBottom: 16 }}>
              <div style={{ fontSize: 11, fontFamily: 'JetBrains Mono', letterSpacing: '0.20em',
                             color: '#0A0A0A', fontWeight: 700 }}>
                §01 · FEATURED
              </div>
              <h2 style={{ fontFamily: 'IBM Plex Serif, serif', fontSize: 'clamp(24px, 3vw, 36px)',
                           fontWeight: 500, margin: 0, letterSpacing: '-0.02em',
                           lineHeight: 1.1 }}>
                เปรียบเทียบ <em>สองวิธี</em> บน topic เดียว
              </h2>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 16 }}>
              {featured.map(t => <FeaturedTopicCard key={t.topic} topic={t}/>)}
            </div>
          </section>
        )}

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* BRAND MONITOR — LIVE SECONDARY DATA RADAR                        */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        {bmItems.length > 0 && (
          <section data-testid="showcase-brand-monitor-section" style={{ marginTop: featured.length > 0 ? 72 : 56 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end',
                          flexWrap: 'wrap', gap: 16, marginBottom: 24,
                          borderBottom: '1px solid rgba(10,10,10,0.15)', paddingBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 11, fontFamily: 'JetBrains Mono', letterSpacing: '0.20em',
                               color: '#1D4ED8', fontWeight: 700 }}>
                  §{featured.length > 0 ? '02' : '01'} · LIVE BRAND RADAR
                </div>
                <h2 style={{ fontFamily: 'IBM Plex Serif, serif', fontSize: 'clamp(24px, 3vw, 36px)',
                             fontWeight: 500, margin: 0, letterSpacing: '-0.02em', lineHeight: 1.1 }}>
                  Brand Image Monitor <em>(Secondary Data)</em>
                </h2>
              </div>
              <Link
                to="/brand-monitor"
                style={{
                  padding: '10px 18px', fontSize: 10.5, fontWeight: 700,
                  fontFamily: 'JetBrains Mono, monospace', letterSpacing: '0.16em',
                  background: '#1D4ED8', color: '#FFFFFF', textDecoration: 'none',
                  textTransform: 'uppercase', transition: 'all 200ms ease',
                }}
              >
                เปิด Brand Monitor เต็มรูปแบบ →
              </Link>
            </div>

            {bmGroups.length > 0 && (
              <div
                data-testid="showcase-bm-groups"
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 20, alignItems: 'center' }}
              >
                {[
                  { key: 'featured', label: `ยอดนิยม (${bmItems.filter((x) => x.featured).length || Math.min(8, bmItems.length)})` },
                  ...bmGroups.map((g) => ({
                    key: g.key,
                    label: `${g.label} (${bmItems.filter((x) => x.group === g.key).length})`,
                  })),
                  { key: 'all', label: `ทั้งหมด (${bmItems.length})` },
                ].map((tabItem) => {
                  const active = bmGroup === tabItem.key;
                  return (
                    <button
                      key={tabItem.key}
                      type="button"
                      data-testid={`showcase-bm-group-${tabItem.key}`}
                      onClick={() => setBmGroup(tabItem.key)}
                      style={{
                        padding: '6px 12px',
                        fontSize: 11,
                        fontWeight: 600,
                        fontFamily: 'IBM Plex Sans Thai, sans-serif',
                        border: active ? '1px solid #1D4ED8' : '1px solid rgba(10,10,10,0.18)',
                        background: active ? '#1D4ED8' : '#FFFFFF',
                        color: active ? '#FFFFFF' : '#27272A',
                        cursor: 'pointer',
                        transition: 'all 180ms ease',
                      }}
                    >
                      {tabItem.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div style={{
              display: 'grid', gap: 16,
              gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
            }}>
              {visibleBmItems.map((it) => (
                <Link
                  key={it.slug || it.id}
                  to={getStudyHref(it)}
                  data-testid={`showcase-bm-card-${it.slug || it.id}`}
                  className="group"
                  style={{
                    textAlign: 'left', cursor: 'pointer', background: '#FFFFFF',
                    border: '1px solid rgba(10,10,10,0.15)', padding: 0,
                    display: 'flex', flexDirection: 'column',
                    textDecoration: 'none', color: 'inherit',
                    transition: 'all 280ms cubic-bezier(.2,.8,.2,1)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.transform = 'translateY(-3px)';
                    e.currentTarget.style.boxShadow = '0 12px 32px rgba(29,78,216,0.10)';
                    e.currentTarget.style.borderColor = '#1D4ED8';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.transform = 'none';
                    e.currentTarget.style.boxShadow = 'none';
                    e.currentTarget.style.borderColor = 'rgba(10,10,10,0.15)';
                  }}
                >
                  <div style={{ height: 3, background: '#1D4ED8' }}/>
                  <div style={{ padding: '20px 20px 16px', display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <MethodTag method="brand_monitor" short="BM"/>
                      {it.leader?.name && (
                        <span style={{
                          fontSize: 10, fontFamily: 'JetBrains Mono, monospace',
                          color: '#0E5538', background: 'rgba(14,85,56,0.08)',
                          padding: '3px 8px', fontWeight: 700,
                        }}>
                          LEADER · {it.leader.name} ({it.leader.score})
                        </span>
                      )}
                    </div>
                    <h3 style={{
                      fontFamily: 'IBM Plex Serif, serif', fontSize: 20, fontWeight: 500,
                      margin: 0, lineHeight: 1.2, color: '#0A0A0A',
                    }}>
                      {it.topic}
                    </h3>
                    <p style={{ margin: 0, fontSize: 12.5, color: '#4A4A4A', lineHeight: 1.5, flex: 1 }}>
                      {it.description}
                    </p>
                    {it.brand_names?.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 4 }}>
                        {it.brand_names.slice(0, 4).map((bn) => (
                          <span key={bn} style={{
                            fontSize: 10, padding: '2px 7px',
                            background: '#F4F4F5', color: '#27272A',
                            fontFamily: 'IBM Plex Sans Thai, sans-serif',
                          }}>
                            {bn}
                          </span>
                        ))}
                        {it.brands_count > 4 && (
                          <span style={{ fontSize: 10, padding: '2px 6px', color: '#71717A', fontFamily: 'JetBrains Mono' }}>
                            +{it.brands_count - 4}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div style={{
                    padding: '12px 20px', borderTop: '1px solid rgba(10,10,10,0.10)',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    fontSize: 10, color: '#1D4ED8', fontWeight: 700,
                    fontFamily: 'JetBrains Mono, monospace', letterSpacing: '0.14em',
                  }}>
                    <span>{it.brands_count || 0} BRANDS TRACKED</span>
                    <span className="group-hover:translate-x-1" style={{ transition: 'transform 220ms ease' }}>
                      OPEN RADAR →
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* STUDY GRID                                                       */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        <section style={{ marginTop: 72 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end',
                        flexWrap: 'wrap', gap: 16, marginBottom: 28,
                        borderBottom: '1px solid rgba(10,10,10,0.15)', paddingBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, flexWrap: 'wrap' }}>
              <div style={{ fontSize: 11, fontFamily: 'JetBrains Mono', letterSpacing: '0.20em',
                             color: '#0A0A0A', fontWeight: 700 }}>
                §0{1 + (featured.length > 0 ? 1 : 0) + (bmItems.length > 0 ? 1 : 0)} · CATALOG
              </div>
              <h2 style={{ fontFamily: 'IBM Plex Serif, serif', fontSize: 'clamp(24px, 3vw, 36px)',
                           fontWeight: 500, margin: 0, letterSpacing: '-0.02em', lineHeight: 1.1 }}>
                งานวิจัยทั้งหมด
              </h2>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 0, border: '1px solid rgba(10,10,10,0.15)' }}>
              {[
                { id: 'all',           label: `ALL · ${beItems.length + cjItems.length + bmItems.length}` },
                { id: 'brand_equity',  label: `BE · ${beItems.length}` },
                { id: 'conjoint',      label: `CJ · ${cjItems.length}` },
                { id: 'brand_monitor', label: `BM · ${bmItems.length}` },
              ].map((t) => (
                <button
                  key={t.id}
                  data-testid={`showcase-tab-${t.id}`}
                  onClick={() => setTab(t.id)}
                  style={{
                    padding: '11px 16px', fontSize: 10.5, fontWeight: 700,
                    fontFamily: 'JetBrains Mono, monospace', letterSpacing: '0.16em',
                    background: tab === t.id ? '#0A0A0A' : 'transparent',
                    color: tab === t.id ? '#FAFAFA' : '#4A4A4A',
                    border: 'none', borderLeft: '1px solid rgba(10,10,10,0.15)',
                    cursor: 'pointer', transition: 'all 200ms ease',
                    textTransform: 'uppercase',
                  }}
                  onMouseEnter={(e) => { if (tab !== t.id) { e.currentTarget.style.background = 'rgba(10,10,10,0.05)'; e.currentTarget.style.color = '#0A0A0A'; } }}
                  onMouseLeave={(e) => { if (tab !== t.id) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#4A4A4A'; } }}
                >{t.label}</button>
              ))}
            </div>
          </div>

          {filteredCombined.length === 0 ? (
            <div style={{ padding: '80px 20px', textAlign: 'center', color: '#8A8A8A',
                          fontFamily: 'JetBrains Mono', letterSpacing: '0.10em', fontSize: 12,
                          border: '1px dashed rgba(10,10,10,0.15)' }}>
              NO STUDIES IN THIS CATEGORY YET
            </div>
          ) : (
            <div style={{
              display: 'grid', gap: 20,
              gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
            }}>
              {filteredCombined.map(it => (
                <ShowcaseCard key={`${it.method}-${it.id}`} item={it}/>
              ))}
            </div>
          )}
        </section>

        <MethodsPrimer />

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* BRAND RESEARCH FAQ & RELATED GUIDES                             */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        <section
          data-testid="showcase-brand-faq"
          style={{
            marginTop: 56, padding: '48px 32px',
            background: '#FAFAFA', border: '1px solid rgba(10,10,10,0.15)',
          }}
        >
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end',
            flexWrap: 'wrap', gap: 16, marginBottom: 28,
            borderBottom: '1px solid rgba(10,10,10,0.12)', paddingBottom: 16,
          }}>
            <div>
              <div style={{
                fontSize: 10.5, fontFamily: 'JetBrains Mono, monospace',
                letterSpacing: '0.18em', color: '#0E5538', fontWeight: 700, marginBottom: 6,
              }}>
                BRAND RESEARCH FAQ & GUIDES
              </div>
              <h2 style={{
                fontFamily: 'IBM Plex Serif, serif', fontSize: 'clamp(22px, 2.8vw, 32px)',
                fontWeight: 500, margin: 0, letterSpacing: '-0.02em', lineHeight: 1.15,
              }}>
                คำถามยอดนิยมเรื่องการวิจัยแบรนด์และวัดภาพลักษณ์แบรนด์ไทย
              </h2>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {[
                { label: 'Brand Monitor (36 หมวด)', to: '/brand-monitor' },
                { label: 'สร้างแบบสำรวจ Brand Equity', to: '/brand-equity' },
                { label: 'ทฤษฎี Brand Equity', to: '/learn/brand-equity' },
                { label: 'สร้างแบรนด์ SME งบจำกัด', to: '/learn/sme-brand-building' },
              ].map((lnk) => (
                <Link
                  key={lnk.to}
                  to={lnk.to}
                  style={{
                    padding: '8px 13px', fontSize: 11.5, fontWeight: 600,
                    fontFamily: 'IBM Plex Sans Thai, sans-serif',
                    background: '#FFFFFF', color: '#0A0A0A',
                    border: '1px solid rgba(10,10,10,0.20)', textDecoration: 'none',
                  }}
                >
                  {lnk.label} →
                </Link>
              ))}
            </div>
          </div>

          <div style={{
            display: 'grid', gap: 16,
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          }}>
            {SHOWCASE_BRAND_FAQ.map((f, idx) => (
              <div
                key={idx}
                style={{
                  background: '#FFFFFF', border: '1px solid rgba(10,10,10,0.12)',
                  padding: '22px 22px',
                }}
              >
                <div style={{
                  fontSize: 10, fontFamily: 'JetBrains Mono, monospace',
                  letterSpacing: '0.14em', color: '#8A8A8A', marginBottom: 8,
                }}>
                  Q0{idx + 1}
                </div>
                <h3 style={{
                  margin: '0 0 10px', fontSize: 16, fontWeight: 600,
                  lineHeight: 1.4, color: '#0A0A0A',
                  fontFamily: 'IBM Plex Sans Thai, sans-serif',
                }}>
                  {f.q}
                </h3>
                <p style={{
                  margin: 0, fontSize: 13.5, lineHeight: 1.65, color: '#4A4A4A',
                  fontFamily: 'IBM Plex Sans Thai, sans-serif',
                }}>
                  {f.a}
                </p>
              </div>
            ))}
          </div>
        </section>

        <footer style={{
          padding: '40px 0', marginTop: 40,
          borderTop: '1px solid rgba(10,10,10,0.15)',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          flexWrap: 'wrap', gap: 12,
          fontSize: 10, color: '#8A8A8A', fontFamily: 'JetBrains Mono',
          letterSpacing: '0.14em', textTransform: 'uppercase',
        }}>
          <span>SWU · MARKETING RESEARCH LAB</span>
          <Link to="/" style={{ color: '#0A0A0A', textDecoration: 'underline' }}>
            ← Back to home
          </Link>
        </footer>
      </div>
    </div>
  );
};

export default UnifiedShowcasePage;
