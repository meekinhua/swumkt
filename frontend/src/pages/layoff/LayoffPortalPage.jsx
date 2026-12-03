import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import {
  ArrowRight, BookOpen, Briefcase, Calculator, CheckCircle2, Compass,
  Download, Play, Plus, Radar, Send, Settings2, ShieldAlert, Sparkles,
  Trash2, Users,
} from 'lucide-react';
import { Topbar, Footer, Eyebrow } from '@/pages/swumkt/SwumktComponents';
import useDocumentMeta from '@/hooks/useDocumentMeta';
import { useSiteText } from '@/hooks/useSiteText';
import { useAuth } from '@/context/AuthContext';
import { SWU_LOGO_URL } from '@/pages/brand-equity/be-components';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const authHeaders = () => {
  const token = localStorage.getItem('token');
  return token ? { headers: { Authorization: `Bearer ${token}` } } : {};
};

// Thai Labor Protection Act statutory severance days by tenure
function calcSeveranceDays(years) {
  const y = Number(years) || 0;
  if (y < 0.33) return 0; // < 120 days
  if (y < 1) return 30;
  if (y < 3) return 90;
  if (y < 6) return 180;
  if (y < 10) return 240;
  if (y < 20) return 300;
  return 400;
}

const PATH_PLAYBOOKS = {
  career_switch: {
    label: 'ย้ายสายงาน / หางานประจำที่มั่นคงขึ้น',
    steps: [
      'สัปดาห์ที่ 1–2: ล็อกเงินสด คำนวณ Runway และขึ้นทะเบียนประกันสังคมกรณีว่างงาน (ม.33)',
      'สัปดาห์ที่ 3–6: ถอดรหัสทักษะจากงานเดิม ปรับ Positioning & Portfolio ด้วยหลัก STP',
      'สัปดาห์ที่ 7–12: ส่องอุตสาหกรรมเป้าหมายด้วย Brand Image Monitor ก่อนยื่นสมัครงาน/สัมภาษณ์',
    ],
  },
  freelance: {
    label: 'รับงาน Freelance / ที่ปรึกษาอิสระสร้างกระแสเงินสดเร็ว',
    steps: [
      'สัปดาห์ที่ 1–2: จัด Package บริการ 1–2 แบบที่มีขอบเขตชัด ไม่ขายเวลาเป็นชั่วโมง',
      'สัปดาห์ที่ 3–6: ใช้ Brand Image Monitor ส่องแบรนด์ว่าที่ลูกค้า 3–5 รายเพื่อเปิดบทสนทนาขายงาน',
      'สัปดาห์ที่ 7–12: วาง Funnel ปิดลูกค้าแบบ Retainer รายเดือนและระบบส่งมอบซ้ำ (CRM)',
    ],
  },
  own_business: {
    label: 'สร้าง Side-Hustle หรือธุรกิจแรกของตัวเอง',
    steps: [
      'สัปดาห์ที่ 1–2: ห้ามลงเงินค่าชดเชยทั้งก้อนทันที — ส่องคู่แข่งในอุตสาหกรรมที่เล็งไว้ด้วย Brand Radar',
      'สัปดาห์ที่ 3–6: ออกแบบข้อเสนอ 3 ระดับแล้วทดสอบราคาที่ลูกค้ายอมจ่ายจริงด้วย Conjoint Analysis',
      'สัปดาห์ที่ 7–12: เปิดรับ Pre-order / Lead ก่อนผลิตล็อตใหญ่ เพื่อลดความเสี่ยงเงินจม',
    ],
  },
};

