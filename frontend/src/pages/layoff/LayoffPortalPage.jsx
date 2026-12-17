import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import {
  ArrowRight, BookOpen, Calculator, Check, CheckCircle2, Copy,
  Download, Edit3, Eye, EyeOff, ExternalLink, Play, Plus, Radar,
  RefreshCw, Send, Settings2, Sparkles, Trash2, Users, Youtube,
} from 'lucide-react';
import { Topbar, Footer, Eyebrow } from '@/pages/swumkt/SwumktComponents';
import useDocumentMeta from '@/hooks/useDocumentMeta';
import { useSiteText } from '@/hooks/useSiteText';
import { useAuth } from '@/context/AuthContext';
import { SWU_LOGO_URL } from '@/pages/brand-equity/be-components';
import {
  BRAND_MONITOR_INDUSTRY_OPTIONS,
  DEFAULT_YOUTUBE_CHANNEL,
  EPISODE_CATEGORIES,
  NA_THAM_MAI_EPISODES,
  buildBrandMonitorLink,
} from './naThamMaiEpisodes';
import PlatformLogo from '@/pages/pricing/PlatformLogo';
import { DEFAULT_PRICING_CONFIG } from '@/pages/pricing/pricingDefaults';
import './na-tham-mai-theme.css';

const SPOTLIGHT_PLATFORM_IDS = [
  'tiktok_shop',
  'shopee',
  'lazada',
  'grabfood',
  'lineman',
  'seven_eleven',
  'makro',
  'lotuss',
];
const SPOTLIGHT_PLATFORMS = SPOTLIGHT_PLATFORM_IDS
  .map((id) => DEFAULT_PRICING_CONFIG.platforms.find((p) => p.id === id))
  .filter(Boolean);

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const EPISODE_BY_ID = Object.fromEntries(NA_THAM_MAI_EPISODES.map((e) => [e.video_id, e]));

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
  const [searchParams, setSearchParams] = useSearchParams();

  const [config, setConfig] = useState(null);
  const [content, setContent] = useState({
    youtube_channel: DEFAULT_YOUTUBE_CHANNEL,
    episodes: NA_THAM_MAI_EPISODES,
    articles: [],
    recommended_videos: [],
    starter_pillar: null,
  });
  const [epCategory, setEpCategory] = useState('ทั้งหมด');
  const [copiedId, setCopiedId] = useState('');
  const [contentTab, setContentTab] = useState('all');
  const [loading, setLoading] = useState(true);

  // Synced 3-Tab Reality-Check Toolset state
  const [toolTab, setToolTab] = useState('economics'); // 'economics' | 'readiness' | 'runway'
  const [econForm, setEconForm] = useState(() => ({
    capex: String(NA_THAM_MAI_EPISODES[0].preset.capex),
    price_per_unit: String(NA_THAM_MAI_EPISODES[0].preset.price_per_unit),
    var_cost_per_unit: String(NA_THAM_MAI_EPISODES[0].preset.var_cost_per_unit),
    fixed_monthly: String(NA_THAM_MAI_EPISODES[0].preset.fixed_monthly),
    units_per_day: String(NA_THAM_MAI_EPISODES[0].preset.units_per_day),
    work_days_month: String(NA_THAM_MAI_EPISODES[0].preset.work_days_month),
  }));
  const [readinessChecks, setReadinessChecks] = useState({});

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
    situation: 'comparing_clips',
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
  const [adminEpisodes, setAdminEpisodes] = useState([]);
  const [lastSyncedAt, setLastSyncedAt] = useState('');
  const [syncingRss, setSyncingRss] = useState(false);
  const [importYtForm, setImportYtForm] = useState({ youtube_url: '', category: '', capex: '', unit_label: '' });
  const [editingEp, setEditingEp] = useState(null);

  const episodes = useMemo(() => {
    const raw = Array.isArray(content.episodes) && content.episodes.length > 0 ? content.episodes : NA_THAM_MAI_EPISODES;
    return raw.map((ep) => {
      const localMeta = EPISODE_BY_ID[ep.video_id] || {};
      const mergedPreset = {
        ...(localMeta.preset || NA_THAM_MAI_EPISODES[0].preset),
        ...(ep.preset || {}),
      };
      return {
        ...localMeta,
        ...ep,
        preset: mergedPreset,
        brand_monitor_industry: ep.brand_monitor_industry || localMeta.brand_monitor_industry || 'restaurant',
        brand_monitor_label: ep.brand_monitor_label || localMeta.brand_monitor_label || 'ตลาดคู่แข่งในไทย',
      };
    });
  }, [content.episodes]);
  const ytChannel = content.youtube_channel || config?.youtube_channel || DEFAULT_YOUTUBE_CHANNEL;

  const requestedEpId = useMemo(() => {
    const q = (searchParams.get('ep') || '').trim();
    if (q) return q;
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#ep-')) {
      return window.location.hash.slice(4).trim();
    }
    return '';
  }, [searchParams]);

  const activeEp = useMemo(
    () => episodes.find((ep) => ep.video_id === requestedEpId) || episodes[0],
    [episodes, requestedEpId],
  );

  // Sync tool presets and readiness checklist cleanly when active episode switches
  useEffect(() => {
    const p = activeEp?.preset;
    if (!p) return;
    setEconForm({
      capex: String(p.capex ?? 100000),
      price_per_unit: String(p.price_per_unit ?? 50),
      var_cost_per_unit: String(p.var_cost_per_unit ?? 20),
      fixed_monthly: String(p.fixed_monthly ?? 10000),
      units_per_day: String(p.units_per_day ?? 20),
      work_days_month: String(p.work_days_month ?? 26),
    });
    setReadinessChecks({});
  }, [activeEp?.video_id, activeEp?.preset]);

  const resetEconToPreset = () => {
    const p = activeEp?.preset;
    if (!p) return;
    setEconForm({
      capex: String(p.capex),
      price_per_unit: String(p.price_per_unit),
      var_cost_per_unit: String(p.var_cost_per_unit),
      fixed_monthly: String(p.fixed_monthly),
      units_per_day: String(p.units_per_day),
      work_days_month: String(p.work_days_month),
    });
    toast.success('รีเซ็ตตัวเลขตามข้อมูลอ้างอิงของคลิปแล้ว');
  };

  const visibleEpisodes = useMemo(() => {
    if (epCategory === 'ทั้งหมด') return episodes;
    return episodes.filter((ep) => ep.category === epCategory);
  }, [episodes, epCategory]);

  const availableCategories = useMemo(() => {
    const seen = new Set(EPISODE_CATEGORIES);
    episodes.forEach((ep) => {
      if (ep.category) seen.add(ep.category);
    });
    return Array.from(seen);
  }, [episodes]);

  const categoryCounts = useMemo(() => {
    const counts = { ทั้งหมด: episodes.length };
    episodes.forEach((ep) => {
      const cat = ep.category || 'อื่นๆ';
      counts[cat] = (counts[cat] || 0) + 1;
    });
    return counts;
  }, [episodes]);

  const selectEpisode = (videoId, { scrollToPlayer = true } = {}) => {
    const next = new URLSearchParams(searchParams);
    next.set('ep', videoId);
    setSearchParams(next, { replace: true });
    if (scrollToPlayer) {
      const el = document.getElementById('na-tham-mai-player');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleCopyEpisodeLink = (videoId) => {
    const url = `https://swumkt.org/natummai?ep=${encodeURIComponent(videoId)}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(() => {
        setCopiedId(videoId);
        toast.success('คัดลอกลิงก์ตอนนี้แล้ว');
        setTimeout(() => setCopiedId(''), 2200);
      }).catch(() => toast.info(url));
    } else {
      toast.info(url);
    }
  };

  const jsonLdGraph = useMemo(() => ({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: 'น่าทำไหม · แกะทีละอาชีพด้วยตัวเลขจริง (YouTube @natummai) × SWU MKT',
        description: 'รวม 16 คลิปแกะอาชีพและธุรกิจจริงจากช่อง YouTube @natummai เชื่อมต่อกับตัวคำนวณ Runway 90 วันและเครื่องมือวิเคราะห์ตลาดฟรีจาก SWU MKT',
        url: 'https://swumkt.org/natummai',
        inLanguage: 'th-TH',
        sameAs: [ytChannel.url],
      },
      {
        '@type': 'ItemList',
        name: 'รายการตอนจากช่อง YouTube @natummai',
        numberOfItems: episodes.length,
        itemListElement: episodes.slice(0, 16).map((ep, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          item: {
            '@type': 'VideoObject',
            name: ep.title,
            description: ep.summary,
            thumbnailUrl: `https://i.ytimg.com/vi/${ep.video_id}/hqdefault.jpg`,
            uploadDate: ep.published_at || '2026-12-15',
            embedUrl: `https://www.youtube.com/embed/${ep.video_id}`,
            contentUrl: `https://www.youtube.com/watch?v=${ep.video_id}`,
            publisher: { '@type': 'Organization', name: 'น่าทำไหม · YouTube @natummai × SWU MKT' },
          },
        })),
      },
    ],
  }), [episodes, ytChannel.url]);

  useDocumentMeta({
    url: 'https://swumkt.org/natummai',
    title: t('seo.if_layoff.title', 'น่าทำไหม · แกะทีละอาชีพด้วยตัวเลขจริง (YouTube @natummai) × SWU MKT'),
    description: t(
      'seo.if_layoff.description',
      'ดูคลิปแกะ 16 อาชีพและธุรกิจยอดฮิตด้วยตัวเลขจริงจากช่อง YouTube @natummai พร้อมคำนวณเงินทุน Runway 90 วัน คู่มือเปลี่ยนอาชีพ และเครื่องมือวิจัยตลาดฟรีจากสาขาการตลาด มศว',
    ),
    image: activeEp ? `https://i.ytimg.com/vi/${activeEp.video_id}/hqdefault.jpg` : t('seo.if_layoff.ogImage', SWU_LOGO_URL),
    jsonLd: jsonLdGraph,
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
        hero_title: cfg.hero_title || 'น่าทำไหม',
        hero_accent: cfg.hero_accent || '',
        hero_subtitle: cfg.hero_subtitle || '',
        banner_text: cfg.banner_text || '',
      });
      const cnt = cntRes.data || {};
      setLastSyncedAt(cnt.last_synced_at || cfg.last_synced_at || '');
      setContent({
        youtube_channel: cnt.youtube_channel || DEFAULT_YOUTUBE_CHANNEL,
        episodes: Array.isArray(cnt.episodes) && cnt.episodes.length > 0 ? cnt.episodes : NA_THAM_MAI_EPISODES,
        articles: cnt.articles || [],
        recommended_videos: cnt.recommended_videos || [],
        starter_pillar: cnt.starter_pillar || null,
      });
    } catch {
      toast.error('โหลดข้อมูลพอร์ทัลไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAdminEpisodes = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const r = await axios.get(`${API}/layoff-portal/episodes?include_hidden=1`, authHeaders());
      setAdminEpisodes(r.data?.items || []);
      if (r.data?.last_synced_at) setLastSyncedAt(r.data.last_synced_at);
    } catch {
      /* ignore */
    }
  }, [isAdmin]);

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
    } else if (isAdmin && showAdmin && adminTab === 'episodes') {
      loadAdminEpisodes();
    }
  }, [isAdmin, showAdmin, adminTab, loadLeads, loadAdminEpisodes]);

  const econCalc = useMemo(() => {
    const capex = Math.max(0, Number(econForm.capex) || 0);
    const price = Math.max(0, Number(econForm.price_per_unit) || 0);
    const varCost = Math.max(0, Number(econForm.var_cost_per_unit) || 0);
    const fixed = Math.max(0, Number(econForm.fixed_monthly) || 0);
    const units = Math.max(0, Number(econForm.units_per_day) || 0);
    const workDays = Math.max(1, Math.min(31, Number(econForm.work_days_month) || 26));

    const unitMargin = price - varCost;
    const monthlyRevenue = Math.round(price * units * workDays);
    const monthlyContribution = Math.round(unitMargin * units * workDays);
    const netMonthly = monthlyContribution - fixed;
    const breakEvenMonthlyUnits = unitMargin > 0 ? Math.ceil(fixed / unitMargin) : null;
    const breakEvenPerDay = breakEvenMonthlyUnits != null ? Math.round((breakEvenMonthlyUnits / workDays) * 10) / 10 : null;
    const paybackMonths = netMonthly > 0 ? Math.round((capex / netMonthly) * 10) / 10 : null;
    const paybackYears = paybackMonths != null ? Math.round((paybackMonths / 12) * 10) / 10 : null;

    let verdict = {
      label: 'กำไรต่อเดือนยังติดลบหรือปริ่มน้ำ — ต้องเพิ่มยอดขาย/ลดต้นทุนคงที่ก่อนลงเงิน',
      bg: 'rgba(239,68,68,0.16)', fg: '#FCA5A5', border: 'rgba(239,68,68,0.38)',
    };
    if (unitMargin <= 0) {
      verdict = {
        label: 'เตือน: ราคาขายต่อหน่วยต่ำกว่าต้นทุนผันแปร (ยิ่งขายยิ่งขาดทุน)',
        bg: 'rgba(239,68,68,0.18)', fg: '#FCA5A5', border: 'rgba(239,68,68,0.45)',
      };
    } else if (netMonthly > 0 && paybackMonths <= 24) {
      verdict = {
        label: `น่าลุ้น: กำไรสุทธิ ${netMonthly.toLocaleString()} ฿/ด. · คืนทุนใน ~${paybackMonths} เดือน (${paybackYears} ปี)`,
        bg: 'rgba(16,185,129,0.16)', fg: '#6EE7B7', border: 'rgba(16,185,129,0.38)',
      };
    } else if (netMonthly > 0) {
      verdict = {
        label: `คืนทุนช้า (${paybackMonths} เดือน / ${paybackYears} ปี) — เทียบค่าเสียโอกาสและความทนทานของอุปกรณ์ให้ดี`,
        bg: 'rgba(245,158,11,0.16)', fg: '#FCD34D', border: 'rgba(245,158,11,0.38)',
      };
    }
    return { capex, unitMargin, monthlyRevenue, netMonthly, breakEvenPerDay, paybackMonths, paybackYears, verdict };
  }, [econForm]);

  const readinessItems = useMemo(() => {
    const capexFmt = (activeEp?.preset?.capex || 0).toLocaleString();
    const traps = activeEp?.preset?.traps || [];
    return [
      `มีเงินทุนสำรองครบ ${capexFmt} บาท พร้อมเงินหมุนเวียนอย่างน้อย 3–6 เดือนโดยไม่กู้ดอกเบี้ยสูง`,
      `ได้สำรวจคู่แข่งและลูกค้าจริงในหมวด "${activeEp?.brand_monitor_label || 'ธุรกิจนี้'}" ในรัศมีทำเลจริงแล้ว`,
      traps[0] ? `รับมือกับดักข้อ 1 ได้: ${traps[0]}` : 'ตรวจเช็กค่าใช้จ่ายแฝงและเงื่อนไขสัญญาทั้งหมดแล้ว',
      traps[1] ? `รับมือกับดักข้อ 2 ได้: ${traps[1]}` : 'ตรวจสอบใบอนุญาต ภาษี และข้อกฎหมายที่เกี่ยวข้องครบแล้ว',
      traps[2] ? `รับมือกับดักข้อ 3 ได้: ${traps[2]}` : 'ประเมินความเสี่ยงยอดตกช่วง Low Season / คู่แข่งเปิดใหม่แล้ว',
      'ลองคำนวณกรณีเลวร้าย (ยอดขายลดลง 40% จากโบรชัวร์) แล้วกระแสเงินสดยังรอดได้จริง',
    ];
  }, [activeEp]);

  const readinessScore = useMemo(() => {
    const done = readinessItems.filter((_, idx) => !!readinessChecks[idx]).length;
    const pct = Math.round((done / readinessItems.length) * 100);
    return { done, total: readinessItems.length, pct };
  }, [readinessItems, readinessChecks]);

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
    const epCapex = Number(econForm.capex) || activeEp?.preset?.capex || 0;
    const cashAfterCapex = totalBuffer - epCapex;
    const postInvestRunway = Math.round((Math.max(0, cashAfterCapex) / burn) * 10) / 10;

    let band = { label: 'มั่นคง (≥ 9 เดือน) · มีเวลาปั้นธุรกิจ/เปลี่ยนสายอย่างรอบคอบ', bg: 'rgba(16,185,129,0.16)', fg: '#6EE7B7', border: 'rgba(16,185,129,0.38)' };
    if (runwayMonths < 4) {
      band = { label: 'เร่งด่วน (< 4 เดือน) · เน้นสร้างกระแสเงินสดไวหรือย้ายงานทันที', bg: 'rgba(239,68,68,0.16)', fg: '#FCA5A5', border: 'rgba(239,68,68,0.38)' };
    } else if (runwayMonths < 9) {
      band = { label: 'ปานกลาง (4–8.9 เดือน) · ทดสอบไอเดียแบบ Lean ควบคู่หางานสำรอง', bg: 'rgba(245,158,11,0.16)', fg: '#FCD34D', border: 'rgba(245,158,11,0.38)' };
    }
    return { sevDays, sevPay, ssoMonthly, totalBuffer, runwayMonths, runwayWithSso, epCapex, cashAfterCapex, postInvestRunway, band };
  }, [salary, tenure, savings, monthlyBurn, econForm.capex, activeEp?.preset?.capex]);

  const sendSimulationToLead = (serviceTitle, prefillNote) => {
    setLeadForm((f) => ({
      ...f,
      interested_service: serviceTitle,
      goal_path: goalPath,
      message: prefillNote || f.message,
    }));
    const el = document.getElementById('layoff-lead-form');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  const selectServiceForLead = (serviceTitle) => {
    sendSimulationToLead(serviceTitle, '');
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

  const handleSyncYouTubeNow = async () => {
    setSyncingRss(true);
    try {
      const r = await axios.post(`${API}/layoff-portal/episodes/sync`, {}, authHeaders());
      const ins = r.data?.sync?.inserted ?? 0;
      toast.success(ins > 0 ? `พบและเพิ่มคลิปใหม่ ${ins} ตอนเรียบร้อย (ไม่ต้อง Deploy)` : 'ซิงก์ล่าสุดแล้ว — ยังไม่มีคลิปใหม่เพิ่มเติม');
      await Promise.all([loadPublic(), loadAdminEpisodes()]);
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'ซิงก์คลิปจาก YouTube ไม่สำเร็จ');
    } finally {
      setSyncingRss(false);
    }
  };

  const handleImportYouTubeUrl = async (e) => {
    e.preventDefault();
    if (!importYtForm.youtube_url.trim()) {
      toast.error('กรุณาวางลิงก์ YouTube ของคลิปก่อน');
      return;
    }
    setSyncingRss(true);
    try {
      const payload = {
        youtube_url: importYtForm.youtube_url.trim(),
        ...(importYtForm.category.trim() ? { category: importYtForm.category.trim() } : {}),
        ...(importYtForm.capex ? { capex: Number(importYtForm.capex) } : {}),
        ...(importYtForm.unit_label.trim() ? { unit_label: importYtForm.unit_label.trim() } : {}),
      };
      const r = await axios.post(`${API}/layoff-portal/episodes/sync`, payload, authHeaders());
      toast.success(r.data?.message || 'นำเข้าคลิปเรียบร้อยแล้ว');
      setImportYtForm({ youtube_url: '', category: '', capex: '', unit_label: '' });
      await Promise.all([loadPublic(), loadAdminEpisodes()]);
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'นำเข้าคลิปไม่สำเร็จ');
    } finally {
      setSyncingRss(false);
    }
  };

  const handleStartEditEp = (ep) => {
    const p = ep.preset || {};
    setEditingEp({
      video_id: ep.video_id,
      short_title: ep.short_title || ep.title || '',
      category: ep.category || 'ตอนใหม่ล่าสุด',
      brand_monitor_industry: ep.brand_monitor_industry || 'restaurant',
      brand_monitor_label: ep.brand_monitor_label || '',
      summary: ep.summary || '',
      capex: String(p.capex ?? 100000),
      price_per_unit: String(p.price_per_unit ?? 50),
      var_cost_per_unit: String(p.var_cost_per_unit ?? 20),
      fixed_monthly: String(p.fixed_monthly ?? 10000),
      units_per_day: String(p.units_per_day ?? 20),
      unit_label: p.unit_label || 'หน่วย/วัน',
      benchmark_note: p.benchmark_note || '',
      traps_text: Array.isArray(p.traps) ? p.traps.join('\n') : '',
    });
  };

  const handleSaveEditEp = async (e) => {
    e.preventDefault();
    if (!editingEp) return;
    const indOpt = BRAND_MONITOR_INDUSTRY_OPTIONS.find((x) => x.slug === editingEp.brand_monitor_industry);
    try {
      await axios.put(`${API}/layoff-portal/episodes/${encodeURIComponent(editingEp.video_id)}`, {
        short_title: editingEp.short_title,
        category: editingEp.category,
        brand_monitor_industry: editingEp.brand_monitor_industry,
        brand_monitor_label: indOpt ? indOpt.label : editingEp.brand_monitor_label,
        summary: editingEp.summary,
        preset: {
          capex: Number(editingEp.capex) || 0,
          price_per_unit: Number(editingEp.price_per_unit) || 0,
          var_cost_per_unit: Number(editingEp.var_cost_per_unit) || 0,
          fixed_monthly: Number(editingEp.fixed_monthly) || 0,
          units_per_day: Number(editingEp.units_per_day) || 0,
          unit_label: editingEp.unit_label || 'หน่วย/วัน',
          benchmark_note: editingEp.benchmark_note,
          traps: editingEp.traps_text.split('\n').map((s) => s.trim()).filter(Boolean),
        },
      }, authHeaders());
      toast.success('บันทึกตัวเลข & ข้อมูลคลิปขึ้นหน้าเว็บทันที');
      setEditingEp(null);
      await Promise.all([loadPublic(), loadAdminEpisodes()]);
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'บันทึกคลิปไม่สำเร็จ');
    }
  };

  const handleToggleHideEp = async (ep) => {
    try {
      await axios.put(`${API}/layoff-portal/episodes/${encodeURIComponent(ep.video_id)}`, { hidden: !ep.hidden }, authHeaders());
      toast.success(ep.hidden ? 'แสดงคลิปบนหน้าเว็บแล้ว' : 'ซ่อนคลิปแล้ว');
      await Promise.all([loadPublic(), loadAdminEpisodes()]);
    } catch {
      toast.error('สลับสถานะไม่สำเร็จ');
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
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: '#0E0D0C' }}>
      <Topbar active="layoff" />

      <main id="main" className="ntm-scope" style={{ flex: 1 }}>
        {/* HERO — Scoped @natummai Street-Studio Banner & Signage Yellow Theme */}
        <section
          className="ntm-hero"
          data-testid="layoff-hero"
          style={{
            backgroundImage: "linear-gradient(180deg, rgba(11, 15, 22, 0.72) 0%, rgba(18, 15, 13, 0.88) 72%, #0E0D0C 100%), url('/images/na-tham-mai/banner.jpg')",
          }}
        >
          <div className="swu-container" style={{ padding: '0 24px' }}>
            {config?.banner_active && config?.banner_text && (
              <div className="ntm-banner-pill">
                <Sparkles size={13} color="#FACC15" />
                <span>{config.banner_text}</span>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 24 }}>
              <div style={{ maxWidth: 740, minWidth: 0 }}>
                <div style={{ fontSize: 11.5, fontFamily: 'var(--mono)', letterSpacing: '0.08em', color: '#FDE047', marginBottom: 14 }}>
                  {config?.eyebrow || 'YOUTUBE @natummai × SWU MKT · แกะทีละอาชีพ ด้วยตัวเลขจริง'}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 14, flexWrap: 'wrap' }}>
                  <img
                    src="/images/na-tham-mai/avatar.jpg"
                    alt="โลโก้ช่อง YouTube น่าทำไหม"
                    className="ntm-avatar"
                    data-testid="ntm-channel-avatar"
                  />
                  <div style={{ minWidth: 0 }}>
                    <h1 className="h-section ntm-display-title" style={{ margin: 0, lineHeight: 1.08 }}>
                      {(!config?.hero_title || config.hero_title.trim() === 'น่าทำไหม') ? (
                        <>น่าทำ<span className="ntm-word-yellow">ไหม</span></>
                      ) : (
                        config.hero_title
                      )}
                    </h1>
                    <div className="italic-accent" style={{ fontSize: 21, fontWeight: 700, color: '#FACC15', marginTop: 4 }}>
                      {config?.hero_accent || 'แกะทีละอาชีพ ด้วยตัวเลขจริง ก่อนลงเงินหรือเปลี่ยนงาน'}
                    </div>
                  </div>
                </div>

                <p style={{ color: '#E7E5E4', fontSize: 15.5, lineHeight: 1.7, margin: '0 0 22px' }}>
                  {config?.hero_subtitle || 'รวมคลิปจากช่อง YouTube @natummai (ซีรีส์ "มีเท่านี้ ทำอะไรดี") คู่กับเครื่องมือการตลาดและตัวคำนวณ Runway 90 วันจากสาขาการตลาด มศว — เช็กทุนเริ่มต้น รายได้จริง จุดคุ้มทุน กับดักที่ต้องระวัง แล้วต่อยอดด้วยเครื่องมือวิเคราะห์ตลาดฟรี'}
                </p>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <a href="#na-tham-mai-player" className="btn-pill ntm-btn-yellow" data-testid="layoff-cta-watch">
                    <Play size={15} /> ดู {episodes.length} คลิปแกะอาชีพ
                  </a>
                  <a
                    href={ytChannel.subscribe_url || ytChannel.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-pill ntm-btn-yt"
                    data-testid="layoff-cta-youtube"
                  >
                    <Youtube size={15} /> ติดตามช่อง YouTube @natummai ↗
                  </a>
                  <a href="#layoff-calculator" className="btn-pill ntm-btn-dark-ghost" data-testid="layoff-cta-calc">
                    <Calculator size={15} /> คำนวณเงินทุน & Runway 90 วัน
                  </a>
                  <Link
                    to="/pricing"
                    className="btn-pill ntm-btn-dark-ghost"
                    style={{
                      borderColor: '#FACC15',
                      color: '#FDE047',
                      background: 'rgba(250, 204, 21, 0.14)',
                      fontWeight: 700,
                    }}
                    data-testid="layoff-cta-pricing"
                  >
                    <Calculator size={15} /> คำนวณราคาขาย 18 ช่องทาง (ฟรี) →
                  </Link>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowAdmin((v) => !v)}
                      data-testid="layoff-admin-btn"
                      className="btn-pill ntm-btn-dark-ghost"
                    >
                      <Settings2 size={14} /> จัดการบริการ & Leads ({leads.length || 'Admin'})
                    </button>
                  )}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(120px, 1fr))', gap: 10, minWidth: 250, width: 'min(100%, 300px)' }}>
                <div className="ntm-stat-box">
                  <div style={{ fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--ntm-ink-3)' }}>ช่อง @natummai</div>
                  <div className="serif" style={{ fontSize: 'clamp(20px, 4.5vw, 26px)', fontWeight: 700, marginTop: 4, color: '#FACC15', whiteSpace: 'nowrap' }}>{episodes.length} ตอน</div>
                </div>
                <div className="ntm-stat-box">
                  <div style={{ fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--ntm-ink-3)' }}>คู่มือ & เครื่องมือฟรี</div>
                  <div className="serif" style={{ fontSize: 'clamp(20px, 4.5vw, 26px)', fontWeight: 700, marginTop: 4, color: '#FAFAF9', whiteSpace: 'nowrap' }}>{Math.max(4, filteredArticles.length + services.length)} รายการ</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FEATURED PRICING TOOL SPOTLIGHT (HIGH VISIBILITY TOP BANNER) */}
        <section
          className="ntm-section"
          style={{ padding: '22px 0 8px' }}
          data-testid="natummai-pricing-spotlight"
        >
          <div className="swu-container" style={{ padding: '0 24px' }}>
            <div
              style={{
                borderRadius: 16,
                border: '2px solid rgba(250, 204, 21, 0.65)',
                background: 'linear-gradient(135deg, rgba(250, 204, 21, 0.14) 0%, rgba(28, 25, 23, 0.96) 55%, rgba(20, 18, 16, 0.98) 100%)',
                boxShadow: '0 14px 36px rgba(0, 0, 0, 0.42)',
                padding: '20px 22px',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 18,
                overflow: 'hidden',
              }}
            >
              <div style={{ flex: '1 1 420px', minWidth: 0 }}>
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 10px',
                    borderRadius: 999,
                    background: 'rgba(250, 204, 21, 0.18)',
                    border: '1px solid rgba(250, 204, 21, 0.45)',
                    color: '#FACC15',
                    fontSize: 11.5,
                    fontWeight: 700,
                    marginBottom: 10,
                  }}
                >
                  <Sparkles size={13} /> เครื่องมือใหม่ · ฟรี ไม่ต้องสมัครสมาชิก · SWUMKT × น่าทำไหม
                </div>

                <h2
                  className="serif"
                  style={{
                    margin: '0 0 8px',
                    fontSize: 'clamp(19px, 3vw, 24px)',
                    lineHeight: 1.3,
                    color: '#FFFFFF',
                    fontWeight: 700,
                  }}
                >
                  ขายดี แต่ไม่เหลือเงิน?{' '}
                  <span style={{ color: '#FACC15' }}>ลองคำนวณราคาขายจริงครบ 18 ช่องทางก่อนลงขาย</span>
                </h2>

                <p
                  style={{
                    margin: '0 0 12px',
                    fontSize: 13.5,
                    lineHeight: 1.65,
                    color: '#E7E5E4',
                  }}
                >
                  ใส่แค่ <strong style={{ color: '#FDE047' }}>&quot;ต้นทุนต่อชิ้น&quot;</strong> เห็นทันทีว่าต้องตั้งราคาเท่าไหร่ โดนหักค่าธรรมเนียมกี่บาท เหลือกำไรจริงเท่าไหร่ และยิงแอดได้สูงสุดกี่ % — ครบทั้ง TikTok Shop, Shopee, Lazada, GrabFood, LINE MAN, ShopeeFood, Robinhood และเข้าห้าง 7-Eleven, Makro, Lotus&apos;s, Big C (คำนวณในเครื่องคุณ 100% ไม่เก็บต้นทุน)
                </p>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  {SPOTLIGHT_PLATFORMS.map((pl) => (
                    <span
                      key={pl.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '4px 9px 4px 5px',
                        borderRadius: 999,
                        background: 'rgba(14, 13, 12, 0.85)',
                        border: '1px solid rgba(250, 204, 21, 0.25)',
                        fontSize: 11.5,
                        color: '#F5F5F4',
                        fontWeight: 600,
                      }}
                    >
                      <PlatformLogo platform={pl} size={20} />
                      <span>{pl.short_name || pl.name}</span>
                    </span>
                  ))}
                  <span
                    style={{
                      padding: '4px 10px',
                      borderRadius: 999,
                      background: 'rgba(250, 204, 21, 0.14)',
                      border: '1px dashed rgba(250, 204, 21, 0.45)',
                      fontSize: 11.5,
                      color: '#FACC15',
                      fontWeight: 700,
                    }}
                  >
                    +10 ช่องทาง
                  </span>
                </div>
              </div>

              <div
                style={{
                  flex: '0 1 250px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 8,
                }}
              >
                <Link
                  to="/pricing"
                  className="btn-pill ntm-btn-yellow"
                  style={{
                    justifyContent: 'center',
                    padding: '13px 18px',
                    fontSize: 14.5,
                    fontWeight: 800,
                    boxShadow: '0 6px 20px rgba(250, 204, 21, 0.28)',
                  }}
                  data-testid="natummai-spotlight-pricing-cta"
                >
                  <Calculator size={16} /> เปิดเครื่องคิดเลขตั้งราคาขาย <ArrowRight size={15} />
                </Link>
                <div
                  style={{
                    fontSize: 11.5,
                    color: '#D6CFC7',
                    textAlign: 'center',
                    lineHeight: 1.45,
                  }}
                >
                  ใช้เวลา 10 วินาที · แชร์ผลเป็นรูป PNG ได้ · เรตอัปเดตล่าสุด
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ADMIN CONSOLE (Leads + Live Services Editor) */}
        {isAdmin && showAdmin && (
          <section className="ntm-section--alt" style={{ padding: '24px 0' }} data-testid="layoff-admin-drawer">
            <div className="swu-container" style={{ padding: '0 24px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" onClick={() => setAdminTab('episodes')}
                          data-testid="admin-tab-episodes"
                          className={`btn-pill ${adminTab === 'episodes' ? 'ntm-btn-yellow' : 'ntm-btn-dark-ghost'}`} style={{ fontSize: 12 }}>
                    <Youtube size={13} /> จัดการคลิป @natummai (Live Sync)
                  </button>
                  <button type="button" onClick={() => setAdminTab('leads')}
                          className={`btn-pill ${adminTab === 'leads' ? 'ntm-btn-yellow' : 'ntm-btn-dark-ghost'}`} style={{ fontSize: 12 }}>
                    <Users size={13} /> ลูกค้าที่ฝากข้อมูล (Leads)
                  </button>
                  <button type="button" onClick={() => setAdminTab('services')}
                          className={`btn-pill ${adminTab === 'services' ? 'ntm-btn-yellow' : 'ntm-btn-dark-ghost'}`} style={{ fontSize: 12 }}>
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
                     className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 12 }}>
                    <Download size={13} /> Export Leads CSV
                  </a>
                )}
              </div>

              {adminTab === 'episodes' ? (
                <div style={{ display: 'grid', gap: 14 }} data-testid="layoff-admin-episodes">
                  <div className="ntm-card" style={{ padding: 16, display: 'grid', gap: 12 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <div>
                        <strong style={{ fontSize: 13.5, color: '#FACC15' }}>ระบบซิงก์คลิปช่อง @natummai อัตโนมัติ (ไม่ต้อง Deploy)</strong>
                        <div style={{ fontSize: 11.5, color: 'var(--ntm-ink-3)', marginTop: 2 }}>
                          ซิงก์จาก YouTube RSS อัตโนมัติทุก 15 นาที และเก็บถาวรใน MongoDB · ซิงก์ล่าสุด: {lastSyncedAt ? lastSyncedAt.slice(0, 19).replace('T', ' ') : 'พร้อมซิงก์'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={syncingRss}
                        onClick={handleSyncYouTubeNow}
                        data-testid="admin-sync-yt-btn"
                        className="btn-pill ntm-btn-yellow"
                        style={{ fontSize: 12 }}
                      >
                        <RefreshCw size={13} /> {syncingRss ? 'กำลังซิงก์...' : 'ซิงก์คลิปใหม่จาก YouTube ทันที'}
                      </button>
                    </div>

                    <form onSubmit={handleImportYouTubeUrl} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8, paddingTop: 10, borderTop: '1px solid #2A2520' }}>
                      <input
                        value={importYtForm.youtube_url}
                        onChange={(e) => setImportYtForm({ ...importYtForm, youtube_url: e.target.value })}
                        placeholder="วางลิงก์คลิป YouTube ใหม่ (https://youtu.be/...)"
                        className="ntm-input"
                        style={{ fontSize: 12.5, gridColumn: 'span 2' }}
                        data-testid="admin-import-yt-url"
                      />
                      <input
                        value={importYtForm.category}
                        onChange={(e) => setImportYtForm({ ...importYtForm, category: e.target.value })}
                        placeholder="หมวดหมู่ (ว่าง=จัดหมวดอัตโนมัติ)"
                        className="ntm-input"
                        style={{ fontSize: 12.5 }}
                      />
                      <input
                        type="number"
                        value={importYtForm.capex}
                        onChange={(e) => setImportYtForm({ ...importYtForm, capex: e.target.value })}
                        placeholder="ทุนเริ่มต้น ฿ (ไม่บังคับ)"
                        className="ntm-input"
                        style={{ fontSize: 12.5 }}
                      />
                      <button type="submit" disabled={syncingRss} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 12 }}>
                        <Plus size={13} /> เพิ่มคลิปจากลิงก์ทันที
                      </button>
                    </form>
                  </div>

                  {editingEp && (
                    <form onSubmit={handleSaveEditEp} className="ntm-card ntm-card--elevated" style={{ padding: 16, display: 'grid', gap: 10, border: '1.5px solid #FACC15' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: 13.5, color: '#FACC15' }}>แก้ไขคลิป & ตัวเลขจำลอง: {editingEp.video_id}</strong>
                        <button type="button" onClick={() => setEditingEp(null)} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 11, padding: '4px 10px' }}>ยกเลิก</button>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
                        <input value={editingEp.short_title} onChange={(e) => setEditingEp({ ...editingEp, short_title: e.target.value })} placeholder="ชื่อย่อคลิป" className="ntm-input" style={{ fontSize: 12.5 }} />
                        <input value={editingEp.category} onChange={(e) => setEditingEp({ ...editingEp, category: e.target.value })} placeholder="หมวดหมู่" className="ntm-input" style={{ fontSize: 12.5 }} />
                        <select value={editingEp.brand_monitor_industry} onChange={(e) => setEditingEp({ ...editingEp, brand_monitor_industry: e.target.value })} className="ntm-input" style={{ fontSize: 12.5 }}>
                          {BRAND_MONITOR_INDUSTRY_OPTIONS.map((opt) => (
                            <option key={opt.slug} value={opt.slug}>{opt.label}</option>
                          ))}
                        </select>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                        <label style={{ fontSize: 11, display: 'grid', gap: 4 }}><span>ทุนเริ่มต้น (฿)</span><input type="number" value={editingEp.capex} onChange={(e) => setEditingEp({ ...editingEp, capex: e.target.value })} className="ntm-input" style={{ fontSize: 12 }} /></label>
                        <label style={{ fontSize: 11, display: 'grid', gap: 4 }}><span>ราคาขาย/หน่วย</span><input type="number" value={editingEp.price_per_unit} onChange={(e) => setEditingEp({ ...editingEp, price_per_unit: e.target.value })} className="ntm-input" style={{ fontSize: 12 }} /></label>
                        <label style={{ fontSize: 11, display: 'grid', gap: 4 }}><span>ต้นทุน/หน่วย</span><input type="number" value={editingEp.var_cost_per_unit} onChange={(e) => setEditingEp({ ...editingEp, var_cost_per_unit: e.target.value })} className="ntm-input" style={{ fontSize: 12 }} /></label>
                        <label style={{ fontSize: 11, display: 'grid', gap: 4 }}><span>ค่าใช้จ่ายคงที่/ด.</span><input type="number" value={editingEp.fixed_monthly} onChange={(e) => setEditingEp({ ...editingEp, fixed_monthly: e.target.value })} className="ntm-input" style={{ fontSize: 12 }} /></label>
                        <label style={{ fontSize: 11, display: 'grid', gap: 4 }}><span>ยอดขาย/วัน</span><input type="number" value={editingEp.units_per_day} onChange={(e) => setEditingEp({ ...editingEp, units_per_day: e.target.value })} className="ntm-input" style={{ fontSize: 12 }} /></label>
                        <label style={{ fontSize: 11, display: 'grid', gap: 4 }}><span>หน่วย (เช่น แก้ว/วัน)</span><input value={editingEp.unit_label} onChange={(e) => setEditingEp({ ...editingEp, unit_label: e.target.value })} className="ntm-input" style={{ fontSize: 12 }} /></label>
                      </div>
                      <input value={editingEp.benchmark_note} onChange={(e) => setEditingEp({ ...editingEp, benchmark_note: e.target.value })} placeholder="ตัวเลขอ้างอิงจากคลิป (Benchmark note)" className="ntm-input" style={{ fontSize: 12.5 }} />
                      <textarea rows={3} value={editingEp.traps_text} onChange={(e) => setEditingEp({ ...editingEp, traps_text: e.target.value })} placeholder="3 กับดักที่คลิปเตือน (แยกบรรทัดละ 1 ข้อ)" className="ntm-input" style={{ fontSize: 12.5 }} />
                      <div>
                        <button type="submit" className="btn-pill ntm-btn-yellow" style={{ fontSize: 12 }}>บันทึกคลิปนี้ขึ้นหน้าเว็บทันที</button>
                      </div>
                    </form>
                  )}

                  <div className="ntm-card" style={{ padding: 14, display: 'grid', gap: 8, maxHeight: 360, overflowY: 'auto' }}>
                    {(adminEpisodes.length > 0 ? adminEpisodes : episodes).map((ep) => (
                      <div key={ep.video_id} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, background: '#141210', border: '1px solid #352F29', opacity: ep.hidden ? 0.55 : 1 }}>
                        <div style={{ minWidth: 220, flex: 1 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 700, color: '#FFFFFF' }}>
                            {ep.short_title || ep.title} {ep.hidden && <span style={{ color: '#F87171', fontSize: 11 }}>(ซ่อนอยู่)</span>}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--ntm-ink-3)' }}>
                            {ep.video_id} · {ep.category} · ทุน {(ep.preset?.capex || 0).toLocaleString()} ฿ · {ep.brand_monitor_label}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" onClick={() => handleStartEditEp(ep)} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 11, padding: '4px 10px' }}>
                            <Edit3 size={12} /> แก้ไขตัวเลข
                          </button>
                          <button type="button" onClick={() => handleToggleHideEp(ep)} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 11, padding: '4px 10px' }}>
                            {ep.hidden ? <Eye size={12} /> : <EyeOff size={12} />} {ep.hidden ? 'แสดง' : 'ซ่อน'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : adminTab === 'leads' ? (
                <div className="ntm-card" style={{ padding: 16 }}>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                    {['', 'new', 'contacted', 'converted', 'archived'].map((st) => (
                      <button key={st || 'all'} type="button" onClick={() => setLeadFilter(st)}
                              style={{
                                padding: '4px 10px', borderRadius: 99, fontSize: 11.5, cursor: 'pointer',
                                border: '1px solid #3F3831', background: leadFilter === st ? '#FACC15' : '#12100E',
                                color: leadFilter === st ? '#12100E' : '#D6CFC7', fontWeight: leadFilter === st ? 700 : 500,
                              }}>
                        {st || 'ทั้งหมด'}
                      </button>
                    ))}
                  </div>
                  {leads.length === 0 ? (
                    <div style={{ fontSize: 13, color: 'var(--ntm-ink-3)', padding: 12 }}>ยังไม่มี Lead ในสถานะนี้</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 8 }}>
                      {leads.map((ld) => (
                        <div key={ld.id} style={{ border: '1px solid #352F29', borderRadius: 8, padding: 12, background: '#141210', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10 }}>
                          <div style={{ minWidth: 240 }}>
                            <strong>{ld.name}</strong> · <span style={{ fontSize: 12, color: 'var(--ntm-ink-3)' }}>{ld.current_role || 'ไม่ระบุตำแหน่ง'}</span>
                            <div style={{ fontSize: 12, color: 'var(--ntm-ink-2)', marginTop: 3 }}>
                              ติดต่อ: {[ld.email, ld.line_id ? `LINE: ${ld.line_id}` : '', ld.phone].filter(Boolean).join(' · ')}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--ntm-ink-3)', marginTop: 3 }}>
                              สนใจ: <strong style={{ color: '#FDE047' }}>{ld.interested_service || ld.goal_path}</strong>
                              {ld.runway_months != null ? ` · Runway ${ld.runway_months} เดือน` : ''}
                            </div>
                            {ld.message && <div style={{ fontSize: 12, color: 'var(--ntm-ink-2)', marginTop: 4 }}>"{ld.message}"</div>}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <select value={ld.status} onChange={(e) => handleUpdateLeadStatus(ld.id, e.target.value)}
                                    className="ntm-input" style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}>
                              <option value="new">new</option>
                              <option value="contacted">contacted</option>
                              <option value="converted">converted</option>
                              <option value="archived">archived</option>
                            </select>
                            <button type="button" onClick={() => handleDeleteLead(ld.id)}
                                    style={{ padding: 6, color: '#F87171', background: 'none', border: 'none', cursor: 'pointer' }}>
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
                  <form onSubmit={handleSaveHeroLive} className="ntm-card" style={{ padding: 16, display: 'grid', gap: 8 }}>
                    <strong style={{ fontSize: 13, color: '#FACC15' }}>แก้ไขข้อความ Hero & Banner สด</strong>
                    <input value={editHero.hero_title} onChange={(e) => setEditHero({ ...editHero, hero_title: e.target.value })}
                           placeholder="Hero Title" className="ntm-input" style={{ padding: '6px 8px', fontSize: 13 }} />
                    <input value={editHero.hero_accent} onChange={(e) => setEditHero({ ...editHero, hero_accent: e.target.value })}
                           placeholder="Hero Accent" className="ntm-input" style={{ padding: '6px 8px', fontSize: 13 }} />
                    <textarea rows={2} value={editHero.hero_subtitle} onChange={(e) => setEditHero({ ...editHero, hero_subtitle: e.target.value })}
                              className="ntm-input" style={{ padding: '6px 8px', fontSize: 12.5 }} />
                    <input value={editHero.banner_text} onChange={(e) => setEditHero({ ...editHero, banner_text: e.target.value })}
                           placeholder="Banner Text" className="ntm-input" style={{ padding: '6px 8px', fontSize: 12.5 }} />
                    <button type="submit" className="btn-pill ntm-btn-yellow" style={{ fontSize: 12 }}>บันทึกข้อความทันที</button>
                  </form>

                  <form onSubmit={handleAddService} className="ntm-card" style={{ padding: 16, display: 'grid', gap: 8 }}>
                    <strong style={{ fontSize: 13, color: '#FACC15' }}>+ เพิ่มบริการใหม่ (Service Catalog)</strong>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <input value={newSvc.id} onChange={(e) => setNewSvc({ ...newSvc, id: e.target.value })}
                             placeholder="id (เช่น resume-clinic)" className="ntm-input" style={{ padding: '6px 8px', fontSize: 12 }} />
                      <select value={newSvc.status} onChange={(e) => setNewSvc({ ...newSvc, status: e.target.value })}
                              className="ntm-input" style={{ padding: '6px 8px', fontSize: 12 }}>
                        <option value="open">open</option>
                        <option value="waitlist">waitlist</option>
                        <option value="free">free</option>
                      </select>
                    </div>
                    <input value={newSvc.title} onChange={(e) => setNewSvc({ ...newSvc, title: e.target.value })}
                           placeholder="ชื่อบริการ" className="ntm-input" style={{ padding: '6px 8px', fontSize: 12.5 }} />
                    <textarea rows={2} value={newSvc.desc} onChange={(e) => setNewSvc({ ...newSvc, desc: e.target.value })}
                              placeholder="รายละเอียดบริการ" className="ntm-input" style={{ padding: '6px 8px', fontSize: 12.5 }} />
                    <input value={newSvc.price_label} onChange={(e) => setNewSvc({ ...newSvc, price_label: e.target.value })}
                           placeholder="ป้ายราคา/สถานะ (เช่น เริ่มต้น 1,900 บาท)" className="ntm-input" style={{ padding: '6px 8px', fontSize: 12.5 }} />
                    <button type="submit" className="btn-pill ntm-btn-yellow" style={{ fontSize: 12 }}>
                      <Plus size={13} /> เพิ่มบริการขึ้นหน้าเว็บ
                    </button>
                  </form>
                </div>
              )}
            </div>
          </section>
        )}

        {/* SECTION 1: YOUTUBE @natummai EMBEDDED VIDEO HUB & EPISODE BROWSER */}
        <section id="na-tham-mai-player" className="ntm-section" data-testid="na-tham-mai-hub">
          <div className="swu-container" style={{ padding: '0 24px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, marginBottom: 22 }}>
              <div style={{ maxWidth: 680, minWidth: 0 }}>
                <Eyebrow>● YOUTUBE @natummai × SWU MKT · EMBEDDED EPISODES</Eyebrow>
                <h2 className="h-section" style={{ marginTop: 10, marginBottom: 6 }}>
                  ดูคลิปแกะทีละอาชีพ <span className="italic-accent">ด้วยตัวเลขจริง</span>
                </h2>
                <p className="ntm-muted" style={{ fontSize: 14.5, margin: 0 }}>
                  เลือกดูได้ครบทั้ง {episodes.length} ตอนบนหน้าเว็บ พร้อมลิงก์ต่อไปยังเครื่องมือวิจัยตลาดและบทความการตลาดที่ตรงกับอาชีพในแต่ละคลิป
                </p>
              </div>
              <a
                href={ytChannel.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-pill ntm-btn-dark-ghost"
                style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}
                data-testid="yt-channel-header-link"
              >
                <Youtube size={14} color="#F87171" /> เปิดช่อง {ytChannel.handle} บน YouTube ↗
              </a>
            </div>

            {activeEp && (
              <div className="ntm-card ntm-card--elevated" style={{ padding: 20, marginBottom: 24, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 22, alignItems: 'start' }} data-testid="na-tham-mai-featured">
                <div style={{ minWidth: 0 }}>
                  <div style={{ position: 'relative', paddingBottom: '56.25%', height: 0, overflow: 'hidden', borderRadius: 12, background: '#09090B', border: '1px solid rgba(250,204,21,0.35)' }}>
                    <iframe
                      key={activeEp.video_id}
                      src={`https://www.youtube-nocookie.com/embed/${activeEp.video_id}?rel=0`}
                      title={activeEp.title}
                      data-testid="na-tham-mai-iframe"
                      style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', border: 0 }}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      allowFullScreen
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <span className="chip ntm-chip" style={{ fontSize: 11 }}>
                      {activeEp.category}
                    </span>
                    <span className="ntm-subtle" style={{ fontSize: 11.5, fontFamily: 'var(--mono)' }}>
                      ความยาว {activeEp.duration_label || 'YouTube'} · ช่อง {ytChannel.handle}
                    </span>
                  </div>

                  <h3 className="serif" style={{ fontSize: 22, lineHeight: 1.35, margin: 0, color: '#FFFFFF' }} data-testid="featured-ep-title">
                    {activeEp.title}
                  </h3>

                  <p className="ntm-muted" style={{ fontSize: 14, lineHeight: 1.65, margin: 0 }}>
                    {activeEp.summary}
                  </p>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <a
                      href={`https://www.youtube.com/watch?v=${activeEp.video_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-pill ntm-btn-yellow"
                      style={{ fontSize: 12.5 }}
                      data-testid="featured-watch-youtube"
                    >
                      <ExternalLink size={13} /> ดูบน YouTube & อ่านคอมเมนต์ ↗
                    </a>
                    <a
                      href={ytChannel.subscribe_url || ytChannel.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-pill ntm-btn-yt"
                      style={{ fontSize: 12.5 }}
                    >
                      <Youtube size={14} /> Subscribe {ytChannel.handle}
                    </a>
                    <button
                      type="button"
                      onClick={() => handleCopyEpisodeLink(activeEp.video_id)}
                      className="btn-pill ntm-btn-dark-ghost"
                      style={{ fontSize: 12.5 }}
                    >
                      {copiedId === activeEp.video_id ? <Check size={13} color="#4ADE80" /> : <Copy size={13} />}
                      {copiedId === activeEp.video_id ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์ตอนนี้'}
                    </button>
                  </div>

                  <div className="ntm-context-box" style={{ marginTop: 6 }}>
                    <div style={{ fontSize: 11.5, fontFamily: 'var(--mono)', color: '#FACC15', fontWeight: 700, marginBottom: 8 }}>
                      ต่อยอดจากตอนนี้ด้วยเครื่องมือ & คู่มือ SWU MKT
                    </div>
                    <div style={{ display: 'grid', gap: 8 }}>
                      {activeEp.related_path && (
                        <Link
                          to={activeEp.related_path}
                          data-testid="featured-related-link"
                          className="ntm-context-link"
                        >
                          <span>{activeEp.related_label}</span>
                          <ArrowRight size={14} color="#FACC15" />
                        </Link>
                      )}
                      <Link
                        to={buildBrandMonitorLink(activeEp)}
                        data-testid="featured-secondary-link"
                        className="ntm-context-link"
                      >
                        <span>ส่องแบรนด์คู่แข่งหมวด "{activeEp.brand_monitor_label}" (Brand Monitor)</span>
                        <Radar size={14} color="#60A5FA" />
                      </Link>
                      <a
                        href="#layoff-calculator"
                        onClick={() => setToolTab('economics')}
                        className="ntm-context-link"
                      >
                        <span>คำนวณจุดคุ้มทุน & กับดักของคลิป "{activeEp.short_title || activeEp.title}" ↓</span>
                        <Calculator size={14} color="#34D399" />
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Category filter pills */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 18 }} data-testid="episode-category-filters">
              {availableCategories.filter((cat) => cat === 'ทั้งหมด' || categoryCounts[cat]).map((cat) => {
                const count = categoryCounts[cat] || 0;
                const active = epCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setEpCategory(cat)}
                    className={`btn-pill ${active ? 'ntm-filter-pill--active' : 'ntm-filter-pill'}`}
                    style={{ fontSize: 12, padding: '6px 12px' }}
                    data-testid={`ep-filter-${cat}`}
                  >
                    {cat} ({count})
                  </button>
                );
              })}
            </div>

            {/* 16 Episode Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }} data-testid="na-tham-mai-grid">
              {visibleEpisodes.map((ep) => {
                const isActive = activeEp?.video_id === ep.video_id;
                return (
                  <article
                    key={ep.video_id}
                    id={`ep-${ep.video_id}`}
                    data-testid={`ep-card-${ep.video_id}`}
                    className={`ntm-card ${isActive ? 'ntm-card--active' : ''}`}
                    style={{
                      padding: 14,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      minWidth: 0,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => selectEpisode(ep.video_id)}
                      style={{ position: 'relative', display: 'block', width: '100%', padding: 0, border: 'none', borderRadius: 8, overflow: 'hidden', cursor: 'pointer', background: '#09090B' }}
                      aria-label={`เล่นคลิป ${ep.short_title || ep.title}`}
                    >
                      <img
                        src={`https://i.ytimg.com/vi/${ep.video_id}/hqdefault.jpg`}
                        alt={ep.title}
                        loading="lazy"
                        style={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', display: 'block' }}
                      />
                      <span style={{ position: 'absolute', bottom: 8, right: 8, background: 'rgba(14,13,12,0.9)', color: '#FACC15', fontSize: 11, fontFamily: 'var(--mono)', fontWeight: 700, padding: '2px 6px', borderRadius: 4, border: '1px solid rgba(250,204,21,0.35)' }}>
                        {ep.duration_label || 'YouTube'}
                      </span>
                      {isActive && (
                        <span style={{ position: 'absolute', top: 8, left: 8, background: '#FACC15', color: '#12100E', fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999 }}>
                          กำลังเล่น
                        </span>
                      )}
                    </button>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span className="chip ntm-chip" style={{ fontSize: 10 }}>{ep.category}</span>
                    </div>

                    <h3 className="serif" style={{ fontSize: 16.5, lineHeight: 1.35, margin: 0, color: '#FFFFFF' }}>
                      {ep.short_title || ep.title}
                    </h3>

                    <p className="ntm-muted" style={{ fontSize: 12.5, margin: 0, lineHeight: 1.55, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {ep.summary}
                    </p>

                    <div style={{ marginTop: 'auto', paddingTop: 6, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', justifyContent: 'space-between' }}>
                      <button
                        type="button"
                        onClick={() => selectEpisode(ep.video_id)}
                        className={`btn-pill ${isActive ? 'ntm-btn-dark-ghost' : 'ntm-btn-yellow'}`}
                        style={{ fontSize: 11.5, padding: '5px 11px' }}
                        data-testid={`ep-play-${ep.video_id}`}
                      >
                        <Play size={12} /> {isActive ? 'กำลังแสดงด้านบน' : 'เล่นในเว็บ'}
                      </button>
                      <a
                        href={`https://www.youtube.com/watch?v=${ep.video_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ fontSize: 11.5, fontWeight: 700, color: '#F87171', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                      >
                        YouTube ↗
                      </a>
                    </div>

                    {ep.related_path && (
                      <Link
                        to={ep.related_path}
                        style={{ fontSize: 11.5, color: '#FDE047', textDecoration: 'none', borderTop: '1px solid #2A2520', paddingTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}
                      >
                        <span>{ep.related_label}</span>
                        <ArrowRight size={12} />
                      </Link>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 2: SYNCED @natummai 3-TAB REALITY-CHECK TOOLSET */}
        <section id="layoff-calculator" className="ntm-section--alt" data-testid="layoff-calculator">
          <div className="swu-container" style={{ padding: '0 24px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, marginBottom: 20 }}>
              <div style={{ maxWidth: 680, minWidth: 0 }}>
                <Eyebrow>● @natummai REALITY-CHECK TOOLKIT · SYNCED WITH VIDEO</Eyebrow>
                <h2 className="h-section" style={{ marginTop: 10, marginBottom: 8 }}>
                  ลองคำนวณตัวเลข & เช็กความพร้อม <span className="italic-accent">ตามคลิปที่เลือก</span>
                </h2>
                <p className="ntm-muted" style={{ fontSize: 14.5, margin: 0 }}>
                  ตัวเลขเริ่มต้น ความเสี่ยง และหมวดคู่แข่งในเครื่องมือนี้จะเปลี่ยนอัตโนมัติตามคลิปช่อง @natummai ที่คุณกำลังดูอยู่
                </p>
              </div>
              <Link
                to={buildBrandMonitorLink(activeEp)}
                className="btn-pill ntm-btn-dark-ghost"
                style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}
                data-testid="toolkit-bm-link"
              >
                <Radar size={14} color="#60A5FA" /> ส่องคู่แข่ง: {activeEp?.brand_monitor_label} ↗
              </Link>
            </div>

            {/* Synced Episode Selector Bar */}
            <div className="ntm-card" style={{ padding: '14px 16px', marginBottom: 18, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, flex: 1, minWidth: 240 }}>
                <span style={{ fontSize: 12, fontFamily: 'var(--mono)', color: '#FACC15', fontWeight: 700, whiteSpace: 'nowrap' }}>
                  กำลังจำลองคลิป:
                </span>
                <select
                  aria-label="เลือกตอนจากช่อง @natummai เพื่อจำลองตัวเลข"
                  value={activeEp?.video_id || ''}
                  onChange={(e) => selectEpisode(e.target.value, { scrollToPlayer: false })}
                  className="ntm-input"
                  style={{ flex: 1, minWidth: 220, fontSize: 13 }}
                  data-testid="toolkit-episode-select"
                >
                  {episodes.map((ep) => (
                    <option key={ep.video_id} value={ep.video_id}>
                      {ep.short_title || ep.title}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {[
                  ['economics', '1. จุดคุ้มทุน & คืนทุน'],
                  ['readiness', `2. เช็กกับดัก (${readinessScore.done}/${readinessScore.total})`],
                  ['runway', '3. เงินสำรอง & Runway'],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setToolTab(k)}
                    data-testid={`tool-tab-${k}`}
                    className={`btn-pill ${toolTab === k ? 'ntm-filter-pill--active' : 'ntm-filter-pill'}`}
                    style={{ fontSize: 12, padding: '7px 14px' }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {toolTab === 'economics' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 20 }} data-testid="tool-panel-economics">
                {/* Unit Economics Inputs */}
                <div className="ntm-card" style={{ padding: 22, display: 'grid', gap: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 14, color: '#FACC15' }}>ตัวเลขของอาชีพ: {activeEp?.short_title}</strong>
                    <button type="button" onClick={resetEconToPreset} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 11, padding: '4px 10px' }}>
                      รีเซ็ตค่าอ้างอิงคลิป
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>เงินลงทุนเริ่มต้น (บาท)</span>
                      <input type="number" min={0} step={5000} value={econForm.capex}
                             onChange={(e) => setEconForm({ ...econForm, capex: e.target.value })}
                             data-testid="econ-capex" className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>ค่าใช้จ่ายคงที่/เดือน (บาท)</span>
                      <input type="number" min={0} step={1000} value={econForm.fixed_monthly}
                             onChange={(e) => setEconForm({ ...econForm, fixed_monthly: e.target.value })}
                             data-testid="econ-fixed" className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>รายได้ต่อหน่วย (บาท)</span>
                      <input type="number" min={0} step={5} value={econForm.price_per_unit}
                             onChange={(e) => setEconForm({ ...econForm, price_per_unit: e.target.value })}
                             data-testid="econ-price" className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>ต้นทุนผันแปร/หน่วย (บาท)</span>
                      <input type="number" min={0} step={5} value={econForm.var_cost_per_unit}
                             onChange={(e) => setEconForm({ ...econForm, var_cost_per_unit: e.target.value })}
                             data-testid="econ-var-cost" className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>จำนวนยอดขาย ({activeEp?.preset?.unit_label || 'หน่วย/วัน'})</span>
                      <input type="number" min={0} step={1} value={econForm.units_per_day}
                             onChange={(e) => setEconForm({ ...econForm, units_per_day: e.target.value })}
                             data-testid="econ-units" className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>วันทำงาน/เดือน</span>
                      <input type="number" min={1} max={31} step={1} value={econForm.work_days_month}
                             onChange={(e) => setEconForm({ ...econForm, work_days_month: e.target.value })}
                             data-testid="econ-days" className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
                    </label>
                  </div>

                  {activeEp?.preset?.benchmark_note && (
                    <div style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(250,204,21,0.1)', border: '1px solid rgba(250,204,21,0.28)', fontSize: 12.5, color: '#FEF08A', lineHeight: 1.55 }}>
                      <strong>ตัวเลขอ้างอิงในคลิป:</strong> {activeEp.preset.benchmark_note}
                    </div>
                  )}
                </div>

                {/* Unit Economics Result & Clip Traps */}
                <div className="ntm-card ntm-card--elevated" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="ntm-econ-result">
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                    <div style={{ background: '#141210', border: '1px solid #352F29', borderRadius: 8, padding: 12 }}>
                      <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ntm-ink-3)' }}>จุดคุ้มทุนรายวัน</div>
                      <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: '#FACC15' }} data-testid="econ-breakeven">
                        {econCalc.breakEvenPerDay != null ? `${econCalc.breakEvenPerDay}` : '—'}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ntm-ink-3)' }}>{activeEp?.preset?.unit_label || 'หน่วย/วัน'}</div>
                    </div>
                    <div style={{ background: '#141210', border: '1px solid #352F29', borderRadius: 8, padding: 12 }}>
                      <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ntm-ink-3)' }}>กำไรสุทธิ / เดือน</div>
                      <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: econCalc.netMonthly > 0 ? '#6EE7B7' : '#FCA5A5' }} data-testid="econ-net-monthly">
                        {econCalc.netMonthly.toLocaleString()} ฿
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ntm-ink-3)' }}>ยอดขาย {econCalc.monthlyRevenue.toLocaleString()} ฿/ด.</div>
                    </div>
                    <div style={{ background: '#141210', border: '1px solid #352F29', borderRadius: 8, padding: 12 }}>
                      <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ntm-ink-3)' }}>ระยะเวลาคืนทุน</div>
                      <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: '#FFFFFF' }} data-testid="econ-payback">
                        {econCalc.paybackMonths != null ? `${econCalc.paybackMonths} ด.` : 'ไม่คืนทุน'}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ntm-ink-3)' }}>
                        {econCalc.paybackYears != null ? `(~${econCalc.paybackYears} ปี)` : 'กำไรต่อเดือน ≤ 0'}
                      </div>
                    </div>
                  </div>

                  <div style={{ padding: '9px 12px', borderRadius: 8, background: econCalc.verdict.bg, color: econCalc.verdict.fg, border: `1px solid ${econCalc.verdict.border}`, fontSize: 12.5, fontWeight: 600 }}>
                    {econCalc.verdict.label}
                  </div>

                  {Array.isArray(activeEp?.preset?.traps) && activeEp.preset.traps.length > 0 && (
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6, color: '#FACC15' }}>
                        3 กับดักที่คลิปเตือนก่อนควักเงิน ({activeEp.short_title}):
                      </div>
                      <ul className="ntm-muted" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 5, fontSize: 13 }}>
                        {activeEp.preset.traps.map((tr, i) => <li key={i}>{tr}</li>)}
                      </ul>
                    </div>
                  )}

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 'auto', paddingTop: 6 }}>
                    <Link to={buildBrandMonitorLink(activeEp)} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 12 }}>
                      <Radar size={13} /> ส่องคู่แข่ง: {activeEp?.brand_monitor_label} →
                    </Link>
                    <button
                      type="button"
                      onClick={() => sendSimulationToLead(
                        'น่าทำไหม? Career & Business Reality Clinic (ปรึกษา 1-on-1)',
                        `สนใจเช็กแผนจากคลิป "${activeEp?.short_title}" · ทุนจำลอง ${econCalc.capex.toLocaleString()} บาท · กำไรสุทธิจำลอง ${econCalc.netMonthly.toLocaleString()} บาท/เดือน (คืนทุน ${econCalc.paybackMonths || 'N/A'} เดือน)`,
                      )}
                      className="btn-pill ntm-btn-yellow"
                      style={{ fontSize: 12 }}
                    >
                      ส่งตัวเลขจำลองนี้ให้ทีมตรวจแผน ↓
                    </button>
                  </div>
                </div>
              </div>
            )}

            {toolTab === 'readiness' && (
              <div className="ntm-card ntm-card--elevated" style={{ padding: 24, display: 'grid', gap: 16 }} data-testid="tool-panel-readiness">
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 12, fontFamily: 'var(--mono)', color: '#FACC15', fontWeight: 700 }}>
                      CHECKLIST 6 ข้อ · {activeEp?.short_title}
                    </div>
                    <h3 className="serif" style={{ fontSize: 22, margin: '4px 0 0', color: '#FFFFFF' }}>
                      คะแนนความพร้อมของคุณ: <span style={{ color: '#FACC15' }} data-testid="readiness-pct">{readinessScore.pct}%</span> ({readinessScore.done}/{readinessScore.total} ข้อ)
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReadinessChecks({})}
                    className="btn-pill ntm-btn-dark-ghost"
                    style={{ fontSize: 12 }}
                  >
                    ล้างคำตอบ
                  </button>
                </div>

                <div style={{ width: '100%', height: 10, borderRadius: 999, background: '#141210', overflow: 'hidden', border: '1px solid #352F29' }}>
                  <div style={{ width: `${readinessScore.pct}%`, height: '100%', background: readinessScore.pct >= 80 ? '#34D399' : '#FACC15', transition: 'width 0.2s ease' }} />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 10 }}>
                  {readinessItems.map((item, idx) => {
                    const checked = !!readinessChecks[idx];
                    return (
                      <label
                        key={idx}
                        data-testid={`readiness-item-${idx}`}
                        style={{
                          display: 'flex', alignItems: 'flex-start', gap: 10, padding: 14, borderRadius: 10, cursor: 'pointer',
                          background: checked ? 'rgba(250,204,21,0.12)' : '#141210',
                          border: checked ? '1px solid #FACC15' : '1px solid #352F29',
                          fontSize: 13, lineHeight: 1.5, color: checked ? '#FEF08A' : 'var(--ntm-ink-2)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => setReadinessChecks((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                          style={{ marginTop: 3, accentColor: '#FACC15' }}
                        />
                        <span>{item}</span>
                      </label>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
                  <Link to={buildBrandMonitorLink(activeEp)} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 12 }}>
                    <Radar size={13} /> เช็กตลาด "{activeEp?.brand_monitor_label}" บน Brand Monitor →
                  </Link>
                  <Link to={activeEp?.related_path || '/learn/marketing'} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 12 }}>
                    <BookOpen size={13} /> อ่านคู่มือ: {activeEp?.related_label || 'คู่มือการตลาด'} →
                  </Link>
                  <button
                    type="button"
                    onClick={() => sendSimulationToLead(
                      'บริการเช็กตลาด & ส่องคู่แข่งก่อนเปิดร้าน/ซื้อแฟรนไชส์',
                      `ทำ Checklist "${activeEp?.short_title}" ได้ ${readinessScore.done}/${readinessScore.total} ข้อ (${readinessScore.pct}%) อยากให้ทีมช่วยเช็กจุดเสี่ยงก่อนตัดสินใจ`,
                    )}
                    className="btn-pill ntm-btn-yellow"
                    style={{ fontSize: 12 }}
                  >
                    ส่งผลประเมินให้ทีมช่วยแนะนำ ↓
                  </button>
                </div>
              </div>
            )}

            {toolTab === 'runway' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 20 }} data-testid="tool-panel-runway">
                {/* Inputs */}
                <div className="ntm-card" style={{ padding: 22, display: 'grid', gap: 14 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>เงินเดือนปัจจุบัน (บาท)</span>
                      <input type="number" min={0} step={1000} value={salary} onChange={(e) => setSalary(e.target.value)}
                             data-testid="calc-salary"
                             className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>อายุงาน (ปี เช่น 3.5)</span>
                      <input type="number" min={0} step={0.5} value={tenure} onChange={(e) => setTenure(e.target.value)}
                             data-testid="calc-tenure"
                             className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>เงินสดสำรองที่มี (บาท)</span>
                      <input type="number" min={0} step={5000} value={savings} onChange={(e) => setSavings(e.target.value)}
                             data-testid="calc-savings"
                             className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>รายจ่ายจำเป็น/เดือน (บาท)</span>
                      <input type="number" min={1000} step={1000} value={monthlyBurn} onChange={(e) => setMonthlyBurn(e.target.value)}
                             data-testid="calc-burn"
                             className="ntm-input" style={{ fontFamily: 'var(--mono)' }} />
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
                            border: goalPath === k ? '1.5px solid #FACC15' : '1px solid #352F29',
                            background: goalPath === k ? '#FACC15' : '#12100E',
                            color: goalPath === k ? '#12100E' : '#D6CFC7',
                            fontWeight: goalPath === k ? 700 : 500,
                          }}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Output & Comparison with Clip Capex */}
                <div className="ntm-card ntm-card--elevated" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="calc-result">
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                    <div style={{ background: '#141210', border: '1px solid #352F29', borderRadius: 8, padding: 12 }}>
                      <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ntm-ink-3)' }}>RUNWAY (เงินสด+ชดเชย)</div>
                      <div className="serif" style={{ fontSize: 24, fontWeight: 700, marginTop: 4, color: '#FACC15' }} data-testid="calc-runway-months">
                        {calc.runwayMonths} เดือน
                      </div>
                    </div>
                    <div style={{ background: '#141210', border: '1px solid #352F29', borderRadius: 8, padding: 12 }}>
                      <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ntm-ink-3)' }}>ค่าชดเชย ({calc.sevDays} วัน)</div>
                      <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: '#FFFFFF' }}>
                        {calc.sevPay.toLocaleString()} ฿
                      </div>
                    </div>
                    <div style={{ background: '#141210', border: '1px solid #352F29', borderRadius: 8, padding: 12 }}>
                      <div style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ntm-ink-3)' }}>รวม ม.33 (สูงสุด 6 ด.)</div>
                      <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: '#FFFFFF' }}>
                        {calc.runwayWithSso} เดือน
                      </div>
                    </div>
                  </div>

                  {/* Clip Capex Comparison */}
                  <div style={{ padding: '10px 12px', borderRadius: 8, background: calc.cashAfterCapex >= 0 ? 'rgba(250,204,21,0.1)' : 'rgba(239,68,68,0.16)', border: `1px solid ${calc.cashAfterCapex >= 0 ? 'rgba(250,204,21,0.3)' : 'rgba(239,68,68,0.4)'}`, fontSize: 12.5, lineHeight: 1.55 }} data-testid="runway-capex-compare">
                    <strong style={{ color: calc.cashAfterCapex >= 0 ? '#FACC15' : '#FCA5A5' }}>
                      เทียบทุนเปิด "{activeEp?.short_title}" ({calc.epCapex.toLocaleString()} ฿):
                    </strong>{' '}
                    {calc.cashAfterCapex >= 0 ? (
                      <span className="ntm-muted">
                        หลังหักทุนแล้วยังเหลือเงินหมุน {calc.cashAfterCapex.toLocaleString()} ฿ (อยู่ได้อีก {calc.postInvestRunway} เดือน)
                      </span>
                    ) : (
                      <span style={{ color: '#FECACA' }}>
                        ยังขาดทุนเริ่มต้นอีก {Math.abs(calc.cashAfterCapex).toLocaleString()} ฿ (ห้ามกู้มาถม 100% — ลองเลือกคลิปที่ใช้ทุนน้อยกว่า หรือเริ่มแบบ Lean)
                      </span>
                    )}
                  </div>

                  <div style={{ padding: '9px 12px', borderRadius: 8, background: calc.band.bg, color: calc.band.fg, border: `1px solid ${calc.band.border}`, fontSize: 12.5, fontWeight: 600 }}>
                    {calc.band.label}
                  </div>

                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6, color: '#FACC15' }}>
                      แผนปฏิบัติการ 90 วัน ({playbook.label}):
                    </div>
                    <ul className="ntm-muted" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 5, fontSize: 13 }}>
                      {playbook.steps.map((st, idx) => <li key={idx}>{st}</li>)}
                    </ul>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 'auto', paddingTop: 6 }}>
                    <Link to={buildBrandMonitorLink(activeEp)} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 12 }}>
                      <Radar size={13} /> ส่องคู่แข่ง: {activeEp?.brand_monitor_label} →
                    </Link>
                    <button
                      type="button"
                      onClick={() => selectServiceForLead('น่าทำไหม? Career & Business Reality Clinic (ปรึกษา 1-on-1)')}
                      className="btn-pill ntm-btn-yellow"
                      style={{ fontSize: 12 }}
                    >
                      ส่งตัวเลขนี้ให้ทีมช่วยวางแผน ↓
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* SECTION 3: CURATED CONTENT & VIDEO ACADEMY */}
        <section id="layoff-content" className="ntm-section" data-testid="layoff-content">
          <div className="swu-container" style={{ padding: '0 24px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, marginBottom: 24 }}>
              <div>
                <Eyebrow>● PLAYBOOKS & VIDEO LESSONS</Eyebrow>
                <h2 className="h-section" style={{ marginTop: 10, marginBottom: 4 }}>
                  คลังความรู้เตรียมพร้อม <span className="italic-accent">เปลี่ยนอาชีพ & สร้างรายได้ใหม่</span>
                </h2>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[
                  ['all', `ทั้งหมด (${filteredArticles.length + filteredVideos.length})`],
                  ['articles', `บทความ (${filteredArticles.length})`],
                  ['videos', `วิดีโอสอนการตลาด (${filteredVideos.length})`],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setContentTab(k)}
                    className={`btn-pill ${contentTab === k ? 'ntm-filter-pill--active' : 'ntm-filter-pill'}`}
                    style={{ fontSize: 12, padding: '6px 12px' }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="ntm-card" style={{ padding: 32, textAlign: 'center', color: 'var(--ntm-ink-3)' }}>กำลังโหลดบทความ...</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 270px), 1fr))', gap: 16 }}>
                {(contentTab === 'all' || contentTab === 'articles') && filteredArticles.map((p) => (
                  <Link key={p.id || p.slug} to={`/learn/${p.slug}`} className="ntm-card" data-testid={`layoff-article-${p.slug}`}
                        style={{ textDecoration: 'none', color: 'inherit', padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <span className="chip ntm-chip" style={{ fontSize: 10.5, alignSelf: 'flex-start' }}>{p.category || 'CAREER PIVOT'}</span>
                    <h3 className="serif" style={{ fontSize: 18, lineHeight: 1.3, margin: 0, color: '#FFFFFF' }}>{p.title}</h3>
                    <p className="ntm-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.55 }}>{p.excerpt}</p>
                    <span className="meta" style={{ marginTop: 'auto', color: '#FACC15', display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                      <BookOpen size={13} /> อ่านคู่มือ ({p.read_min || 7} นาที) →
                    </span>
                  </Link>
                ))}

                {(contentTab === 'all' || contentTab === 'videos') && filteredVideos.map((v) => (
                  <Link key={v.id || v.slug} to={`/learn/${v.slug}`} className="ntm-card ntm-card--elevated"
                        style={{ textDecoration: 'none', color: 'inherit', padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <span className="chip" style={{ fontSize: 10.5, alignSelf: 'flex-start', background: 'rgba(220,38,38,0.16)', color: '#FCA5A5', borderColor: 'rgba(220,38,38,0.38)' }}>
                      VIDEO · {v.video_duration || 'บทเรียน'}
                    </span>
                    <h3 className="serif" style={{ fontSize: 18, lineHeight: 1.3, margin: 0, color: '#FFFFFF' }}>{v.title}</h3>
                    <p className="ntm-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.55 }}>{v.excerpt}</p>
                    <span className="meta" style={{ marginTop: 'auto', color: '#60A5FA', display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                      <Play size={13} /> ดูวิดีโอสอนฟรี →
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* SECTION 4: SERVICES & FUTURE OFFERINGS */}
        <section id="layoff-services" className="ntm-section--alt" data-testid="layoff-services">
          <div className="swu-container" style={{ padding: '0 24px' }}>
            <div style={{ maxWidth: 680, marginBottom: 24 }}>
              <Eyebrow>● SERVICES & TRANSITION PROGRAMS</Eyebrow>
              <h2 className="h-section" style={{ marginTop: 10, marginBottom: 8 }}>
                บริการต่อยอดเมื่อคุณพร้อม <span className="italic-accent">เปลี่ยนอาชีพหรือเปิดธุรกิจ</span>
              </h2>
              <p className="ntm-muted" style={{ fontSize: 14.5, margin: 0 }}>
                เริ่มจากการใช้เครื่องมือและอ่านบทเรียนฟรี วันไหนที่อยากมีทีมงานหรือเมนเทอร์ช่วยคิดแผน/ทดสอบตลาดจริง สามารถเลือกบริการที่ตรงกับจังหวะชีวิตของคุณได้ทันที
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }}>
              {services.map((svc) => {
                const st = SERVICE_STATUS_STYLE[svc.status] || SERVICE_STATUS_STYLE.open;
                return (
                  <div key={svc.id} className="ntm-card" data-testid={`layoff-svc-${svc.id}`}
                       style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span className="chip ntm-chip" style={{ fontSize: 10.5 }}>{svc.badge}</span>
                      <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: st.bg, color: st.fg, border: `1px solid ${st.border}` }}>
                        {st.label}
                      </span>
                    </div>
                    <h3 className="serif" style={{ fontSize: 19, margin: '4px 0 0', lineHeight: 1.3, color: '#FFFFFF' }}>{svc.title}</h3>
                    <p className="ntm-muted" style={{ fontSize: 13.5, margin: 0, lineHeight: 1.6 }}>{svc.desc}</p>
                    {svc.price_label && (
                      <div style={{ fontSize: 12, fontFamily: 'var(--mono)', color: '#FDE047', fontWeight: 600 }}>
                        {svc.price_label}
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 8 }}>
                      {svc.cta_action === 'link' ? (
                        <Link to={svc.cta_url || '/brand-monitor'} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 12.5 }}>
                          {svc.cta_label || 'เปิดใช้งาน →'}
                        </Link>
                      ) : (
                        <button type="button" onClick={() => selectServiceForLead(svc.title)} className="btn-pill ntm-btn-yellow" style={{ fontSize: 12.5 }}>
                          {svc.cta_label || 'สนใจบริการนี้ →'}
                        </button>
                      )}
                      {isAdmin && (
                        <button type="button" onClick={() => handleRemoveService(svc.id)}
                                style={{ fontSize: 11, color: '#F87171', background: 'none', border: 'none', cursor: 'pointer' }}>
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

        {/* SECTION 5: LEAD & WAITLIST CAPTURE FORM */}
        <section id="layoff-lead-form" className="ntm-section" style={{ padding: '56px 0' }} data-testid="layoff-lead-form">
          <div className="swu-container" style={{ padding: '0 24px', maxWidth: 820 }}>
            <div className="ntm-card ntm-card--elevated" style={{ padding: 28 }}>
              <Eyebrow>● STAY CONNECTED · เปลี่ยนวิกฤตเป็นโอกาส</Eyebrow>
              <h2 className="serif" style={{ fontSize: 26, margin: '10px 0 8px', color: '#FFFFFF' }}>
                ฝากโจทย์ของคุณไว้ — วันไหนพร้อมขยับ ทีมเราช่วยต่อยอดให้ทันที
              </h2>
              <p className="ntm-muted" style={{ fontSize: 14, margin: '0 0 20px' }}>
                กรอกข้อมูลเพื่อจองคิวปรึกษา 1-on-1, เข้า Waitlist เวิร์กช็อป หรือรับสรุปเครื่องมือการตลาดที่เหมาะกับสายงานของคุณ
              </p>

              {submittedReceipt ? (
                <div style={{ background: 'rgba(16,185,129,0.14)', border: '1px solid rgba(16,185,129,0.38)', borderRadius: 12, padding: 22 }} data-testid="layoff-lead-success">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#6EE7B7', fontWeight: 700, fontSize: 16, marginBottom: 6 }}>
                    <CheckCircle2 size={20} /> {submittedReceipt.message}
                  </div>
                  <div style={{ fontSize: 13, color: '#A7F3D0', marginBottom: 14 }}>
                    หมายเลขอ้างอิง: <code style={{ fontFamily: 'var(--mono)' }}>{submittedReceipt.id}</code>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button type="button" onClick={() => setSubmittedReceipt(null)} className="btn-pill ntm-btn-dark-ghost" style={{ fontSize: 12.5 }}>
                      ส่งข้อมูลเพิ่มเติม
                    </button>
                    <Link to="/brand-monitor" className="btn-pill ntm-btn-yellow" style={{ fontSize: 12.5 }}>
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
                             data-testid="lead-name" placeholder="เช่น คุณเอ / สมชาย" className="ntm-input" />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>สายงานปัจจุบัน / ประสบการณ์เดิม</span>
                      <input value={leadForm.current_role} onChange={(e) => setLeadForm({ ...leadForm, current_role: e.target.value })}
                             data-testid="lead-role" placeholder="เช่น Marketing, IT, Sales, HR 8 ปี" className="ntm-input" />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>อีเมล (ระบุอย่างน้อย 1 ช่องทาง)</span>
                      <input type="email" value={leadForm.email} onChange={(e) => setLeadForm({ ...leadForm, email: e.target.value })}
                             data-testid="lead-email" placeholder="you@example.com" className="ntm-input" />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>LINE ID</span>
                      <input value={leadForm.line_id} onChange={(e) => setLeadForm({ ...leadForm, line_id: e.target.value })}
                             data-testid="lead-line" placeholder="@line_id" className="ntm-input" />
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>เบอร์โทรศัพท์</span>
                      <input value={leadForm.phone} onChange={(e) => setLeadForm({ ...leadForm, phone: e.target.value })}
                             data-testid="lead-phone" placeholder="08x-xxx-xxxx" className="ntm-input" />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>สถานการณ์ปัจจุบัน</span>
                      <select value={leadForm.situation} onChange={(e) => setLeadForm({ ...leadForm, situation: e.target.value })}
                              className="ntm-input" style={{ fontSize: 13.5 }}>
                        <option value="comparing_clips">กำลังเทียบหลายอาชีพจากช่อง @natummai</option>
                        <option value="validating_idea">เล็งอาชีพหนึ่งไว้แล้ว อยากเช็กจุดคุ้มทุนก่อนลงทุน</option>
                        <option value="fixing_business">เปิดร้าน/ทำอาชีพนี้อยู่แล้ว แต่อยากแก้ปัญหาขาดทุน</option>
                        <option value="preparing">ยังทำงานประจำ แต่อยากเตรียมแผนสำรอง / เปลี่ยนอาชีพ</option>
                        <option value="laid_off">เพิ่งออกจากงาน / โดนปรับโครงสร้าง</option>
                      </select>
                    </label>
                    <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                      <span>บริการที่สนใจ (ถ้ามี)</span>
                      <input value={leadForm.interested_service} onChange={(e) => setLeadForm({ ...leadForm, interested_service: e.target.value })}
                             data-testid="lead-service" placeholder="เลือกจากรายการด้านบน หรือพิมพ์เรื่องที่อยากปรึกษา"
                             className="ntm-input" style={{ fontSize: 13.5 }} />
                    </label>
                  </div>

                  <label style={{ display: 'grid', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
                    <span>โจทย์หรือสิ่งที่อยากได้ความช่วยเหลือ</span>
                    <textarea rows={3} value={leadForm.message} onChange={(e) => setLeadForm({ ...leadForm, message: e.target.value })}
                              data-testid="lead-message" placeholder="เล่าไอเดียธุรกิจ เป้าหมายเปลี่ยนสายงาน หรือคำถามที่อยากให้ทีมช่วยดู..."
                              className="ntm-input" style={{ fontSize: 13.5 }} />
                  </label>

                  <label className="ntm-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <input type="checkbox" checked={leadForm.include_calc} onChange={(e) => setLeadForm({ ...leadForm, include_calc: e.target.checked })} />
                    แนบผลคำนวณ Runway ({calc.runwayMonths} เดือน) เพื่อประกอบการแนะนำ
                  </label>

                  <div>
                    <button type="submit" disabled={submittingLead} data-testid="lead-submit-btn"
                            className="btn-pill ntm-btn-yellow" style={{ fontSize: 14, padding: '10px 22px' }}>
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
