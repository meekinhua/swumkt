import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/context/AuthContext';
import { SWU_LOGO_URL } from '@/pages/brand-equity/be-components';
import '@/components/unified-topbar.css';

/**
 * Unified Topbar — single source of truth สำหรับ navigation ทั่วทั้งระบบ
 *
 * Behavior:
 * - Auto-detects auth state via useAuth()
 * - Auto-detects role (admin/student/guest) → renders appropriate menu
 * - Mobile-friendly with hamburger drawer
 * - Sticky white with editorial/swiss style matching HomePage
 *
 * Props:
 * - active?: string  — highlight key ('home' | 'learn' | 'people' | 'announcements' | 'showcase'
 *                                   | 'alumni' | 'tools' | 'projects' | 'admin' | 'brand_equity'
 *                                   | 'conjoint' | 'surveys' | ...). When empty or not recognised the
 *                                   highlight is derived from the URL, so a page that forgets the prop
 *                                   still shows where the user is.
 * - subtitle?: string — small line under logo (e.g. "BRAND HEALTH CHECK")
 * - publicMode?: boolean — force guest-style nav even if logged in (e.g. shared public dashboard).
 *                          Default false. When true, hides Tools/Projects/Admin sections.
 */

const PUBLIC_LINKS = [
  { key: 'home',          to: '/',              label: 'หน้าแรก' },
  { key: 'learn',         to: '/learn',         label: 'เรียนรู้' },
  { key: 'people',        to: '/people',        label: 'คณาจารย์' },
  { key: 'announcements', to: '/announcements', label: 'ประชาสัมพันธ์' },
  { key: 'showcase',      to: '/showcase',      label: 'Showcase' },
  { key: 'layoff',        to: '/natummai',      label: 'น่าทำไหม' },
  { key: 'alumni',        to: '/alumni',        label: 'ศิษย์เก่า' },
];

// Which URL prefixes belong to which top-level nav item (used when `active` is not given).
const PATH_SECTIONS = [
  ['/learn', 'learn'], ['/people', 'people'], ['/publications', 'people'],
  ['/announcements', 'announcements'], ['/showcase', 'showcase'], ['/alumni', 'alumni'],
  ['/natummai', 'layoff'], ['/nathammai', 'layoff'], ['/natammai', 'layoff'], ['/if-layoff', 'layoff'], ['/layoff', 'layoff'], ['/na-tham-mai', 'layoff'],
  ['/brand-monitor', 'tools'],
  ['/market-research', 'tools'], ['/brand-equity', 'tools'], ['/surveys', 'tools'],
  ['/research/conjoint', 'tools'], ['/conjoint', 'tools'],
  ['/projects', 'projects'], ['/admin', 'admin'],
];
const sectionForPath = (pathname) => {
  if (pathname === '/') return 'home';
  const hit = PATH_SECTIONS.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  return hit ? hit[1] : '';
};
// 'active' keys that mean "somewhere inside the Tools menu"
const TOOL_KEYS = ['tools', 'brand_equity', 'brand_monitor', 'conjoint', 'surveys', 'customer_journey', 'customer_value', 'customer_behavior'];

// Labels match the research hub (/market-research) cards and the page titles.
const TOOLS_LINKS = [
  { to: '/market-research',                       label: 'ภาพรวมเครื่องมือทั้งหมด', hint: 'ALL' },
  { to: '/brand-monitor',                         label: 'Brand Image Monitor', hint: 'BM' },
  { to: '/brand-equity',                          label: 'Brand Health Check', hint: 'BE' },
  { to: '/market-research/conjoint-analysis',     label: 'Conjoint Analysis', hint: 'CJ' },
  { to: '/market-research/customer-value',         label: 'Customer Value Lab', hint: 'CV' },
  { to: '/market-research/customer-journey',      label: 'Customer Journey',  hint: 'CX' },
  { to: '/market-research/customer-behavior',     label: 'Customer Behavior', hint: 'CB' },
  { to: '/market-research/customer-perception',   label: 'Customer Perception', hint: 'CP' },
  { to: '/surveys',                               label: 'Survey Builder',    hint: 'SV' },
  { to: '/market-research/journal-finder',        label: 'Journal Finder',    hint: 'JF' },
];

const ADMIN_LINKS = [
  { to: '/admin/users',         label: 'Users',         hint: 'จัดการผู้ใช้' },
  { to: '/admin/cms',           label: 'CMS Posts',     hint: 'บทความ/ข่าว' },
  { to: '/admin/cms/landing',   label: 'Landing CMS',   hint: 'หน้าแรก' },
  { to: '/admin/cms/prompts',   label: 'AI Prompts',    hint: 'Template AI' },
  { to: '/admin/notifications', label: 'Notifications', hint: 'แจ้งเตือน' },
  { to: '/admin/llm-prompts',   label: 'LLM Prompts',   hint: 'AI Settings' },
  { to: '/content',             label: 'Content Library', hint: 'คลังเนื้อหา' },
  { to: '/admin/settings',      label: 'Settings',      hint: 'ตั้งค่าระบบ' },
];

