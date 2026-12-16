import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import {
  Activity, AlertTriangle, ArrowUpDown, BarChart3, Clock, Compass,
  ExternalLink, Globe, Plus, RefreshCw, Search, Settings2, ShieldCheck,
  Sparkles, Terminal, TrendingUp, Youtube,
} from 'lucide-react';
import {
  CartesianGrid, Cell, Legend, Line, LineChart, PolarAngleAxis, PolarGrid,
  PolarRadiusAxis, Radar, RadarChart, ReferenceLine, ResponsiveContainer,
  Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis,
} from 'recharts';
import { Topbar, Footer, Eyebrow } from '@/pages/swumkt/SwumktComponents';
import useDocumentMeta from '@/hooks/useDocumentMeta';
import { useSiteText } from '@/hooks/useSiteText';
import { useAuth } from '@/context/AuthContext';
import { SWU_LOGO_URL } from '@/pages/brand-equity/be-components';
import BrandAssociationMap, { ASSOC_CAT_META, getBrandAssociationNodes } from './BrandAssociationMap';
import { NA_THAM_MAI_EPISODES } from '@/pages/layoff/naThamMaiEpisodes';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const QUADRANT_STYLE = {
  Leader: { label: 'Leader · ผู้นำกระแสและภาพบวก', bg: '#ECFDF5', fg: '#065F46', border: '#A7F3D0' },
  'Niche Favorite': { label: 'Niche Favorite · ภาพบวกสูง เสียงเฉพาะกลุ่ม', bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' },
  'Rising Challenger': { label: 'Rising Challenger · กระแสแรง มีประเด็นถก', bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA' },
  'Under Pressure': { label: 'Under Pressure · ต้องเร่งสื่อสารและกู้ภาพลักษณ์', bg: '#FEF2F2', fg: '#B91C1C', border: '#FECACA' },
};

const DIM_LABELS = {
  innovation: 'นวัตกรรม / ความทันสมัย',
  quality_trust: 'คุณภาพ & ความน่าเชื่อถือ',
  value_price: 'ความคุ้มค่า / ราคา',
  buzz_virality: 'การถูกพูดถึง (Buzz)',
  experience: 'ประสบการณ์ / บริการ',
  reputation_safety: 'ความปลอดภัยชื่อเสียง',
};

const SENTIMENT_PILL = {
  positive: { bg: '#ECFDF5', fg: '#047857', label: 'เชิงบวก' },
  neutral: { bg: '#F3F4F6', fg: '#374151', label: 'กลาง' },
  negative: { bg: '#FEF2F2', fg: '#B91C1C', label: 'เชิงลบ / ข้อกังวล' },
};

const formatDateShort = (iso) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('th-TH', {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return String(iso).slice(0, 16);
  }
};

const authHeaders = () => {
  const token = localStorage.getItem('token');
  return token ? { headers: { Authorization: `Bearer ${token}` } } : {};
};

const BrandMonitorPage = () => {
  const t = useSiteText();
  const { user } = useAuth();
  const isAdmin = !!user && String(user.role || '').toLowerCase() === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();
  const urlIndustry = searchParams.get('industry') || '';
  const fromNtm = searchParams.get('from') === 'na-tham-mai';
  const fromEpId = searchParams.get('ep') || '';
  const fromEpTitle = (searchParams.get('title') || '').trim();
  const matchedNtmEp = useMemo(() => {
    if (!fromNtm) return null;
    if (!fromEpId) return NA_THAM_MAI_EPISODES[0];
    return (
      NA_THAM_MAI_EPISODES.find((e) => e.video_id === fromEpId)
      || { video_id: fromEpId, short_title: fromEpTitle || 'ตอนใหม่จากช่อง @natummai' }
    );
  }, [fromNtm, fromEpId, fromEpTitle]);

  const [industries, setIndustries] = useState([]);
  const [groups, setGroups] = useState([]);
  const [activeGroup, setActiveGroup] = useState('featured');
  const [indSearch, setIndSearch] = useState('');
  const [config, setConfig] = useState({ auto_refresh_enabled: true, interval_hours: 12 });
  const [activeSlug, setActiveSlug] = useState(urlIndustry || 'universities');
  const [customMode, setCustomMode] = useState(false);

  const [industryDoc, setIndustryDoc] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [history, setHistory] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingSnap, setLoadingSnap] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [sortBy, setSortBy] = useState('image_index');
  const [sortDir, setSortDir] = useState('desc');
  const [radarKeys, setRadarKeys] = useState([]);
  const [selectedBrandKey, setSelectedBrandKey] = useState('');
  const [trendMode, setTrendMode] = useState('wiki'); // 'wiki' | 'snapshots'

  // Custom Compare inputs
  const [customLabel, setCustomLabel] = useState('เปรียบเทียบแบรนด์ที่สนใจ');
  const [customBrands, setCustomBrands] = useState([
    { name: 'Café Amazon', query: 'Cafe Amazon กาแฟ' },
    { name: 'Starbucks', query: 'Starbucks กาแฟ' },
    { name: 'Punthai Coffee', query: 'พันธุ์ไทย กาแฟ' },
  ]);

  // Admin management & quick-edit state
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [newBrandForm, setNewBrandForm] = useState({ key: '', name: '', query: '', wiki_th: '', wiki_en: '', color: '#0EA5E9' });
  const [editNote, setEditNote] = useState('');
  const [editAssoc, setEditAssoc] = useState('');
  const [editRival, setEditRival] = useState('');
  const [editSentAdj, setEditSentAdj] = useState('0');
  const [savingPatch, setSavingPatch] = useState(false);
  const [showCliHelp, setShowCliHelp] = useState(false);

  const defaultBmTitle = t(
    'seo.brand_monitor.title',
    'Brand Image Monitor · ส่องภาพลักษณ์แบรนด์ 36 หมวด 269 แบรนด์ไทยจาก Secondary Data ฟรี | SWU MKT',
  );
  const defaultBmDesc = t(
    'seo.brand_monitor.description',
    'เปรียบเทียบภาพลักษณ์แบรนด์ไทย 36 หมวดธุรกิจ 269 แบรนด์ (อ้างอิง Thailand Social Awards + Major Players) จาก 8 แหล่งข้อมูลสาธารณะ: Google/Bing News, Pantip, Global Press, App Store TH, Google/YouTube Suggest, Wikipedia และความจำวิกฤต 12 เดือน',
  );
  const dynamicBrandNames = useMemo(() => (
    (industryDoc?.brands || [])
      .map((b) => b.short_name || b.name)
      .filter(Boolean)
  ), [industryDoc]);

  const bmSeoMeta = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://swumkt.org';
    const hasInd = !customMode && industryDoc?.slug;
    const pageUrl = hasInd
      ? `${origin}/brand-monitor?industry=${industryDoc.slug}`
      : `${origin}/brand-monitor`;
    const indTitle = hasInd
      ? `ภาพลักษณ์แบรนด์ ${industryDoc.name} · Brand Image Monitor | SWU MKT`
      : defaultBmTitle;
    const brandsStr = dynamicBrandNames.slice(0, 8).join(', ');
    const indDesc = hasInd
      ? `วิเคราะห์ภาพลักษณ์และ Share of Buzz หมวด${industryDoc.name}${brandsStr ? ` (${brandsStr})` : ''} จาก 8 แหล่งข้อมูลสาธารณะแบบเรียลไทม์ โดยสาขาการตลาด มศว`
      : defaultBmDesc;
    const indKeywords = hasInd
      ? `${industryDoc.name}, ภาพลักษณ์แบรนด์, วิเคราะห์แบรนด์, Brand Image Monitor, ${brandsStr}, วิจัยแบรนด์, Thailand Social Awards, การตลาด มศว`
      : 'Brand Image Monitor, ภาพลักษณ์แบรนด์, วิเคราะห์แบรนด์ไทย, Thailand Social Awards, Brand Equity, การตลาด มศว';

    return {
      title: indTitle,
      description: indDesc,
      keywords: indKeywords,
      url: pageUrl,
      image: t('seo.brand_monitor.ogImage', SWU_LOGO_URL),
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebApplication',
            name: 'SWU MKT Brand Image Monitor (Secondary Data)',
            description: indDesc,
            url: pageUrl,
            applicationCategory: 'BusinessApplication',
            operatingSystem: 'Web',
            isAccessibleForFree: true,
            inLanguage: 'th-TH',
          },
          ...(hasInd
            ? [{
                '@type': 'Dataset',
                name: `Brand Image Benchmark — ${industryDoc.name}`,
                description: indDesc,
                url: pageUrl,
                inLanguage: 'th-TH',
                keywords: dynamicBrandNames,
                creator: {
                  '@type': 'Organization',
                  name: 'สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ (SWU Marketing)',
                  url: origin,
                },
              }]
            : []),
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'หน้าหลัก · การตลาด มศว', item: `${origin}/` },
              { '@type': 'ListItem', position: 2, name: 'Showcase วิจัยแบรนด์', item: `${origin}/showcase` },
              { '@type': 'ListItem', position: 3, name: 'Brand Image Monitor', item: `${origin}/brand-monitor` },
              ...(hasInd
                ? [{ '@type': 'ListItem', position: 4, name: industryDoc.name, item: pageUrl }]
                : []),
            ],
          },
        ],
      },
    };
  }, [customMode, industryDoc, dynamicBrandNames, defaultBmTitle, defaultBmDesc, t]);

  useDocumentMeta(bmSeoMeta);

  const applySnapshot = useCallback((snap, hist = []) => {
    setSnapshot(snap || null);
    setHistory(hist || []);
    const bList = snap?.brands || [];
    if (bList.length) {
      setRadarKeys(bList.slice(0, 3).map((b) => b.key));
      setSelectedBrandKey((prev) => (bList.some((b) => b.key === prev) ? prev : bList[0].key));
    } else {
      setRadarKeys([]);
      setSelectedBrandKey('');
    }
  }, []);

  const loadIndustries = useCallback(async () => {
    setLoadingList(true);
    try {
      const r = await axios.get(`${API}/brand-monitor/industries`);
      const items = r.data?.items || [];
      setIndustries(items);
      setGroups(r.data?.groups || []);
      if (r.data?.config) setConfig(r.data.config);
      setActiveSlug((prev) => {
        if (urlIndustry && items.some((x) => x.slug === urlIndustry)) return urlIndustry;
        return items.some((x) => x.slug === prev) ? prev : items[0]?.slug || 'universities';
      });
    } catch {
      toast.error('ไม่สามารถโหลดรายการอุตสาหกรรม Brand Monitor ได้');
    } finally {
      setLoadingList(false);
    }
  }, [urlIndustry]);

  const loadIndustryDetail = useCallback(async (slug) => {
    if (!slug) return;
    setLoadingSnap(true);
    try {
      const r = await axios.get(`${API}/brand-monitor/industries/${encodeURIComponent(slug)}`);
      setIndustryDoc(r.data?.industry || null);
      applySnapshot(r.data?.latest_snapshot || null, r.data?.history || []);
    } catch {
      toast.error('โหลดข้อมูลแบรนด์ไม่สำเร็จ');
    } finally {
      setLoadingSnap(false);
    }
  }, [applySnapshot]);

  useEffect(() => {
    loadIndustries();
  }, [loadIndustries]);

  useEffect(() => {
    if (urlIndustry) {
      const targetInd = industries.find((x) => x.slug === urlIndustry);
      if (targetInd) {
        setCustomMode(false);
        setActiveSlug(urlIndustry);
        if (!targetInd.featured && targetInd.group) {
          setActiveGroup(targetInd.group);
        }
      }
    }
  }, [urlIndustry, industries]);

  useEffect(() => {
    if (!customMode && activeSlug) {
      loadIndustryDetail(activeSlug);
    }
  }, [activeSlug, customMode, loadIndustryDetail]);

  const visibleIndustries = useMemo(() => {
    const q = indSearch.trim().toLowerCase();
    let list;
    if (q) {
      list = (industries || []).filter((ind) => {
        const nameHit = `${ind.name || ''} ${ind.name_en || ''} ${ind.slug || ''}`.toLowerCase().includes(q);
        const brandHit = (ind.brands || []).some((b) =>
          `${b.name || ''} ${b.short_name || ''} ${b.key || ''}`.toLowerCase().includes(q),
        );
        return nameHit || brandHit;
      });
    } else if (activeGroup === 'all') {
      list = industries || [];
    } else if (activeGroup === 'featured') {
      const feat = (industries || []).filter((x) => x.featured);
      list = feat.length > 0 ? feat : (industries || []).slice(0, 8);
    } else {
      list = (industries || []).filter((x) => x.group === activeGroup);
    }
    if (!q && activeSlug && !list.some((x) => x.slug === activeSlug)) {
      const cur = (industries || []).find((x) => x.slug === activeSlug);
      if (cur && activeGroup === 'featured') {
        return [cur, ...list];
      }
    }
    return list;
  }, [industries, activeGroup, indSearch, activeSlug]);

  const brands = useMemo(() => snapshot?.brands || [], [snapshot]);
  const summary = useMemo(() => snapshot?.summary || {}, [snapshot]);

  const sortedBrands = useMemo(() => {
    const arr = [...brands];
    const getVal = (b) => {
      if (sortBy === 'news_30d') return b?.metrics?.news_30d || 0;
      if (sortBy === 'wiki_views_30d') return b?.metrics?.wiki_views_30d || 0;
      return b?.scores?.[sortBy] ?? 0;
    };
    arr.sort((a, b) => (sortDir === 'desc' ? getVal(b) - getVal(a) : getVal(a) - getVal(b)));
    return arr;
  }, [brands, sortBy, sortDir]);

  const selectedBrand = useMemo(
    () => brands.find((b) => b.key === selectedBrandKey) || brands[0] || null,
    [brands, selectedBrandKey],
  );

  useEffect(() => {
    if (selectedBrand) {
      setEditNote(selectedBrand.analyst_note || '');
      setEditAssoc('');
      setEditRival('');
      setEditSentAdj('0');
    }
  }, [selectedBrand]);

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const toggleRadarBrand = (k) => {
    setRadarKeys((prev) => {
      if (prev.includes(k)) return prev.length > 1 ? prev.filter((x) => x !== k) : prev;
      return prev.length >= 4 ? [...prev.slice(1), k] : [...prev, k];
    });
  };

  const handleRefreshNow = async () => {
    if (customMode) {
      await runCustomCompare();
      return;
    }
    setRefreshing(true);
    try {
      const r = await axios.post(`${API}/brand-monitor/industries/${activeSlug}/refresh`, {}, authHeaders());
      applySnapshot(r.data, history);
      await loadIndustries();
      toast.success('ดึงข้อมูล Secondary Data ล่าสุดเรียบร้อย');
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'ดึงข้อมูลไม่สำเร็จ (ต้องเข้าสู่ระบบผู้ดูแล)');
    } finally {
      setRefreshing(false);
    }
  };

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      await axios.post(`${API}/brand-monitor/refresh-all`, {}, authHeaders());
      await Promise.all([loadIndustries(), loadIndustryDetail(activeSlug)]);
      toast.success('อัปเดต Secondary Data ครบทุกอุตสาหกรรมแล้ว');
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'รีเฟรชทั้งหมดไม่สำเร็จ');
    } finally {
      setRefreshing(false);
    }
  };

  const runCustomCompare = async () => {
    const valid = customBrands.filter((b) => (b.name || '').trim());
    if (valid.length < 2) {
      toast.error('กรุณากรอกอย่างน้อย 2 แบรนด์เพื่อเปรียบเทียบ');
      return;
    }
    setRefreshing(true);
    try {
      const r = await axios.post(`${API}/brand-monitor/quick-compare`, {
        industry_label: customLabel || 'Custom Peer Comparison',
        brands: valid,
      });
      setIndustryDoc({ slug: 'custom-compare', name: customLabel, description: 'ผลเปรียบเทียบแบบทันทีจาก Secondary Data' });
      applySnapshot(r.data, []);
      toast.success(`วิเคราะห์ ${valid.length} แบรนด์จากอินเทอร์เน็ตสำเร็จ`);
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'วิเคราะห์แบรนด์ไม่สำเร็จ');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveSchedule = async () => {
    try {
      const r = await axios.put(`${API}/brand-monitor/config`, {
        auto_refresh_enabled: !!config.auto_refresh_enabled,
        interval_hours: Math.max(1, Math.min(168, Number(config.interval_hours) || 12)),
      }, authHeaders());
      setConfig(r.data);
      toast.success('บันทึกตั้งค่า Auto-Update เรียบร้อย');
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'บันทึกตั้งค่าไม่สำเร็จ');
    }
  };

  const handleAddBrandToIndustry = async (e) => {
    e.preventDefault();
    if (!industryDoc || !newBrandForm.key.trim() || !newBrandForm.name.trim()) {
      toast.error('กรุณากรอก Brand Key (อังกฤษ) และชื่อแบรนด์');
      return;
    }
    const existingBrands = industryDoc.brands || [];
    if (existingBrands.some((b) => b.key === newBrandForm.key.trim())) {
      toast.error('มี Brand Key นี้อยู่แล้วในอุตสาหกรรม');
      return;
    }
    try {
      const nextBrands = [
        ...existingBrands,
        {
          key: newBrandForm.key.trim().toLowerCase(),
          name: newBrandForm.name.trim(),
          short_name: newBrandForm.name.trim(),
          query: (newBrandForm.query || newBrandForm.name).trim(),
          wiki_th: newBrandForm.wiki_th.trim() || null,
          wiki_en: newBrandForm.wiki_en.trim() || null,
          color: newBrandForm.color || '#0EA5E9',
        },
      ];
      await axios.put(`${API}/brand-monitor/industries/${activeSlug}`, { brands: nextBrands }, authHeaders());
      setNewBrandForm({ key: '', name: '', query: '', wiki_th: '', wiki_en: '', color: '#0EA5E9' });
      toast.success('เพิ่มแบรนด์แล้ว — กำลังดึงข้อมูลล่าสุด...');
      await handleRefreshNow();
    } catch (e2) {
      toast.error(e2?.response?.data?.detail || 'เพิ่มแบรนด์ไม่สำเร็จ');
    }
  };

  const handleSaveBrandPatch = async () => {
    if (!selectedBrand || customMode) return;
    setSavingPatch(true);
    try {
      const payload = {
        analyst_note: editNote,
        persist: true,
      };
      if (editAssoc.trim()) payload.extra_associations = [editAssoc.trim()];
      if (editRival.trim()) payload.extra_competitors = [editRival.trim()];
      const adjVal = Number(editSentAdj);
      if (!Number.isNaN(adjVal) && adjVal !== 0) {
        payload.score_adjustments = { sentiment_index: adjVal };
      }
      const r = await axios.patch(
        `${API}/brand-monitor/industries/${activeSlug}/brands/${selectedBrand.key}`,
        payload,
        authHeaders(),
      );
      applySnapshot(r.data, history);
      setEditAssoc('');
      setEditRival('');
      setEditSentAdj('0');
      toast.success(`บันทึกการแก้ไข ${selectedBrand.short_name} ทันที (ไม่ต้อง Deploy ใหม่)`);
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'บันทึกการแก้ไขไม่สำเร็จ');
    } finally {
      setSavingPatch(false);
    }
  };

  // Chart datasets
  const scatterData = useMemo(() => brands.map((b) => ({
    key: b.key,
    name: b.short_name || b.name,
    x: b.scores?.share_of_buzz ?? 0,
    y: b.scores?.sentiment_index ?? 50,
    z: b.scores?.image_index ?? 50,
    color: b.color || '#2563EB',
    quadrant: b.quadrant,
  })), [brands]);

  const radarData = useMemo(() => {
    const activeBrands = brands.filter((b) => radarKeys.includes(b.key));
    return Object.entries(DIM_LABELS).map(([dimKey, label]) => {
      const row = { dimension: label };
      activeBrands.forEach((b) => {
        row[b.key] = b.dimensions?.[dimKey] ?? 0;
      });
      return row;
    });
  }, [brands, radarKeys]);

  const wikiTrendData = useMemo(() => {
    const dateMap = {};
    let hasWiki = false;
    brands.forEach((b) => {
      (b.wiki_daily || []).forEach((pt) => {
        hasWiki = true;
        if (!dateMap[pt.date]) dateMap[pt.date] = { date: pt.date.slice(5) };
        dateMap[pt.date][b.key] = pt.views;
      });
    });
    if (!hasWiki) return [];
    return Object.entries(dateMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => v);
  }, [brands]);

  const snapshotTrendData = useMemo(() => (history || []).map((h) => {
    const row = { date: formatDateShort(h.collected_at) };
    Object.entries(h.brand_scores || {}).forEach(([k, v]) => {
      row[k] = v.image_index;
    });
    return row;
  }), [history]);

  const showWikiChart = trendMode === 'wiki' && wikiTrendData.length > 0;

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg, #FAF8F5)' }}>
      <Topbar active="tools" />

      <main id="main" style={{ flex: 1 }}>
        {matchedNtmEp && (
          <section
            data-testid="bm-ntm-context-bar"
            style={{ background: '#0E0D0C', color: '#FAFAF9', borderBottom: '2px solid #FACC15', padding: '12px 0' }}
          >
            <div className="swu-container" style={{ padding: '0 24px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <img
                  src="/images/na-tham-mai/avatar.jpg"
                  alt="ช่อง น่าทำไหม"
                  style={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'cover', border: '2px solid #FACC15', flexShrink: 0 }}
                />
                <div style={{ fontSize: 13, lineHeight: 1.4, minWidth: 0 }}>
                  <span style={{ color: '#FACC15', fontWeight: 700 }}>กำลังส่องตลาดคู่แข่งจากคลิป @natummai:</span>{' '}
                  <span>{matchedNtmEp.short_title || matchedNtmEp.title}</span>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <Link
                  to={`/natummai?ep=${encodeURIComponent(matchedNtmEp.video_id)}`}
                  data-testid="bm-ntm-back-link"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 999, background: '#FACC15', color: '#12100E', fontSize: 12, fontWeight: 700, textDecoration: 'none' }}
                >
                  ← กลับไปดูคลิป & คำนวณจุดคุ้มทุน
                </Link>
                <a
                  href={`https://www.youtube.com/watch?v=${matchedNtmEp.video_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 999, background: '#DC2626', color: '#FFFFFF', fontSize: 12, fontWeight: 700, textDecoration: 'none' }}
                >
                  <Youtube size={13} /> ดูคลิปบน YouTube ↗
                </a>
              </div>
            </div>
          </section>
        )}

        {/* HERO HEADER */}
        <section style={{ background: '#FFFFFF', borderBottom: '1px solid var(--rule)', padding: '40px 0 28px' }}>
          <div className="swu-container" style={{ padding: '0 24px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 18 }}>
              <div style={{ maxWidth: 760 }}>
                <Eyebrow red dot pulse>● SECONDARY DATA BRAND RADAR · ไม่ต้องเก็บแบบสอบถาม</Eyebrow>
                <h1 className="h-section" style={{ marginTop: 12, marginBottom: 10 }}>
                  ส่องภาพลักษณ์แบรนด์ <span className="italic-accent">จากข้อมูลอินเทอร์เน็ต</span>
                </h1>
                <p className="lede" style={{ fontSize: 16, margin: 0 }}>
                  เปรียบเทียบหลายแบรนด์ในอุตสาหกรรมเดียวกันแบบเรียลไทม์ด้วย <strong>Secondary Data 8 แหล่ง</strong> — ข่าวไทย (Google + Bing News),
                  กระทู้ Pantip, ข่าวต่างประเทศ (Global EN), ความจำวิกฤต 12 ด., คำค้น Google/YouTube/vs, คะแนน App Store TH และ Wikipedia
                </p>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <div className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#F8FAFC', fontSize: 12 }}>
                  <Clock size={13} />
                  <span>
                    อัปเดตอัตโนมัติ: {config.auto_refresh_enabled ? `ทุก ${config.interval_hours || 12} ชม.` : 'ปิด'}
                    {snapshot?.collected_at ? ` · ล่าสุด ${formatDateShort(snapshot.collected_at)}` : ''}
                  </span>
                </div>
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={handleRefreshNow}
                      disabled={refreshing}
                      data-testid="bm-refresh-btn"
                      className="btn-pill btn-pill--primary"
                      style={{ fontSize: 12, padding: '8px 14px' }}
                    >
                      <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
                      {refreshing ? 'กำลังดึงจากเน็ต...' : 'ดึงข้อมูลล่าสุด'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAdminPanel((v) => !v)}
                      data-testid="bm-admin-toggle-btn"
                      className="btn-pill btn-pill--ghost"
                      style={{ fontSize: 12, padding: '8px 14px' }}
                    >
                      <Settings2 size={13} /> ตั้งค่า & เพิ่มแบรนด์
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* SECTOR GROUP TABS + SEARCH (Thailand Social Awards Taxonomy) */}
            <div style={{ marginTop: 22, paddingTop: 16, borderTop: '1px solid var(--rule)' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }} data-testid="bm-group-tabs">
                  {[
                    { key: 'featured', label: `ยอดนิยม (${(industries || []).filter((x) => x.featured).length || Math.min(8, industries.length)})` },
                    ...(groups || []).map((g) => ({
                      key: g.key,
                      label: `${g.label} (${(industries || []).filter((x) => x.group === g.key).length})`,
                    })),
                    { key: 'all', label: `ทั้งหมด (${industries.length})` },
                  ].map((g) => {
                    const on = !indSearch.trim() && activeGroup === g.key;
                    return (
                      <button
                        key={g.key}
                        type="button"
                        data-testid={`bm-group-${g.key}`}
                        onClick={() => {
                          setIndSearch('');
                          setActiveGroup(g.key);
                          setCustomMode(false);
                        }}
                        style={{
                          padding: '5px 11px',
                          borderRadius: 6,
                          fontSize: 12,
                          fontWeight: on ? 700 : 500,
                          border: on ? '1px solid #1D4ED8' : '1px solid #CBD5E1',
                          background: on ? '#EFF6FF' : '#F8FAFC',
                          color: on ? '#1D4ED8' : '#334155',
                          cursor: 'pointer',
                        }}
                      >
                        {g.label}
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <div style={{ position: 'relative' }}>
                    <Search size={13} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-3)' }} />
                    <input
                      type="text"
                      value={indSearch}
                      onChange={(e) => setIndSearch(e.target.value)}
                      data-testid="bm-industry-search"
                      placeholder="ค้นหาหมวดหรือชื่อแบรนด์..."
                      style={{
                        padding: '6px 10px 6px 28px',
                        borderRadius: 999,
                        border: '1px solid var(--rule)',
                        fontSize: 12,
                        width: 210,
                        background: '#FFFFFF',
                      }}
                    />
                  </div>
                  <a
                    href="https://thailandsocialawards.com/past-awards/"
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      fontSize: 11, color: '#64748B', textDecoration: 'none',
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                      padding: '4px 9px', borderRadius: 999, background: '#F8FAFC', border: '1px solid #E2E8F0',
                    }}
                  >
                    <span>อ้างอิงหมวดธุรกิจ Thailand Social Awards</span>
                    <ExternalLink size={10} />
                  </a>
                </div>
              </div>

              {/* INDUSTRY TABS */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }} data-testid="bm-industry-tabs">
                {visibleIndustries.map((ind) => {
                  const active = !customMode && activeSlug === ind.slug;
                  return (
                    <button
                      key={ind.slug}
                      type="button"
                      onClick={() => {
                        setCustomMode(false);
                        setActiveSlug(ind.slug);
                        setSearchParams({ industry: ind.slug }, { replace: true });
                      }}
                      data-testid={`bm-tab-${ind.slug}`}
                      style={{
                        padding: '7px 14px',
                        borderRadius: 999,
                        border: active ? '1.5px solid #D91E2A' : '1px solid var(--rule)',
                        background: active ? '#111827' : '#FFFFFF',
                        color: active ? '#FFFFFF' : 'var(--ink-1)',
                        fontSize: 12.5,
                        fontWeight: active ? 600 : 500,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <span>{ind.name}</span>
                      <span style={{ opacity: 0.7, fontSize: 11, fontFamily: 'var(--mono)' }}>
                        {ind.brand_count}
                      </span>
                    </button>
                  );
                })}
                {indSearch.trim() && visibleIndustries.length === 0 && (
                  <span style={{ fontSize: 12.5, color: 'var(--ink-3)', padding: '6px 4px' }}>
                    ไม่พบหมวดธุรกิจหรือแบรนด์ที่ตรงกับ “{indSearch}” — กด “เทียบแบรนด์เองทันที (Custom)” เพื่อสร้างใหม่ได้
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setCustomMode(true)}
                  data-testid="bm-tab-custom"
                  style={{
                    padding: '7px 14px',
                    borderRadius: 999,
                    border: customMode ? '1.5px solid #0EA5E9' : '1px dashed var(--logo-blue, #0284C7)',
                    background: customMode ? '#0284C7' : '#F0F9FF',
                    color: customMode ? '#FFFFFF' : '#0369A1',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <Compass size={14} /> เทียบแบรนด์เองทันที (Custom)
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* ADMIN SETTINGS & ADD BRAND DRAWER */}
        {isAdmin && showAdminPanel && (
          <section style={{ background: '#F1F5F9', borderBottom: '1px solid var(--rule)', padding: '20px 0' }} data-testid="bm-admin-drawer">
            <div className="swu-container" style={{ padding: '0 24px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 16 }}>
              <div className="card-modern" style={{ background: '#fff', padding: 18 }}>
                <div style={{ fontSize: 12, fontFamily: 'var(--mono)', fontWeight: 700, marginBottom: 10 }}>
                  AUTO-REFRESH SCHEDULER (อัปเดตอัตโนมัติในระบบ)
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={!!config.auto_refresh_enabled}
                      onChange={(e) => setConfig((c) => ({ ...c, auto_refresh_enabled: e.target.checked }))}
                    />
                    เปิดอัปเดตอัตโนมัติ
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    ทุก (ชม.):
                    <input
                      type="number"
                      min={1}
                      max={168}
                      value={config.interval_hours || 12}
                      onChange={(e) => setConfig((c) => ({ ...c, interval_hours: Number(e.target.value) }))}
                      style={{ width: 68, border: '1px solid #CBD5E1', borderRadius: 6, padding: '4px 8px' }}
                    />
                  </label>
                  <button type="button" onClick={handleSaveSchedule} className="btn-pill btn-pill--dark" style={{ fontSize: 12, padding: '6px 12px' }}>
                    บันทึก Schedule
                  </button>
                  <button type="button" onClick={handleRefreshAll} disabled={refreshing} className="btn-pill btn-pill--ghost" style={{ fontSize: 12, padding: '6px 12px' }}>
                    อัปเดตทุกอุตสาหกรรมตอนนี้
                  </button>
                </div>
              </div>

              {!customMode && (
                <form onSubmit={handleAddBrandToIndustry} className="card-modern" style={{ background: '#fff', padding: 18 }}>
                  <div style={{ fontSize: 12, fontFamily: 'var(--mono)', fontWeight: 700, marginBottom: 10 }}>
                    + เพิ่มแบรนด์เข้าอุตสาหกรรม "{industryDoc?.name || activeSlug}"
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
                    <input placeholder="key (เช่น nissan)" value={newBrandForm.key}
                           onChange={(e) => setNewBrandForm({ ...newBrandForm, key: e.target.value })}
                           style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12 }} />
                    <input placeholder="ชื่อแบรนด์" value={newBrandForm.name}
                           onChange={(e) => setNewBrandForm({ ...newBrandForm, name: e.target.value })}
                           style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12 }} />
                    <input placeholder="คำค้นข่าว (query)" value={newBrandForm.query}
                           onChange={(e) => setNewBrandForm({ ...newBrandForm, query: e.target.value })}
                           style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12 }} />
                    <input placeholder="Wiki EN (ถ้ามี)" value={newBrandForm.wiki_en}
                           onChange={(e) => setNewBrandForm({ ...newBrandForm, wiki_en: e.target.value })}
                           style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12 }} />
                  </div>
                  <button type="submit" className="btn-pill btn-pill--primary" style={{ marginTop: 10, fontSize: 12, padding: '6px 14px' }}>
                    <Plus size={13} /> เพิ่มและดึงข้อมูลทันที
                  </button>
                </form>
              )}
            </div>
          </section>
        )}

        {/* CUSTOM COMPARE BUILDER */}
        {customMode && (
          <section style={{ background: '#F0F9FF', borderBottom: '1px solid #BAE6FD', padding: '22px 0' }} data-testid="bm-custom-panel">
            <div className="swu-container" style={{ padding: '0 24px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                <div>
                  <strong style={{ fontSize: 15 }}>สร้างตารางเปรียบเทียบแบรนด์ของคุณเอง (2–5 แบรนด์)</strong>
                  <div style={{ fontSize: 12.5, color: '#0369A1' }}>ระบบจะดึงข่าวไทย คำค้น Google/YouTube และ Wikipedia ล่าสุดให้ทันทีโดยไม่ต้องสร้างแบบสอบถาม</div>
                </div>
                <input
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  placeholder="ชื่อกลุ่มเปรียบเทียบ"
                  style={{ border: '1px solid #7DD3FC', borderRadius: 8, padding: '6px 12px', fontSize: 13, background: '#fff', minWidth: 220 }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: 10 }}>
                {customBrands.map((cb, idx) => (
                  <div key={idx} style={{ background: '#fff', border: '1px solid #BAE6FD', borderRadius: 10, padding: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontFamily: 'var(--mono)', color: '#64748B', marginBottom: 4 }}>
                      <span>แบรนด์ #{idx + 1}</span>
                      {customBrands.length > 2 && (
                        <button type="button" onClick={() => setCustomBrands((p) => p.filter((_, i) => i !== idx))}
                                style={{ color: '#DC2626', background: 'none', border: 'none', cursor: 'pointer' }}>ลบ</button>
                      )}
                    </div>
                    <input
                      value={cb.name}
                      onChange={(e) => setCustomBrands((p) => p.map((x, i) => (i === idx ? { ...x, name: e.target.value, query: e.target.value } : x)))}
                      placeholder="ชื่อแบรนด์ (เช่น BYD, Mizumi, Line Man)"
                      data-testid={`bm-custom-brand-${idx}`}
                      style={{ width: '100%', border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 13 }}
                    />
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 12 }}>
                {customBrands.length < 5 && (
                  <button
                    type="button"
                    onClick={() => setCustomBrands((p) => [...p, { name: '', query: '' }])}
                    className="btn-pill btn-pill--ghost"
                    style={{ fontSize: 12.5, background: '#fff' }}
                  >
                    + เพิ่มแบรนด์ (สูงสุด 5)
                  </button>
                )}
                <button
                  type="button"
                  onClick={runCustomCompare}
                  disabled={refreshing}
                  data-testid="bm-custom-run-btn"
                  className="btn-pill btn-pill--primary"
                  style={{ fontSize: 13 }}
                >
                  <Search size={14} /> {refreshing ? 'กำลังดึงสัญญาณจากเน็ต...' : 'สแกนเปรียบเทียบทันที →'}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* MAIN DASHBOARD BODY */}
        <section style={{ padding: '32px 0 64px' }}>
          <div className="swu-container" style={{ padding: '0 24px' }}>
            {(loadingList || loadingSnap) && !snapshot ? (
              <div className="card-modern" style={{ padding: 48, textAlign: 'center', color: 'var(--ink-2)' }}>
                กำลังเตรียมข้อมูลภาพลักษณ์แบรนด์จาก Secondary Data...
              </div>
            ) : !snapshot || brands.length === 0 ? (
              <div className="card-modern" style={{ padding: 40, textAlign: 'center' }}>
                <h2 className="serif" style={{ fontSize: 22, marginBottom: 8 }}>
                  ยังไม่มี Snapshot สำหรับ {industryDoc?.name || activeSlug}
                </h2>
                <p style={{ color: 'var(--ink-2)', fontSize: 14, marginBottom: 18 }}>
                  ระบบ Auto-Scheduler กำลังทยอยดึงข้อมูลเบื้องหลัง หรือผู้ดูแลสามารถกดดึงข้อมูลได้ทันที
                </p>
                {isAdmin && (
                  <button type="button" onClick={handleRefreshNow} disabled={refreshing} className="btn-pill btn-pill--primary">
                    <RefreshCw size={14} /> {refreshing ? 'กำลังดึงข้อมูล...' : 'ดึงข้อมูล Secondary Data ตอนนี้'}
                  </button>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
                {/* 1. KPI STRIP + AUTO INSIGHTS */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: 14 }} data-testid="bm-kpi-strip">
                  <div className="card-modern" style={{ padding: 18 }}>
                    <div className="meta" style={{ color: 'var(--ink-3)', fontSize: 11 }}>IMAGE INDEX LEADER (#1)</div>
                    <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>{summary.leader?.name || '—'}</div>
                    <div style={{ fontSize: 13, color: '#047857', marginTop: 4, fontFamily: 'var(--mono)' }}>
                      {summary.leader?.score ?? 0}/100 · เฉลี่ยกลุ่ม {summary.peer_avg_image_index ?? 0}
                    </div>
                  </div>
                  <div className="card-modern" style={{ padding: 18 }}>
                    <div className="meta" style={{ color: 'var(--ink-3)', fontSize: 11 }}>SHARE OF BUZZ สูงสุด</div>
                    <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>{summary.top_buzz?.name || '—'}</div>
                    <div style={{ fontSize: 13, color: '#1D4ED8', marginTop: 4, fontFamily: 'var(--mono)' }}>
                      {summary.top_buzz?.share_of_buzz ?? 0}% ของเสียงพูดถึงในกลุ่ม
                    </div>
                  </div>
                  <div className="card-modern" style={{ padding: 18 }}>
                    <div className="meta" style={{ color: 'var(--ink-3)', fontSize: 11 }}>SENTIMENT เชิงบวกสูงสุด</div>
                    <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>{summary.top_sentiment?.name || '—'}</div>
                    <div style={{ fontSize: 13, color: '#7C3AED', marginTop: 4, fontFamily: 'var(--mono)' }}>
                      {summary.top_sentiment?.score ?? 0}/100 Sentiment Health
                    </div>
                  </div>
                  <div className="card-modern" style={{ padding: 18 }}>
                    <div className="meta" style={{ color: 'var(--ink-3)', fontSize: 11 }}>MOMENTUM มาแรงล่าสุด</div>
                    <div className="serif" style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>{summary.top_momentum?.name || '—'}</div>
                    <div style={{ fontSize: 13, color: '#C2410C', marginTop: 4, fontFamily: 'var(--mono)' }}>
                      {summary.top_momentum?.score ?? 0}/100 · จาก {snapshot.source || 'live'}
                    </div>
                  </div>
                </div>

                {/* Auto Comparative Insights */}
                {(summary.insights || []).length > 0 && (
                  <div className="card-modern" style={{ padding: 20, background: '#FFFFFF', borderLeft: '4px solid #D91E2A' }} data-testid="bm-insights-box">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                      <Sparkles size={16} color="#D91E2A" />
                      <strong style={{ fontSize: 14 }}>บทสรุปเปรียบเทียบอัตโนมัติ — {industryDoc?.name}</strong>
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6, fontSize: 13.5, color: 'var(--ink-2)' }}>
                      {summary.insights.map((ins, i) => <li key={i}>{ins}</li>)}
                    </ul>
                  </div>
                )}

                {/* 2. LEADERBOARD TABLE */}
                <div className="card-modern" style={{ padding: 20, overflow: 'hidden' }} data-testid="bm-leaderboard">
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                    <h2 className="serif" style={{ fontSize: 20, margin: 0 }}>ตารางเปรียบเทียบสถานะแบรนด์ ({brands.length} แบรนด์)</h2>
                    <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>คลิกหัวคอลัมน์เพื่อเรียงลำดับ · คลิกแถวเพื่อเจาะลึกแบรนด์</span>
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 680 }}>
                      <thead>
                        <tr style={{ borderBottom: '1.5px solid var(--rule)', textAlign: 'left', color: 'var(--ink-3)', fontSize: 11, fontFamily: 'var(--mono)' }}>
                          <th style={{ padding: '8px 6px' }}>#</th>
                          <th style={{ padding: '8px 6px' }}>แบรนด์</th>
                          {[
                            ['image_index', 'IMAGE INDEX'],
                            ['share_of_buzz', 'BUZZ %'],
                            ['sentiment_index', 'SENTIMENT'],
                            ['reputation_safety', 'SAFETY'],
                            ['momentum_score', 'MOMENTUM'],
                            ['news_30d', 'NEWS 30D'],
                            ['wiki_views_30d', 'WIKI 30D'],
                          ].map(([col, lbl]) => (
                            <th key={col} style={{ padding: '8px 6px', cursor: 'pointer', whiteSpace: 'nowrap' }} onClick={() => toggleSort(col)}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                {lbl} <ArrowUpDown size={11} />
                              </span>
                            </th>
                          ))}
                          <th style={{ padding: '8px 6px' }}>ตำแหน่ง (QUADRANT)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sortedBrands.map((b) => {
                          const qMeta = QUADRANT_STYLE[b.quadrant] || QUADRANT_STYLE.Leader;
                          const isSel = selectedBrand?.key === b.key;
                          return (
                            <tr
                              key={b.key}
                              onClick={() => setSelectedBrandKey(b.key)}
                              data-testid={`bm-row-${b.key}`}
                              style={{
                                borderBottom: '1px solid var(--rule)',
                                background: isSel ? '#FFFBEB' : 'transparent',
                                cursor: 'pointer',
                              }}
                            >
                              <td style={{ padding: '10px 6px', fontFamily: 'var(--mono)', fontWeight: 700 }}>{b.rank}</td>
                              <td style={{ padding: '10px 6px', fontWeight: 600 }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                  <span style={{ width: 10, height: 10, borderRadius: 99, background: b.color || '#2563EB', flexShrink: 0 }} />
                                  <span>{b.short_name || b.name}</span>
                                  {b.extra_sources?.app_store?.rating && (
                                    <span
                                      data-testid={`bm-row-app-${b.key}`}
                                      title={`${b.extra_sources.app_store.app_name} (${b.extra_sources.app_store.rating_count?.toLocaleString() || 0} รีวิว)`}
                                      style={{
                                        fontSize: 10, fontFamily: 'var(--mono)', fontWeight: 700,
                                        padding: '1px 6px', borderRadius: 999,
                                        background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A',
                                      }}
                                    >
                                      ★ {b.extra_sources.app_store.rating}
                                    </span>
                                  )}
                                </span>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 5 }} data-testid={`bm-row-assocs-${b.key}`}>
                                  {getBrandAssociationNodes(b).slice(0, 3).map((nd, ai) => {
                                    const cm = ASSOC_CAT_META[nd.category] || ASSOC_CAT_META.attribute;
                                    return (
                                      <span key={ai} style={{
                                        fontSize: 10, fontWeight: 500, padding: '1px 6px', borderRadius: 999,
                                        background: cm.bg, color: cm.color, border: `1px solid ${cm.border}`,
                                      }}>
                                        {nd.term}
                                      </span>
                                    );
                                  })}
                                </div>
                              </td>
                              <td style={{ padding: '10px 6px', fontFamily: 'var(--mono)', fontWeight: 700 }}>{b.scores?.image_index?.toFixed(1)}</td>
                              <td style={{ padding: '10px 6px', fontFamily: 'var(--mono)' }}>{b.scores?.share_of_buzz?.toFixed(1)}%</td>
                              <td style={{ padding: '10px 6px', fontFamily: 'var(--mono)' }}>{b.scores?.sentiment_index?.toFixed(1)}</td>
                              <td style={{ padding: '10px 6px', fontFamily: 'var(--mono)' }}>{b.scores?.reputation_safety?.toFixed(1)}</td>
                              <td style={{ padding: '10px 6px', fontFamily: 'var(--mono)' }}>{b.scores?.momentum_score?.toFixed(1)}</td>
                              <td style={{ padding: '10px 6px', fontFamily: 'var(--mono)' }}>{b.metrics?.news_30d ?? 0}</td>
                              <td style={{ padding: '10px 6px', fontFamily: 'var(--mono)' }}>
                                {b.metrics?.wiki_views_30d ? b.metrics.wiki_views_30d.toLocaleString() : '—'}
                              </td>
                              <td style={{ padding: '10px 6px' }}>
                                <span style={{
                                  fontSize: 11, padding: '3px 8px', borderRadius: 999,
                                  background: qMeta.bg, color: qMeta.fg, border: `1px solid ${qMeta.border}`, whiteSpace: 'nowrap',
                                }}>
                                  {b.quadrant}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 3. VISUAL CHARTS: 2x2 POSITIONING MAP + 6-DIM RADAR */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: 18 }}>
                  {/* 2x2 Positioning Scatter */}
                  <div className="card-modern" style={{ padding: 20, minWidth: 0 }} data-testid="bm-positioning-chart">
                    <h3 className="serif" style={{ fontSize: 18, margin: '0 0 4px' }}>2×2 Brand Positioning Map</h3>
                    <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 0 14px' }}>
                      แกน X = Share of Buzz (%) · แกน Y = Sentiment Health (0–100) · ขวาบนคือผู้นำ (Leader)
                    </p>
                    <div style={{ width: '100%', height: 300 }}>
                      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                        <ScatterChart margin={{ top: 14, right: 20, bottom: 16, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                          <XAxis type="number" dataKey="x" name="Share of Buzz" unit="%" tick={{ fontSize: 11 }} />
                          <YAxis type="number" dataKey="y" name="Sentiment" domain={[20, 100]} tick={{ fontSize: 11 }} />
                          <ZAxis type="number" dataKey="z" range={[120, 420]} />
                          {summary.median_share_of_buzz != null && (
                            <ReferenceLine x={summary.median_share_of_buzz} stroke="#94A3B8" strokeDasharray="4 4" />
                          )}
                          {summary.median_sentiment_index != null && (
                            <ReferenceLine y={summary.median_sentiment_index} stroke="#94A3B8" strokeDasharray="4 4" />
                          )}
                          <Tooltip
                            cursor={{ strokeDasharray: '3 3' }}
                            formatter={(val, name) => [`${val}`, name]}
                            labelFormatter={(_, payload) => payload?.[0]?.payload?.name || ''}
                          />
                          <Scatter name="Brands" data={scatterData}>
                            {scatterData.map((entry) => (
                              <Cell key={entry.key} fill={entry.color} />
                            ))}
                          </Scatter>
                        </ScatterChart>
                      </ResponsiveContainer>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 8 }}>
                      {scatterData.map((d) => (
                        <span key={d.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                          <span style={{ width: 9, height: 9, borderRadius: 99, background: d.color }} />
                          <span>{d.name} ({d.x}% / {d.y})</span>
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* 6-Dimension Radar */}
                  <div className="card-modern" style={{ padding: 20, minWidth: 0 }} data-testid="bm-radar-chart">
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
                      <div>
                        <h3 className="serif" style={{ fontSize: 18, margin: '0 0 4px' }}>6-Dimension Brand Image Radar</h3>
                        <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: 0 }}>เลือกเทียบได้สูงสุด 4 แบรนด์พร้อมกัน</p>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                      {brands.map((b) => {
                        const on = radarKeys.includes(b.key);
                        return (
                          <button
                            key={b.key}
                            type="button"
                            onClick={() => toggleRadarBrand(b.key)}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 999,
                              fontSize: 11.5,
                              border: `1px solid ${on ? (b.color || '#2563EB') : '#D1D5DB'}`,
                              background: on ? (b.color || '#2563EB') : '#fff',
                              color: on ? '#fff' : '#374151',
                              cursor: 'pointer',
                            }}
                          >
                            {b.short_name || b.name}
                          </button>
                        );
                      })}
                    </div>
                    <div style={{ width: '100%', height: 280 }}>
                      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                        <RadarChart data={radarData} outerRadius="72%">
                          <PolarGrid stroke="#E5E7EB" />
                          <PolarAngleAxis dataKey="dimension" tick={{ fontSize: 10.5 }} />
                          <PolarRadiusAxis angle={30} domain={[0, 100]} tick={{ fontSize: 9 }} />
                          {brands.filter((b) => radarKeys.includes(b.key)).map((b) => (
                            <Radar
                              key={b.key}
                              name={b.short_name || b.name}
                              dataKey={b.key}
                              stroke={b.color || '#2563EB'}
                              fill={b.color || '#2563EB'}
                              fillOpacity={0.16}
                            />
                          ))}
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Tooltip />
                        </RadarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                {/* 3b. MULTI-SOURCE BRAND ASSOCIATION MAP & POP/POD */}
                <BrandAssociationMap
                  brands={brands}
                  selectedBrand={selectedBrand}
                  onSelectBrand={setSelectedBrandKey}
                  associationLandscape={summary.association_landscape}
                />

                {/* 4. 30-DAY PUBLIC MINDSHARE / SNAPSHOT TREND */}
                {(wikiTrendData.length > 0 || snapshotTrendData.length > 1) && (
                  <div className="card-modern" style={{ padding: 20, minWidth: 0 }} data-testid="bm-trend-chart">
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                      <div>
                        <h3 className="serif" style={{ fontSize: 18, margin: '0 0 2px' }}>
                          {showWikiChart ? '30-Day Public Attention Trend (Wikipedia Pageviews)' : 'Image Index History Over Time'}
                        </h3>
                        <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: 0 }}>
                          {showWikiChart ? 'จำนวนครั้งที่คนค้นคว้าอ่านข้อมูลแต่ละแบรนด์รายวันบน Wikipedia ไทย + อังกฤษ' : 'พัฒนาการคะแนน Image Index จากการเก็บข้อมูลแต่ละรอบ'}
                        </p>
                      </div>
                      {wikiTrendData.length > 0 && snapshotTrendData.length > 1 && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" onClick={() => setTrendMode('wiki')}
                                  className={`btn-pill ${trendMode === 'wiki' ? 'btn-pill--dark' : 'btn-pill--ghost'}`} style={{ fontSize: 11.5, padding: '5px 12px' }}>
                            Wikipedia 30 วัน
                          </button>
                          <button type="button" onClick={() => setTrendMode('snapshots')}
                                  className={`btn-pill ${trendMode === 'snapshots' ? 'btn-pill--dark' : 'btn-pill--ghost'}`} style={{ fontSize: 11.5, padding: '5px 12px' }}>
                            ประวัติ Snapshot ({snapshotTrendData.length})
                          </button>
                        </div>
                      )}
                    </div>
                    <div style={{ width: '100%', height: 240 }}>
                      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                        <LineChart data={showWikiChart ? wikiTrendData : snapshotTrendData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                          <XAxis dataKey="date" tick={{ fontSize: 10.5 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          {brands.map((b) => (
                            <Line
                              key={b.key}
                              type="monotone"
                              dataKey={b.key}
                              name={b.short_name || b.name}
                              stroke={b.color || '#2563EB'}
                              strokeWidth={2}
                              dot={false}
                            />
                          ))}
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}

                {/* 5. BRAND DEEP-DIVE (VOICE WITHOUT SURVEYS) */}
                {selectedBrand && (
                  <div className="card-modern" style={{ padding: 24 }} data-testid="bm-deep-dive">
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                      <div>
                        <span className="meta" style={{ fontSize: 11, color: '#D91E2A' }}>CONSUMER VOICE & NEWS · เจาะลึกรายแบรนด์</span>
                        <h3 className="serif" style={{ fontSize: 22, margin: '4px 0 0' }}>{selectedBrand.name}</h3>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {brands.map((b) => (
                          <button
                            key={b.key}
                            type="button"
                            onClick={() => setSelectedBrandKey(b.key)}
                            style={{
                              padding: '5px 12px',
                              borderRadius: 999,
                              fontSize: 12,
                              border: selectedBrand.key === b.key ? `1.5px solid ${b.color || '#111827'}` : '1px solid var(--rule)',
                              background: selectedBrand.key === b.key ? '#111827' : '#fff',
                              color: selectedBrand.key === b.key ? '#fff' : 'var(--ink-1)',
                              cursor: 'pointer',
                            }}
                          >
                            {b.short_name || b.name}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Data Sources Coverage Strip (8 Secondary Sources) */}
                    <div
                      data-testid="bm-sources-strip"
                      style={{
                        display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center',
                        marginBottom: 14, padding: '8px 12px',
                        background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8,
                        fontSize: 11, fontFamily: 'var(--mono)',
                      }}
                    >
                      <span style={{ fontWeight: 700, color: 'var(--ink-2)', marginRight: 4 }}>
                        แหล่งข้อมูล ({selectedBrand.metrics?.active_sources_count ?? 4}/8):
                      </span>
                      <span className="chip" style={{ background: '#fff' }}>Google News: {selectedBrand.metrics?.news_total ?? 0}</span>
                      <span className="chip" style={{ background: '#F0FDFA', borderColor: '#99F6E4', color: '#0F766E' }}>
                        Bing News: {selectedBrand.metrics?.bing_news_count ?? 0}
                      </span>
                      <span className="chip" style={{ background: '#F5F3FF', borderColor: '#DDD6FE', color: '#5B21B6' }}>
                        Pantip: {selectedBrand.metrics?.pantip_count ?? 0}
                      </span>
                      <span className="chip" style={{ background: '#F0F9FF', borderColor: '#BAE6FD', color: '#0369A1' }}>
                        Global EN: {selectedBrand.metrics?.global_news_count ?? 0}
                      </span>
                      <span className="chip" style={{ background: '#FEF3C7', borderColor: '#FDE68A', color: '#92400E' }}>
                        App Store TH: {selectedBrand.extra_sources?.app_store?.rating ? `★ ${selectedBrand.extra_sources.app_store.rating}` : 'ไม่มีแอปหลัก'}
                      </span>
                      <span className="chip" style={{ background: '#fff' }}>Suggest: {selectedBrand.metrics?.suggest_count ?? 0}</span>
                      <span className="chip" style={{ background: '#fff' }}>
                        Wiki 30d: {selectedBrand.metrics?.wiki_views_30d ? selectedBrand.metrics.wiki_views_30d.toLocaleString() : '0'}
                      </span>
                      <span className="chip" style={{ background: '#FEF2F2', borderColor: '#FECACA', color: '#991B1B' }}>
                        Crisis 12ด.: {selectedBrand.crisis_memory?.count_12m ?? 0}
                      </span>
                      {(selectedBrand.metrics?.owned_media_filtered || 0) > 0 && (
                        <span
                          data-testid="bm-owned-filtered-pill"
                          title="ตัดบทความจากเว็บไซต์/สื่อของแบรนด์เองออก เพื่อวัด Earned Media ที่แท้จริง"
                          className="chip"
                          style={{ background: '#F1F5F9', borderColor: '#CBD5E1', color: '#475569' }}
                        >
                          ตัดข่าวค่ายตัวเอง: {selectedBrand.metrics.owned_media_filtered}
                        </span>
                      )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }}>
                      {/* Search & YouTube Associations */}
                      <div style={{ border: '1px solid var(--rule)', borderRadius: 10, padding: 14, background: '#FAFAFA' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
                          <Globe size={14} color="#2563EB" /> คำค้นหาเชื่อมโยง (Google Web)
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {(selectedBrand.associations?.web || []).length ? (
                            selectedBrand.associations.web.map((kw, i) => (
                              <span key={i} className="chip" style={{ fontSize: 11.5 }}>{kw}</span>
                            ))
                          ) : <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>ไม่มีข้อมูลคำค้นหา</span>}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, marginTop: 14, marginBottom: 8 }}>
                          <Youtube size={14} color="#DC2626" /> คนค้นหาบน YouTube
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {(selectedBrand.associations?.youtube || []).length ? (
                            selectedBrand.associations.youtube.map((kw, i) => (
                              <span key={i} className="chip" style={{ fontSize: 11.5, background: '#FEF2F2', borderColor: '#FECACA', color: '#991B1B' }}>{kw}</span>
                            ))
                          ) : <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>ไม่มีข้อมูล YouTube Suggest</span>}
                        </div>
                      </div>

                      {/* Perceived Rivals & Concerns */}
                      <div style={{ border: '1px solid var(--rule)', borderRadius: 10, padding: 14, background: '#FAFAFA' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
                          <TrendingUp size={14} color="#7C3AED" /> คู่แข่งที่คนเอาไปเทียบ ('vs')
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {(selectedBrand.associations?.competitors || []).length ? (
                            selectedBrand.associations.competitors.map((c, i) => (
                              <span key={i} className="chip" style={{ fontSize: 11.5, background: '#F5F3FF', borderColor: '#DDD6FE', color: '#5B21B6' }}>
                                vs {c}
                              </span>
                            ))
                          ) : <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>ยังไม่พบคำค้นเทียบตรงๆ</span>}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, marginTop: 14, marginBottom: 8 }}>
                          <AlertTriangle size={14} color="#D97706" /> ข้อสงสัย / คำถามยอดฮิต ('ดีไหม · ปัญหา')
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {(selectedBrand.associations?.concerns || []).length ? (
                            selectedBrand.associations.concerns.map((c, i) => (
                              <span key={i} className="chip" style={{ fontSize: 11.5, background: '#FFFBEB', borderColor: '#FDE68A', color: '#92400E' }}>{c}</span>
                            ))
                          ) : <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>ไม่มีคำค้นด้านปัญหาเด่น</span>}
                        </div>
                      </div>

                      {/* Headlines */}
                      <div style={{ border: '1px solid var(--rule)', borderRadius: 10, padding: 14, background: '#FAFAFA' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
                          <Activity size={14} color="#047857" /> พาดหัวข่าวล่าสุด ({selectedBrand.headlines?.length || 0})
                        </div>
                        <div style={{ display: 'grid', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
                          {(selectedBrand.headlines || []).slice(0, 8).map((h, i) => {
                            const sp = SENTIMENT_PILL[h.sentiment] || SENTIMENT_PILL.neutral;
                            return (
                              <div key={i} style={{ background: '#fff', border: '1px solid var(--rule)', borderRadius: 8, padding: '8px 10px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                                  <span style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: 'var(--ink-3)' }}>
                                    {h.source || 'News'} · {h.published_at ? formatDateShort(h.published_at) : ''}
                                  </span>
                                  <span style={{ fontSize: 10, padding: '1px 7px', borderRadius: 99, background: sp.bg, color: sp.fg }}>
                                    {sp.label}
                                  </span>
                                </div>
                                {h.link ? (
                                  <a href={h.link} target="_blank" rel="noreferrer"
                                     style={{ fontSize: 12.5, color: 'var(--ink-1)', textDecoration: 'none', fontWeight: 500, display: 'inline-flex', alignItems: 'flex-start', gap: 4 }}>
                                    <span>{h.title}</span>
                                    <ExternalLink size={11} style={{ flexShrink: 0, marginTop: 3 }} />
                                  </a>
                                ) : <div style={{ fontSize: 12.5, fontWeight: 500 }}>{h.title}</div>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Community (Pantip), App Store TH & Global EN Signals */}
                    <div
                      data-testid="bm-extra-sources"
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
                        gap: 16,
                        marginTop: 16,
                      }}
                    >
                      {/* Pantip Community */}
                      <div style={{ border: '1px solid #DDD6FE', borderRadius: 10, padding: 14, background: '#FAF5FF' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                          <span style={{ fontSize: 12, fontWeight: 700, color: '#5B21B6' }}>
                            Pantip Community ({selectedBrand.extra_sources?.pantip_count ?? 0})
                          </span>
                          <span style={{ fontSize: 10, fontFamily: 'var(--mono)', color: '#7C3AED' }}>TH FORUM</span>
                        </div>
                        {(selectedBrand.extra_sources?.pantip_threads || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>ยังไม่พบกระทู้ Pantip ล่าสุดที่กล่าวถึงตรงๆ</span>
                        ) : (
                          <div style={{ display: 'grid', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                            {selectedBrand.extra_sources.pantip_threads.slice(0, 5).map((pt, idx) => {
                              const sp = SENTIMENT_PILL[pt.sentiment] || SENTIMENT_PILL.neutral;
                              return (
                                <div key={idx} style={{ background: '#fff', border: '1px solid #EDE9FE', borderRadius: 7, padding: '6px 9px' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                                    <span style={{ fontSize: 10, fontFamily: 'var(--mono)', color: '#6D28D9' }}>
                                      Pantip · {pt.published_at ? formatDateShort(pt.published_at) : ''}
                                    </span>
                                    <span style={{ fontSize: 9.5, padding: '1px 6px', borderRadius: 99, background: sp.bg, color: sp.fg }}>
                                      {sp.label}
                                    </span>
                                  </div>
                                  {pt.link ? (
                                    <a href={pt.link} target="_blank" rel="noreferrer"
                                       style={{ fontSize: 12, color: 'var(--ink-1)', textDecoration: 'none', fontWeight: 500, display: 'inline-flex', alignItems: 'flex-start', gap: 4 }}>
                                      <span>{pt.title}</span>
                                      <ExternalLink size={10} style={{ flexShrink: 0, marginTop: 3 }} />
                                    </a>
                                  ) : <div style={{ fontSize: 12, fontWeight: 500 }}>{pt.title}</div>}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* App Store Thailand */}
                      <div style={{ border: '1px solid #FDE68A', borderRadius: 10, padding: 14, background: '#FFFBEB' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                          <span style={{ fontSize: 12, fontWeight: 700, color: '#92400E' }}>
                            App Store Thailand
                          </span>
                          <span style={{ fontSize: 10, fontFamily: 'var(--mono)', color: '#B45309' }}>iOS TH RATING</span>
                        </div>
                        {selectedBrand.extra_sources?.app_store ? (() => {
                          const app = selectedBrand.extra_sources.app_store;
                          return (
                            <div style={{ background: '#fff', border: '1px solid #FDE68A', borderRadius: 8, padding: 12, display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                              {app.icon_url && (
                                <img src={app.icon_url} alt={app.app_name} width={44} height={44}
                                     style={{ borderRadius: 10, border: '1px solid #E5E7EB', flexShrink: 0 }} />
                              )}
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontSize: 13.5, fontWeight: 700, color: '#111827' }}>{app.app_name}</div>
                                <div style={{ fontSize: 11, color: 'var(--ink-3)', marginBottom: 6 }}>{app.seller}</div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontFamily: 'var(--mono)', fontSize: 12 }}>
                                  <span style={{ background: '#FEF3C7', color: '#92400E', padding: '2px 8px', borderRadius: 99, fontWeight: 700 }}>
                                    ★ {app.rating} / 5
                                  </span>
                                  <span style={{ color: 'var(--ink-2)', fontSize: 11.5 }}>
                                    {(app.rating_count || 0).toLocaleString()} รีวิว
                                  </span>
                                </div>
                                {app.store_url && (
                                  <a href={app.store_url} target="_blank" rel="noreferrer"
                                     style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#B45309', marginTop: 6 }}>
                                    ดูบน App Store TH <ExternalLink size={10} />
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })() : (
                          <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                            ไม่มีแอปพลิเคชันผู้บริโภคหลักบน App Store Thailand สำหรับแบรนด์นี้ (ไม่หักคะแนน Experience)
                          </div>
                        )}
                      </div>

                      {/* Global News EN */}
                      <div style={{ border: '1px solid #BAE6FD', borderRadius: 10, padding: 14, background: '#F0F9FF' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                          <span style={{ fontSize: 12, fontWeight: 700, color: '#0369A1' }}>
                            Global Press EN ({selectedBrand.extra_sources?.global_news_count ?? 0})
                          </span>
                          <span style={{ fontSize: 10, fontFamily: 'var(--mono)', color: '#0284C7' }}>INTL MEDIA</span>
                        </div>
                        {(selectedBrand.extra_sources?.global_headlines || []).length === 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>ไม่พบข่าวภาษาอังกฤษล่าสุดสำหรับคำค้นนี้</span>
                        ) : (
                          <div style={{ display: 'grid', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                            {selectedBrand.extra_sources.global_headlines.slice(0, 4).map((gh, idx) => (
                              <div key={idx} style={{ background: '#fff', border: '1px solid #E0F2FE', borderRadius: 7, padding: '6px 9px' }}>
                                <div style={{ fontSize: 10, fontFamily: 'var(--mono)', color: '#0369A1', marginBottom: 3 }}>
                                  {gh.source || 'Global News'} · {gh.published_at ? formatDateShort(gh.published_at) : ''}
                                </div>
                                {gh.link ? (
                                  <a href={gh.link} target="_blank" rel="noreferrer"
                                     style={{ fontSize: 12, color: 'var(--ink-1)', textDecoration: 'none', fontWeight: 500, display: 'inline-flex', alignItems: 'flex-start', gap: 4 }}>
                                    <span>{gh.title}</span>
                                    <ExternalLink size={10} style={{ flexShrink: 0, marginTop: 3 }} />
                                  </a>
                                ) : <div style={{ fontSize: 12, fontWeight: 500 }}>{gh.title}</div>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 12-Month Reputation & Crisis Memory (Time-Decayed) */}
                    {selectedBrand.crisis_memory && (
                      <div
                        data-testid="bm-crisis-memory"
                        style={{
                          marginTop: 16,
                          border: selectedBrand.crisis_memory.count_12m > 0 ? '1px solid #FECACA' : '1px solid #A7F3D0',
                          background: selectedBrand.crisis_memory.count_12m > 0 ? '#FEF2F2' : '#ECFDF5',
                          borderRadius: 10,
                          padding: 16,
                        }}
                      >
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, color: selectedBrand.crisis_memory.count_12m > 0 ? '#991B1B' : '#065F46' }}>
                            <AlertTriangle size={15} /> Reputation & Crisis Memory (ย้อนหลัง 12 เดือน · Time-Decay)
                          </span>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 11, fontFamily: 'var(--mono)' }}>
                            <span className="chip" style={{ background: '#fff' }}>
                              รวม {selectedBrand.crisis_memory.count_12m || 0} ข่าว (น้ำหนักถ่วงเวลา {selectedBrand.crisis_memory.weighted_score ?? 0})
                            </span>
                            <span className="chip" style={{ background: '#fff' }}>0–30 วัน (1.0x): {selectedBrand.crisis_memory.active_30d || 0}</span>
                            <span className="chip" style={{ background: '#fff' }}>1–6 ด. (0.6x): {selectedBrand.crisis_memory.residual_6m || 0}</span>
                            <span className="chip" style={{ background: '#fff' }}>6–12 ด. (0.3x): {selectedBrand.crisis_memory.residual_12m || 0}</span>
                          </div>
                        </div>

                        {(selectedBrand.crisis_memory.top_headlines || []).length === 0 ? (
                          <div style={{ fontSize: 12.5, color: '#065F46' }}>
                            ไม่พบข่าววิกฤตหรือข้อพิพาทเด่นในรอบ 12 เดือนที่ผ่านมา
                          </div>
                        ) : (
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 8 }}>
                            {selectedBrand.crisis_memory.top_headlines.slice(0, 5).map((ch, idx) => (
                              <div key={idx} style={{ background: '#fff', border: '1px solid #FECACA', borderRadius: 8, padding: '8px 10px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                                  <span style={{ fontSize: 10.5, fontFamily: 'var(--mono)', color: '#7F1D1D' }}>
                                    {ch.source || 'News'} · {ch.published_at ? formatDateShort(ch.published_at) : ''}
                                  </span>
                                  <span style={{ fontSize: 10, fontFamily: 'var(--mono)', padding: '1px 6px', borderRadius: 99, background: '#FEE2E2', color: '#991B1B' }}>
                                    {ch.window_tier || '12m'} ({ch.decay_weight ?? 0.6}x)
                                  </span>
                                </div>
                                {ch.link ? (
                                  <a href={ch.link} target="_blank" rel="noreferrer"
                                     style={{ fontSize: 12, color: '#1F2937', textDecoration: 'none', fontWeight: 500, display: 'inline-flex', alignItems: 'flex-start', gap: 4 }}>
                                    <span style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                      {String(ch.title || '').replace(/\s+/g, ' ').trim()}
                                    </span>
                                    <ExternalLink size={11} style={{ flexShrink: 0, marginTop: 3 }} />
                                  </a>
                                ) : (
                                  <div style={{ fontSize: 12, fontWeight: 500, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                    {String(ch.title || '').replace(/\s+/g, ' ').trim()}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Analyst Note display or Live Edit (Admin) */}
                    {(selectedBrand.analyst_note || (isAdmin && !customMode)) && (
                      <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--rule)' }}>
                        {selectedBrand.analyst_note && (
                          <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: isAdmin ? 12 : 0 }}>
                            <strong>หมายเหตุนักวิเคราะห์ (Analyst Note):</strong> {selectedBrand.analyst_note}
                          </div>
                        )}
                        {isAdmin && !customMode && (
                          <div style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 8, padding: 14 }} data-testid="bm-brand-patch-box">
                            <div style={{ fontSize: 11.5, fontFamily: 'var(--mono)', fontWeight: 700, marginBottom: 8 }}>
                              LIVE EDIT / OVERRIDE — {selectedBrand.short_name} (อัปเดตทันทีโดยไม่ต้อง Deploy ใหม่)
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                              <input value={editNote} onChange={(e) => setEditNote(e.target.value)}
                                     placeholder="หมายเหตุนักวิเคราะห์..."
                                     style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12.5, background: '#fff' }} />
                              <input value={editAssoc} onChange={(e) => setEditAssoc(e.target.value)}
                                     placeholder="+ เพิ่มคำค้นหา (optional)"
                                     style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12.5, background: '#fff' }} />
                              <input value={editRival} onChange={(e) => setEditRival(e.target.value)}
                                     placeholder="+ เพิ่มคู่แข่ง vs (optional)"
                                     style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12.5, background: '#fff' }} />
                              <input type="number" value={editSentAdj} onChange={(e) => setEditSentAdj(e.target.value)}
                                     placeholder="ปรับ Sentiment (+/-)"
                                     style={{ border: '1px solid #CBD5E1', borderRadius: 6, padding: '6px 8px', fontSize: 12.5, background: '#fff' }} />
                            </div>
                            <button type="button" onClick={handleSaveBrandPatch} disabled={savingPatch}
                                    className="btn-pill btn-pill--dark" style={{ marginTop: 10, fontSize: 12, padding: '6px 14px' }}>
                              {savingPatch ? 'กำลังบันทึก...' : 'บันทึกแก้ไขแบรนด์นี้ทันที'}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* 6. METHODOLOGY + BRIDGE TO PRIMARY SURVEY + EXTERNAL CLI GUIDE */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 16 }}>
                  <div className="card-modern" style={{ padding: 22 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <ShieldCheck size={16} color="#047857" />
                      <strong style={{ fontSize: 15 }}>ระเบียบวิธี & จุดเชื่อมกับ Brand Health Check</strong>
                    </div>
                    <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.65, margin: '0 0 14px' }}>
                      ข้อมูลในหน้านี้คือ <strong>Secondary Data Tracking 8 แหล่ง</strong> (Google News TH + Bing News TH + Pantip Community +
                      Global News EN + ความจำวิกฤต 12 เดือน + Google/YouTube/vs Suggest + App Store TH + Wikimedia Mindshare)
                      เหมาะสำหรับส่องสถานการณ์ตลาดและเปรียบเทียบคู่แข่งอย่างรวดเร็วโดยไม่ต้องรอเก็บแบบสอบถาม — หากต้องการพิสูจน์เชิงลึก
                      4 มิติตามกรอบ <em>David Aaker</em> ด้วยข้อมูล Primary Survey สามารถเปิดใช้ <strong>Brand Health Check</strong> ต่อได้ทันที
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <Link to="/brand-equity" className="btn-pill btn-pill--primary" style={{ fontSize: 12.5 }}>
                        <BarChart3 size={14} /> เปิด Brand Health Check (Survey) →
                      </Link>
                      <Link to="/market-research/conjoint-analysis" className="btn-pill btn-pill--ghost" style={{ fontSize: 12.5 }}>
                        ทดสอบราคาด้วย Conjoint →
                      </Link>
                    </div>
                  </div>

                  <div className="card-modern" style={{ padding: 22 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 15 }}>
                        <Terminal size={15} /> อัปเดตอัตโนมัติ & External CLI (`brandctl`)
                      </span>
                      <button type="button" onClick={() => setShowCliHelp((v) => !v)}
                              style={{ fontSize: 11.5, color: '#2563EB', background: 'none', border: 'none', cursor: 'pointer' }}>
                        {showCliHelp ? 'ซ่อนคำสั่ง' : 'ดูคำสั่ง CLI'}
                      </button>
                    </div>
                    <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '0 0 10px' }}>
                      ระบบมี Scheduler อัปเดตอัตโนมัติทุก {config.interval_hours || 12} ชม. และรองรับ Script / CLI จากเครื่องภายนอกเพื่อดึงข้อมูลจากแหล่งเสริมแล้ว push ขึ้นเว็บได้โดยตรง
                    </p>
                    {showCliHelp && (
                      <pre style={{
                        margin: 0, padding: 10, borderRadius: 8, background: '#0F172A', color: '#E2E8F0',
                        fontSize: 11.5, fontFamily: 'var(--mono)', overflowX: 'auto', lineHeight: 1.5,
                      }}>
{`python backend/scripts/brandctl.py list
python backend/scripts/brandctl.py collect --all --push
python backend/scripts/brandctl.py edit-brand universities swu \\
  --note "อัปเดตแคมเปญใหม่" --add-assoc "มศว เปิดบ้าน"`}
                      </pre>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
};

export default BrandMonitorPage;