const SERVICE_STATUS_STYLE = {
  open: { label: 'เปิดรับคิว', bg: '#ECFDF5', fg: '#065F46', border: '#A7F3D0' },
  waitlist: { label: 'เปิดลงชื่อ Waitlist', bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA' },
  free: { label: 'ใช้งานฟรี', bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' },
};

const LayoffPortalPage = () => {
  const t = useSiteText();
  const { user } = useAuth();
  const isAdmin = !!user && String(user.role || '').toLowerCase() === 'admin';

  const [config, setConfig] = useState(null);
  const [content, setContent] = useState({ articles: [], recommended_videos: [], starter_pillar: null });
  const [contentTab, setContentTab] = useState('all');
  const [loading, setLoading] = useState(true);

  // Interactive 90-day Runway & Pivot Calculator
  const [salary, setSalary] = useState('45000');
  const [tenure, setTenure] = useState('3.5');
  const [savings, setSavings] = useState('150000');
  const [monthlyBurn, setMonthlyBurn] = useState('25000');
  const [goalPath, setGoalPath] = useState('own_business');

  // Lead capture form
  const [leadForm, setLeadForm] = useState({
    name: '',
    email: '',
    line_id: '',
    phone: '',
    current_role: '',
    situation: 'preparing',
    goal_path: 'own_business',
    interested_service: '',
    message: '',
    include_calc: true,
  });
  const [submittingLead, setSubmittingLead] = useState(false);
  const [submittedReceipt, setSubmittedReceipt] = useState(null);

  // Admin panel
  const [showAdmin, setShowAdmin] = useState(false);
  const [adminTab, setAdminTab] = useState('leads');
  const [leads, setLeads] = useState([]);
  const [leadFilter, setLeadFilter] = useState('');
  const [editHero, setEditHero] = useState({ hero_title: '', hero_accent: '', hero_subtitle: '', banner_text: '' });
  const [newSvc, setNewSvc] = useState({ id: '', badge: 'NEW SERVICE', title: '', desc: '', price_label: '', status: 'open', cta_label: 'สนใจบริการนี้ →' });

  useDocumentMeta({
    title: t('seo.if_layoff.title', 'สมมุติว่าโดน layoff · พอร์ทัลเตรียมแผนสำรอง เปลี่ยนอาชีพ & เริ่มธุรกิจ | SWU MKT'),
    description: t(
      'seo.if_layoff.description',
      'เตรียมพร้อมเปลี่ยนอาชีพ คำนวณเงินสำรองและค่าชดเชย รวมคู่มือเอาตัวรอด 90 วัน เริ่มงานอิสระ ทดสอบตลาดก่อนลงทุน และบริการที่ปรึกษาธุรกิจจากสาขาการตลาด มศว',
    ),
    image: t('seo.if_layoff.ogImage', SWU_LOGO_URL),
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: 'สมมุติว่าโดน layoff — Career Transition & Venture Portal | SWU MKT',
      inLanguage: 'th-TH',
    },
  });

  const loadPublic = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, cntRes] = await Promise.all([
        axios.get(`${API}/layoff-portal/config`),
        axios.get(`${API}/layoff-portal/content`),
      ]);
      const cfg = cfgRes.data || {};
      setConfig(cfg);
      setEditHero({
        hero_title: cfg.hero_title || 'สมมุติว่าโดน layoff',
        hero_accent: cfg.hero_accent || '',
        hero_subtitle: cfg.hero_subtitle || '',
        banner_text: cfg.banner_text || '',
      });
      setContent(cntRes.data || { articles: [], recommended_videos: [], starter_pillar: null });
    } catch {
      toast.error('โหลดข้อมูลพอร์ทัลไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLeads = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const qs = leadFilter ? `?status=${encodeURIComponent(leadFilter)}` : '';
      const r = await axios.get(`${API}/layoff-portal/leads${qs}`, authHeaders());
      setLeads(r.data?.items || []);
    } catch {
      /* ignore */
    }
  }, [isAdmin, leadFilter]);

  useEffect(() => {
    loadPublic();
  }, [loadPublic]);

  useEffect(() => {
    if (isAdmin && showAdmin && adminTab === 'leads') {
      loadLeads();
    }
  }, [isAdmin, showAdmin, adminTab, loadLeads]);

  const calc = useMemo(() => {
    const sal = Math.max(0, Number(salary) || 0);
    const yrs = Math.max(0, Number(tenure) || 0);
    const sav = Math.max(0, Number(savings) || 0);
    const burn = Math.max(1000, Number(monthlyBurn) || 1);
    const sevDays = calcSeveranceDays(yrs);
    const sevPay = Math.round((sal / 30) * sevDays);
    // Max Thai SSO Art.33 layoff compensation estimate: 50% of min(salary, 15,000) for up to 6 months
    const ssoMonthly = Math.round(Math.min(sal, 15000) * 0.5);
    const sso6m = ssoMonthly * 6;
    const totalBuffer = sav + sevPay;
    const runwayMonths = Math.round((totalBuffer / burn) * 10) / 10;
    const runwayWithSso = Math.round(((totalBuffer + sso6m) / burn) * 10) / 10;

    let band = { label: 'มั่นคง (≥ 9 เดือน) · มีเวลาปั้นธุรกิจ/เปลี่ยนสายอย่างรอบคอบ', bg: '#ECFDF5', fg: '#065F46' };
    if (runwayMonths < 4) {
      band = { label: 'เร่งด่วน (< 4 เดือน) · เน้นสร้างกระแสเงินสดไวหรือย้ายงานทันที', bg: '#FEF2F2', fg: '#B91C1C' };
    } else if (runwayMonths < 9) {
      band = { label: 'ปานกลาง (4–8.9 เดือน) · ทดสอบไอเดียแบบ Lean ควบคู่หางานสำรอง', bg: '#FFF7ED', fg: '#C2410C' };
    }
    return { sevDays, sevPay, ssoMonthly, totalBuffer, runwayMonths, runwayWithSso, band };
  }, [salary, tenure, savings, monthlyBurn]);

  const selectServiceForLead = (serviceTitle) => {
    setLeadForm((f) => ({ ...f, interested_service: serviceTitle, goal_path: goalPath }));
    const el = document.getElementById('layoff-lead-form');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  const handleSubmitLead = async (e) => {
    e.preventDefault();
    if (!leadForm.name.trim()) {
      toast.error('กรุณากรอกชื่อของคุณ');
      return;
    }
    if (![leadForm.email, leadForm.line_id, leadForm.phone].some((v) => (v || '').trim())) {
      toast.error('กรุณาระบุช่องทางติดต่ออย่างน้อย 1 ช่องทาง (อีเมล, LINE ID หรือเบอร์โทร)');
      return;
    }
    setSubmittingLead(true);
    try {
      const payload = {
        name: leadForm.name,
        email: leadForm.email || null,
        line_id: leadForm.line_id || null,
        phone: leadForm.phone || null,
        current_role: leadForm.current_role,
        situation: leadForm.situation,
        goal_path: leadForm.goal_path,
        interested_service: leadForm.interested_service,
        message: leadForm.message,
        ...(leadForm.include_calc ? {
          runway_months: calc.runwayMonths,
          tenure_years: Number(tenure) || 0,
          severance_days: calc.sevDays,
        } : {}),
      };
      const r = await axios.post(`${API}/layoff-portal/leads`, payload);
      setSubmittedReceipt(r.data);
      setLeadForm((f) => ({ ...f, message: '', interested_service: '' }));
      toast.success('บันทึกคำขอเรียบร้อยแล้ว');
      if (isAdmin) loadLeads();
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'ส่งข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง');
    } finally {
      setSubmittingLead(false);
    }
  };

  const handleSaveHeroLive = async (e) => {
    e.preventDefault();
    try {
      const r = await axios.put(`${API}/layoff-portal/config`, editHero, authHeaders());
      setConfig(r.data);
      toast.success('อัปเดตข้อความพอร์ทัลทันที (ไม่ต้อง Deploy ใหม่)');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'บันทึกไม่สำเร็จ');
    }
  };

  const handleAddService = async (e) => {
    e.preventDefault();
    if (!newSvc.id.trim() || !newSvc.title.trim()) {
      toast.error('กรอก ID และชื่อบริการก่อน');
      return;
    }
    try {
      const nextSvcs = [
        ...(config?.services || []).filter((s) => s.id !== newSvc.id.trim()),
        {
          ...newSvc,
          id: newSvc.id.trim(),
          title: newSvc.title.trim(),
          cta_action: 'lead',
          cta_url: '#layoff-lead-form',
        },
      ];
      const r = await axios.put(`${API}/layoff-portal/config`, { services: nextSvcs }, authHeaders());
      setConfig(r.data);
      setNewSvc({ id: '', badge: 'NEW SERVICE', title: '', desc: '', price_label: '', status: 'open', cta_label: 'สนใจบริการนี้ →' });
      toast.success('เพิ่มบริการใหม่ลงหน้าเว็บทันที');
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'เพิ่มบริการไม่สำเร็จ');
    }
  };

  const handleRemoveService = async (svcId) => {
    try {
      const nextSvcs = (config?.services || []).filter((s) => s.id !== svcId);
      const r = await axios.put(`${API}/layoff-portal/config`, { services: nextSvcs }, authHeaders());
      setConfig(r.data);
      toast.success('ลบบริการเรียบร้อย');
    } catch {
      toast.error('ลบไม่สำเร็จ');
    }
  };

  const handleUpdateLeadStatus = async (leadId, status) => {
    try {
      await axios.patch(`${API}/layoff-portal/leads/${leadId}`, { status }, authHeaders());
      loadLeads();
      toast.success(`อัปเดตสถานะเป็น ${status}`);
    } catch {
      toast.error('อัปเดตสถานะไม่สำเร็จ');
    }
  };

  const handleDeleteLead = async (leadId) => {
    try {
      await axios.delete(`${API}/layoff-portal/leads/${leadId}`, authHeaders());
      loadLeads();
      toast.success('ลบรายการแล้ว');
    } catch {
      toast.error('ลบไม่สำเร็จ');
    }
  };

  const playbook = PATH_PLAYBOOKS[goalPath] || PATH_PLAYBOOKS.own_business;
  const services = config?.services || [];
  const filteredArticles = content.articles || [];
  const filteredVideos = content.recommended_videos || [];

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: '#FAF8F5' }}>
      <Topbar active="layoff" />

      <main id="main" style={{ flex: 1 }}>
        {/* HERO */}
        <section style={{ background: '#111827', color: '#FFFFFF', padding: '52px 0 44px' }} data-testid="layoff-hero">
          <div className="swu-container" style={{ padding: '0 24px' }}>
            {config?.banner_active && config?.banner_text && (
              <div style={{
                display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8,
                padding: '6px 14px', borderRadius: 999, background: 'rgba(217,30,42,0.18)',
                border: '1px solid rgba(253,164,175,0.45)', color: '#FECDD3', fontSize: 12, marginBottom: 18,
              }}>
                <Sparkles size={13} />
                <span>{config.banner_text}</span>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 24 }}>
              <div style={{ maxWidth: 740 }}>
                <div style={{ fontSize: 11.5, fontFamily: 'var(--mono)', letterSpacing: '0.08em', color: '#94A3B8', marginBottom: 10 }}>
                  {config?.eyebrow || 'CAREER PIVOT & SECOND ACT LAB · พื้นที่ตั้งหลักของคนทำงาน'}
                </div>
                <h1 className="h-section" style={{ color: '#FFFFFF', margin: '0 0 10px', lineHeight: 1.15 }}>
                  {config?.hero_title || 'สมมุติว่าโดน layoff'}<br />
                  <span className="italic-accent" style={{ color: '#FDA4AF' }}>
                    {config?.hero_accent || 'วันนี้คุณมีแผนสำรองหรือยัง?'}
                  </span>
                </h1>
                <p style={{ color: '#CBD5E1', fontSize: 16, lineHeight: 1.65, margin: '0 0 22px' }}>
                  {config?.hero_subtitle || 'พื้นที่เตรียมความพร้อมก่อนต้องเปลี่ยนอาชีพ — รวมวิธีคำนวณเงินสำรองและค่าชดเชย คู่มือเปลี่ยนสายงาน เริ่มรับงานอิสระ หรือปั้นธุรกิจแรกด้วยเครื่องมือการตลาดจริง'}
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <a href="#layoff-calculator" className="btn-pill btn-pill--primary" data-testid="layoff-cta-calc">
                    <Calculator size={15} /> คำนวณ Runway & แผน 90 วัน
                  </a>
                  <a href="#layoff-lead-form" className="btn-pill" style={{ background: '#FFFFFF', color: '#111827' }} data-testid="layoff-cta-consult">
                    <Send size={14} /> ปรึกษาเปลี่ยนอาชีพ / ลงชื่อรอรับบริการ
                  </a>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowAdmin((v) => !v)}
                      data-testid="layoff-admin-btn"
                      className="btn-pill"
                      style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: '1px solid rgba(255,255,255,0.28)' }}
                    >
                      <Settings2 size={14} /> จัดการบริการ & Leads ({leads.length || 'Admin'})
                    </button>
                  )}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(120px, 1fr))', gap: 10, minWidth: 260 }}>
                <div style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10, padding: 14 }}>
                  <div style={{ fontSize: 11, fontFamily: 'var(--mono)', color: '#94A3B8' }}>คู่มือเตรียมรับมือ</div>
                  <div className="serif" style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{filteredArticles.length} บท</div>
                </div>
                <div style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10, padding: 14 }}>
                  <div style={{ fontSize: 11, fontFamily: 'var(--mono)', color: '#94A3B8' }}>บริการ & คลินิก</div>
                  <div className="serif" style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>{services.length} โปรแกรม</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ADMIN CONSOLE (Leads + Live Services Editor) */}
        {isAdmin && showAdmin && (
          <section style={{ background: '#F1F5F9', borderBottom: '1px solid var(--rule)', padding: '24px 0' }} data-testid="layoff-admin-drawer">
            <div className="swu-container" style={{ padding: '0 24px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" onClick={() => setAdminTab('leads')}
                          className={`btn-pill ${adminTab === 'leads' ? 'btn-pill--dark' : 'btn-pill--ghost'}`} style={{ fontSize: 12 }}>
                    <Users size={13} /> ลูกค้าที่ฝากข้อมูล (Leads)
                  </button>
                  <button type="button" onClick={() => setAdminTab('services')}
                          className={`btn-pill ${adminTab === 'services' ? 'btn-pill--dark' : 'btn-pill--ghost'}`} style={{ fontSize: 12 }}>
                    <Settings2 size={13} /> แก้ไขข้อความ & เพิ่ม Service สด
                  </button>
                </div>
                {adminTab === 'leads' && (
                  <a href={`${API}/layoff-portal/leads?format=csv`}
                     onClick={(e) => {
                       e.preventDefault();
                       axios.get(`${API}/layoff-portal/leads?format=csv`, { ...authHeaders(), responseType: 'blob' })
                         .then((res) => {
                           const url = URL.createObjectURL(res.data);
                           const a = document.createElement('a');
                           a.href = url; a.download = 'layoff_leads.csv'; a.click();
                         });
                     }}
                     className="btn-pill btn-pill--ghost" style={{ fontSize: 12, background: '#fff' }}>
                    <Download size={13} /> Export Leads CSV
                  </a>
                )}
              </div>

              {adminTab === 'leads' ? (
                <div className="card-modern" style={{ background: '#fff', padding: 16 }}>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                    {['', 'new', 'contacted', 'converted', 'archived'].map((st) => (
                      <button key={st || 'all'} type="button" onClick={() => setLeadFilter(st)}
                              style={{
                                padding: '4px 10px', borderRadius: 99, fontSize: 11.5, cursor: 'pointer',
                                border: '1px solid #CBD5E1', background: leadFilter === st ? '#111827' : '#fff',
                                color: leadFilter === st ? '#fff' : '#334155',
                              }}>
                        {st || 'ทั้งหมด'}
                      </button>
                    ))}
                  </div>
                  {leads.length === 0 ? (
                    <div style={{ fontSize: 13, color: '#64748B', padding: 12 }}>ยังไม่มี Lead ในสถานะนี้</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 8 }}>
                      {leads.map((ld) => (
                        <div key={ld.id} style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: 12, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10 }}>
                          <div style={{ minWidth: 240 }}>
                            <strong>{ld.name}</strong> · <span style={{ fontSize: 12, color: '#475569' }}>{ld.current_role || 'ไม่ระบุตำแหน่ง'}</span>
                            <div style={{ fontSize: 12, color: '#0F172A', marginTop: 3 }}>
                              ติดต่อ: {[ld.email, ld.line_id ? `LINE: ${ld.line_id}` : '', ld.phone].filter(Boolean).join(' · ')}
                            </div>
                            <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>
                              สนใจ: <strong>{ld.interested_service || ld.goal_path}</strong>
                              {ld.runway_months != null ? ` · Runway ${ld.runway_months} เดือน` : ''}
                            </div>
                            {ld.message && <div style={{ fontSize: 12, color: '#334155', marginTop: 4 }}>"{ld.message}"</div>}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <select value={ld.status} onChange={(e) => handleUpdateLeadStatus(ld.id, e.target.value)}
                                    style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '4px 8px', fontSize: 12 }}>
                              <option value="new">new</option>
                              <option value="contacted">contacted</option>
                              <option value="converted">converted</option>
                              <option value="archived">archived</option>
                            </select>
                            <button type="button" onClick={() => handleDeleteLead(ld.id)}
                                    style={{ padding: 6, color: '#DC2626', background: 'none', border: 'none', cursor: 'pointer' }}>
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 14 }}>
                  <form onSubmit={handleSaveHeroLive} className="card-modern" style={{ background: '#fff', padding: 16, display: 'grid', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>แก้ไขข้อความ Hero & Banner สด</strong>
                    <input value={editHero.hero_title} onChange={(e) => setEditHero({ ...editHero, hero_title: e.target.value })}
                           placeholder="Hero Title" style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 13 }} />
                    <input value={editHero.hero_accent} onChange={(e) => setEditHero({ ...editHero, hero_accent: e.target.value })}
                           placeholder="Hero Accent" style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 13 }} />
                    <textarea rows={2} value={editHero.hero_subtitle} onChange={(e) => setEditHero({ ...editHero, hero_subtitle: e.target.value })}
                              style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12.5 }} />
                    <input value={editHero.banner_text} onChange={(e) => setEditHero({ ...editHero, banner_text: e.target.value })}
                           placeholder="Banner Text" style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12.5 }} />
                    <button type="submit" className="btn-pill btn-pill--dark" style={{ fontSize: 12 }}>บันทึกข้อความทันที</button>
                  </form>

                  <form onSubmit={handleAddService} className="card-modern" style={{ background: '#fff', padding: 16, display: 'grid', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>+ เพิ่มบริการใหม่ (Service Catalog)</strong>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <input value={newSvc.id} onChange={(e) => setNewSvc({ ...newSvc, id: e.target.value })}
                             placeholder="id (เช่น resume-clinic)" style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12 }} />
                      <select value={newSvc.status} onChange={(e) => setNewSvc({ ...newSvc, status: e.target.value })}
                              style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12 }}>
                        <option value="open">open</option>
                        <option value="waitlist">waitlist</option>
                        <option value="free">free</option>
                      </select>
                    </div>
                    <input value={newSvc.title} onChange={(e) => setNewSvc({ ...newSvc, title: e.target.value })}
                           placeholder="ชื่อบริการ" style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12.5 }} />
                    <textarea rows={2} value={newSvc.desc} onChange={(e) => setNewSvc({ ...newSvc, desc: e.target.value })}
                              placeholder="รายละเอียดบริการ" style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12.5 }} />
                    <input value={newSvc.price_label} onChange={(e) => setNewSvc({ ...newSvc, price_label: e.target.value })}
                           placeholder="ป้ายราคา/สถานะ (เช่น เริ่มต้น 1,900 บาท)" style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12.5 }} />
                    <button type="submit" className="btn-pill btn-pill--primary" style={{ fontSize: 12 }}>
                      <Plus size={13} /> เพิ่มบริการขึ้นหน้าเว็บ
                    </button>
                  </form>
                </div>
              )}
            </div>
          </section>
        )}

        {/* SECTION 1: INTERACTIVE RUNWAY, SEVERANCE & PIVOT CALCULATOR */}
        <section id="layoff-calculator" style={{ padding: '48px 0', borderBottom: '1px solid var(--rule)', background: '#FFFFFF' }} data-testid="layoff-calculator">
          <div className="swu-container" style={{ padding: '0 24px' }}>
            <div style={{ maxWidth: 680, marginBottom: 24 }}>
              <Eyebrow red>● 90-DAY RUNWAY & PIVOT SIMULATOR</Eyebrow>
              <h2 className="h-section" style={{ marginTop: 10, marginBottom: 8 }}>
                ประเมินฐานการเงินและ <span className="italic-accent">เส้นทางถัดไป</span>
              </h2>
              <p style={{ fontSize: 14.5, color: 'var(--ink-2)', margin: 0 }}>
                จำลองสถานการณ์ล่วงหน้า — รู้ค่าชดเชยตาม พ.ร.บ.คุ้มครองแรงงาน ประกันสังคม ม.33 และจำนวนเดือนที่คุณอยู่ได้โดยไม่กดดัน
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 20 }}>
              {/* Inputs */}
              <div className="card-modern" style={{ padding: 22, display: 'grid', gap: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                    <span>เงินเดือนปัจจุบัน (บาท)</span>
                    <input type="number" min={0} step={1000} value={salary} onChange={(e) => setSalary(e.target.value)}
                           data-testid="calc-salary"
                           style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 14, fontFamily: 'var(--mono)' }} />
                  </label>
                  <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                    <span>อายุงาน (ปี เช่น 3.5)</span>
                    <input type="number" min={0} step={0.5} value={tenure} onChange={(e) => setTenure(e.target.value)}
                           data-testid="calc-tenure"
                           style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 14, fontFamily: 'var(--mono)' }} />
                  </label>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                    <span>เงินสดสำรองที่มี (บาท)</span>
                    <input type="number" min={0} step={5000} value={savings} onChange={(e) => setSavings(e.target.value)}
                           data-testid="calc-savings"
                           style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 14, fontFamily: 'var(--mono)' }} />
                  </label>
                  <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                    <span>รายจ่ายจำเป็น/เดือน (บาท)</span>
                    <input type="number" min={1000} step={1000} value={monthlyBurn} onChange={(e) => setMonthlyBurn(e.target.value)}
                           data-testid="calc-burn"
                           style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 14, fontFamily: 'var(--mono)' }} />
                  </label>
                </div>

                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>เส้นทางที่คุณกำลังมองไว้</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {[
                      ['own_business', 'เริ่มธุรกิจ / Side-Hustle'],
                      ['freelance', 'Freelance / ที่ปรึกษา'],
                      ['career_switch', 'เปลี่ยนสายงานประจำ'],
                    ].map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setGoalPath(k)}
                        style={{
                          padding: '7px 12px',
                          borderRadius: 999,
                          fontSize: 12,
                          cursor: 'pointer',
                          border: goalPath === k ? '1.5px solid #D91E2A' : '1px solid var(--rule)',
                          background: goalPath === k ? '#111827' : '#fff',
                          color: goalPath === k ? '#fff' : 'var(--ink-1)',
                        }}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Output & Playbook */}
              <div className="card-modern" style={{ padding: 22, background: '#FAF8F5', display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="calc-result">
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  <div style={{ background: '#fff', border: '1px solid var(--rule)', borderRadius: 8, padding: 12 }}>
                    <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ink-3)' }}>RUNWAY (เงินสด+ชดเชย)</div>
                    <div className="serif" style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }} data-testid="calc-runway-months">
                      {calc.runwayMonths} เดือน
                    </div>
                  </div>
                  <div style={{ background: '#fff', border: '1px solid var(--rule)', borderRadius: 8, padding: 12 }}>
                    <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ink-3)' }}>ค่าชดเชย ({calc.sevDays} วัน)</div>
                    <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
                      {calc.sevPay.toLocaleString()} ฿
                    </div>
                  </div>
                  <div style={{ background: '#fff', border: '1px solid var(--rule)', borderRadius: 8, padding: 12 }}>
                    <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ink-3)' }}>รวม ม.33 (สูงสุด 6 ด.)</div>
                    <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
                      {calc.runwayWithSso} เดือน
                    </div>
                  </div>
                </div>

                <div style={{ padding: '8px 12px', borderRadius: 8, background: calc.band.bg, color: calc.band.fg, fontSize: 12.5, fontWeight: 600 }}>
                  {calc.band.label}
                </div>

                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
                    แผนปฏิบัติการ 90 วัน ({playbook.label}):
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 5, fontSize: 13, color: 'var(--ink-2)' }}>
                    {playbook.steps.map((st, idx) => <li key={idx}>{st}</li>)}
                  </ul>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 'auto', paddingTop: 6 }}>
                  <Link to="/brand-monitor" className="btn-pill btn-pill--ghost" style={{ fontSize: 12, background: '#fff' }}>
                    <Radar size={13} /> ส่องตลาดด้วย Brand Monitor →
                  </Link>
                  <button
                    type="button"
                    onClick={() => selectServiceForLead('Career & Business Pivot Clinic (ปรึกษา 1-on-1)')}
                    className="btn-pill btn-pill--primary"
                    style={{ fontSize: 12 }}
                  >
                    ส่งตัวเลขนี้ให้ทีมช่วยวางแผน ↓
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: CURATED CONTENT & VIDEO ACADEMY */}
        <section id="layoff-content" style={{ padding: '48px 0' }} data-testid="layoff-content">
          <div className="swu-container" style={{ padding: '0 24px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, marginBottom: 24 }}>
              <div>
                <Eyebrow red>● PLAYBOOKS & VIDEO LESSONS</Eyebrow>
                <h2 className="h-section" style={{ marginTop: 10, marginBottom: 4 }}>
                  คลังความรู้เตรียมพร้อม <span className="italic-accent">เปลี่ยนอาชีพ & สร้างรายได้ใหม่</span>
                </h2>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {[
                  ['all', `ทั้งหมด (${filteredArticles.length + filteredVideos.length})`],
                  ['articles', `บทความ (${filteredArticles.length})`],
                  ['videos', `วิดีโอสอนการตลาด (${filteredVideos.length})`],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setContentTab(k)}
                    className={`btn-pill ${contentTab === k ? 'btn-pill--dark' : 'btn-pill--ghost'}`}
                    style={{ fontSize: 12, padding: '6px 12px' }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="card-modern" style={{ padding: 32, textAlign: 'center', color: 'var(--ink-3)' }}>กำลังโหลดบทความ...</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 270px), 1fr))', gap: 16 }}>
                {(contentTab === 'all' || contentTab === 'articles') && filteredArticles.map((p) => (
                  <Link key={p.id || p.slug} to={`/learn/${p.slug}`} className="card-modern" data-testid={`layoff-article-${p.slug}`}
                        style={{ textDecoration: 'none', color: 'inherit', padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <span className="chip" style={{ fontSize: 10.5, alignSelf: 'flex-start' }}>{p.category || 'CAREER PIVOT'}</span>
                    <h3 className="serif" style={{ fontSize: 18, lineHeight: 1.3, margin: 0 }}>{p.title}</h3>
                    <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0, lineHeight: 1.55 }}>{p.excerpt}</p>
                    <span className="meta" style={{ marginTop: 'auto', color: '#D91E2A', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <BookOpen size={13} /> อ่านคู่มือ ({p.read_min || 7} นาที) →
                    </span>
                  </Link>
                ))}

                {(contentTab === 'all' || contentTab === 'videos') && filteredVideos.map((v) => (
                  <Link key={v.id || v.slug} to={`/learn/${v.slug}`} className="card-modern"
                        style={{ textDecoration: 'none', color: 'inherit', padding: 20, display: 'flex', flexDirection: 'column', gap: 10, background: '#FFFDFB' }}>
                    <span className="chip" style={{ fontSize: 10.5, alignSelf: 'flex-start', background: '#FEF2F2', color: '#B91C1C', borderColor: '#FECACA' }}>
                      VIDEO · {v.video_duration || 'บทเรียน'}
                    </span>
                    <h3 className="serif" style={{ fontSize: 18, lineHeight: 1.3, margin: 0 }}>{v.title}</h3>
                    <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: 0, lineHeight: 1.55 }}>{v.excerpt}</p>
                    <span className="meta" style={{ marginTop: 'auto', color: '#2563EB', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <Play size={13} /> ดูวิดีโอสอนฟรี →
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* SECTION 3: SERVICES & FUTURE OFFERINGS */}
        <section id="layoff-services" style={{ padding: '48px 0', background: '#FFFFFF', borderTop: '1px solid var(--rule)', borderBottom: '1px solid var(--rule)' }} data-testid="layoff-services">
          <div className="swu-container" style={{ padding: '0 24px' }}>
            <div style={{ maxWidth: 680, marginBottom: 24 }}>
              <Eyebrow red>● SERVICES & TRANSITION PROGRAMS</Eyebrow>
              <h2 className="h-section" style={{ marginTop: 10, marginBottom: 8 }}>
                บริการต่อยอดเมื่อคุณพร้อม <span className="italic-accent">เปลี่ยนอาชีพหรือเปิดธุรกิจ</span>
              </h2>
              <p style={{ fontSize: 14.5, color: 'var(--ink-2)', margin: 0 }}>
                เริ่มจากการใช้เครื่องมือและอ่านบทเรียนฟรี วันไหนที่อยากมีทีมงานหรือเมนเทอร์ช่วยคิดแผน/ทดสอบตลาดจริง สามารถเลือกบริการที่ตรงกับจังหวะชีวิตของคุณได้ทันที
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }}>
              {services.map((svc) => {
                const st = SERVICE_STATUS_STYLE[svc.status] || SERVICE_STATUS_STYLE.open;
                return (
                  <div key={svc.id} className="card-modern" data-testid={`layoff-svc-${svc.id}`}
                       style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span className="chip" style={{ fontSize: 10.5 }}>{svc.badge}</span>
                      <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: st.bg, color: st.fg, border: `1px solid ${st.border}` }}>
                        {st.label}
                      </span>
                    </div>
                    <h3 className="serif" style={{ fontSize: 19, margin: '4px 0 0', lineHeight: 1.3 }}>{svc.title}</h3>
                    <p style={{ fontSize: 13.5, color: 'var(--ink-2)', margin: 0, lineHeight: 1.6 }}>{svc.desc}</p>
                    {svc.price_label && (
                      <div style={{ fontSize: 12, fontFamily: 'var(--mono)', color: '#0369A1', fontWeight: 600 }}>
                        {svc.price_label}
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 8 }}>
                      {svc.cta_action === 'link' ? (
                        <Link to={svc.cta_url || '/brand-monitor'} className="btn-pill btn-pill--dark" style={{ fontSize: 12.5 }}>
                          {svc.cta_label || 'เปิดใช้งาน →'}
                        </Link>
                      ) : (
                        <button type="button" onClick={() => selectServiceForLead(svc.title)} className="btn-pill btn-pill--primary" style={{ fontSize: 12.5 }}>
                          {svc.cta_label || 'สนใจบริการนี้ →'}
                        </button>
                      )}
                      {isAdmin && (
                        <button type="button" onClick={() => handleRemoveService(svc.id)}
                                style={{ fontSize: 11, color: '#DC2626', background: 'none', border: 'none', cursor: 'pointer' }}>
                          ลบ
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 4: LEAD & WAITLIST CAPTURE FORM */}
        <section id="layoff-lead-form" style={{ padding: '56px 0' }} data-testid="layoff-lead-form">
          <div className="swu-container" style={{ padding: '0 24px', maxWidth: 820 }}>
            <div className="card-modern" style={{ padding: 28, background: '#FFFFFF' }}>
              <Eyebrow red>● STAY CONNECTED · เปลี่ยนวิกฤตเป็นโอกาส</Eyebrow>
              <h2 className="serif" style={{ fontSize: 26, margin: '10px 0 8px' }}>
                ฝากโจทย์ของคุณไว้ — วันไหนพร้อมขยับ ทีมเราช่วยต่อยอดให้ทันที
              </h2>
              <p style={{ fontSize: 14, color: 'var(--ink-2)', margin: '0 0 20px' }}>
                กรอกข้อมูลเพื่อจองคิวปรึกษา 1-on-1, เข้า Waitlist เวิร์กช็อป หรือรับสรุปเครื่องมือการตลาดที่เหมาะกับสายงานของคุณ
              </p>

              {submittedReceipt ? (
                <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 12, padding: 22 }} data-testid="layoff-lead-success">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#065F46', fontWeight: 700, fontSize: 16, marginBottom: 6 }}>
                    <CheckCircle2 size={20} /> {submittedReceipt.message}
                  </div>
                  <div style={{ fontSize: 13, color: '#047857', marginBottom: 14 }}>
                    หมายเลขอ้างอิง: <code style={{ fontFamily: 'var(--mono)' }}>{submittedReceipt.id}</code>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button type="button" onClick={() => setSubmittedReceipt(null)} className="btn-pill btn-pill--ghost" style={{ fontSize: 12.5, background: '#fff' }}>
                      ส่งข้อมูลเพิ่มเติม
                    </button>
                    <Link to="/brand-monitor" className="btn-pill btn-pill--primary" style={{ fontSize: 12.5 }}>
                      ทดลองส่องแบรนด์คู่แข่งระหว่างรอ →
                    </Link>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmitLead} style={{ display: 'grid', gap: 14 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>ชื่อ-นามสกุล / ชื่อเล่น *</span>
                      <input required value={leadForm.name} onChange={(e) => setLeadForm({ ...leadForm, name: e.target.value })}
                             data-testid="lead-name" placeholder="เช่น คุณเอ / สมชาย"
                             style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 14 }} />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>สายงานปัจจุบัน / ประสบการณ์เดิม</span>
                      <input value={leadForm.current_role} onChange={(e) => setLeadForm({ ...leadForm, current_role: e.target.value })}
                             data-testid="lead-role" placeholder="เช่น Marketing, IT, Sales, HR 8 ปี"
                             style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 14 }} />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>อีเมล (ระบุอย่างน้อย 1 ช่องทาง)</span>
                      <input type="email" value={leadForm.email} onChange={(e) => setLeadForm({ ...leadForm, email: e.target.value })}
                             data-testid="lead-email" placeholder="you@example.com"
                             style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 14 }} />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>LINE ID</span>
                      <input value={leadForm.line_id} onChange={(e) => setLeadForm({ ...leadForm, line_id: e.target.value })}
                             data-testid="lead-line" placeholder="@line_id"
                             style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 14 }} />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>เบอร์โทรศัพท์</span>
                      <input value={leadForm.phone} onChange={(e) => setLeadForm({ ...leadForm, phone: e.target.value })}
                             data-testid="lead-phone" placeholder="08x-xxx-xxxx"
                             style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 14 }} />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>สถานการณ์ปัจจุบัน</span>
                      <select value={leadForm.situation} onChange={(e) => setLeadForm({ ...leadForm, situation: e.target.value })}
                              style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 13.5, background: '#fff' }}>
                        <option value="preparing">ยังทำงานอยู่ แต่อยากเตรียมแผนสำรองไว้ก่อน</option>
                        <option value="laid_off">เพิ่งออกจากงาน / โดนปรับโครงสร้าง</option>
                        <option value="pivoting">กำลังวางแผนเปลี่ยนสายอาชีพ</option>
                        <option value="side_hustle">อยากเริ่มธุรกิจเสริมระหว่างทำงานประจำ</option>
                      </select>
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>บริการที่สนใจ (ถ้ามี)</span>
                      <input value={leadForm.interested_service} onChange={(e) => setLeadForm({ ...leadForm, interested_service: e.target.value })}
                             data-testid="lead-service" placeholder="เลือกจากรายการด้านบน หรือพิมพ์เรื่องที่อยากปรึกษา"
                             style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 13.5 }} />
                    </label>
                  </div>

                  <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                    <span>โจทย์หรือสิ่งที่อยากได้ความช่วยเหลือ</span>
                    <textarea rows={3} value={leadForm.message} onChange={(e) => setLeadForm({ ...leadForm, message: e.target.value })}
                              data-testid="lead-message" placeholder="เล่าไอเดียธุรกิจ เป้าหมายเปลี่ยนสายงาน หรือคำถามที่อยากให้ทีมช่วยดู..."
                              style={{ border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 10px', fontSize: 13.5 }} />
                  </label>

                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--ink-2)' }}>
                    <input type="checkbox" checked={leadForm.include_calc} onChange={(e) => setLeadForm({ ...leadForm, include_calc: e.target.checked })} />
                    แนบผลคำนวณ Runway ({calc.runwayMonths} เดือน) เพื่อประกอบการแนะนำ
                  </label>

                  <div>
                    <button type="submit" disabled={submittingLead} data-testid="lead-submit-btn"
                            className="btn-pill btn-pill--primary" style={{ fontSize: 14, padding: '10px 22px' }}>
                      <Send size={15} /> {submittingLead ? 'กำลังบันทึก...' : 'ส่งข้อมูล & ลงชื่อรับบริการ →'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
};

export default LayoffPortalPage;