// Language switcher — inline, styled to match topbar's editorial/monospace look
const LANGUAGES = [
  { code: 'th', name: 'ไทย',        flag: '🇹🇭' },
  { code: 'en', name: 'English',     flag: '🇬🇧' },
  { code: 'zh', name: '中文',        flag: '🇨🇳' },
  { code: 'ja', name: '日本語',      flag: '🇯🇵' },
  { code: 'ko', name: '한국어',      flag: '🇰🇷' },
  { code: 'my', name: 'မြန်မာ',     flag: '🇲🇲' },
  { code: 'lo', name: 'ລາວ',        flag: '🇱🇦' },
  { code: 'vi', name: 'Tiếng Việt', flag: '🇻🇳' },
];

const LangSwitcher = () => {
  const { i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const onClickOutside = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onEsc = (e) => { if (e.key === 'Escape') setOpen(false); };
    if (open) {
      document.addEventListener('mousedown', onClickOutside);
      document.addEventListener('keydown', onEsc);
    }
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);
  const current = LANGUAGES.find(l => l.code === i18n.language) || LANGUAGES[0];
  const change = (code) => { i18n.changeLanguage(code); setOpen(false); };
  return (
    <div className="utb-dd utb-lang" ref={ref} data-testid="utb-lang-dd">
      <button type="button"
              className={`utb-lang-trigger ${open ? 'is-open' : ''}`}
              onClick={() => setOpen(v => !v)}
              aria-expanded={open}
              aria-label="เปลี่ยนภาษา"
              data-testid="utb-lang-trigger">
        <span className="utb-lang-flag" aria-hidden>{current.flag}</span>
        <span className="utb-lang-code">{current.code.toUpperCase()}</span>
        <span className="utb-chevron" aria-hidden>▾</span>
      </button>
      {open && (
        <div className="utb-dd-menu utb-dd-menu--right" role="menu" data-testid="utb-lang-menu">
          {LANGUAGES.map(l => (
            <button key={l.code} type="button"
                    className={`utb-dd-item ${i18n.language === l.code ? 'utb-dd-item--active' : ''}`}
                    onClick={() => change(l.code)}
                    data-testid={`utb-lang-${l.code}`}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 18 }} aria-hidden>{l.flag}</span>
                <span className="utb-dd-label">{l.name}</span>
              </span>
              {i18n.language === l.code && <span className="utb-dd-hint">✓ ACTIVE</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

const RoleBadge = ({ role }) => {
  if (!role) return null;
  const r = String(role).toLowerCase();
  const styles = {
    admin:   { bg: '#C8102E', label: 'ADMIN' },
    teacher: { bg: '#0E5538', label: 'TEACHER' },
    student: { bg: '#1F3A8A', label: 'STUDENT' },
    user:    { bg: '#1F3A8A', label: 'STUDENT' }, // default authenticated user → treated as STUDENT
  };
  const cfg = styles[r] || { bg: '#3F3F46', label: r.toUpperCase() };
  return (
    <span className="utb-role-badge" style={{ background: cfg.bg }}>
      {cfg.label}
    </span>
  );
};

// ------- Dropdown helper -------
const Dropdown = ({ trigger, children, align = 'left', testid }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const onClickOutside = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onEsc = (e) => { if (e.key === 'Escape') setOpen(false); };
    if (open) {
      document.addEventListener('mousedown', onClickOutside);
      document.addEventListener('keydown', onEsc);
    }
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);
  return (
    <div className="utb-dd" ref={ref} data-testid={testid}>
      <button type="button"
              className={`utb-dd-trigger ${open ? 'is-open' : ''}`}
              onClick={() => setOpen(v => !v)}
              aria-expanded={open}
              data-testid={testid ? `${testid}-trigger` : undefined}>
        {trigger}
        <span className="utb-chevron" aria-hidden>▾</span>
      </button>
      {open && (
        <div className={`utb-dd-menu utb-dd-menu--${align}`}
             role="menu"
             data-testid={testid ? `${testid}-menu` : undefined}
             onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
};

const UnifiedTopbar = ({ active = '', subtitle = '', publicMode = false }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  // Close mobile menu on route change
  useEffect(() => { setMobileOpen(false); }, [location.pathname]);

  // Highlight: explicit prop wins when it names a known item, otherwise derive from the URL.
  const KNOWN_KEYS = [...PUBLIC_LINKS.map(l => l.key), 'projects', 'admin', ...TOOL_KEYS];
  const current = KNOWN_KEYS.includes(active) ? active : sectionForPath(location.pathname);
  const inTools = TOOL_KEYS.includes(current);

  // Keyboard "skip to content": focus <main> (or the first <h1>) of whatever page is showing.
  const skipToContent = (e) => {
    e.preventDefault();
    const target = document.querySelector('main, [role="main"], h1');
    if (target) {
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus();
      target.scrollIntoView({ block: 'start' });
    }
  };

  // Escape closes the mobile drawer
  useEffect(() => {
    if (!mobileOpen) return undefined;
    const onEsc = (e) => { if (e.key === 'Escape') setMobileOpen(false); };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [mobileOpen]);

  const isAdmin = !!user && String(user.role || '').toLowerCase() === 'admin';
  const isLoggedIn = !!user;
  const showInternal = isLoggedIn && !publicMode;

  const handleLogout = async () => {
    try { await logout(); } catch (_) { /* ignore */ }
    navigate('/');
  };

  const initial = (user?.fullName || user?.full_name || user?.email || 'U').trim().charAt(0).toUpperCase();
  const displayName = user?.fullName || user?.full_name || user?.email || '';

  return (
    <header className="utb-root" data-testid="unified-topbar">
      <a href="#main" className="utb-skip" onClick={skipToContent} data-testid="utb-skip">ข้ามไปยังเนื้อหา</a>
      <div className="utb-inner">
        {/* Logo + subtitle */}
        <Link to="/" className="utb-logo" data-testid="utb-logo" aria-label="SWU Marketing Research — home">
          <img src={SWU_LOGO_URL} alt="SWU MKT" className="utb-logo-img"/>
          <span className="utb-logo-text">
            <span className="utb-logo-name">SWU · Marketing Research</span>
            {subtitle && <span className="utb-logo-sub">{subtitle}</span>}
          </span>
        </Link>

        {/* Center nav — desktop only */}
        <nav className="utb-nav" aria-label="หลัก">
          {PUBLIC_LINKS.map(l => (
            <Link key={l.key}
                  to={l.to}
                  className={`utb-link ${l.key === 'layoff' ? 'utb-link--ntm' : ''} ${current === l.key ? 'is-active' : ''}`}
                  aria-current={current === l.key ? 'page' : undefined}
                  data-testid={`utb-nav-${l.key}`}>
              {l.key === 'layoff' ? (
                <>
                  <img src="/images/na-tham-mai/avatar.jpg" alt="" className="utb-ntm-avatar" aria-hidden="true" />
                  <span>น่าทำ<span className="utb-ntm-yellow">ไหม</span></span>
                </>
              ) : l.label}
            </Link>
          ))}

          {showInternal && (
            <Dropdown testid="utb-tools-dd"
                      trigger={<span className={inTools ? 'is-active' : ''}>เครื่องมือ</span>}>
              {TOOLS_LINKS.map(t => (
                <Link key={t.to} to={t.to} className="utb-dd-item" data-testid={`utb-tools-${t.hint.toLowerCase()}`}>
                  <span className="utb-dd-label">{t.label}</span>
                  <span className="utb-dd-hint">{t.hint}</span>
                </Link>
              ))}
            </Dropdown>
          )}

          {showInternal && (
            <Link to="/projects"
                  className={`utb-link ${current === 'projects' ? 'is-active' : ''}`}
                  aria-current={current === 'projects' ? 'page' : undefined}
                  data-testid="utb-nav-projects">
              โปรเจกต์
            </Link>
          )}

          {showInternal && isAdmin && (
            <Dropdown testid="utb-admin-dd"
                      trigger={<span className={current === 'admin' ? 'is-active' : ''}>ผู้ดูแล</span>}>
              {ADMIN_LINKS.map(a => (
                <Link key={a.to} to={a.to} className="utb-dd-item" data-testid={`utb-admin-${a.to.split('/').pop()}`}>
                  <span className="utb-dd-label">{a.label}</span>
                  <span className="utb-dd-hint">{a.hint}</span>
                </Link>
              ))}
            </Dropdown>
          )}
        </nav>

        {/* Right cluster — language + auth controls */}
        <div className="utb-right">
          <LangSwitcher/>
          {!isLoggedIn ? (
            <>
              <Link to="/login" className="utb-btn utb-btn--ghost" data-testid="utb-login-btn">
                เข้าสู่ระบบ
              </Link>
              <Link to="/register" className="utb-btn utb-btn--primary" data-testid="utb-register-btn">
                ลงทะเบียน →
              </Link>
            </>
          ) : (
            <Dropdown testid="utb-user-dd"
                      align="right"
                      trigger={
                        <span className="utb-avatar-cluster">
                          <span className="utb-avatar">{initial}</span>
                          <span className="utb-avatar-label">
                            <span className="utb-avatar-name">{displayName.length > 18 ? displayName.slice(0, 16) + '…' : displayName}</span>
                            <RoleBadge role={user?.role}/>
                          </span>
                        </span>
                      }>
              <div className="utb-dd-header">
                <div className="utb-dd-header-name">{displayName}</div>
                <div className="utb-dd-header-email">{user?.email}</div>
              </div>
              <Link to="/profile" className="utb-dd-item" data-testid="utb-user-profile">
                <span className="utb-dd-label">👤 โปรไฟล์</span>
              </Link>
              <Link to="/profile/notifications" className="utb-dd-item" data-testid="utb-user-notifications">
                <span className="utb-dd-label">🔔 การแจ้งเตือน</span>
              </Link>
              <Link to="/dashboard" className="utb-dd-item" data-testid="utb-user-dashboard">
                <span className="utb-dd-label">📊 Dashboard</span>
              </Link>
              <div className="utb-dd-divider"/>
              <button type="button"
                      className="utb-dd-item utb-dd-item--danger"
                      onClick={handleLogout}
                      data-testid="utb-logout-btn">
                <span className="utb-dd-label">↩ ออกจากระบบ</span>
              </button>
            </Dropdown>
          )}

          {/* Mobile hamburger */}
          <button type="button"
                  className="utb-hamburger"
                  onClick={() => setMobileOpen(v => !v)}
                  aria-label={mobileOpen ? 'ปิดเมนู' : 'เปิดเมนู'}
                  aria-expanded={mobileOpen}
                  aria-controls="utb-mobile-drawer"

                  data-testid="utb-hamburger">
            <span/><span/><span/>
          </button>
        </div>
      </div>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="utb-mobile" id="utb-mobile-drawer" data-testid="utb-mobile-drawer">
          <div className="utb-mobile-section">
            <div className="utb-mobile-label">หน้าหลัก</div>
            {PUBLIC_LINKS.map(l => (
              <Link key={l.key} to={l.to}
                    className={`utb-mobile-link ${l.key === 'layoff' ? 'utb-mobile-link--ntm' : ''} ${current === l.key ? 'is-active' : ''}`}
                    aria-current={current === l.key ? 'page' : undefined}
                    data-testid={`utb-mobile-${l.key}`}>
                {l.key === 'layoff' ? (
                  <>
                    <span className="utb-mobile-ntm-brand">
                      <img src="/images/na-tham-mai/avatar.jpg" alt="" className="utb-ntm-avatar" aria-hidden="true" />
                      <span>น่าทำ<span className="utb-ntm-yellow">ไหม</span></span>
                    </span>
                    <span className="utb-mobile-hint utb-mobile-ntm-hint">YouTube @natummai</span>
                  </>
                ) : l.label}
              </Link>
            ))}
          </div>

          {showInternal && (
            <div className="utb-mobile-section">
              <div className="utb-mobile-label">เครื่องมือ</div>
              {TOOLS_LINKS.map(t => (
                <Link key={t.to} to={t.to} className="utb-mobile-link">
                  {t.label} <span className="utb-mobile-hint">{t.hint}</span>
                </Link>
              ))}
              <Link to="/projects" className="utb-mobile-link">📁 โปรเจกต์</Link>
            </div>
          )}

          {showInternal && isAdmin && (
            <div className="utb-mobile-section">
              <div className="utb-mobile-label">ผู้ดูแล</div>
              {ADMIN_LINKS.map(a => (
                <Link key={a.to} to={a.to} className="utb-mobile-link">
                  {a.label}
                </Link>
              ))}
            </div>
          )}

          <div className="utb-mobile-section">
            <div className="utb-mobile-label">ภาษา</div>
            <LangSwitcher/>
          </div>

          <div className="utb-mobile-section">
            {!isLoggedIn ? (
              <>
                <Link to="/login" className="utb-btn utb-btn--ghost utb-mobile-btn">เข้าสู่ระบบ</Link>
                <Link to="/register" className="utb-btn utb-btn--primary utb-mobile-btn">ลงทะเบียน →</Link>
              </>
            ) : (
              <>
                <div className="utb-mobile-userline">
                  <span className="utb-avatar">{initial}</span>
                  <div>
                    <div className="utb-avatar-name">{displayName}</div>
                    <RoleBadge role={user?.role}/>
                  </div>
                </div>
                <Link to="/profile" className="utb-mobile-link">👤 โปรไฟล์</Link>
                <Link to="/profile/notifications" className="utb-mobile-link">🔔 การแจ้งเตือน</Link>
                <Link to="/dashboard" className="utb-mobile-link">📊 Dashboard</Link>
                <button onClick={handleLogout} className="utb-mobile-link utb-mobile-link--danger">↩ ออกจากระบบ</button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
};

export default UnifiedTopbar;
