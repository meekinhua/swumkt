import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import {
  ArrowLeft,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Flag,
  Image as ImageIcon,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import useDocumentMeta, { CANONICAL_ORIGIN } from '@/hooks/useDocumentMeta';
import { SWU_LOGO_URL } from '@/pages/brand-equity/be-components';
import { DEFAULT_PRICING_CONFIG } from './pricingDefaults';
import {
  calculateTargetPrice,
  checkSellingPrice,
  calculateDeliveryMenu,
  calculateRetailEntry,
  isDateActive,
  todayIsoDate,
} from './pricingEngine';
import { decodePricingHashState, encodePricingHashUrl, renderSummaryPngAndDownload } from './pricingShare';
import PricingAdminPanel from './PricingAdminPanel';
import PlatformLogo from './PlatformLogo';
import './pricing.css';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const STORAGE_STATE_KEY = 'swumkt_pricing_user_state_v1';
const STORAGE_CONFIG_KEY = 'swumkt_pricing_config_cache_v2';
const STORAGE_VID_KEY = 'swumkt_pricing_vid_v1';
const STORAGE_SID_KEY = 'swumkt_pricing_sid_v1';

const getOrCreateAnonId = (storageObj, key) => {
  const gen = () => `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  try {
    const existing = storageObj.getItem(key);
    if (existing && existing.length >= 4) return existing;
    const next = gen();
    storageObj.setItem(key, next);
    return next;
  } catch {
    return gen();
  }
};

const fmtBaht = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const fmtHeroBaht = (v, roundingMode) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (roundingMode === 'none') {
    return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return Math.round(n).toLocaleString('en-US');
};

const fmtDateThai = (iso) => {
  if (!iso) return '17 ธ.ค. 2569';
  const parts = String(iso).slice(0, 10).split('-');
  if (parts.length !== 3) return String(iso);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const y = Number(parts[0]) + 543;
  const m = months[Math.max(0, Number(parts[1]) - 1)] || '';
  const d = Number(parts[2]);
  return `${d} ${m} ${y}`;
};

const fmtDateTimeThai = (iso) => {
  if (!iso) return '—';
  const s = String(iso).trim();
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return fmtDateThai(s);
  const bkk = new Date(ms + 7 * 3600 * 1000);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const y = bkk.getUTCFullYear() + 543;
  const m = months[bkk.getUTCMonth()] || '';
  const d = bkk.getUTCDate();
  const hh = String(bkk.getUTCHours()).padStart(2, '0');
  const mm = String(bkk.getUTCMinutes()).padStart(2, '0');
  if (s.length <= 10) return `${d} ${m} ${y}`;
  return `${d} ${m} ${y} เวลา ${hh}:${mm} น.`;
};

const CONFIDENCE_CLASS = {
  official: 'prc-badge-official',
  press: 'prc-badge-press',
  estimate: 'prc-badge-estimate',
};

const PRICING_FAQ_ITEMS = [
  {
    q: 'ทำไมบวกกำไรจากต้นทุน 25% แล้วไปขายออนไลน์ถึงยังมีโอกาสขาดทุน?',
    a: 'เพราะแพลตฟอร์มคิดค่าคอมมิชชั่นและค่าธุรกรรมเป็นเปอร์เซ็นต์จาก "ราคาขาย" ไม่ใช่จากต้นทุน รวมถึงมีค่าแอดและส่วนลดเพิ่มเติม หากตั้งราคาด้วยการเอาต้นทุนคูณ 1.25 อาจเหลือเงินจริงต่ำกว่าต้นทุนหลังหักค่าธรรมเนียมรวม เครื่องคิดเลขนี้คำนวณย้อนกลับจากอัตราส่วนราคาขายจริง (Gross Margin) ให้โดยอัตโนมัติ',
  },
  {
    q: 'ค่าธรรมเนียม TikTok Shop, Shopee และ Lazada ในหน้านี้คำนวณรวมอะไรบ้าง?',
    a: 'รวมค่าคอมมิชชั่นตามหมวดสินค้า (ร้านทั่วไปและ Mall), ค่าธรรมเนียมการชำระเงิน, ค่าระบบ/สนับสนุนการเติบโต, เพดานค่าธรรมเนียมต่อชิ้น (เช่น 199 บาทของ TikTok Shop หรือเพดานของ Shopee ตามหมวด) และออปชันโปรแกรมส่งฟรี/โค้ดคุ้ม รวมถึง VAT ที่แพลตฟอร์มบวกเพิ่มในค่าบริการ',
  },
  {
    q: 'ขายผ่าน GrabFood, LINE MAN, ShopeeFood และ Robinhood ที่ GP 30% ทำไมยอดถูกหักจริงประมาณ 32.10%?',
    a: 'ค่า GP ที่แอปเดลิเวอรีประกาศส่วนใหญ่ยังไม่รวมภาษีมูลค่าเพิ่ม 7% เมื่อแอปออกใบกำกับภาษีค่าบริการ GP 30% จึงถูกหักรวม VAT เป็น 30% x 1.07 = 32.10% จากยอดขาย ระบบเดลิเวอรีในหน้านี้คำนวณแบบรวม VAT 7% ให้ครบพร้อมเทียบกำไรระหว่างหน้าร้านกับราคาบนแอป',
  },
  {
    q: 'ตัวเลขเข้าห้าง 7-Eleven, Makro, Lotus\'s และ Big C ใช้เป็นเกณฑ์จริงได้แค่ไหน และต่อรองได้ไหม?',
    a: 'ตัวเลขในหมวดเข้าห้างและค้าส่งเป็นการประมาณการเพื่อวางแผนเบื้องต้น โดยปกติเชน Modern Trade และ Discount Store จะมีเรตกลาง (Rate Card) ตามหมวดสินค้าเป็นตัวตั้งต้น แต่ซัพพลายเออร์สามารถเจรจาต่อรอง GP, ค่าแรกเข้า, งบโปรโมชัน และเงื่อนไขส่งเข้าคลังสินค้าได้ตามสัญญาจริง คุณสามารถแก้ % GP และค่าแรกเข้าในช่องตารางเพื่อจำลองยอดขายคุ้มทุนได้ทันที',
  },
  {
    q: 'ตัวเลขต้นทุนและกำไรที่กรอกในเครื่องคิดเลขนี้ถูกส่งขึ้นเซิร์ฟเวอร์หรือไม่?',
    a: 'ไม่ถูกส่งขึ้นเซิร์ฟเวอร์ครับ การคำนวณทั้งหมดทำงานในเบราว์เซอร์บนเครื่องของคุณ 100% แม้แต่การแชร์ลิงก์ผลลัพธ์ (#) ก็เก็บข้อมูลไว้หลังเครื่องหมายแฮชบนฝั่งผู้ใช้เท่านั้น ระบบจะดึงเพียงตารางเรตค่าธรรมเนียมล่าสุดจากเซิร์ฟเวอร์มาใช้อ้างอิง',
  },
];

const PRICING_KEYWORDS = [
  'ตั้งราคาขายออนไลน์',
  'คำนวณราคาขาย',
  'คำนวณค่าธรรมเนียม TikTok Shop',
  'คำนวณค่าธรรมเนียม Shopee',
  'คำนวณค่าธรรมเนียม Lazada',
  'คำนวณ GP GrabFood LINE MAN',
  'คำนวณราคาขาย ShopeeFood Robinhood',
  'ค่าแรกเข้า 7-Eleven',
  'คำนวณ GP Makro Lotus Big C',
  'ROAS เท่าทุน',
  'น่าทำไหม',
  'SWU MKT',
];

const DEFAULT_USER_STATE = {
  tab: 'sell', // sell | check | delivery | retail | rates | admin
  cost: '135',
  costMaterial: '',
  costBox: '',
  costPackLabor: '',
  costReturnAllowance: '',
  showCostBuilder: false,
  categoryId: 'general',
  adPct: '10',
  profitMode: 'margin_price',
  marginPct: '15',
  markupPct: '25',
  roundingMode: 'nine',
  showAdvanced: false,
  sellerType: 'nonmall',
  discountPct: '0',
  shippingPaidByCustomer: '0',
  itemsPerOrder: '1',
  vatRegistered: false,
  costHasTaxInvoice: false,
  mocPromo: false,
  tiktokOrders1To100: false,
  tiktokUnder10k: false,
  tiktokNewShop30d: false,
  shopeeUnder10k: false,
  addons: {},
  platformFilter: 'all', // all | marketplace | own | <platform_id>
  // Check mode state
  checkPlatformId: 'tiktok_shop',
  checkSellingPrice: '125',
  checkCost: '100',
  checkAdPct: '0',
  checkDiscountPct: '0',
  // Delivery mode state
  deliveryStorePrice: '60',
  deliveryFoodCost: '25',
  deliveryBoxCost: '5',
  deliveryGpOverrides: {},
  // Retail mode state
  retailFilter: 'all', // all | convenience | discount | wholesale | supermarket
  retailCost: '135',
  retailMarginPct: '15',
  retailGpOverrides: {},
  retailEntryOverrides: {},
};

const loadInitialUserState = () => {
  const fromHash = decodePricingHashState();
  if (fromHash) return { ...DEFAULT_USER_STATE, ...fromHash };
  try {
    const saved = localStorage.getItem(STORAGE_STATE_KEY);
    if (saved) return { ...DEFAULT_USER_STATE, ...JSON.parse(saved) };
  } catch {
    // ignore storage errors in restricted webviews (TikTok / LINE / FB in-app browser)
  }
  return { ...DEFAULT_USER_STATE };
};

const loadCachedConfig = () => {
  try {
    const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.platforms) && parsed.platforms.length > 0) {
        return parsed;
      }
    }
  } catch {
    // offline fallback
  }
  return DEFAULT_PRICING_CONFIG;
};

export default function PricingAppPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [config, setConfig] = useState(loadCachedConfig);
  const [versions, setVersions] = useState([]);
  const [offlineFallback, setOfflineFallback] = useState(false);
  const [st, setSt] = useState(loadInitialUserState);
  const [expandedCards, setExpandedCards] = useState({});
  const [toastMsg, setToastMsg] = useState('');
  const [visitorStats, setVisitorStats] = useState(null);

  // Share warning modal & report modal
  const [sharePreviewUrl, setSharePreviewUrl] = useState('');
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportForm, setReportForm] = useState({ channel: 'tiktok_shop', category: '', message: '', source_url: '' });
  const [reportStatus, setReportStatus] = useState('');

  useDocumentMeta({
    title: 'ตั้งราคาขายออนไลน์ · คำนวณค่าธรรมเนียม TikTok Shop, Shopee, Lazada, เดลิเวอรี, เข้าห้าง ฟรี | SWUMKT × น่าทำไหม',
    description: 'เครื่องคิดเลขตั้งราคาขายออนไลน์ฟรี 18 ช่องทาง ใส่ต้นทุนต่อชิ้นได้ราคาขายที่เหลือกำไรจริงทันที ครบ TikTok Shop, Shopee, Lazada, GrabFood, LINE MAN, ShopeeFood, Robinhood และเข้าห้าง 7-Eleven, Makro, Lotus\'s, Big C พร้อมเช็ก ROAS เท่าทุน คำนวณในเครื่อง 100%',
    keywords: PRICING_KEYWORDS,
    image: `${CANONICAL_ORIGIN}/images/na-tham-mai/avatar.jpg`,
    siteName: 'SWUMKT × น่าทำไหม',
    url: `${CANONICAL_ORIGIN}/pricing`,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebApplication',
          name: 'ตั้งราคาขายออนไลน์ · SWUMKT × น่าทำไหม',
          alternateName: 'ตั้งราคา น่าทำไหม (@natummai)',
          description: 'เครื่องคิดเลขตั้งราคาขายออนไลน์ครบ 18 ช่องทาง (TikTok Shop, Shopee, Lazada, ขายเองในเพจ, GrabFood, LINE MAN, ShopeeFood, Robinhood และเข้าห้าง 7-Eleven, Makro, Lotus\'s, Big C) คำนวณฝั่งเครื่องผู้ใช้ 100%',
          url: `${CANONICAL_ORIGIN}/pricing`,
          applicationCategory: 'BusinessApplication',
          operatingSystem: 'All',
          isAccessibleForFree: true,
          inLanguage: 'th-TH',
          offers: {
            '@type': 'Offer',
            price: '0',
            priceCurrency: 'THB',
          },
          featureList: [
            'คำนวณราคาขายและค่าธรรมเนียม TikTok Shop, Shopee, Lazada และขายเองในเพจ',
            'คำนวณ GP เดลิเวอรี GrabFood, LINE MAN, ShopeeFood และ Robinhood รวม VAT 7%',
            'จำลองเข้าห้าง Modern Trade, Discount Store และค้าส่ง 7-Eleven, CJ MORE, Lotus\'s, Big C, Makro, GO Wholesale, Tops',
            'เช็กกำไรสุทธิและจุดคุ้มทุน ROAS (Breakeven ROAS) จากราคาขายปัจจุบัน',
            'ส่งออกสรุปผลเป็นภาพ PNG และแชร์ลิงก์แบบเก็บข้อมูลในเครื่อง 100%',
          ],
          creator: {
            '@type': 'Organization',
            name: 'SWU MKT × น่าทำไหม (@natummai)',
            url: `${CANONICAL_ORIGIN}/natummai`,
            sameAs: ['https://www.youtube.com/@natummai'],
          },
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'หน้าแรก', item: `${CANONICAL_ORIGIN}/` },
            { '@type': 'ListItem', position: 2, name: 'น่าทำไหม (@natummai)', item: `${CANONICAL_ORIGIN}/natummai` },
            { '@type': 'ListItem', position: 3, name: 'ตั้งราคาขายออนไลน์', item: `${CANONICAL_ORIGIN}/pricing` },
          ],
        },
        {
          '@type': 'FAQPage',
          mainEntity: PRICING_FAQ_ITEMS.map((item) => ({
            '@type': 'Question',
            name: item.q,
            acceptedAnswer: {
              '@type': 'Answer',
              text: item.a,
            },
          })),
        },
      ],
    },
  });

  const refreshLiveConfig = useCallback(async () => {
    try {
      const [rCfg, rVer] = await Promise.all([
        axios.get(`${API}/pricing/config`, { timeout: 6000 }),
        axios.get(`${API}/pricing/versions?limit=20`, { timeout: 6000 }).catch(() => ({ data: { items: [] } })),
      ]);
      if (rCfg.data && Array.isArray(rCfg.data.platforms)) {
        const existingIds = new Set(rCfg.data.platforms.map((p) => p.id));
        const extraDefaults = rCfg.data.version === '2026-12-17.1'
          ? DEFAULT_PRICING_CONFIG.platforms.filter((p) => !existingIds.has(p.id))
          : [];
        const mergedCfg = extraDefaults.length
          ? { ...rCfg.data, platforms: [...rCfg.data.platforms, ...extraDefaults] }
          : rCfg.data;
        setConfig(mergedCfg);
        setOfflineFallback(false);
        try {
          localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(mergedCfg));
        } catch {
          // ignore
        }
      }
      if (Array.isArray(rVer.data?.items)) setVersions(rVer.data.items);
    } catch {
      setOfflineFallback(true);
    }
  }, []);

  useEffect(() => {
    refreshLiveConfig();
  }, [refreshLiveConfig]);

  useEffect(() => {
    const vid = getOrCreateAnonId(typeof window !== 'undefined' ? window.localStorage : null, STORAGE_VID_KEY);
    const sid = getOrCreateAnonId(typeof window !== 'undefined' ? window.sessionStorage : null, STORAGE_SID_KEY);
    let cancelled = false;

    const sendPing = async (isInitial) => {
      if (!isInitial && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const res = await axios.post(
          `${API}/pricing/analytics/ping`,
          { visitor_id: vid, session_id: sid, is_initial_visit: isInitial },
          { timeout: 5000 },
        );
        if (!cancelled && res.data && typeof res.data.online_now === 'number') {
          setVisitorStats(res.data);
        }
      } catch {
        // analytics ping is best-effort and never blocks calculator
      }
    };

    sendPing(true);
    const timer = setInterval(() => sendPing(false), 30000);
    const onVis = () => {
      if (document.visibilityState === 'visible') sendPing(false);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(st));
    } catch {
      // ignore in-app browser storage blocks
    }
  }, [st]);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3200);
  };

  const patchSt = (patch) => setSt((prev) => ({ ...prev, ...patch }));

  const rules = config.formula_rules || DEFAULT_PRICING_CONFIG.formula_rules;
  const autoUpdate = config.auto_update || DEFAULT_PRICING_CONFIG.auto_update || {};
  const lastCheckedAt = autoUpdate.last_checked_at || config.published_at;
  const lastUpdatedAt = autoUpdate.last_updated_at || config.published_at;
  const nextCheckAt = autoUpdate.next_check_at;
  const intervalDays = Number(autoUpdate.interval_days || 14);
  const categories = config.categories || DEFAULT_PRICING_CONFIG.categories;
  const allPlatforms = useMemo(
    () => [...(config.platforms || DEFAULT_PRICING_CONFIG.platforms)].filter((p) => p.enabled !== false).sort((a, b) => (a.sort_order ?? 99) - (b.sort_order ?? 99)),
    [config.platforms],
  );
  const sellPlatforms = useMemo(
    () => allPlatforms.filter((p) => p.group === 'marketplace' || p.group === 'own' || p.group === 'delivery'),
    [allPlatforms],
  );
  const ecommercePlatforms = useMemo(
    () => sellPlatforms.filter((p) => p.group === 'marketplace' || p.group === 'own'),
    [sellPlatforms],
  );
  const deliveryPlatforms = useMemo(
    () => allPlatforms.filter((p) => p.group === 'delivery'),
    [allPlatforms],
  );
  const retailPlatforms = useMemo(
    () => allPlatforms.filter((p) => p.group === 'retail'),
    [allPlatforms],
  );

  const visibleSellPlatforms = useMemo(() => {
    if (st.platformFilter === 'all') return sellPlatforms;
    if (st.platformFilter === 'ecommerce') return ecommercePlatforms;
    if (st.platformFilter === 'marketplace' || st.platformFilter === 'own' || st.platformFilter === 'delivery') {
      return sellPlatforms.filter((p) => p.group === st.platformFilter);
    }
    return sellPlatforms.filter((p) => p.id === st.platformFilter);
  }, [sellPlatforms, ecommercePlatforms, st.platformFilter]);

  const mocActive = isDateActive(rules.moc_promo?.effective_from, rules.moc_promo?.effective_to, todayIsoDate());

  const applyCostBuilder = (nextFields) => {
    const updated = { ...st, ...nextFields };
    const total = (Number(updated.costMaterial) || 0)
      + (Number(updated.costBox) || 0)
      + (Number(updated.costPackLabor) || 0)
      + (Number(updated.costReturnAllowance) || 0);
    setSt({ ...updated, cost: total > 0 ? String(Math.round(total * 100) / 100) : updated.cost });
  };

  const sellInput = useMemo(() => ({
    cost: Number(st.cost) || 0,
    categoryId: st.categoryId,
    adPct: Number(st.adPct) || 0,
    profitMode: st.profitMode,
    marginPct: Number(st.marginPct) || 0,
    markupPct: Number(st.markupPct) || 0,
    roundingMode: st.roundingMode,
    sellerType: st.sellerType,
    discountPct: Number(st.discountPct) || 0,
    shippingPaidByCustomer: Number(st.shippingPaidByCustomer) || 0,
    itemsPerOrder: Math.max(1, Number(st.itemsPerOrder) || 1),
    vatRegistered: st.vatRegistered,
    costHasTaxInvoice: st.costHasTaxInvoice,
    mocPromo: mocActive && st.mocPromo,
    tiktokOrders1To100: st.tiktokOrders1To100,
    tiktokUnder10k: st.tiktokUnder10k,
    tiktokNewShop30d: st.tiktokNewShop30d,
    shopeeUnder10k: st.shopeeUnder10k,
    addons: st.addons || {},
  }), [st, mocActive]);

  const sellResults = useMemo(() => (
    visibleSellPlatforms.map((pl) => ({
      platform: pl,
      result: calculateTargetPrice(pl, {
        ...sellInput,
        gpPct: st.deliveryGpOverrides?.[pl.id] ?? pl.gp_pct_default,
      }, rules),
    }))
  ), [visibleSellPlatforms, sellInput, st.deliveryGpOverrides, rules]);

  const checkPlatform = useMemo(
    () => allPlatforms.find((p) => p.id === st.checkPlatformId) || sellPlatforms[0] || allPlatforms[0],
    [allPlatforms, sellPlatforms, st.checkPlatformId],
  );

  const checkResult = useMemo(() => {
    if (!checkPlatform) return null;
    const price = Number(st.checkSellingPrice) || 0;
    const disc = Number(st.checkDiscountPct) || 0;
    return checkSellingPrice(checkPlatform, {
      ...sellInput,
      gpPct: st.deliveryGpOverrides?.[checkPlatform.id] ?? checkPlatform.gp_pct_default,
      listPrice: disc > 0 ? price : null,
      sellingPrice: disc > 0 ? null : price,
      discountPct: disc,
      cost: Number(st.checkCost) || 0,
      adPct: Number(st.checkAdPct) || 0,
    }, rules);
  }, [checkPlatform, st.checkSellingPrice, st.checkDiscountPct, st.checkCost, st.checkAdPct, st.deliveryGpOverrides, sellInput, rules]);

  const checkAllComparison = useMemo(() => (
    sellPlatforms.map((pl) => ({
      platform: pl,
      result: checkSellingPrice(pl, {
        ...sellInput,
        gpPct: st.deliveryGpOverrides?.[pl.id] ?? pl.gp_pct_default,
        listPrice: (Number(st.checkDiscountPct) || 0) > 0 ? (Number(st.checkSellingPrice) || 0) : null,
        sellingPrice: (Number(st.checkDiscountPct) || 0) > 0 ? null : (Number(st.checkSellingPrice) || 0),
        discountPct: Number(st.checkDiscountPct) || 0,
        cost: Number(st.checkCost) || 0,
        adPct: Number(st.checkAdPct) || 0,
      }, rules),
    }))
  ), [sellPlatforms, sellInput, st.checkSellingPrice, st.checkDiscountPct, st.checkCost, st.checkAdPct, st.deliveryGpOverrides, rules]);

  const deliveryResults = useMemo(() => (
    deliveryPlatforms.map((pl) => {
      const gp = st.deliveryGpOverrides?.[pl.id] ?? pl.gp_pct_default ?? 30;
      return {
        platform: pl,
        gpPct: gp,
        result: calculateDeliveryMenu(pl, {
          gpPct: gp,
          storePrice: Number(st.deliveryStorePrice) || 0,
          foodCost: Number(st.deliveryFoodCost) || 0,
          boxCost: Number(st.deliveryBoxCost) || 0,
          roundingMode: 'none',
        }, rules),
      };
    })
  ), [deliveryPlatforms, st.deliveryGpOverrides, st.deliveryStorePrice, st.deliveryFoodCost, st.deliveryBoxCost, rules]);

  const visibleRetailPlatforms = useMemo(() => {
    const f = st.retailFilter || 'all';
    if (f === 'all') return retailPlatforms;
    return retailPlatforms.filter((p) => (p.retail_subtype || 'supermarket') === f);
  }, [retailPlatforms, st.retailFilter]);

  const retailResults = useMemo(() => (
    visibleRetailPlatforms.map((pl) => {
      const gp = st.retailGpOverrides?.[pl.id] ?? pl.gp_pct_default ?? 35;
      const entry = st.retailEntryOverrides?.[pl.id] ?? pl.entry_fee_baht_default ?? 750000;
      return {
        platform: pl,
        gpPct: gp,
        entryFee: entry,
        result: calculateRetailEntry(pl, {
          cost: Number(st.retailCost) || 0,
          gpPct: gp,
          marginPct: Number(st.retailMarginPct) || 15,
          adPct: 0,
          entryFeeBaht: entry,
          roundingMode: 'none',
        }, rules),
      };
    })
  ), [visibleRetailPlatforms, st.retailGpOverrides, st.retailEntryOverrides, st.retailCost, st.retailMarginPct, rules]);

  const handleOpenShareHash = () => {
    const shareObj = { ...st };
    delete shareObj.showAdvanced;
    delete shareObj.showCostBuilder;
    setSharePreviewUrl(encodePricingHashUrl(shareObj));
  };

  const handleCopyShareUrl = async () => {
    if (!sharePreviewUrl) return;
    try {
      await navigator.clipboard.writeText(sharePreviewUrl);
      showToast('คัดลอกลิงก์เรียบร้อย (ข้อมูลอยู่ในเครื่องผ่าน # ไม่ผ่านเซิร์ฟเวอร์)');
      setSharePreviewUrl('');
    } catch {
      showToast('คัดลอกไม่สำเร็จ กรุณากดคัดลอกจากช่องด้านล่าง');
    }
  };

  const handleDownloadPng = async () => {
    let payload = null;
    if (st.tab === 'delivery') {
      payload = {
        title: `ราคาเมนูร้านอาหาร (หน้าร้าน ${st.deliveryStorePrice} บ.)`,
        subtitle: `ค่าวัตถุดิบ ${st.deliveryFoodCost} บ. + ค่ากล่อง ${st.deliveryBoxCost} บ.`,
        rows: deliveryResults.map(({ platform, result }) => ({
          name: platform.name,
          meta: `GP ${result.gpPct}% (รวม VAT ${result.gpWithVatPct?.toFixed(2)}%)`,
          primaryText: result.ok ? `ตั้งบนแอป ${fmtBaht(result.appPriceRaw)} บ.` : 'เกิน 100%',
          secondaryText: result.ok ? `ขายเท่าหน้าร้านเหลือ ${fmtBaht(result.appProfitAtStorePrice)} บ.` : result.error,
          isLoss: result.isLossAtStorePrice,
          isError: !result.ok,
        })),
      };
    } else if (st.tab === 'retail') {
      payload = {
        title: `ประมาณการเข้าเซเว่น / ห้าง (ทุน ${st.retailCost} บ.)`,
        subtitle: `กำไรเป้า ${st.retailMarginPct}% · ตัวเลขประมาณการ`,
        rows: retailResults.map(({ platform, result }) => ({
          name: `${platform.name} (ประมาณการ)`,
          meta: `GP ${result.gpPct}% · ค่าแรกเข้า ${Number(result.entryFeeBaht || 0).toLocaleString('en-US')} บ.`,
          primaryText: result.ok ? `ตั้ง ${fmtBaht(result.displayPrice)} บ.` : 'เกิน 100%',
          secondaryText: result.ok ? `คืนแรกเข้า ${Number(result.paybackUnits || 0).toLocaleString('en-US')} ชิ้น` : result.error,
          isError: !result.ok,
        })),
      };
    } else if (st.tab === 'check') {
      const catLabel = categories.find((c) => c.id === st.categoryId)?.short_label || st.categoryId;
      payload = {
        title: `เช็กราคาขาย ${st.checkSellingPrice} บ. (ทุน ${st.checkCost} บ.)`,
        subtitle: `หมวด ${catLabel} · ค่าแอด ${st.checkAdPct}% · ส่วนลด ${st.checkDiscountPct}%`,
        rows: checkAllComparison.map(({ platform, result }) => ({
          name: platform.name,
          meta: `${platform.confidence_label || 'ทางการ'} · โดนหัก ${fmtBaht(result.totalFeeBaht)} บ.`,
          primaryText: `${result.isLoss ? 'ขาดทุน' : 'เหลือ'} ${fmtBaht(Math.abs(result.netProfit))} บ.`,
          secondaryText: `เพดานแอด ${fmtBaht(result.maxAdBaht)} บ. · ROAS ${result.breakEvenRoas ? result.breakEvenRoas.toFixed(2) : '—'}`,
          isLoss: result.isLoss,
        })),
      };
    } else {
      const catLabel = categories.find((c) => c.id === st.categoryId)?.short_label || st.categoryId;
      payload = {
        title: `ตั้งราคาขาย จากทุน ${st.cost || 0} บาท`,
        subtitle: `หมวด ${catLabel} · ค่าแอด ${st.adPct}% · ${st.profitMode === 'markup_cost' ? `บวกเพิ่ม ${st.markupPct}% จากทุน` : `กำไรเป้า ${st.marginPct}%`}`,
        rows: sellResults.map(({ platform, result }) => ({
          name: platform.name,
          meta: `${platform.confidence_label || 'ทางการ'}${result.isPromoEstimate ? ' · ประมาณการ ก.พาณิชย์' : ''}`,
          primaryText: result.ok ? `ต้องตั้ง ${fmtHeroBaht(result.displayPrice, st.roundingMode)} บ.` : 'เกิน 100%',
          secondaryText: result.ok
            ? `โดนหัก ${fmtBaht(result.breakdown.totalFeeBaht)} บ. · เหลือ ${fmtBaht(result.breakdown.netProfit)} บ.`
            : result.error,
          isLoss: result.ok ? result.breakdown.isLoss : true,
          isError: !result.ok,
        })),
      };
    }

    const ok = await renderSummaryPngAndDownload({
      ...payload,
      rateDateLabel: fmtDateThai(config.published_at),
      version: config.version,
      disclaimer: rules.disclaimer_text,
    });
    if (ok) showToast('ดาวน์โหลดรูปสรุปผล PNG เรียบร้อย');
  };

  const handleResetAll = () => {
    setSt({ ...DEFAULT_USER_STATE });
    try {
      localStorage.removeItem(STORAGE_STATE_KEY);
    } catch {
      // ignore
    }
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    showToast('ล้างค่าที่กรอกทั้งหมดกลับเป็นค่าเริ่มต้นแล้ว');
  };

  const handleSubmitReport = async (e) => {
    e.preventDefault();
    if (!reportForm.message.trim()) return;
    setReportStatus('กำลังส่ง...');
    try {
      await axios.post(`${API}/pricing/reports`, {
        channel: reportForm.channel,
        category: reportForm.category,
        message: reportForm.message,
        source_url: reportForm.source_url,
      });
      setReportStatus('ส่งแจ้งเรียบร้อย ขอบคุณที่ช่วยแจ้งข้อมูลครับ');
      setReportForm({ channel: 'tiktok_shop', category: '', message: '', source_url: '' });
      setTimeout(() => {
        setShowReportModal(false);
        setReportStatus('');
      }, 1400);
    } catch {
      setReportStatus('ส่งไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
  };

  const toggleCard = (id) => setExpandedCards((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className="prc-app" data-testid="pricing-app-page">
      {/* HEADER + BACK LINK TO /natummai */}
      <header className="prc-header">
        <div className="prc-container">
          <div className="prc-header-top">
            <div className="prc-brand-row">
              <div className="prc-cobrand">
                <Link to="/" className="prc-swu-logo-wrap" aria-label="SWUMKT หน้าหลัก">
                  <img
                    src={SWU_LOGO_URL}
                    alt="SWUMKT"
                    className="prc-swu-logo"
                    data-testid="pricing-swu-logo"
                  />
                </Link>
                <span className="prc-cobrand-x" aria-hidden="true">×</span>
                <Link to="/natummai" className="prc-avatar-wrap" aria-label="ช่อง น่าทำไหม">
                  <img
                    src="/images/na-tham-mai/avatar.jpg"
                    alt="ช่อง น่าทำไหม"
                    className="prc-avatar"
                    data-testid="pricing-channel-avatar"
                  />
                </Link>
              </div>
              <div className="prc-title-block">
                <div className="prc-title-eyebrow-row">
                  <span className="prc-brand-mark">SWUMKT × น่าทำไหม</span>
                  <span className="prc-title-pill">ฟรี · ครบ {allPlatforms.length} ช่องทาง</span>
                  {visitorStats && (
                    <span
                      className="prc-live-pill"
                      data-testid="pricing-live-stats"
                      title={`วันนี้ ${Number(visitorStats.today_views || 0).toLocaleString('en-US')} ครั้ง (${Number(visitorStats.today_unique || 0).toLocaleString('en-US')} คน) · สะสม ${Number(visitorStats.total_unique || 0).toLocaleString('en-US')} คน`}
                    >
                      <span className="prc-live-dot" aria-hidden="true" />
                      ออนไลน์ {Number(visitorStats.online_now || 0).toLocaleString('en-US')} คน · เข้าชมวันนี้ {Number(visitorStats.today_views || 0).toLocaleString('en-US')} · สะสม {Number(visitorStats.total_views || 0).toLocaleString('en-US')}
                    </span>
                  )}
                </div>
                <h1 className="prc-brand-title">
                  เครื่องคิดเลข<span className="prc-brand-title-accent">ตั้งราคาขายออนไลน์</span>
                </h1>
                <div className="prc-meta-line" data-testid="pricing-rate-date">
                  อัปเดตเรตล่าสุด {fmtDateTimeThai(lastUpdatedAt)} · รุ่น {config.version}
                  {offlineFallback ? ' (โหมดออฟไลน์ในเครื่อง)' : ''}
                </div>
                <div
                  className="prc-meta-line"
                  style={{ color: '#D6CFC7', marginTop: 2 }}
                  data-testid="pricing-auto-update-bar"
                >
                  ระบบเช็กเรตล่าสุด {fmtDateTimeThai(lastCheckedAt)} ·{' '}
                  {autoUpdate.enabled !== false
                    ? `อัปเดตอัตโนมัติทุก ${intervalDays === 14 ? '2 สัปดาห์ (14 วัน)' : `${intervalDays} วัน`}`
                    : 'ปิดอัปเดตอัตโนมัติชั่วคราว'}
                  {autoUpdate.enabled !== false && nextCheckAt ? ` · รอบถัดไป ${fmtDateTimeThai(nextCheckAt)}` : ''}
                </div>
              </div>
            </div>
            <Link to="/natummai" className="prc-back-link" data-testid="pricing-back-natummai">
              <ArrowLeft size={15} /> กลับหน้า น่าทำไหม (@natummai)
            </Link>
          </div>

          <nav className="prc-tabs" aria-label="เมนูเครื่องคำนวณราคา">
            <button type="button" onClick={() => patchSt({ tab: 'sell' })} className={`prc-tab ${st.tab === 'sell' ? 'is-active' : ''}`} data-testid="prc-tab-sell">
              <Calculator size={15} /> ตั้งราคาขาย
            </button>
            <button type="button" onClick={() => patchSt({ tab: 'check' })} className={`prc-tab ${st.tab === 'check' ? 'is-active' : ''}`} data-testid="prc-tab-check">
              เช็กราคาขายอยู่
            </button>
            <button type="button" onClick={() => patchSt({ tab: 'delivery' })} className={`prc-tab ${st.tab === 'delivery' ? 'is-active' : ''}`} data-testid="prc-tab-delivery">
              ร้านอาหาร (GP)
            </button>
            <button type="button" onClick={() => patchSt({ tab: 'retail' })} className={`prc-tab ${st.tab === 'retail' ? 'is-active' : ''}`} data-testid="prc-tab-retail">
              เข้าห้าง / ค้าส่ง ({retailPlatforms.length})
            </button>
            <button type="button" onClick={() => patchSt({ tab: 'rates' })} className={`prc-tab ${st.tab === 'rates' ? 'is-active' : ''}`} data-testid="prc-tab-rates">
              เรตล่าสุด ({allPlatforms.length})
            </button>
            {isAdmin && (
              <button type="button" onClick={() => patchSt({ tab: 'admin' })} className={`prc-tab ${st.tab === 'admin' ? 'is-active' : ''}`} data-testid="prc-tab-admin">
                <Settings2 size={15} /> หลังบ้าน
              </button>
            )}
          </nav>
        </div>
      </header>

      <main className="prc-container">
        {toastMsg && (
          <div style={{ marginTop: 12, padding: '10px 14px', borderRadius: 10, background: 'rgba(34, 197, 94, 0.16)', border: '1px solid rgba(34, 197, 94, 0.45)', color: '#86EFAC', fontSize: 13.5 }} role="status">
            {toastMsg}
          </div>
        )}

        {/* TAB 1: MAIN TARGET PRICE CALCULATOR */}
        {st.tab === 'sell' && (
          <>
            <section className="prc-panel" aria-label="กรอกต้นทุนและเป้าหมายกำไร">
              <div style={{ fontSize: 13, color: '#D6CFC7', marginBottom: 12 }}>
                ใส่แค่ <strong style={{ color: '#FACC15' }}>ต้นทุนต่อชิ้น</strong> ได้ราคาขายที่เหลือกำไรจริงครบทุกช่องทางทันที — คำนวณในเครื่องคุณ 100% ไม่ส่งต้นทุนขึ้นเซิร์ฟเวอร์
              </div>

              <div className="prc-grid-2">
                <div className="prc-input-group">
                  <label className="prc-label" htmlFor="prc-cost-input">
                    <span>1. ต้นทุนต่อชิ้น (บาท)</span>
                    <button
                      type="button"
                      onClick={() => patchSt({ showCostBuilder: !st.showCostBuilder })}
                      style={{ background: 'none', border: 'none', color: '#38BDF8', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', padding: '4px 0', minHeight: 32 }}
                    >
                      {st.showCostBuilder ? 'ซ่อนตัวช่วยรวมต้นทุน' : '+ ช่วยรวมต้นทุน (ของ+กล่อง+แพ็ก)'}
                    </button>
                  </label>
                  <input
                    id="prc-cost-input"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    className="prc-input prc-input-hero"
                    value={st.cost}
                    onChange={(e) => patchSt({ cost: e.target.value })}
                    placeholder="เช่น 135"
                    data-testid="prc-cost-input"
                  />
                </div>

                <div className="prc-input-group">
                  <label className="prc-label" htmlFor="prc-cat-select">2. หมวดสินค้า ({categories.length} หมวด)</label>
                  <select
                    id="prc-cat-select"
                    className="prc-select"
                    value={st.categoryId}
                    onChange={(e) => patchSt({ categoryId: e.target.value })}
                    data-testid="prc-category-select"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {st.showCostBuilder && (
                <div style={{ marginTop: 12, padding: 12, borderRadius: 12, background: '#12100E', border: '1px solid #352F29' }}>
                  <div style={{ fontSize: 12.5, color: '#A8A29E', marginBottom: 8 }}>
                    กรอกแยกทีละก้อน ระบบจะรวมลงช่อง &quot;ต้นทุนต่อชิ้น&quot; ด้านบนให้อัตโนมัติ
                  </div>
                  <div className="prc-grid-2">
                    <div className="prc-input-group">
                      <label className="prc-label">ค่าของ / ต้นทุนผลิต (บาท)</label>
                      <input type="number" inputMode="decimal" className="prc-input" value={st.costMaterial} onChange={(e) => applyCostBuilder({ costMaterial: e.target.value })} placeholder="0" />
                    </div>
                    <div className="prc-input-group">
                      <label className="prc-label">ค่ากล่อง / บับเบิล / ซอง (บาท)</label>
                      <input type="number" inputMode="decimal" className="prc-input" value={st.costBox} onChange={(e) => applyCostBuilder({ costBox: e.target.value })} placeholder="0" />
                    </div>
                    <div className="prc-input-group">
                      <label className="prc-label">ค่าแรงแพ็ก / สติ๊กเกอร์ (บาท)</label>
                      <input type="number" inputMode="decimal" className="prc-input" value={st.costPackLabor} onChange={(e) => applyCostBuilder({ costPackLabor: e.target.value })} placeholder="0" />
                    </div>
                    <div className="prc-input-group">
                      <label className="prc-label">เผื่อของคืน / ของเสีย (บาท)</label>
                      <input type="number" inputMode="decimal" className="prc-input" value={st.costReturnAllowance} onChange={(e) => applyCostBuilder({ costReturnAllowance: e.target.value })} placeholder="0" />
                    </div>
                  </div>
                </div>
              )}

              <div className="prc-grid-3" style={{ marginTop: 12 }}>
                <div className="prc-input-group">
                  <label className="prc-label" htmlFor="prc-ad-input">ค่าแอด + นายหน้า (% ของราคาขาย)</label>
                  <input
                    id="prc-ad-input"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="95"
                    step="0.5"
                    className="prc-input"
                    value={st.adPct}
                    onChange={(e) => patchSt({ adPct: e.target.value })}
                    data-testid="prc-ad-input"
                  />
                </div>

                <div className="prc-input-group">
                  <label className="prc-label" htmlFor="prc-margin-input">
                    <span>{st.profitMode === 'markup_cost' ? 'บวกเพิ่ม % จากทุน' : 'กำไรที่อยากได้ (% ของราคาขาย)'}</span>
                    <button
                      type="button"
                      onClick={() => patchSt({ profitMode: st.profitMode === 'margin_price' ? 'markup_cost' : 'margin_price' })}
                      style={{ background: 'none', border: 'none', color: '#38BDF8', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', padding: 0 }}
                    >
                      สลับเป็น {st.profitMode === 'margin_price' ? '% จากทุน' : '% ของราคาขาย'}
                    </button>
                  </label>
                  <input
                    id="prc-margin-input"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="95"
                    step="0.5"
                    className="prc-input"
                    value={st.profitMode === 'markup_cost' ? st.markupPct : st.marginPct}
                    onChange={(e) => patchSt(st.profitMode === 'markup_cost' ? { markupPct: e.target.value } : { marginPct: e.target.value })}
                    data-testid="prc-margin-input"
                  />
                </div>

                <div className="prc-input-group">
                  <label className="prc-label" htmlFor="prc-round-select">ปัดราคาขายตอนแสดง</label>
                  <select
                    id="prc-round-select"
                    className="prc-select"
                    value={st.roundingMode}
                    onChange={(e) => patchSt({ roundingMode: e.target.value })}
                    data-testid="prc-round-select"
                  >
                    <option value="nine">ลงท้ายด้วย 9 ตัวถัดไป (เช่น 259)</option>
                    <option value="ceil_baht">ปัดขึ้นเป็นบาท (เช่น 257)</option>
                    <option value="none">ไม่ปัด (ทศนิยม 2 ตำแหน่ง)</option>
                  </select>
                </div>
              </div>

              {/* PLATFORM FILTER CHIPS */}
              <div style={{ marginTop: 14 }}>
                <div className="prc-label" style={{ marginBottom: 6 }}>เลือกดูเฉพาะช่องทาง:</div>
                <div className="prc-chip-row">
                  <button
                    type="button"
                    onClick={() => patchSt({ platformFilter: 'all' })}
                    className={`prc-chip ${st.platformFilter === 'all' ? 'is-active' : ''}`}
                    data-testid="prc-filter-all"
                  >
                    ทุกช่องทาง ({sellPlatforms.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => patchSt({ platformFilter: 'ecommerce' })}
                    className={`prc-chip ${st.platformFilter === 'ecommerce' ? 'is-active' : ''}`}
                    data-testid="prc-filter-ecommerce"
                  >
                    มาร์เก็ตเพลส & ขายเอง ({ecommercePlatforms.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => patchSt({ platformFilter: 'delivery' })}
                    className={`prc-chip ${st.platformFilter === 'delivery' ? 'is-active' : ''}`}
                    data-testid="prc-filter-delivery"
                  >
                    เดลิเวอรี ({deliveryPlatforms.length})
                  </button>
                  {sellPlatforms.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => patchSt({ platformFilter: pl.id })}
                      className={`prc-chip ${st.platformFilter === pl.id ? 'is-active' : ''}`}
                      data-testid={`prc-filter-${pl.id}`}
                    >
                      <PlatformLogo platform={pl} size={20} />
                      <span>{pl.short_name || pl.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* COLLAPSIBLE ADVANCED SETTINGS */}
              <div style={{ marginTop: 14 }}>
                <button
                  type="button"
                  onClick={() => patchSt({ showAdvanced: !st.showAdvanced })}
                  className="prc-btn prc-btn-ghost"
                  style={{ width: '100%', justifyContent: 'space-between' }}
                  data-testid="prc-advanced-toggle"
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <SlidersHorizontal size={15} /> ตั้งค่าเพิ่ม (Mall / โค้ดคุ้ม / ส่วนลด / ค่าส่ง / VAT / ก.พาณิชย์)
                  </span>
                  {st.showAdvanced ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>

                {st.showAdvanced && (
                  <div style={{ marginTop: 12, padding: 14, borderRadius: 12, background: '#12100E', border: '1px solid #352F29', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="prc-grid-3">
                      <div className="prc-input-group">
                        <label className="prc-label">ประเภทร้านค้า</label>
                        <select className="prc-select" value={st.sellerType} onChange={(e) => patchSt({ sellerType: e.target.value })}>
                          <option value="nonmall">ร้านค้าทั่วไป</option>
                          <option value="mall">Mall (ร้านทางการ)</option>
                        </select>
                      </div>
                      <div className="prc-input-group">
                        <label className="prc-label">ส่วนลดที่ร้านออกเอง (%)</label>
                        <input type="number" inputMode="decimal" min="0" max="80" className="prc-input" value={st.discountPct} onChange={(e) => patchSt({ discountPct: e.target.value })} />
                      </div>
                      <div className="prc-input-group">
                        <label className="prc-label">ค่าส่งที่ลูกค้าจ่าย S (บาท)</label>
                        <input type="number" inputMode="decimal" min="0" className="prc-input" value={st.shippingPaidByCustomer} onChange={(e) => patchSt({ shippingPaidByCustomer: e.target.value })} />
                      </div>
                      <div className="prc-input-group">
                        <label className="prc-label">จำนวนชิ้นเฉลี่ยต่อออร์เดอร์</label>
                        <input type="number" inputMode="numeric" min="1" className="prc-input" value={st.itemsPerOrder} onChange={(e) => patchSt({ itemsPerOrder: e.target.value })} />
                      </div>
                    </div>

                    {/* Per-Platform Addons dynamically read from config */}
                    <div className="prc-grid-2">
                      {sellPlatforms.flatMap((pl) => (pl.addons || []).map((ad) => (
                        <div key={`${pl.id}-${ad.id}`} className="prc-input-group">
                          <label className="prc-label">{pl.short_name}: {ad.label}</label>
                          {ad.type === 'custom_baht' ? (
                            <input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              className="prc-input"
                              value={st.addons?.[ad.id] ?? 0}
                              onChange={(e) => patchSt({ addons: { ...(st.addons || {}), [ad.id]: Number(e.target.value) } })}
                            />
                          ) : (
                            <select
                              className="prc-select"
                              value={st.addons?.[ad.id] ?? ad.default_value ?? 0}
                              onChange={(e) => patchSt({ addons: { ...(st.addons || {}), [ad.id]: Number(e.target.value) } })}
                            >
                              {(ad.options || []).map((opt) => (
                                <option key={`${opt.label}-${opt.value}`} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                          )}
                        </div>
                      )))}
                    </div>

                    {/* VAT & Relief Toggles */}
                    <div className="prc-grid-2">
                      <label className="prc-toggle-row">
                        <input type="checkbox" checked={st.vatRegistered} onChange={(e) => patchSt({ vatRegistered: e.target.checked })} />
                        <span>
                          <strong>จด VAT 7% แล้ว</strong>
                          <div style={{ fontSize: 12, color: '#A8A29E' }}>คิดกำไร % จากยอดขายหลังหัก VAT (ขอคืน VAT ค่าธรรมเนียม/แอด)</div>
                        </span>
                      </label>

                      {st.vatRegistered && (
                        <label className="prc-toggle-row">
                          <input type="checkbox" checked={st.costHasTaxInvoice} onChange={(e) => patchSt({ costHasTaxInvoice: e.target.checked })} />
                          <span>
                            <strong>ต้นทุนมีใบกำกับภาษีเต็มรูป</strong>
                            <div style={{ fontSize: 12, color: '#A8A29E' }}>ถอด VAT 7% ออกจากต้นทุนสินค้าด้วย</div>
                          </span>
                        </label>
                      )}

                      {mocActive && (
                        <label className="prc-toggle-row">
                          <input type="checkbox" checked={st.mocPromo} onChange={(e) => patchSt({ mocPromo: e.target.checked })} />
                          <span>
                            <strong>{rules.moc_promo?.label}</strong>
                            <div style={{ fontSize: 12, color: '#A8A29E' }}>{rules.moc_promo?.note}</div>
                          </span>
                        </label>
                      )}

                      <label className="prc-toggle-row">
                        <input type="checkbox" checked={st.tiktokOrders1To100} onChange={(e) => patchSt({ tiktokOrders1To100: e.target.checked })} />
                        <span>
                          <strong>TikTok ร้าน 1–100 ออร์เดอร์/30 วัน</strong>
                          <div style={{ fontSize: 12, color: '#A8A29E' }}>ยกเว้นค่าระบบ 1.07 บ. (ไม่เกิน 300 บ./รอบ)</div>
                        </span>
                      </label>

                      <label className="prc-toggle-row">
                        <input type="checkbox" checked={st.tiktokUnder10k} onChange={(e) => patchSt({ tiktokUnder10k: e.target.checked })} />
                        <span>
                          <strong>TikTok ยอดต่ำกว่า 10,000 บ./30 วัน</strong>
                          <div style={{ fontSize: 12, color: '#A8A29E' }}>ลดค่าสนับสนุนการเติบโต 0.54%</div>
                        </span>
                      </label>

                      <label className="prc-toggle-row">
                        <input type="checkbox" checked={st.tiktokNewShop30d} onChange={(e) => patchSt({ tiktokNewShop30d: e.target.checked })} />
                        <span>
                          <strong>TikTok ร้านใหม่ 30 วันแรก</strong>
                          <div style={{ fontSize: 12, color: '#A8A29E' }}>ยกเว้นค่าสนับสนุนการเติบโตชั่วคราว</div>
                        </span>
                      </label>

                      <label className="prc-toggle-row">
                        <input type="checkbox" checked={st.shopeeUnder10k} onChange={(e) => patchSt({ shopeeUnder10k: e.target.checked })} />
                        <span>
                          <strong>Shopee ยอดไม่เกิน 10,000 บ./30 วัน</strong>
                          <div style={{ fontSize: 12, color: '#A8A29E' }}>ลดค่าขายประมาณ {rules.shopee_micro?.rev_under_10k_commission_discount_pct ?? 1}%</div>
                        </span>
                      </label>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* PER-PLATFORM RESULT CARDS */}
            <section className="prc-cards-grid" aria-label="ผลคำนวณราคาแยกตามช่องทาง">
              {sellResults.map(({ platform, result }) => {
                const isOpen = Boolean(expandedCards[platform.id]);
                const confCls = CONFIDENCE_CLASS[platform.confidence] || 'prc-badge-official';
                if (!result.ok) {
                  return (
                    <article key={platform.id} className="prc-card is-error" data-testid={`prc-card-${platform.id}`}>
                      <div className="prc-card-head">
                        <div className="prc-pl-head-left">
                          <PlatformLogo platform={platform} size={34} />
                          <h2 className="prc-card-name">{platform.name}</h2>
                        </div>
                        <span className={`prc-badge ${confCls}`}>{platform.confidence_label || 'ทางการ'}</span>
                      </div>
                      <div style={{ color: '#FCA5A5', fontWeight: 600, fontSize: 14.5 }}>{result.error}</div>
                    </article>
                  );
                }

                const bd = result.breakdown;
                const hasDisc = (Number(st.discountPct) || 0) > 0;
                const isDelivery = platform.formula_type === 'delivery_gp_vat';
                const currentGpPct = st.deliveryGpOverrides?.[platform.id] ?? platform.gp_pct_default ?? 30;
                const gpWithVatDisplay = (currentGpPct * (1 + Number(rules.vat_rate || 0.07))).toFixed(2);
                return (
                  <article key={platform.id} className="prc-card" data-testid={`prc-card-${platform.id}`}>
                    <div className="prc-card-head">
                      <div className="prc-pl-head-left">
                        <PlatformLogo platform={platform} size={34} />
                        <div>
                          <h2 className="prc-card-name">{platform.name}</h2>
                          <div className="prc-price-sub">
                            {isDelivery
                              ? `GP ${currentGpPct}% (รวม VAT ${gpWithVatDisplay}%) · แก้ได้ตามสัญญา`
                              : `${result.isPromoEstimate ? 'ประมาณการ ถ้าได้สิทธิ์ ก.พาณิชย์ · ' : ''}เรตมีผล ${fmtDateThai(platform.effective_from)}`}
                          </div>
                        </div>
                      </div>
                      <span className={`prc-badge ${result.isPromoEstimate ? 'prc-badge-estimate' : confCls}`}>
                        {result.isPromoEstimate ? 'ประมาณการ ถ้าได้สิทธิ์' : (platform.confidence_label || 'ทางการ')}
                      </span>
                    </div>

                    <div>
                      <div className="prc-metric-lbl">ต้องตั้งราคาขาย{hasDisc ? ' (หลังหักส่วนลดร้าน)' : ''}</div>
                      <div className="prc-price-hero" data-testid={`prc-price-${platform.id}`}>
                        {fmtHeroBaht(result.displayPrice, st.roundingMode)} บาท
                      </div>
                      <div className="prc-price-sub">
                        คำนวณตรง: {fmtBaht(result.rawPrice)} บ.
                        {hasDisc ? ` · ราคาป้ายก่อนลด ${st.discountPct}%: ${fmtHeroBaht(result.listPrice, st.roundingMode)} บ.` : ''}
                      </div>
                    </div>

                    <div className="prc-metrics-row">
                      <div className="prc-metric-box">
                        <div className="prc-metric-lbl">โดนหักค่าช่องทาง</div>
                        <div className="prc-metric-val">{fmtBaht(bd.totalFeeBaht)} บ.</div>
                      </div>
                      <div className="prc-metric-box">
                        <div className="prc-metric-lbl">
                          {bd.isLoss ? 'ขาดทุนต่อชิ้น' : 'เหลือต่อชิ้น (หลังแอด)'}
                        </div>
                        <div className={`prc-metric-val ${bd.isLoss ? 'prc-val-loss' : 'prc-val-profit'}`}>
                          {bd.isLoss ? `ขาดทุน ${fmtBaht(Math.abs(bd.netProfit))}` : `เหลือ ${fmtBaht(bd.netProfit)}`} บ.
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleCard(platform.id)}
                      className="prc-btn prc-btn-ghost prc-btn-sm"
                      style={{ justifyContent: 'space-between' }}
                      data-testid={`prc-expand-${platform.id}`}
                    >
                      <span>{isOpen ? 'ซ่อนบิลแยกก้อน' : 'กดดูบิลแยกทุกก้อน & ROAS เท่าทุน'}</span>
                      {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>

                    {isOpen && (
                      <div className="prc-receipt">
                        {isDelivery && (
                          <div className="prc-input-group" style={{ marginBottom: 6 }}>
                            <label className="prc-label">GP ตามสัญญาร้านของคุณ (% ก่อน VAT)</label>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.5"
                              className="prc-input"
                              value={currentGpPct}
                              onChange={(e) => patchSt({
                                deliveryGpOverrides: {
                                  ...(st.deliveryGpOverrides || {}),
                                  [platform.id]: Number(e.target.value),
                                },
                              })}
                            />
                          </div>
                        )}
                        {bd.lines.map((ln) => (
                          <div key={ln.id} className="prc-receipt-row">
                            <span style={{ color: '#D6CFC7' }}>
                              {ln.label}{ln.ratePct != null ? ` (${ln.ratePct.toFixed(2)}%)` : ''}
                              {ln.note ? ` · ${ln.note}` : ''}
                            </span>
                            <strong style={{ color: '#FAFAF9' }}>{fmtBaht(ln.amountBaht)} บ.</strong>
                          </div>
                        ))}
                        <div className="prc-receipt-row">
                          <span style={{ color: '#D6CFC7' }}>ค่าแอด + นายหน้า ({st.adPct}%)</span>
                          <strong>{fmtBaht(bd.adBaht)} บ.</strong>
                        </div>
                        <div className="prc-receipt-row">
                          <span style={{ color: '#D6CFC7' }}>เพดานค่าแอดต่อชิ้น / ROAS เท่าทุน</span>
                          <strong style={{ color: '#FACC15' }}>
                            {fmtBaht(bd.maxAdBaht)} บ. · {bd.breakEvenRoas ? `${bd.breakEvenRoas.toFixed(2)}x` : '—'}
                          </strong>
                        </div>
                        <div className="prc-receipt-row" style={{ fontSize: 12, color: '#A8A29E', marginTop: 4 }}>
                          <span>ตรวจล่าสุด {fmtDateThai(platform.last_checked)} · อนุมัติโดย {platform.approved_by || 'owner'}</span>
                          {platform.source_url && (
                            <a href={platform.source_url} target="_blank" rel="noopener noreferrer" style={{ color: '#38BDF8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              ต้นฉบับทางการ <ExternalLink size={12} />
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          </>
        )}

        {/* TAB 2: CHECK CURRENT SELLING PRICE */}
        {st.tab === 'check' && checkPlatform && checkResult && (
          <section className="prc-panel" data-testid="prc-check-panel">
            <h2 style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
              เช็กราคาที่ขายอยู่ · ขายราคานี้แล้วเหลือเท่าไหร่?
            </h2>
            <div className="prc-grid-2">
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="chk-platform">ช่องทางที่ตรวจ</label>
                <select id="chk-platform" className="prc-select" value={checkPlatform.id} onChange={(e) => patchSt({ checkPlatformId: e.target.value })}>
                  {allPlatforms.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="chk-cat">หมวดสินค้า</label>
                <select id="chk-cat" className="prc-select" value={st.categoryId} onChange={(e) => patchSt({ categoryId: e.target.value })}>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </div>
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="chk-price">ราคาขายที่ตั้งไว้ (บาท)</label>
                <input id="chk-price" type="number" inputMode="decimal" className="prc-input prc-input-hero" value={st.checkSellingPrice} onChange={(e) => patchSt({ checkSellingPrice: e.target.value })} data-testid="prc-check-price-input" />
              </div>
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="chk-cost">ต้นทุนต่อชิ้น (บาท)</label>
                <input id="chk-cost" type="number" inputMode="decimal" className="prc-input prc-input-hero" value={st.checkCost} onChange={(e) => patchSt({ checkCost: e.target.value })} data-testid="prc-check-cost-input" />
              </div>
            </div>

            <div className="prc-grid-2" style={{ marginTop: 12 }}>
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="chk-ad">ค่าแอด + นายหน้า (% ของราคาขาย)</label>
                <input id="chk-ad" type="number" inputMode="decimal" className="prc-input" value={st.checkAdPct} onChange={(e) => patchSt({ checkAdPct: e.target.value })} data-testid="prc-check-ad-input" />
              </div>
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="chk-disc">ลองเลื่อนส่วนลดร้าน: <strong style={{ color: '#FACC15' }}>{st.checkDiscountPct}%</strong> (ลูกค้าจ่าย {fmtBaht(checkResult.customerPays)} บ.)</label>
                <input
                  id="chk-disc"
                  type="range"
                  min="0"
                  max="50"
                  step="1"
                  value={st.checkDiscountPct}
                  onChange={(e) => patchSt({ checkDiscountPct: e.target.value })}
                  style={{ width: '100%', minHeight: 44, accentColor: '#FACC15' }}
                />
              </div>
            </div>

            <div className="prc-cards-grid">
              <div className={`prc-card ${checkResult.isLoss ? 'is-error' : ''}`}>
                <div className="prc-card-head">
                  <div className="prc-pl-head-left">
                    <PlatformLogo platform={checkPlatform} size={34} />
                    <h3 className="prc-card-name">{checkPlatform.name}</h3>
                  </div>
                  <span className={`prc-badge ${checkResult.isLoss ? 'prc-badge-loss' : 'prc-badge-profit'}`}>
                    {checkResult.isLoss ? 'ขาดทุน' : 'เหลือกำไร'}
                  </span>
                </div>
                <div className="prc-price-hero" style={{ color: checkResult.isLoss ? '#EF4444' : '#22C55E' }} data-testid="prc-check-profit">
                  {checkResult.isLoss ? `ขาดทุน ${fmtBaht(Math.abs(checkResult.netProfit))}` : `เหลือ ${fmtBaht(checkResult.netProfit)}`} บาท
                </div>
                <div className="prc-metrics-row">
                  <div className="prc-metric-box">
                    <div className="prc-metric-lbl">โดนหักค่าช่องทาง</div>
                    <div className="prc-metric-val">{fmtBaht(checkResult.totalFeeBaht)} บ.</div>
                  </div>
                  <div className="prc-metric-box">
                    <div className="prc-metric-lbl">จ่ายค่าแอดได้ไม่เกิน / ROAS</div>
                    <div className="prc-metric-val" style={{ color: '#FACC15' }}>
                      {fmtBaht(checkResult.maxAdBaht)} บ. · {checkResult.breakEvenRoas ? `${checkResult.breakEvenRoas.toFixed(2)}` : '—'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="prc-card">
                <h3 className="prc-card-name">รายละเอียดการหักต่อชิ้น</h3>
                <div className="prc-receipt" style={{ borderTop: 'none', paddingTop: 0 }}>
                  {checkResult.lines.map((ln) => (
                    <div key={ln.id} className="prc-receipt-row">
                      <span style={{ color: '#D6CFC7' }}>{ln.label}{ln.ratePct != null ? ` (${ln.ratePct.toFixed(2)}%)` : ''}</span>
                      <strong>{fmtBaht(ln.amountBaht)} บ.</strong>
                    </div>
                  ))}
                  <div className="prc-receipt-row">
                    <span style={{ color: '#D6CFC7' }}>ค่าแอด + นายหน้า ({st.checkAdPct}%)</span>
                    <strong>{fmtBaht(checkResult.adBaht)} บ.</strong>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* TAB 3: RESTAURANT DELIVERY */}
        {st.tab === 'delivery' && (
          <section className="prc-panel" data-testid="prc-delivery-panel">
            <h2 style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 700 }}>
              ตั้งราคาเมนูร้านอาหารบนแอปเดลิเวอรี (GP × {(1 + Number(rules.vat_rate || 0.07)).toFixed(2)})
            </h2>
            <div style={{ fontSize: 13, color: '#D6CFC7', marginBottom: 14 }}>
              เช่น GP 30% รวม VAT 7% จะหักจริง <strong>32.10%</strong> — แก้เลข GP ตามสัญญาร้านของคุณได้ทุกแอป
            </div>

            <div className="prc-grid-3">
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="del-store">ราคาขายหน้าร้าน (บาท)</label>
                <input id="del-store" type="number" inputMode="decimal" className="prc-input prc-input-hero" value={st.deliveryStorePrice} onChange={(e) => patchSt({ deliveryStorePrice: e.target.value })} data-testid="prc-delivery-store" />
              </div>
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="del-food">ต้นทุนวัตถุดิบต่อจาน (บาท)</label>
                <input id="del-food" type="number" inputMode="decimal" className="prc-input" value={st.deliveryFoodCost} onChange={(e) => patchSt({ deliveryFoodCost: e.target.value })} data-testid="prc-delivery-food" />
              </div>
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="del-box">ค่ากล่อง / ถุงเพิ่มเติมบนแอป (บาท)</label>
                <input id="del-box" type="number" inputMode="decimal" className="prc-input" value={st.deliveryBoxCost} onChange={(e) => patchSt({ deliveryBoxCost: e.target.value })} data-testid="prc-delivery-box" />
              </div>
            </div>

            <div className="prc-cards-grid">
              {deliveryResults.map(({ platform, gpPct, result }) => (
                <article key={platform.id} className="prc-card" data-testid={`prc-delivery-card-${platform.id}`}>
                  <div className="prc-card-head">
                    <div className="prc-pl-head-left">
                      <PlatformLogo platform={platform} size={34} />
                      <div>
                        <h3 className="prc-card-name">{platform.name}</h3>
                        <div className="prc-price-sub">{platform.gp_range_label}</div>
                      </div>
                    </div>
                    <span className="prc-badge prc-badge-press">{platform.confidence_label || 'จากข่าว'}</span>
                  </div>

                  <div className="prc-input-group">
                    <label className="prc-label">GP ก่อน VAT ตามสัญญาร้านคุณ (%)</label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.5"
                      className="prc-input"
                      value={gpPct}
                      onChange={(e) => patchSt({ deliveryGpOverrides: { ...(st.deliveryGpOverrides || {}), [platform.id]: Number(e.target.value) } })}
                    />
                  </div>

                  {result.ok && (
                    <>
                      <div>
                        <div className="prc-metric-lbl">ต้องตั้งราคาบนแอปเพื่อให้เหลือเท่าหน้าร้าน ({fmtBaht(result.storeProfit)} บ.)</div>
                        <div className="prc-price-hero">{fmtBaht(result.appPriceRaw)} บาท</div>
                      </div>
                      <div className="prc-metrics-row">
                        <div className="prc-metric-box">
                          <div className="prc-metric-lbl">ถ้าขายราคาหน้าร้าน ({st.deliveryStorePrice} บ.)</div>
                          <div className={`prc-metric-val ${result.isLossAtStorePrice ? 'prc-val-loss' : 'prc-val-profit'}`}>
                            {result.isLossAtStorePrice ? `ขาดทุน ${fmtBaht(Math.abs(result.appProfitAtStorePrice))}` : `เหลือ ${fmtBaht(result.appProfitAtStorePrice)}`} บ.
                          </div>
                        </div>
                        <div className="prc-metric-box">
                          <div className="prc-metric-lbl">หัก GP จริงรวม VAT</div>
                          <div className="prc-metric-val">{result.gpWithVatPct.toFixed(2)}%</div>
                        </div>
                      </div>
                    </>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {/* TAB 4: RETAIL / MODERN TRADE / DISCOUNT STORE / WHOLESALE */}
        {st.tab === 'retail' && (
          <section className="prc-panel" data-testid="prc-retail-panel">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>คำนวณเข้า Modern Trade · ห้าง · Discount Store · ค้าส่ง</h2>
              <span className="prc-badge prc-badge-estimate">เรตกลางประมาณการ (ไม่มีเรตทางการ)</span>
            </div>

            <div
              data-testid="prc-retail-negotiation-note"
              style={{
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(250, 204, 21, 0.1)',
                border: '1px solid rgba(250, 204, 21, 0.42)',
                color: '#FAFAF9',
                fontSize: 13,
                lineHeight: 1.6,
                marginBottom: 14,
              }}
            >
              <strong style={{ color: '#FACC15' }}>หมายเหตุสำคัญเรื่องเรต Modern Trade / ค้าส่ง:</strong> ปกติทุกเชนจะมี{' '}
              <strong>&quot;เรตกลาง (Rate Card)&quot;</strong> เป็นตัวตั้งต้น <strong>แต่สามารถเจรจาต่อรองกันได้</strong>{' '}
              ขึ้นอยู่กับหมวดสินค้า ยอดขายคาดการณ์ จำนวนสาขา ค่าส่งเข้าศูนย์กระจายสินค้า (DC) เครดิตเทอม 30–90 วัน ส่วนลดท้ายปี (Rebate) และงบโปรโมชันร่วม — ตัวเลขด้านล่างเป็น{' '}
              <strong>เรตกลางประมาณการ</strong> สามารถปรับแก้ GP % และค่าแรกเข้าในแต่ละใบตามใบเสนอราคาจริงของคุณได้ทันที
            </div>

            <div className="prc-grid-2">
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="ret-cost">ต้นทุนต่อชิ้น (บาท)</label>
                <input id="ret-cost" type="number" inputMode="decimal" className="prc-input prc-input-hero" value={st.retailCost} onChange={(e) => patchSt({ retailCost: e.target.value })} data-testid="prc-retail-cost" />
              </div>
              <div className="prc-input-group">
                <label className="prc-label" htmlFor="ret-margin">กำไรที่อยากได้ต่อชิ้น (% ของราคาขาย)</label>
                <input id="ret-margin" type="number" inputMode="decimal" className="prc-input prc-input-hero" value={st.retailMarginPct} onChange={(e) => patchSt({ retailMarginPct: e.target.value })} data-testid="prc-retail-margin" />
              </div>
            </div>

            <div style={{ marginTop: 14 }}>
              <div className="prc-label" style={{ marginBottom: 6 }}>เลือกกลุ่ม Modern Trade / ค้าส่ง:</div>
              <div className="prc-chip-row">
                {[
                  { id: 'all', label: `ทั้งหมด (${retailPlatforms.length})` },
                  { id: 'convenience', label: 'ร้านสะดวกซื้อ (7-Eleven · CJ MORE)' },
                  { id: 'discount', label: "Discount Store (Lotus's · Big C)" },
                  { id: 'wholesale', label: 'ค้าส่ง (Makro · GO Wholesale)' },
                  { id: 'supermarket', label: 'ซูเปอร์ฯ / ห้าง / บิวตี้ (Tops · Gourmet · Watsons)' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => patchSt({ retailFilter: opt.id })}
                    className={`prc-chip ${(st.retailFilter || 'all') === opt.id ? 'is-active' : ''}`}
                    data-testid={`prc-retail-filter-${opt.id}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="prc-cards-grid">
              {retailResults.map(({ platform, gpPct, entryFee, result }) => (
                <article key={platform.id} className="prc-card" data-testid={`prc-retail-card-${platform.id}`}>
                  <div className="prc-card-head">
                    <div className="prc-pl-head-left">
                      <PlatformLogo platform={platform} size={34} />
                      <div>
                        <h3 className="prc-card-name">{platform.name}</h3>
                        <div className="prc-price-sub">{platform.gp_range_label}</div>
                      </div>
                    </div>
                    <span className="prc-badge prc-badge-estimate">ประมาณการ</span>
                  </div>

                  {platform.notes && (
                    <div style={{ fontSize: 12, color: '#D6CFC7', background: '#12100E', border: '1px solid #352F29', borderRadius: 8, padding: '7px 10px' }}>
                      {platform.notes}
                    </div>
                  )}

                  <div className="prc-grid-2">
                    <div className="prc-input-group">
                      <label className="prc-label">GP (% · ปรับเองได้)</label>
                      <input
                        type="number"
                        inputMode="decimal"
                        className="prc-input"
                        value={gpPct}
                        onChange={(e) => patchSt({ retailGpOverrides: { ...(st.retailGpOverrides || {}), [platform.id]: Number(e.target.value) } })}
                      />
                    </div>
                    <div className="prc-input-group">
                      <label className="prc-label">ค่าแรกเข้า / เปิดรหัส (บาท)</label>
                      <input
                        type="number"
                        inputMode="numeric"
                        className="prc-input"
                        value={entryFee}
                        onChange={(e) => patchSt({ retailEntryOverrides: { ...(st.retailEntryOverrides || {}), [platform.id]: Number(e.target.value) } })}
                      />
                    </div>
                  </div>

                  {result.ok ? (
                    <>
                      <div>
                        <div className="prc-metric-lbl">ราคาปลีกที่ต้องตั้ง (ประมาณการ)</div>
                        <div className="prc-price-hero">{fmtBaht(result.displayPrice)} บาท</div>
                      </div>
                      <div className="prc-metrics-row">
                        <div className="prc-metric-box">
                          <div className="prc-metric-lbl">กำไรสุทธิต่อชิ้น</div>
                          <div className="prc-metric-val prc-val-profit">{fmtBaht(result.profitPerUnit)} บ.</div>
                        </div>
                        <div className="prc-metric-box">
                          <div className="prc-metric-lbl">จำนวนชิ้นคืนค่าแรกเข้า</div>
                          <div className="prc-metric-val" style={{ color: '#FACC15' }}>
                            {result.paybackUnits != null ? `${result.paybackUnits.toLocaleString('en-US')} ชิ้น` : '—'}
                          </div>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div style={{ color: '#FCA5A5', fontWeight: 600 }}>{result.error}</div>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {/* TAB 5: LATEST RATES TABLE + CHANGELOG + SOURCES */}
        {st.tab === 'rates' && (
          <section className="prc-panel" data-testid="prc-rates-panel">
            <h2 style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 700 }}>
              เรตค่าธรรมเนียมล่าสุดทุกช่องทาง (รุ่น {config.version})
            </h2>

            <div className="prc-grid-3" style={{ marginBottom: 14 }} data-testid="prc-rates-freshness-box">
              <div className="prc-metric-box">
                <div className="prc-metric-lbl">เวลาที่ระบบเช็กเรตล่าสุด</div>
                <div className="prc-metric-val" style={{ fontSize: 14.5, color: '#FACC15' }}>
                  {fmtDateTimeThai(lastCheckedAt)}
                </div>
                <div style={{ fontSize: 11.5, color: '#A8A29E', marginTop: 3 }}>
                  {autoUpdate.last_sources_total
                    ? `เช็กสำเร็จ ${autoUpdate.last_sources_ok ?? 0}/${autoUpdate.last_sources_total} แหล่งข้อมูล`
                    : `เช็กอัตโนมัติทุก ${intervalDays === 14 ? '2 สัปดาห์' : `${intervalDays} วัน`}`}
                </div>
              </div>

              <div className="prc-metric-box">
                <div className="prc-metric-lbl">เวลาที่อัปเดตเรตใช้งานจริงล่าสุด</div>
                <div className="prc-metric-val" style={{ fontSize: 14.5 }}>
                  {fmtDateTimeThai(lastUpdatedAt)}
                </div>
                <div style={{ fontSize: 11.5, color: '#A8A29E', marginTop: 3 }}>
                  รุ่น {config.version} (มีประวัติย้อนกลับได้)
                </div>
              </div>

              <div className="prc-metric-box">
                <div className="prc-metric-lbl">รอบอัปเดตอัตโนมัติถัดไป</div>
                <div className="prc-metric-val" style={{ fontSize: 14.5 }}>
                  {autoUpdate.enabled !== false && nextCheckAt
                    ? fmtDateTimeThai(nextCheckAt)
                    : 'ปิดอัปเดตอัตโนมัติ'}
                </div>
                <div style={{ fontSize: 11.5, color: '#A8A29E', marginTop: 3 }}>
                  ปรับอัตโนมัติเมื่อต่างไม่เกิน {autoUpdate.max_auto_apply_delta_pp ?? 3}% (เกินส่งเข้าคิวตรวจ)
                </div>
              </div>
            </div>

            <div style={{ fontSize: 13, color: '#D6CFC7', marginBottom: 14 }}>
              ทุกช่องทางแสดงวันที่ตรวจสอบ ลิงก์ต้นทาง และป้ายกำกับความน่าเชื่อถือ ({' '}
              <span className="prc-badge prc-badge-official">ทางการ</span>{' '}
              <span className="prc-badge prc-badge-press">จากข่าว</span>{' '}
              <span className="prc-badge prc-badge-estimate">ประมาณการ</span> )
            </div>

            <div className="prc-table-wrap">
              <table className="prc-table">
                <thead>
                  <tr>
                    <th>ช่องทาง</th>
                    <th>สถานะ</th>
                    <th>ค่าธรรมเนียมหลัก (ของใช้ทั่วไป)</th>
                    <th>ค่าบริการอื่นๆ</th>
                    <th>มีผล / ตรวจล่าสุด</th>
                    <th>แหล่งที่มา</th>
                  </tr>
                </thead>
                <tbody>
                  {allPlatforms.map((pl) => {
                    const confCls = CONFIDENCE_CLASS[pl.confidence] || 'prc-badge-official';
                    const mainRate = pl.formula_type === 'marketplace'
                      ? `${pl.commission?.nonmall?.general ?? 0}%${pl.supports_mall ? ` (Mall ${pl.commission?.mall?.general ?? 0}%)` : ''}`
                      : `GP ${pl.gp_pct_default ?? 0}%`;
                    const extra = pl.formula_type === 'marketplace'
                      ? (pl.fee_components || []).map((c) => `${c.label}: ${c.value}${c.kind === 'percent' ? '%' : ' บ.'}${c.cap_baht ? ` (เพดาน ${c.cap_baht})` : ''}`).join(' · ') || '—'
                      : (pl.notes || '—');
                    return (
                      <tr key={pl.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <PlatformLogo platform={pl} size={24} />
                            <strong>{pl.name}</strong>
                          </div>
                        </td>
                        <td><span className={`prc-badge ${confCls}`}>{pl.confidence_label || 'ทางการ'}</span></td>
                        <td>{mainRate}</td>
                        <td>{extra}</td>
                        <td>{fmtDateThai(pl.effective_from)}<br /><span style={{ color: '#A8A29E', fontSize: 11.5 }}>ตรวจ {fmtDateThai(pl.last_checked)}</span></td>
                        <td>
                          {pl.source_url ? (
                            <a href={pl.source_url} target="_blank" rel="noopener noreferrer" style={{ color: '#38BDF8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              เปิดต้นทาง <ExternalLink size={12} />
                            </a>
                          ) : (
                            <span style={{ color: '#A8A29E' }}>ไม่มีลิงก์ทางการ</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {versions.length > 0 && (
              <div style={{ marginTop: 18 }}>
                <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>ประวัติการปรับปรุงเรต</h3>
                <div className="prc-table-wrap">
                  <table className="prc-table">
                    <thead>
                      <tr>
                        <th>เวอร์ชัน</th>
                        <th>วันที่</th>
                        <th>รายละเอียด</th>
                        <th>อนุมัติโดย</th>
                      </tr>
                    </thead>
                    <tbody>
                      {versions.map((v) => (
                        <tr key={v.version}>
                          <td><code>{v.version}</code></td>
                          <td>{fmtDateTimeThai(v.published_at)}</td>
                          <td>{v.notes}</td>
                          <td>{v.approved_by}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 6: OWNER ADMIN PANEL */}
        {st.tab === 'admin' && isAdmin && (
          <PricingAdminPanel
            config={config}
            onConfigUpdated={(nextCfg) => setConfig(nextCfg)}
          />
        )}

        {/* UTILITY ACTION BAR ON ALL SCREENS */}
        <section className="prc-panel" aria-label="แชร์และแจ้งข้อมูล">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" onClick={handleDownloadPng} className="prc-btn prc-btn-primary" data-testid="prc-share-png-btn">
              <ImageIcon size={15} /> แชร์ผลเป็นรูป (PNG)
            </button>
            <button type="button" onClick={handleOpenShareHash} className="prc-btn" data-testid="prc-share-link-btn">
              <Copy size={15} /> คัดลอกลิงก์ผลลัพธ์ (#)
            </button>
            <button type="button" onClick={() => setShowReportModal(true)} className="prc-btn prc-btn-ghost" data-testid="prc-report-btn">
              <Flag size={15} /> เรตนี้ไม่ตรง แจ้งเรา
            </button>
            <button type="button" onClick={handleResetAll} className="prc-btn prc-btn-ghost" data-testid="prc-reset-btn">
              <RotateCcw size={15} /> ล้างค่า
            </button>
          </div>

          {sharePreviewUrl && (
            <div style={{ marginTop: 12, padding: 12, borderRadius: 12, background: '#12100E', border: '1px solid #FACC15' }}>
              <div style={{ fontSize: 13, color: '#FACC15', fontWeight: 700, marginBottom: 4 }}>
                คำเตือนก่อนแชร์ลิงก์
              </div>
              <div style={{ fontSize: 12.5, color: '#D6CFC7', marginBottom: 10 }}>
                คนที่เปิดลิงก์นี้จะเห็นตัวเลขต้นทุนและกำไรที่คุณกรอกไว้ (ข้อมูลทั้งหมดฝังอยู่หลังเครื่องหมาย # ในเครื่อง ไม่ถูกส่งขึ้นเซิร์ฟเวอร์)
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input className="prc-input" readOnly value={sharePreviewUrl} style={{ fontSize: 12.5 }} />
                <button type="button" onClick={handleCopyShareUrl} className="prc-btn prc-btn-primary">
                  ยืนยันคัดลอกลิงก์
                </button>
                <button type="button" onClick={() => setSharePreviewUrl('')} className="prc-btn prc-btn-ghost">
                  ยกเลิก
                </button>
              </div>
            </div>
          )}
        </section>

        {/* ON-PAGE SEO GUIDE & SELLER FAQ */}
        <section
          className="prc-panel prc-seo-guide"
          aria-labelledby="pricing-seo-heading"
          data-testid="pricing-seo-guide"
        >
          <h2 id="pricing-seo-heading" className="prc-seo-heading">
            คู่มือตั้งราคาขายออนไลน์ และคำถามที่พบบ่อย (TikTok Shop · Shopee · Lazada · เดลิเวอรี · เข้าห้าง)
          </h2>
          <p className="prc-seo-intro">
            เครื่องมือ <strong>ตั้งราคาขายออนไลน์ SWUMKT × น่าทำไหม</strong> ช่วยเจ้าของแบรนด์และพ่อค้าแม่ค้าคำนวณค่าธรรมเนียมแพลตฟอร์ม, ภาษี VAT 7%, งบยิงแอด, จุดคุ้มทุน <strong>ROAS เท่าทุน</strong>, ค่า <strong>GP เดลิเวอรี</strong> และต้นทุนเข้าห้าง <strong>Modern Trade / ค้าส่ง</strong> ครบ 18 ช่องทางในหน้าเดียว เพื่อให้ตั้งราคาขายแล้วเหลือกำไรจริงทุกบิล
          </p>

          <div className="prc-faq-list">
            {PRICING_FAQ_ITEMS.map((item, idx) => (
              <details key={item.q} className="prc-faq-item" open={idx === 0}>
                <summary>{item.q}</summary>
                <div className="prc-faq-answer">{item.a}</div>
              </details>
            ))}
          </div>

          <nav className="prc-seo-links" aria-label="ลิงก์เครื่องมือและบทความที่เกี่ยวข้อง">
            <Link to="/natummai">กลับหน้าหลัก น่าทำไหม (คลิปแกะอาชีพ)</Link>
            <Link to="/learn/pricing-strategy-sme">บทความ: กลยุทธ์ตั้งราคาไม่ตัดราคา SME</Link>
            <Link to="/learn/marketing">คู่มือความรู้การตลาด ฉบับสมบูรณ์</Link>
            <Link to="/brand-monitor">Brand Image Monitor (36 หมวด 269 แบรนด์)</Link>
          </nav>
        </section>

        {/* MANDATORY DISCLAIMER & ATTRIBUTION FOOTER (EVERY SCREEN) */}
        <footer className="prc-disclaimer" data-testid="pricing-disclaimer">
          <div>
            <strong>ข้อควรทราบ:</strong> {rules.disclaimer_text} · ห้ามนำตัวเลขไปถือเป็นการรับประกันกำไร และ {rules.vat_disclaimer_text}
          </div>
          <div style={{ marginTop: 4 }}>
            เครื่องมือนี้พัฒนาโดยทีม <strong>SWUMKT × น่าทำไหม</strong> ไม่ใช่เครื่องมือทางการและไม่ได้ร่วมมือกับแพลตฟอร์มใด (ชื่อแบรนด์ใช้เพื่อระบุช่องทางเท่านั้น) · ข้อมูลเทียบเรตอ้างอิง <a href="https://khummai.com/data/khummai-fee-rates-2026-08.csv" target="_blank" rel="noopener noreferrer" style={{ color: '#38BDF8' }}>KhumMai (CC BY 4.0)</a>
          </div>
          <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <Link to="/natummai" style={{ color: '#FACC15', fontWeight: 600 }}>กลับหน้าหลัก น่าทำไหม (/natummai)</Link>
            <a href="https://www.youtube.com/@natummai" target="_blank" rel="noopener noreferrer" style={{ color: '#D6CFC7' }}>ช่อง YouTube @natummai</a>
            <Link to="/learn/pricing-strategy-sme" style={{ color: '#D6CFC7' }}>บทความ: กลยุทธ์ตั้งราคาไม่ตัดราคา</Link>
          </div>
        </footer>
      </main>

      {/* REPORT RATE MISMATCH MODAL */}
      {showReportModal && (
        <div className="prc-modal-backdrop" role="dialog" aria-modal="true" aria-label="แจ้งเรตไม่ตรง">
          <div className="prc-modal">
            <h2 style={{ margin: '0 0 8px', fontSize: 17 }}>เรตนี้ไม่ตรง แจ้งเรา</h2>
            <p style={{ margin: '0 0 12px', fontSize: 13, color: '#D6CFC7' }}>
              ไม่ต้องใส่ต้นทุนหรือราคาขายของคุณ เพียงบอกช่องทาง หมวด และจุดที่เปลี่ยน เดี๋ยวทีมงานเข้าไปเทียบต้นฉบับให้ครับ
            </p>
            <form onSubmit={handleSubmitReport} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="prc-input-group">
                <label className="prc-label">ช่องทางที่พบเรตไม่ตรง</label>
                <select className="prc-select" value={reportForm.channel} onChange={(e) => setReportForm({ ...reportForm, channel: e.target.value })}>
                  {allPlatforms.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="prc-input-group">
                <label className="prc-label">หมวดสินค้า (ถ้ามี)</label>
                <input className="prc-input" value={reportForm.category} onChange={(e) => setReportForm({ ...reportForm, category: e.target.value })} placeholder="เช่น แฟชั่น หรือ เครื่องใช้ไฟฟ้า" />
              </div>
              <div className="prc-input-group">
                <label className="prc-label">รายละเอียดที่เปลี่ยนไป</label>
                <textarea className="prc-textarea" rows={3} required value={reportForm.message} onChange={(e) => setReportForm({ ...reportForm, message: e.target.value })} placeholder="เช่น ค่าคอมหมวดแฟชั่นปรับขึ้นเป็น ..." />
              </div>
              <div className="prc-input-group">
                <label className="prc-label">ลิงก์ประกาศ (ถ้ามี)</label>
                <input className="prc-input" value={reportForm.source_url} onChange={(e) => setReportForm({ ...reportForm, source_url: e.target.value })} placeholder="https://..." />
              </div>
              {reportStatus && <div style={{ fontSize: 13, color: '#86EFAC' }}>{reportStatus}</div>}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
                <button type="button" onClick={() => setShowReportModal(false)} className="prc-btn prc-btn-ghost">ปิด</button>
                <button type="submit" className="prc-btn prc-btn-primary">
                  <CheckCircle2 size={14} /> ส่งแจ้งข้อมูล
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
