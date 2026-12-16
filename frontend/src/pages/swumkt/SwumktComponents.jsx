import React from 'react';
import { Link } from 'react-router-dom';
import '@/pages/swumkt-design.css';
import { SWU_LOGO_URL } from '@/pages/brand-equity/be-components';
import UnifiedTopbar from '@/components/UnifiedTopbar';

// Real SWU/MKT logo (bitmap). Defaults to a generous size so the wordmark reads clearly.
export const SwuLogo = ({ size = 56 }) => (
  <Link to="/" className="topbar__logo" aria-label="SWU MKT — Marketing Research"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
    <img src={SWU_LOGO_URL}
         alt="SWU MKT"
         style={{ height: size, width: 'auto', display: 'block' }}/>
  </Link>
);

export const Eyebrow = ({ children, red, dot, pulse, green }) => (
  <span className={`eyebrow ${red ? 'eyebrow--red' : ''}`}>
    {dot && <span className={`dot ${green ? 'dot--green' : ''} ${pulse ? 'dot--pulse' : ''}`}></span>}
    {children}
  </span>
);

/**
 * Topbar — legacy wrapper for swumkt pages. Renders UnifiedTopbar.
 */
export const Topbar = ({ active }) => (
  <UnifiedTopbar active={active}/>
);

export const Footer = () => (
  <footer className="footer">
    <div className="swu-container">
      <div className="footer__cols">
        <div className="footer__brand">
          <SwuLogo size={28} />
          <p>Consumer Insight & Foresight Lab โดยสาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ — เห็นในสิ่งที่ตลาดยังไม่เห็น ด้วยเครื่องมือวิจัยมาตรฐานวิชาการที่ทุกแบรนด์ใช้ได้ฟรี</p>
        </div>
        <div className="footer__col">
          <h5>Explore</h5>
          <ul>
            <li><Link to="/">Homepage</Link></li>
            <li><Link to="/showcase">Brand Showcase</Link></li>
            <li><Link to="/learn">Knowledge Hub</Link></li>
            <li><Link to="/people">Faculty · คณาจารย์</Link></li>
            <li><Link to="/publications">Publications</Link></li>
            <li><Link to="/announcements">ประชาสัมพันธ์</Link></li>
            <li><Link to="/natummai">น่าทำไหม · แกะอาชีพด้วยตัวเลขจริง</Link></li>
            <li><a href="https://www.youtube.com/@natummai" target="_blank" rel="noopener noreferrer">YouTube @natummai ↗</a></li>
            <li><Link to="/alumni">Alumni · ศิษย์เก่า</Link></li>
            <li><Link to="/about/swu-marketing">About SWU MKT</Link></li>
          </ul>
        </div>
        <div className="footer__col">
          <h5>Tools</h5>
          <ul>
            <li><Link to="/market-research">เครื่องมือวิจัยทั้งหมด</Link></li>
            <li><Link to="/brand-monitor">Brand Image Monitor</Link></li>
            <li><Link to="/brand-equity">Brand Health Check</Link></li>
            <li><Link to="/market-research/conjoint-analysis">Conjoint Analysis</Link></li>
            <li><Link to="/market-research/customer-value">Customer Value Lab</Link></li>
            <li><Link to="/market-research/customer-journey">Customer Journey</Link></li>
            <li><Link to="/surveys">Survey Builder</Link></li>
            <li><Link to="/projects">Kanban Projects</Link></li>
          </ul>
        </div>
        <div className="footer__col">
          <h5>Learn</h5>
          <ul>
            <li><Link to="/learn/marketing">การตลาดคืออะไร (Pillar)</Link></li>
            <li><Link to="/learn/videos">วิดีโอสอนการตลาดฟรี</Link></li>
            <li><Link to="/learn/sme-marketing-playbook">SME Marketing Playbook</Link></li>
            <li><Link to="/learn/brand-equity">Brand Equity</Link></li>
            <li><Link to="/learn/conjoint-analysis">Conjoint Analysis</Link></li>
          </ul>
        </div>
        <div className="footer__col">
          <h5>Account</h5>
          <ul>
            <li><Link to="/login">Sign in</Link></li>
            <li><Link to="/register">Register</Link></li>
            <li><Link to="/dashboard">Dashboard · งานของฉัน</Link></li>
            <li><Link to="/people">Contact · ติดต่อคณาจารย์</Link></li>
            <li><Link to="/privacy" data-testid="footer-privacy-link">Privacy · ข้อมูลส่วนบุคคล</Link></li>
          </ul>
        </div>
      </div>
      <div className="footer__bottom">
        <span>© {new Date().getFullYear()} SWU MKT · Department of Marketing, Srinakharinwirot University</span>
        <span>BANGKOK · OPEN RESEARCH</span>
      </div>
    </div>
  </footer>
);

// BrandLogo — supports real uploaded logo from API, falls back to initial + gradient.
// `brand` may contain { name, logo_url } and `identity.visual_assets` may contain a logo asset
// with { kind:'logo', image_base64, mime_type }. `gradient` is a number 1-5 for the fallback class.
export const BrandLogo = ({ brand, identity, initial, gradient = 1, size = 'md' }) => {
  const cls = size === 'lg' ? 'blogo blogo--lg' : size === 'xl' ? 'blogo blogo--xl' : 'blogo';

  // Public endpoints now send `image_url` (a path into /api/media) rather than
  // base64, so the logo is cached by the browser instead of riding inside every
  // JSON response. Accept a site-relative path as well as an absolute URL.
  const logoAsset = (identity?.visual_assets || []).find(a => a?.kind === 'logo');
  const assetLogo = logoAsset?.image_url
    || (logoAsset?.image_base64
      ? `data:${logoAsset.mime_type || 'image/png'};base64,${logoAsset.image_base64}`
      : null);
  const isSrc = (s) => typeof s === 'string' && /^(https?:\/\/|\/|data:image\/)/i.test(s.trim());
  const externalLogo = isSrc(brand?.logo_url) ? brand.logo_url : null;
  const src = externalLogo || assetLogo;

  if (src) {
    return (
      <div className={`${cls} blogo--g${gradient}`}
           style={{ background: '#fff', overflow: 'hidden', border: '1px solid var(--rule)' }}>
        <img src={src} alt={brand?.name || 'logo'}
             loading="lazy" decoding="async"
             style={{ width: '100%', height: '100%', objectFit: 'cover' }}/>
      </div>
    );
  }
  const ch = initial || (brand?.name || '?').slice(0, 1);
  return <div className={`${cls} blogo--g${gradient}`}>{ch}</div>;
};

export const StatusPill = ({ kind = 'green', children }) => (
  <span className={`pill pill--${kind}`}>
    <span className="dot"></span>
    {children}
  </span>
);

export const ScoreRing = ({ value }) => {
  const deg = (value / 100) * 360;
  return (
    <div className="score-ring" style={{ '--deg': deg + 'deg' }}>
      <span>{value}</span>
    </div>
  );
};

// Hash a brand id/name to a stable gradient 1-5 so each brand keeps the same color
export const gradientForBrand = (key = '') => {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return (Math.abs(h) % 5) + 1;
};
